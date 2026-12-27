//! Lists and reads the videos in a library folder. Deciding what changed is
//! done in packages/core/src/scan.ts. Nothing here changes a video.

use crate::{
    disc, media,
    tracks::{self, Tracks},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File, Metadata},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf, MAIN_SEPARATOR_STR},
    sync::atomic::{AtomicUsize, Ordering},
    thread,
    time::UNIX_EPOCH,
};

const VIDEO_EXTENSIONS: &[&str] = &[
    "3g2", "3gp", "asf", "avi", "divx", "f4v", "flv", "m1v", "m2t", "m2ts", "m2v", "m4v", "mkv",
    "mov", "mp4", "mpe", "mpeg", "mpg", "mts", "mxf", "ogm", "ogv", "rm", "rmvb", "ts", "vob",
    "webm", "wmv", "wtv",
];
/// Music, which the interface leaves out unless it has more than stereo sound. That takes opening it.
const AUDIO_EXTENSIONS: &[&str] = &["m4a"];
const SUBTITLE_EXTENSIONS: &[&str] = &[
    "ass", "idx", "smi", "srt", "ssa", "sub", "sup", "ttml", "vtt",
];
/// Folders beside a video that hold its subtitles.
const SUBTITLE_FOLDERS: &[&str] = &["sub", "subs", "subtitle", "subtitles"];
/// Windows keeps deleted files and its own data here.
pub const SYSTEM_FOLDERS: &[&str] = &["$recycle.bin", "system volume information"];
pub const MARKER: &str = ".video-library-manager.json";
/// Must equal FINGERPRINT_CHUNK in packages/core/src/ids.ts.
const CHUNK: usize = 65_536;
/// Files opened at once. Mostly helps with folders on another PC.
const WORKERS: usize = 4;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    files: Vec<ListedFile>,
    /// Subtitle files, as stored paths.
    subtitles: Vec<String>,
    /// Folders that could not be opened, as stored paths.
    unreadable: Vec<String>,
    /// Names that cannot be stored because they are not valid text.
    unusable_names: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ListedFile {
    path: String,
    size: u64,
    modified_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspected {
    size: u64,
    modified_at: u64,
    fingerprint: String,
    duration_seconds: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
    /// Nothing when the format cannot be read.
    tracks: Option<Tracks>,
}

/// The tracks inside some videos, and the names around them.
#[derive(Debug, Default, Serialize)]
pub struct TrackReport {
    /// In the order asked. Nothing for a file that cannot be read.
    tracks: Vec<Option<Tracks>>,
    /// Which of the files are there at all, in the same order.
    reached: Vec<bool>,
    /// Stored paths of all videos and subtitle files near them.
    videos: Vec<String>,
    subtitles: Vec<String>,
}

/// Either the facts about a file or why it could not be read.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Inspection {
    Read(Inspected),
    Failed { error: String },
}

fn modified_at(metadata: &Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as u64)
}

fn has_extension(name: &str, extensions: &[&str]) -> bool {
    // macOS puts "._" files with the same extension next to the real ones.
    !name.starts_with("._")
        && Path::new(name)
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extensions.contains(&extension.to_ascii_lowercase().as_str()))
}

fn is_video(name: &str) -> bool {
    has_extension(name, VIDEO_EXTENSIONS)
}

fn is_audio(name: &str) -> bool {
    has_extension(name, AUDIO_EXTENSIONS)
}

fn is_subtitle(name: &str) -> bool {
    has_extension(name, SUBTITLE_EXTENSIONS)
}

fn list(root: &Path) -> io::Result<Listing> {
    let mut listing = Listing::default();
    // A failure here means that the whole folder is unreachable.
    fs::read_dir(root)?;
    let mut folders = vec![(root.to_path_buf(), String::new())];
    while let Some((folder, stored)) = folders.pop() {
        if let Err(error) = list_folder(&folder, &stored, &mut folders, &mut listing) {
            if stored.is_empty() {
                return Err(error);
            }
            // Files already listed from it stay; the others must not count as deleted.
            listing.unreadable.push(stored);
        }
    }
    listing.files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(listing)
}

