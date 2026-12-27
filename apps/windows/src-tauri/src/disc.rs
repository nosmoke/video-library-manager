//! Films that are a disc: DVDs (VIDEO_TS) and Blu-ray discs (BDMV) as a folder
//! of files, and images of a DVD.
//! Each is one video in the library, and its path is that of
//!
//! - the folder VIDEO_TS,
//! - the file VIDEO_TS.IFO, when the files of a DVD lie directly in the
//!   folder of the film,
//! - the folder BDMV, or
//! - the image, a file that ends in .iso.
//!
//! `isDisc` in packages/core/src/discs.ts knows the same names.

mod bluray;
mod dvd;
mod image;

use crate::{media::MediaInfo, tracks::Tracks};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Metadata},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tempfile::TempPath;

const DVD_FOLDER: &str = "video_ts";
const DVD_START: &str = "video_ts.ifo";
const BLURAY_FOLDER: &str = "bdmv";
/// The files that describe a disc are far smaller.
const LARGEST_DESCRIPTION: u64 = 8 << 20;
/// Hashed from the film itself.
const CHUNK: u64 = 65_536;
/// Copied out of an image to look at, which is a few minutes of the film.
const SAMPLE: u64 = 128 << 20;

pub struct Disc {
    /// Sorted by name, and never empty.
    parts: Vec<Part>,
    kind: Kind,
}

#[derive(Clone, Copy)]
enum Kind {
    Dvd,
    Bluray,
}

/// One file of a disc.
struct Part {
    /// In lower case.
    name: String,
    /// The file itself, or the image that it is in.
    path: PathBuf,
    /// Where it starts in that image, and 0 for a file of its own.
    start: u64,
    size: u64,
    modified_at: u64,
}

/// A video file from the main film.
pub struct Sample {
    path: PathBuf,
    /// Deletes what was copied out of an image.
    _copy: Option<TempPath>,
}

impl Sample {
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl From<PathBuf> for Sample {
    fn from(path: PathBuf) -> Self {
        Self { path, _copy: None }
    }
}

/// What the disc says about its main film.
#[derive(Default)]
struct Feature {
    info: MediaInfo,
    tracks: Option<Tracks>,
}

fn name_of(path: &Path) -> String {
    let name = path.file_name().unwrap_or_default();
    name.to_string_lossy().to_lowercase()
}

pub fn is_dvd_folder(name: &str) -> bool {
    name.eq_ignore_ascii_case(DVD_FOLDER)
}

pub fn is_dvd_start(name: &str) -> bool {
    name.eq_ignore_ascii_case(DVD_START)
}

pub fn is_bluray_folder(name: &str) -> bool {
    name.eq_ignore_ascii_case(BLURAY_FOLDER)
}

/// Whether a file may be the image of a DVD. Only `find` can tell.
pub fn is_image(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    !name.starts_with("._") && name.ends_with(".iso")
}

/// Whether a file beside VIDEO_TS.IFO, or inside VIDEO_TS, belongs to the DVD.
pub fn is_dvd_part(name: &str, in_dvd_folder: bool) -> bool {
    let name = name.to_ascii_lowercase();
    !name.starts_with("._")
        && match name.rsplit_once('.') {
            Some((stem, "vob")) => in_dvd_folder || dvd::is_standard(stem),
            Some((stem, "ifo" | "bup")) => dvd::is_standard(stem),
            _ => false,
        }
}

/// The disc at a path, or nothing if the path is not that of a disc.
pub fn find(path: &Path) -> io::Result<Option<Disc>> {
    let name = name_of(path);
    let folder = path.parent().unwrap_or(path);
    let disc = if is_dvd_folder(&name) && path.is_dir() {
        Disc {
            parts: parts(path, |name| is_dvd_part(name, true))?,
            kind: Kind::Dvd,
        }
    } else if is_dvd_start(&name) {
        Disc {
            parts: parts(folder, |name| is_dvd_part(name, false))?,
            kind: Kind::Dvd,
        }
    } else if is_bluray_folder(&name) && path.is_dir() && bluray::is_film(path)? {
        Disc {
            parts: bluray::parts(path)?,
            kind: Kind::Bluray,
        }
    } else if is_image(&name) && !path.is_dir() {
        Disc {
            parts: image::parts(path)?,
            kind: Kind::Dvd,
        }
    } else {
        return Ok(None);
    };
    Ok(Some(disc).filter(|disc| {
        disc.parts
            .iter()
            .any(|part| part.is_video() && part.size > 0)
    }))
}

/// The files in one folder that belong to a disc.
fn parts(folder: &Path, belongs: impl Fn(&str) -> bool) -> io::Result<Vec<Part>> {
    let mut parts = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if !belongs(&name) || !entry.file_type()?.is_file() {
            continue;
        }
        let metadata = entry.metadata()?;
        parts.push(Part {
            name: name.to_lowercase(),
            path: entry.path(),
            start: 0,
            size: metadata.len(),
            modified_at: modified_at(&metadata),
        });
    }
    parts.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(parts)
}

fn modified_at(metadata: &Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as u64)
}

/// A file that describes the disc, or nothing if it is damaged.
fn description(part: &Part) -> Option<Vec<u8>> {
    part.beginning(LARGEST_DESCRIPTION).ok()
}

fn be16(data: &[u8], at: usize) -> Option<usize> {
    let bytes = data.get(at..at.checked_add(2)?)?;
    Some(u16::from_be_bytes(bytes.try_into().ok()?).into())
}

fn be32(data: &[u8], at: usize) -> Option<usize> {
    let bytes = data.get(at..at.checked_add(4)?)?;
    usize::try_from(u32::from_be_bytes(bytes.try_into().ok()?)).ok()
}

/// "he" or "heb", as discs write it.
fn language(data: &[u8]) -> Option<String> {
    data.iter()
        .all(u8::is_ascii_alphabetic)
        .then(|| String::from_utf8_lossy(data).to_lowercase())
}

impl Part {
    fn is_video(&self) -> bool {
        self.name.ends_with(".vob") || self.name.ends_with(".m2ts")
    }

    fn open(&self) -> io::Result<impl Read> {
        let mut file = File::open(&self.path)?;
        file.seek(SeekFrom::Start(self.start))?;
        Ok(file.take(self.size))
    }

    fn beginning(&self, most: u64) -> io::Result<Vec<u8>> {
        let mut data = Vec::new();
        self.open()?.take(most).read_to_end(&mut data)?;
        Ok(data)
    }
}

impl Disc {
    pub fn size(&self) -> u64 {
        self.parts.iter().map(|part| part.size).sum()
    }

    /// When the newest file was written.
    pub fn modified_at(&self) -> u64 {
        let times = self.parts.iter().map(|part| part.modified_at);
        times.max().unwrap_or_default()
    }

    fn largest(&self) -> Option<&Part> {
        self.parts
            .iter()
            .filter(|part| part.is_video())
            .max_by_key(|part| part.size)
    }

    /// Stands for the content: the same on every PC, and for a copy elsewhere.
    pub fn fingerprint(&self) -> io::Result<String> {
        let mut hash = Sha256::new();
        for part in &self.parts {
            hash.update(format!("{}\n{}\n", part.name, part.size));
        }
        if let Some(part) = self.main_file() {
            hash.update(part.beginning(CHUNK)?);
        }
        let hash = hash.finalize();
        Ok(hash.iter().map(|byte| format!("{byte:02x}")).collect())
    }

    /// Length, picture size and tracks of the main film.
    pub fn read(&self) -> (MediaInfo, Option<Tracks>) {
        let feature = match self.kind {
            Kind::Dvd => dvd::read(&self.parts),
            Kind::Bluray => bluray::read(&self.parts),
        }
        .unwrap_or_default();
        (feature.info, feature.tracks)
    }

    /// A file from the main film, for a still image. Windows cannot look into an
    /// image without opening it as a drive, so a part of the film is copied out.
    pub fn sample(&self) -> Option<Sample> {
        let part = self.main_file()?;
        if !is_image(&name_of(&part.path)) {
            return Some(part.path.clone().into());
        }
        let mut copy = tempfile::Builder::new().suffix(".vob").tempfile().ok()?;
        io::copy(&mut part.open().ok()?.take(SAMPLE), &mut copy).ok()?;
        let copy = copy.into_temp_path();
        Some(Sample {
            path: copy.to_path_buf(),
            _copy: Some(copy),
        })
    }