fn list_folder(
    folder: &Path,
    stored: &str,
    folders: &mut Vec<(PathBuf, String)>,
    listing: &mut Listing,
) -> io::Result<()> {
    let entries = fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
    let disc = dvd_in(folder, stored, &entries)?;
    let in_dvd_folder = disc
        .as_ref()
        .is_some_and(|(path, _)| path.as_str() == stored);
    let is_part = |name: &str| disc.is_some() && disc::is_dvd_part(name, in_dvd_folder);
    if let Some((path, disc)) = &disc {
        listing.files.push(listed_disc(path.clone(), disc));
    }
    for entry in entries {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            let shown = format!("{stored}/{}", name.to_string_lossy());
            listing
                .unusable_names
                .push(shown.trim_start_matches('/').into());
            continue;
        };
        let path = join(stored, name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            if SYSTEM_FOLDERS.contains(&name.to_ascii_lowercase().as_str()) {
                continue;
            }
            if disc::is_bluray_folder(name) && list_disc(&entry.path(), &path, listing) {
                continue;
            }
            folders.push((entry.path(), path));
        } else if kind.is_file() && disc::is_image(name) {
            // An image of anything but a DVD is not a video.
            list_disc(&entry.path(), &path, listing);
        } else if kind.is_file() && (is_video(name) || is_audio(name)) && !is_part(name) {
            let metadata = entry.metadata()?;
            if metadata.len() > 0 {
                listing.files.push(ListedFile {
                    path,
                    size: metadata.len(),
                    modified_at: modified_at(&metadata),
                });
            }
        } else if kind.is_file() && is_subtitle(name) {
            listing.subtitles.push(path);
        }
        // Links to other folders are not followed, because they can form a circle.
    }
    Ok(())
}

fn join(stored: &str, name: &str) -> String {
    if stored.is_empty() {
        name.to_owned()
    } else {
        format!("{stored}/{name}")
    }
}

/// Lists the disc at a path. False if there is none.
fn list_disc(path: &Path, stored: &str, listing: &mut Listing) -> bool {
    match disc::find(path) {
        Ok(Some(disc)) => listing.files.push(listed_disc(stored.into(), &disc)),
        Ok(None) => return false,
        // It must not count as deleted.
        Err(_) => listing.unreadable.push(stored.into()),
    }
    true
}

fn listed_disc(path: String, disc: &disc::Disc) -> ListedFile {
    ListedFile {
        path,
        size: disc.size(),
        modified_at: disc.modified_at(),
    }
}

/// The DVD whose files lie directly in this folder, and its stored path.
fn dvd_in(
    folder: &Path,
    stored: &str,
    entries: &[fs::DirEntry],
) -> io::Result<Option<(String, disc::Disc)>> {
    // The library folder itself has no path that could stand for the disc.
    let (path, stored) = if !stored.is_empty() && disc::is_dvd_folder(last_name(stored)) {
        (folder.to_path_buf(), stored.to_owned())
    } else {
        let names = entries
            .iter()
            .filter_map(|entry| entry.file_name().into_string().ok());
        let Some(start) = names.into_iter().find(|name| disc::is_dvd_start(name)) else {
            return Ok(None);
        };
        (folder.join(&start), join(stored, &start))
    };
    Ok(disc::find(&path)?.map(|disc| (stored, disc)))
}

fn last_name(stored: &str) -> &str {
    stored.rsplit('/').next().unwrap_or(stored)
}

/// The same as `fingerprint` in packages/core/src/ids.ts.
fn fingerprint(file: &mut File, size: u64) -> io::Result<String> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; CHUNK];
    if size <= 2 * CHUNK as u64 {
        buffer.clear();
        file.read_to_end(&mut buffer)?;
        hash.update(&buffer);
    } else {
        file.read_exact(&mut buffer)?;
        hash.update(&buffer);
        file.seek(SeekFrom::Start(size - CHUNK as u64))?;
        file.read_exact(&mut buffer)?;
        hash.update(&buffer);
    }
    Ok(hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn inspect_disc(path: &Path, disc: &disc::Disc) -> io::Result<Inspected> {
    let fingerprint = disc.fingerprint()?;
    let (info, tracks) = disc.read();
    let (size, modified_at) = (disc.size(), disc.modified_at());
    let after = disc::find(path)?.map(|after| (after.size(), after.modified_at()));
    if after != Some((size, modified_at)) {
        return Err(io::Error::other("the disc is still being written"));
    }
    Ok(Inspected {
        size,
        modified_at,
        fingerprint,
        duration_seconds: info.duration_seconds,
        width: info.width,
        height: info.height,
        tracks,
    })
}

fn inspect(path: &Path) -> io::Result<Inspected> {
    if let Some(disc) = disc::find(path)? {
        return inspect_disc(path, &disc);
    }
    let mut file = File::open(path)?;
    let before = file.metadata()?;
    let fingerprint = fingerprint(&mut file, before.len())?;
    let after = fs::metadata(path)?;
    if before.len() != after.len() || modified_at(&before) != modified_at(&after) {
        return Err(io::Error::other("the file is still being written"));
    }
    drop(file);
    let info = media::read(path);
    Ok(Inspected {
        size: after.len(),
        modified_at: modified_at(&after),
        fingerprint,
        duration_seconds: info.duration_seconds,
        width: info.width,
        height: info.height,
        tracks: tracks::read(path),
    })
}

/// Adds the names in one folder, and in the subtitle folders inside it. Discs
/// that are asked about are added before, and `has_disc` tells that the files
/// of one lie directly in this folder.
fn list_nearby(
    root: &Path,
    folder: &str,
    has_disc: bool,
    in_subtitles: usize,
    report: &mut TrackReport,
) {
    let local = root.join(folder.replace('/', MAIN_SEPARATOR_STR));
    let Ok(entries) = fs::read_dir(local) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let path = join(folder, &name);
        if is_subtitle(&name) {
            report.subtitles.push(path);
        } else if is_video(&name) || disc::is_image(&name) {
            if in_subtitles == 0 && !(has_disc && disc::is_dvd_part(&name, false)) {
                report.videos.push(path);
            }
        } else if entry.file_type().is_ok_and(|kind| kind.is_dir())
            // Subs/Episode name/English.srt
            && (in_subtitles == 1
                || in_subtitles == 0
                    && SUBTITLE_FOLDERS.contains(&name.to_ascii_lowercase().as_str()))
        {
            list_nearby(root, &path, false, in_subtitles + 1, report);
        }
    }
}

fn folder_of(stored: &str) -> &str {
    stored.rsplit_once('/').map_or("", |(folder, _)| folder)
}

/// Whether the video is there, and its tracks.
fn tracks_at(path: &Path) -> (bool, Option<Tracks>) {
    match disc::find(path) {
        Ok(Some(disc)) => (true, disc.read().1),
        Ok(None) => (path.is_file(), tracks::read(path)),
        Err(_) => (false, None),
    }
}

fn report_tracks(root: &Path, paths: &[String]) -> TrackReport {
    let mut report = TrackReport::default();
    let folders: BTreeSet<&str> = paths.iter().map(|path| folder_of(path)).collect();
    for folder in folders {
        let mut has_disc = false;
        for path in paths.iter().filter(|path| folder_of(path) == folder) {
            let name = last_name(path);
            has_disc |= disc::is_dvd_start(name);
            if disc::is_dvd_start(name) || disc::is_dvd_folder(name) || disc::is_bluray_folder(name)
            {
                report.videos.push(path.clone());
            }
        }
        list_nearby(root, folder, has_disc, 0, &mut report);
    }
    for (reached, tracks) in for_each_file(root, paths, tracks_at) {
        report.reached.push(reached);
        report.tracks.push(tracks);
    }
    report
}

fn inspect_all(root: &Path, paths: &[String]) -> Vec<Inspection> {
    for_each_file(root, paths, |path| match inspect(path) {
        Ok(facts) => Inspection::Read(facts),
        Err(error) => Inspection::Failed {
            error: error.to_string(),
        },
    })
}