    fn main_file(&self) -> Option<&Part> {
        match self.kind {
            Kind::Dvd => dvd::sample(&self.parts).or_else(|| self.largest()),
            Kind::Bluray => self.largest(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tracks::{Audio, Subtitles};

    fn copy_dvd(folder: &Path) {
        fs::create_dir_all(folder).unwrap();
        let fixtures: PathBuf = [env!("CARGO_MANIFEST_DIR"), "fixtures", "dvd"]
            .iter()
            .collect();
        for entry in fs::read_dir(fixtures).unwrap() {
            let entry = entry.unwrap();
            fs::copy(entry.path(), folder.join(entry.file_name())).unwrap();
        }
        for (name, size) in [
            ("VIDEO_TS.VOB", 9),
            ("VTS_01_1.VOB", 50),
            ("VTS_02_0.VOB", 70),
            ("VTS_02_1.VOB", 60),
            ("VTS_02_2.VOB", 61),
            ("VTS_02_3.VOB", 10),
        ] {
            fs::write(folder.join(name), vec![size as u8; size]).unwrap();
        }
    }

    #[test]
    fn a_dvd_is_described_by_its_main_film() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("Video_ts");
        copy_dvd(&folder);
        let disc = find(&folder).unwrap().unwrap();
        let sizes: u64 = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().metadata().unwrap().len())
            .sum();
        assert_eq!(disc.size(), sizes);
        assert_eq!(disc.sample().unwrap().path(), &*folder.join("VTS_02_2.VOB"));

        let (info, tracks) = disc.read();
        assert_eq!(info.duration_seconds, Some(6.0));
        assert_eq!((info.width, info.height), (Some(720), Some(576)));
        let tracks = tracks.unwrap();
        let audio = |language: &str, codec: &str, channels, title: Option<&str>| Audio {
            language: Some(language.into()),
            codec: Some(codec.into()),
            channels: Some(channels),
            title: title.map(Into::into),
            atmos: false,
        };
        assert_eq!(
            tracks.audio,
            [
                audio("en", "AC-3", 6, None),
                audio("he", "MP2", 2, Some("Commentary")),
            ]
        );
        let subtitles = |language: &str, forced, hearing_impaired| Subtitles {
            language: Some(language.into()),
            format: Some("VobSub".into()),
            title: None,
            forced,
            hearing_impaired,
        };
        assert_eq!(
            tracks.subtitles,
            [
                subtitles("he", false, false),
                subtitles("en", true, false),
                subtitles("en", false, true),
            ]
        );
    }

    #[test]
    fn the_files_of_a_dvd_may_lie_in_the_folder_of_the_film() {
        let root = tempfile::tempdir().unwrap();
        copy_dvd(root.path());
        fs::write(root.path().join("holiday.vob"), [1; 999]).unwrap();
        let loose = find(&root.path().join("VIDEO_TS.IFO")).unwrap().unwrap();
        assert_eq!(loose.read().0.duration_seconds, Some(6.0));
        // The other video is not a part of the disc.
        let copy = root.path().join("VIDEO_TS");
        copy_dvd(&copy);
        let copy = find(&copy).unwrap().unwrap();
        assert_eq!(loose.size(), copy.size());
        assert_eq!(loose.fingerprint().unwrap(), copy.fingerprint().unwrap());
    }

    #[test]
    fn a_fingerprint_changes_with_the_content() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("VIDEO_TS");
        copy_dvd(&folder);
        let fingerprint = || find(&folder).unwrap().unwrap().fingerprint().unwrap();
        let before = fingerprint();
        fs::write(folder.join("VTS_02_2.VOB"), [9; 61]).unwrap();
        let other_bytes = fingerprint();
        fs::write(folder.join("VTS_02_3.VOB"), [10; 11]).unwrap();
        let other_size = fingerprint();
        assert_ne!(before, other_bytes);
        assert_ne!(other_bytes, other_size);
    }