/// Answers in the order of `paths`.
fn for_each_file<T: Send>(
    root: &Path,
    paths: &[String],
    read: impl Fn(&Path) -> T + Sync,
) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let work = || {
        let mut done = Vec::new();
        while let Some((index, path)) = {
            let index = next.fetch_add(1, Ordering::Relaxed);
            paths.get(index).map(|path| (index, path))
        } {
            let local = root.join(path.replace('/', MAIN_SEPARATOR_STR));
            done.push((index, read(&local)));
        }
        done
    };
    let mut all: Vec<_> = thread::scope(|scope| {
        let workers: Vec<_> = (0..WORKERS).map(|_| scope.spawn(work)).collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().expect("a worker does not panic"))
            .collect()
    });
    all.sort_by_key(|(index, _)| *index);
    all.into_iter().map(|(_, result)| result).collect()
}

fn write_new_marker(root: &Path, contents: &str) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    // Never replaces a marker, because it may belong to a library already.
    options.write(true).create_new(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 2;
        options.attributes(FILE_ATTRIBUTE_HIDDEN);
    }
    options
        .open(root.join(MARKER))?
        .write_all(contents.as_bytes())
}

/// Runs work that waits for a disk without holding up the window.
pub async fn in_background<T: Send + 'static>(
    work: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Fails only when the folder itself cannot be read, such as when its drive is offline.
#[tauri::command]
pub async fn list_videos(folder: PathBuf) -> Result<Listing, String> {
    in_background(move || list(&folder)).await
}

#[tauri::command]
pub async fn inspect_videos(
    folder: PathBuf,
    paths: Vec<String>,
) -> Result<Vec<Inspection>, String> {
    in_background(move || Ok(inspect_all(&folder, &paths))).await
}

/// Reads the audio tracks and subtitles of videos that are in the library already.
#[tauri::command]
pub async fn read_tracks(folder: PathBuf, paths: Vec<String>) -> Result<TrackReport, String> {
    in_background(move || Ok(report_tracks(&folder, &paths))).await
}

fn size_of(path: &Path) -> Option<u64> {
    match disc::find(path).ok()? {
        Some(disc) => Some(disc.size()),
        None => fs::metadata(path)
            .ok()
            .filter(Metadata::is_file)
            .map(|file| file.len()),
    }
}

/// The size of each video, and nothing for one that is not there. Tells quickly
/// whether a folder holds known videos, without listing all of it.
#[tauri::command]
pub async fn video_sizes(folder: PathBuf, paths: Vec<String>) -> Result<Vec<Option<u64>>, String> {
    in_background(move || {
        fs::read_dir(&folder)?;
        Ok(for_each_file(&folder, &paths, size_of))
    })
    .await
}

/// The text of the marker file, or nothing if there is none.
#[tauri::command]
pub async fn read_marker(folder: PathBuf) -> Result<Option<String>, String> {
    in_background(move || {
        // Tells a missing marker from a missing folder.
        fs::read_dir(&folder)?;
        match fs::read_to_string(folder.join(MARKER)) {
            Ok(text) => Ok(Some(text)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    })
    .await
}

#[tauri::command]
pub async fn write_marker(folder: PathBuf, contents: String) -> Result<(), String> {
    in_background(move || write_new_marker(&folder, &contents)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, path: &str, contents: &[u8]) -> PathBuf {
        let path = root.join(path.replace('/', MAIN_SEPARATOR_STR));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, contents).unwrap();
        path
    }

    fn paths(listing: &Listing) -> Vec<&str> {
        listing
            .files
            .iter()
            .map(|file| file.path.as_str())
            .collect()
    }

    #[test]
    fn lists_videos_and_music_in_any_language_and_nothing_else() {
        let root = tempfile::tempdir().unwrap();
        for name in [
            "Movies/Up (2009)/Up.MKV",
            "סרטים/הסרט שלי.mp4",
            "日本語/映画 🎬.avi",
            "Series/Café/S01E01.ts",
            "Music/01 Song.M4A",
            "Music/02 Song.mp3",
            "notes.txt",
            "Movies/._Up.mkv",
            "$RECYCLE.BIN/old.mkv",
            "no-extension",
        ] {
            put(root.path(), name, b"x");
        }
        put(root.path(), "empty.mkv", b"");
        let listing = list(root.path()).unwrap();
        assert_eq!(
            paths(&listing),
            [
                "Movies/Up (2009)/Up.MKV",
                "Music/01 Song.M4A",
                "Series/Café/S01E01.ts",
                "סרטים/הסרט שלי.mp4",
                "日本語/映画 🎬.avi",
            ]
        );
        assert_eq!(listing.files[0].size, 1);
        assert!(listing.files[0].modified_at > 1_600_000_000_000);
        assert!(listing.unreadable.is_empty());
    }

    #[test]
    fn paths_longer_than_260_characters_work() {
        let root = tempfile::tempdir().unwrap();
        let path = format!("{}/{}/video.mkv", "a".repeat(150), "ב".repeat(80));
        put(root.path(), &path, b"video");
        assert_eq!(paths(&list(root.path()).unwrap()), [path.as_str()]);
        let results = inspect_all(root.path(), &[path]);
        assert!(matches!(&results[0], Inspection::Read(facts) if facts.size == 5));
    }

    #[test]
    fn an_offline_folder_is_an_error_and_not_an_empty_library() {
        let root = tempfile::tempdir().unwrap();
        assert!(list(&root.path().join("gone")).is_err());
        assert!(list(root.path()).unwrap().files.is_empty());
    }

    #[test]
    fn fingerprints_match_the_shared_definition() {
        let root = tempfile::tempdir().unwrap();
        // The same bytes and results as in packages/core/test/ids-and-paths.test.ts.
        let bytes = |size: usize| (0..size).map(|n| (n % 251) as u8).collect::<Vec<_>>();
        for (size, expected) in [
            (
                3,
                "ae4b3280e56e2faf83f414a6e3dabe9d5fbe18976544c05fed121accb85b53fc",
            ),
            (
                131_072,
                "feb1e4409d009e0ec502eaabe321f86b5197a881e9b765252ec8a75d6957596d",
            ),
            (
                200_000,
                "88699cfd743d20dbd393392f3456a4901ff114d7d86e768d844070ce4ed93b3c",
            ),
        ] {
            // One file each: on Windows the previous one can still be open for a moment.
            let name = format!("{size}.mkv");
            put(root.path(), &name, &bytes(size));
            match &inspect_all(root.path(), &[name])[0] {
                Inspection::Read(facts) => assert_eq!(facts.fingerprint, expected, "{size}"),
                Inspection::Failed { error } => panic!("{error}"),
            }
        }
    }

    #[test]
    fn one_unreadable_file_does_not_stop_the_others() {
        let root = tempfile::tempdir().unwrap();
        let mut names: Vec<String> = (0..20).map(|n| format!("{n}.mkv")).collect();
        for (n, name) in names.iter().enumerate() {
            put(root.path(), name, &vec![1; n + 1]);
        }
        names.insert(7, "gone.mkv".into());
        let results = inspect_all(root.path(), &names);
        assert_eq!(results.len(), 21);
        for (n, result) in results.iter().enumerate() {
            match result {
                Inspection::Failed { .. } => assert_eq!(n, 7),
                Inspection::Read(facts) => {
                    assert_eq!(facts.size, if n < 7 { n + 1 } else { n } as u64)
                }
            }
        }
    }

    #[test]
    fn subtitle_files_near_a_video_are_listed() {
        let root = tempfile::tempdir().unwrap();
        let sample = include_bytes!("../fixtures/tracks.mkv");
        put(root.path(), "סרטים/Up.mkv", sample);
        for name in [
            "סרטים/Up.he.srt",
            "סרטים/Subs/Up/2_English.SRT",
            "סרטים/Subs/Up.en.srt",
            "סרטים/Subs/a/b/deep.srt",
            "סרטים/Other/x.srt",
            "סרטים/broken.avi",
        ] {
            put(root.path(), name, b"x");
        }
        let paths = ["סרטים/Up.mkv", "סרטים/broken.avi", "gone.mkv"].map(String::from);
        let mut report = report_tracks(root.path(), &paths);
        report.subtitles.sort();
        report.videos.sort();
        assert_eq!(report.reached, [true, true, false]);
        assert_eq!(report.tracks[0].as_ref().unwrap().audio.len(), 2);
        assert_eq!(report.tracks[1..], [None, None]);
        assert_eq!(report.videos, ["סרטים/Up.mkv", "סרטים/broken.avi"]);
        assert_eq!(
            report.subtitles,
            [
                "סרטים/Subs/Up.en.srt",
                "סרטים/Subs/Up/2_English.SRT",
                "סרטים/Up.he.srt",
            ]
        );
        assert_eq!(list(root.path()).unwrap().subtitles.len(), 5);
    }

    #[test]
    fn a_disc_is_one_video() {
        let root = tempfile::tempdir().unwrap();
        for name in [
            // A normal DVD, with the folders of a copied disc beside it.
            "Up/VIDEO_TS/VIDEO_TS.IFO",
            "Up/VIDEO_TS/VTS_01_0.BUP",
            "Up/VIDEO_TS/VTS_01_1.VOB",
            "Up/VIDEO_TS/VTS_01_2.VOB",
            "Up/AUDIO_TS/notes.txt",
            "Up/Up.he.srt",
            // Other names, and a video that is not a part of the disc.
            "Old/video_ts/movie.vob",
            "Old/video_ts/trailer.mkv",
            // Its files lie directly in the folder of the film.
            "Loose/video_ts.ifo",
            "Loose/VTS_01_1.VOB",
            "Loose/VTS_02_1.VOB",
            "Loose/holiday.vob",
            // No discs.
            "Lone/VTS_01_1.VOB",
            "Empty/VIDEO_TS/notes.txt",
            "Camera/BDMV/STREAM/00001.MTS",
            "Camera/BDMV/STREAM/00002.MTS",
        ] {
            put(root.path(), name, b"video");
        }
        put(root.path(), "Camera/BDMV/INDEX.BDM", b"INDX0100");
        put(root.path(), "Blu/BDMV/index.bdmv", b"INDX0200");
        put(root.path(), "Blu/BDMV/STREAM/00001.m2ts", b"film");
        put(root.path(), "Blu/BDMV/STREAM/00002.m2ts", b"menu");
        put(root.path(), "Blu/BDMV/BACKUP/index.bdmv", b"INDX0200");
        let listing = list(root.path()).unwrap();
        assert_eq!(
            paths(&listing),
            [
                "Blu/BDMV",
                "Camera/BDMV/STREAM/00001.MTS",
                "Camera/BDMV/STREAM/00002.MTS",
                "Lone/VTS_01_1.VOB",
                "Loose/holiday.vob",
                "Loose/video_ts.ifo",
                "Old/video_ts",
                "Old/video_ts/trailer.mkv",
                "Up/VIDEO_TS",
            ]
        );
        assert!(listing.unreadable.is_empty());
        let paths: Vec<String> = paths(&listing).into_iter().map(Into::into).collect();
        for (listed, read) in listing.files.iter().zip(inspect_all(root.path(), &paths)) {
            let Inspection::Read(facts) = read else {
                panic!("{} was not read", listed.path);
            };
            assert_eq!(
                (facts.size, facts.modified_at),
                (listed.size, listed.modified_at),
                "{}",
                listed.path
            );
        }
        let sizes = |path| listing.files.iter().find(|file| file.path == path);
        assert_eq!(sizes("Blu/BDMV").unwrap().size, 8);
        assert_eq!(sizes("Up/VIDEO_TS").unwrap().size, 20);

        let asked = ["Up/VIDEO_TS", "Loose/video_ts.ifo", "Gone/VIDEO_TS"].map(String::from);
        let mut report = report_tracks(root.path(), &asked);
        report.videos.retain(|path| !path.starts_with("Gone"));
        report.videos.sort();
        assert_eq!(report.reached, [true, true, false]);
        assert_eq!(
            report.videos,
            ["Loose/holiday.vob", "Loose/video_ts.ifo", "Up/VIDEO_TS"]
        );
        assert_eq!(report.subtitles, ["Up/Up.he.srt"]);
    }

    #[test]
    fn an_image_of_a_dvd_is_a_video() {
        let root = tempfile::tempdir().unwrap();
        let packed = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../e2e/discs/dvd-image.tar.gz"
        );
        let unpacked = std::process::Command::new("tar")
            .args(["-xzf", "-"])
            .stdin(File::open(packed).unwrap())
            .current_dir(root.path())
            .status();
        assert!(unpacked.unwrap().success());
        put(root.path(), "Up/Up.he.srt", b"x");
        put(root.path(), "Up/Windows.iso", b"software");
        let image = root.path().join("Up").join("Up.ISO");
        fs::rename(root.path().join("dvd.iso"), image).unwrap();

        let listing = list(root.path()).unwrap();
        assert_eq!(paths(&listing), ["Up/Up.ISO"]);
        assert!(listing.unreadable.is_empty());
        let asked = ["Up/Up.ISO".to_owned()];
        let Inspection::Read(facts) = &inspect_all(root.path(), &asked)[0] else {
            panic!("it was not read");
        };
        let listed = &listing.files[0];
        assert_eq!(
            (facts.size, facts.modified_at),
            (listed.size, listed.modified_at)
        );
        assert!((29.0..31.0).contains(&facts.duration_seconds.unwrap()));
        let sizes = for_each_file(root.path(), &asked, size_of);
        assert_eq!(sizes, [Some(listed.size)]);
        let report = report_tracks(root.path(), &asked);
        assert_eq!(report.reached, [true]);
        assert!(report.tracks[0].is_some());
        assert!(report.videos.contains(&asked[0]));
        assert_eq!(report.subtitles, ["Up/Up.he.srt"]);
    }

    #[test]
    fn known_videos_are_measured_without_listing_the_folder() {
        let root = tempfile::tempdir().unwrap();
        put(root.path(), "a.mkv", b"video");
        put(root.path(), "Up/VIDEO_TS/VTS_01_1.VOB", b"one");
        put(root.path(), "Up/VIDEO_TS/VTS_01_2.VOB", b"three");
        let paths = ["a.mkv", "gone.mkv", "Up/VIDEO_TS", "Up"].map(String::from);
        let sizes = for_each_file(root.path(), &paths, size_of);
        assert_eq!(sizes, [Some(5), None, Some(8), None]);
    }

    #[test]
    fn a_library_folder_can_itself_be_a_disc() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("VIDEO_TS");
        put(&folder, "VIDEO_TS.IFO", b"x");
        put(&folder, "VTS_01_1.VOB", b"x");
        assert_eq!(paths(&list(&folder).unwrap()), ["VIDEO_TS.IFO"]);
        let results = inspect_all(&folder, &["VIDEO_TS.IFO".into()]);
        assert!(matches!(&results[0], Inspection::Read(facts) if facts.size == 2));
    }

    #[test]
    fn a_marker_is_never_replaced() {
        let root = tempfile::tempdir().unwrap();
        write_new_marker(root.path(), "first").unwrap();
        assert!(write_new_marker(root.path(), "second").is_err());
        let text = fs::read_to_string(root.path().join(MARKER)).unwrap();
        assert_eq!(text, "first");
    }

    #[cfg(windows)]
    #[test]
    fn a_file_in_use_is_reported_and_the_marker_is_hidden() {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        let root = tempfile::tempdir().unwrap();
        let path = put(root.path(), "copying.mkv", b"video");
        let _in_use = fs::OpenOptions::new()
            .write(true)
            .share_mode(0)
            .open(path)
            .unwrap();
        let results = inspect_all(root.path(), &["copying.mkv".into()]);
        assert!(matches!(results[0], Inspection::Failed { .. }));

        write_new_marker(root.path(), "x").unwrap();
        let metadata = fs::metadata(root.path().join(MARKER)).unwrap();
        assert_eq!(metadata.file_attributes() & 2, 2);
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed() {
        let root = tempfile::tempdir().unwrap();
        put(root.path(), "a.mkv", b"x");
        std::os::unix::fs::symlink(root.path(), root.path().join("circle")).unwrap();
        assert_eq!(paths(&list(root.path()).unwrap()), ["a.mkv"]);
    }
}