    #[test]
    fn a_dvd_without_its_description_is_still_one_video() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("VIDEO_TS");
        fs::create_dir(&folder).unwrap();
        assert!(find(&folder).unwrap().is_none());
        fs::write(folder.join("VTS_01_1.VOB"), b"video").unwrap();
        fs::write(folder.join("VTS_01_0.IFO"), b"damaged").unwrap();
        let disc = find(&folder).unwrap().unwrap();
        let (info, tracks) = disc.read();
        assert_eq!((info, tracks), (MediaInfo::default(), None));
        // The copy that every disc has is used instead.
        let good: PathBuf = [env!("CARGO_MANIFEST_DIR"), "fixtures/dvd/VTS_02_0.IFO"]
            .iter()
            .collect();
        fs::copy(good, folder.join("VTS_01_0.BUP")).unwrap();
        let disc = find(&folder).unwrap().unwrap();
        assert_eq!(disc.read().0.duration_seconds, Some(6.0));
    }

    fn unpack(packed: &str, folder: &Path) {
        let packed = format!(
            "{}/../../../e2e/discs/{packed}.tar.gz",
            env!("CARGO_MANIFEST_DIR")
        );
        let unpacked = std::process::Command::new("tar")
            .args(["-xzf", "-"])
            .stdin(File::open(packed).unwrap())
            .current_dir(folder)
            .status();
        assert!(unpacked.unwrap().success());
    }

    /// Discs that the players open too, in e2e/player.spec.ts. Each has a
    /// trailer of 5 seconds and a film of 30.
    #[test]
    fn the_film_is_found_on_playable_discs() {
        let root = tempfile::tempdir().unwrap();
        for (packed, name) in [("dvd", "VIDEO_TS"), ("blu-ray", "BDMV")] {
            unpack(packed, root.path());
            let disc = find(&root.path().join(name)).unwrap().unwrap();
            let (info, tracks) = disc.read();
            let seconds = info.duration_seconds.unwrap();
            assert!((29.0..31.0).contains(&seconds), "{name}: {seconds}");
            assert!(tracks.is_some(), "{name}");
        }
    }

    /// The same video, so whoever unpacks an image keeps the marks and the history.
    #[test]
    fn an_image_is_the_same_as_its_folder() {
        let root = tempfile::tempdir().unwrap();
        unpack("dvd", root.path());
        unpack("dvd-image", root.path());
        let folder = find(&root.path().join("VIDEO_TS")).unwrap().unwrap();
        let path = root.path().join("dvd.iso");
        let image = find(&path).unwrap().unwrap();
        assert_eq!(image.size(), folder.size());
        assert_eq!(image.fingerprint().unwrap(), folder.fingerprint().unwrap());
        assert_eq!(image.read(), folder.read());
        assert!(image.read().0.duration_seconds.is_some());

        let written = fs::metadata(&path).unwrap();
        assert_eq!(image.modified_at(), modified_at(&written));

        // What Windows and ffmpeg look at.
        let sample = image.sample().unwrap();
        let copy = sample.path().to_owned();
        let video = |path: &Path| fs::read(path).unwrap();
        assert!(video(&copy) == video(folder.sample().unwrap().path()));
        drop(sample);
        assert!(!copy.exists());
    }

    #[test]
    fn other_images_are_no_videos() {
        let root = tempfile::tempdir().unwrap();
        unpack("dvd-image", root.path());
        let whole = fs::read(root.path().join("dvd.iso")).unwrap();
        let path = root.path().join("Other.ISO");
        let is_dvd = |data: &[u8]| {
            fs::write(&path, data).unwrap();
            find(&path).unwrap().is_some()
        };
        assert!(is_dvd(&whole));
        assert!(!is_dvd(b""));
        assert!(!is_dvd(&vec![0; 100_000]));
        // Still being copied. The film ends at 1.35 MB.
        for end in (0..1_350_000).step_by(50_000) {
            assert!(!is_dvd(&whole[..end]), "{end}");
        }
        // Software, which has other folders.
        let mut software = whole.clone();
        for at in 0..software.len() - 8 {
            if software[at..].starts_with(b"VIDEO_TS") {
                software[at] = b'X';
            }
        }
        assert!(!is_dvd(&software));
        // A damaged list of files.
        for byte in [1, 200, 255] {
            let mut damaged = whole.clone();
            damaged[17 * 2048..200_000].fill(byte);
            is_dvd(&damaged);
        }
        assert!(find(&root.path().join("gone.iso")).is_err());
        fs::create_dir(root.path().join("folder.iso")).unwrap();
        assert!(find(&root.path().join("folder.iso")).unwrap().is_none());
    }
}
