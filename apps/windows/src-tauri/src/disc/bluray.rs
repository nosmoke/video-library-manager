//! Blu-ray discs. The files in BDMV/PLAYLIST say which parts of BDMV/STREAM
//! make a film. This follows the description of the format in libbluray.

use super::{be16, be32, description, language, parts as files, Feature, Part};
use crate::{
    media::MediaInfo,
    tracks::{mpeg_ts, Audio, Hdr, Subtitles, Tracks},
};
use std::{
    collections::HashSet,
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
};

/// Times in a playlist count this many to a second.
const CLOCK: f64 = 45_000.0;

/// Finds a name in any case, because not every disk ignores it.
fn inside(folder: &Path, name: &str) -> io::Result<Option<PathBuf>> {
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        if entry.file_name().eq_ignore_ascii_case(name) {
            return Ok(Some(entry.path()));
        }
    }
    Ok(None)
}

/// Video cameras also write a folder BDMV (AVCHD), of version 0100. It holds
/// recordings that have nothing to do with each other, so each stays a video.
pub fn is_film(folder: &Path) -> io::Result<bool> {
    let Some(index) = inside(folder, "index.bdmv")? else {
        return Ok(false);
    };
    let mut start = Vec::new();
    File::open(index)?.take(8).read_to_end(&mut start)?;
    Ok(start.starts_with(b"INDX") && start != b"INDX0100")
}

pub fn parts(folder: &Path) -> io::Result<Vec<Part>> {
    let mut parts = Vec::new();
    for (name, extension) in [("playlist", ".mpls"), ("stream", ".m2ts")] {
        if let Some(folder) = inside(folder, name)? {
            parts.extend(files(&folder, |name| {
                !name.starts_with("._") && name.to_ascii_lowercase().ends_with(extension)
            })?);
        }
    }
    Ok(parts)
}

#[derive(Default)]
struct Playlist {
    seconds: f64,
    picture: Option<(u32, u32)>,
    tracks: Tracks,
    /// The first file that it plays, and where in it each audio track is.
    clip: String,
    streams: Vec<u16>,
}

pub fn read(parts: &[Part]) -> Option<Feature> {
    let clips: HashSet<&str> = parts
        .iter()
        .filter_map(|part| part.name.strip_suffix(".m2ts"))
        .collect();
    let mut longest: Option<Playlist> = None;
    for part in parts.iter().filter(|part| part.name.ends_with(".mpls")) {
        let Some(playlist) = description(&part.path).and_then(|data| describe(&data, &clips))
        else {
            continue;
        };
        // Often there are several of the same length, of which the first is the usual one.
        if longest
            .as_ref()
            .is_none_or(|before| playlist.seconds > before.seconds + 1.0)
        {
            longest = Some(playlist);
        }
    }
    let mut film = longest?;
    let clip = format!("{}.m2ts", film.clip);
    let beginning = parts
        .iter()
        .find(|part| part.name == clip)
        .and_then(|part| {
            let mut data = Vec::new();
            let file = File::open(&part.path).ok()?;
            file.take(mpeg_ts::SEARCHED).read_to_end(&mut data).ok()?;
            Some(data)
        })
        .unwrap_or_default();
    mpeg_ts::find_atmos(&beginning, &film.streams, &mut film.tracks.audio);
    Some(Feature {
        info: MediaInfo {
            duration_seconds: Some(film.seconds),
            width: film.picture.map(|(width, _)| width),
            height: film.picture.map(|(_, height)| height),
        },
        tracks: Some(film.tracks),
    })
}

/// Nothing for a playlist that is damaged or cannot be the film.
fn describe(data: &[u8], clips: &HashSet<&str>) -> Option<Playlist> {
    if !data.starts_with(b"MPLS") {
        return None;
    }
    let list = be32(data, 8)?;
    let mut at = list.checked_add(10)?;
    let mut film = Playlist::default();
    let mut played = HashSet::new();
    for index in 0..be16(data, list + 6)? {
        let length = be16(data, at)?;
        let item = data.get(at + 2..at + 2 + length)?;
        at += 2 + length;
        let clip = String::from_utf8_lossy(item.get(..5)?).to_lowercase();
        // A menu repeats itself, and some discs hide the film among playlists
        // that play the same files again and again, or files that are not there.
        if !clips.contains(clip.as_str()) || !played.insert(clip.clone()) {
            return None;
        }
        let (from, to) = (be32(item, 12)?, be32(item, 16)?);
        film.seconds += to.saturating_sub(from) as f64 / CLOCK;
        if index == 0 {
            let several_angles = item[10] & 0x10 != 0;
            let angles = if several_angles {
                2 + usize::from(*item.get(32)?).saturating_sub(1) * 10
            } else {
                0
            };
            film = Playlist {
                seconds: film.seconds,
                clip,
                ..tracks(item.get(32 + angles..)?).unwrap_or_default()
            };
        }
    }
    (film.seconds > 0.0).then_some(film)
}

/// The streams that a film offers: the picture's size, the tracks, and where each audio track is.
fn tracks(table: &[u8]) -> Option<Playlist> {
    let count = |index: usize| table.get(4 + index).copied().map(usize::from);
    let (video, audio, subtitles) = (count(0)?, count(1)?, count(2)?);
    let mut at = 16;
    let mut picture = None;
    let mut found = Tracks::default();
    // What Dolby Vision adds to the picture is a stream of its own, listed after all others.
    if count(7)? > 0 {
        found.hdr = Some(Hdr::DolbyVision);
    }
    let mut streams = Vec::new();
    for index in 0..video + audio + subtitles {
        // Two blocks for each: where the stream is, and what it is.
        let place = table.get(at + 1..)?;
        at += 1 + usize::from(*table.get(at)?);
        let length = usize::from(*table.get(at)?);
        let about = table.get(at + 1..at + 1 + length)?;
        at += 1 + length;
        let (&kind, rest) = about.split_first()?;
        if index < video {
            picture = picture.or(rest.first().and_then(|format| size(format >> 4)));
            // Only HEVC says it, and then in the next byte.
            let range = rest.get(1).filter(|_| kind == 0x24).map(|byte| byte >> 4);
            found.hdr = found.hdr.max(match range {
                Some(1) => Some(Hdr::Hdr),
                Some(2) => Some(Hdr::DolbyVision),
                _ => None,
            });
        } else if index < video + audio {
            streams.push(u16::from_be_bytes([*place.get(1)?, *place.get(2)?]));
            found.audio.push(Audio {
                language: rest.get(1..4).and_then(language),
                codec: codec(kind).map(Into::into),
                // "More than two" does not tell how many.
                channels: rest.first().and_then(|format| match format >> 4 {
                    1 => Some(1),
                    3 => Some(2),
                    _ => None,
                }),
                ..Audio::default()
            });
        } else {
            let (format, from) = if kind == 0x92 {
                ("Text", 1)
            } else {
                ("PGS", 0)
            };
            found.subtitles.push(Subtitles {
                language: rest.get(from..from + 3).and_then(language),
                format: Some(format.into()),
                ..Subtitles::default()
            });
        }
    }
    Some(Playlist {
        picture,
        tracks: found,
        streams,
        ..Playlist::default()
    })
}

fn size(format: u8) -> Option<(u32, u32)> {
    Some(match format {
        1 | 3 => (720, 480),
        2 | 7 => (720, 576),
        4 | 6 => (1920, 1080),
        5 => (1280, 720),
        8 => (3840, 2160),
        _ => return None,
    })
}

fn codec(kind: u8) -> Option<&'static str> {
    Some(match kind {
        0x03 | 0x04 => "MP2",
        0x80 => "PCM",
        0x81 => "AC-3",
        0x82 => "DTS",
        0x83 => "TrueHD",
        0x84 | 0xA1 => "E-AC-3",
        0x85 | 0x86 | 0xA2 => "DTS-HD",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tracks::mpeg_ts::samples;
    use std::fs;

    fn block(content: &[u8]) -> Vec<u8> {
        [&[content.len() as u8], content].concat()
    }

    /// The streams of a film in the order of the format: video, audio, subtitles.
    fn streams(kinds: [&[&[u8]]; 3]) -> Vec<u8> {
        let mut table = vec![0, 0];
        table.extend(kinds.map(|streams| streams.len() as u8));
        table.extend([0; 9]);
        for (about, stream) in kinds.into_iter().flatten().zip(0x10FF_u16..) {
            let [high, low] = stream.to_be_bytes();
            table.extend(block(&[1, high, low, 0, 0, 0, 0, 0, 0]));
            table.extend(block(about));
        }
        [&(table.len() as u16).to_be_bytes()[..], &table].concat()
    }

    /// Each item is a file and how many seconds of it are played.
    fn playlist(items: &[(&str, u32)], angles: u8, streams: &[u8]) -> Vec<u8> {
        let mut list = vec![0, 0];
        list.extend((items.len() as u16).to_be_bytes());
        list.extend([0, 0]);
        for (clip, seconds) in items {
            let mut item = format!("{clip}M2TS").into_bytes();
            item.extend([0, if angles > 1 { 0x11 } else { 1 }, 0]);
            item.extend(90_000_u32.to_be_bytes());
            item.extend((90_000 + seconds * 45_000).to_be_bytes());
            item.extend([0; 12]);
            if angles > 1 {
                item.extend([angles, 0]);
                item.extend(b"00009M2TS\0".repeat(usize::from(angles) - 1));
            }
            item.extend(streams);
            list.extend((item.len() as u16).to_be_bytes());
            list.extend(item);
        }
        let mut data = b"MPLS0200".to_vec();
        let marks = 40 + 4 + list.len() as u32;
        data.extend(40_u32.to_be_bytes());
        data.extend(marks.to_be_bytes());
        data.resize(40, 0);
        data.extend((list.len() as u32).to_be_bytes());
        data.extend(list);
        data.extend([0, 0, 0, 2, 0, 0]);
        data
    }

    fn film_streams() -> Vec<u8> {
        streams([
            &[&[0x1B, 0x61, 0, 0, 0]],
            &[
                &[0x83, 0x61, b'e', b'n', b'g'],
                &[0x81, 0x31, b'h', b'e', b'b'],
            ],
            &[&[0x90, b'h', b'e', b'b', 0], &[0x92, 1, b'e', b'n', b'g']],
        ])
    }

    /// A disc with these playlists, and files numbered from 0.
    fn disc(folder: &Path, playlists: &[Vec<u8>], files: usize) -> Option<Feature> {
        for name in ["PLAYLIST", "STREAM"] {
            fs::create_dir_all(folder.join(name)).unwrap();
        }
        fs::write(folder.join("index.bdmv"), b"INDX0200").unwrap();
        for (index, data) in playlists.iter().enumerate() {
            fs::write(folder.join(format!("PLAYLIST/{index:05}.mpls")), data).unwrap();
        }
        for index in 0..files {
            fs::write(
                folder.join(format!("STREAM/{index:05}.m2ts")),
                samples::disc(),
            )
            .unwrap();
        }
        assert!(is_film(folder).unwrap());
        read(&parts(folder).unwrap())
    }

    #[test]
    fn the_longest_playlist_is_the_film() {
        let root = tempfile::tempdir().unwrap();
        let none = streams([&[], &[], &[]]);
        let playlists = [
            playlist(&[("00000", 30)], 1, &none),
            playlist(&[("00001", 3600), ("00002", 1800)], 2, &film_streams()),
            // The same film without its tracks, a menu that repeats itself, and
            // a film that is not there.
            playlist(&[("00001", 3600), ("00002", 1800)], 1, &none),
            playlist(&[("00003", 5000), ("00003", 5000)], 1, &none),
            playlist(&[("00077", 9999)], 1, &none),
            b"MPLS".to_vec(),
        ];
        let film = disc(root.path(), &playlists, 4).unwrap();
        let info = film.info;
        assert_eq!(info.duration_seconds, Some(5400.0));
        assert_eq!((info.width, info.height), (Some(1920), Some(1080)));
        let tracks = film.tracks.unwrap();
        let audio: Vec<_> = tracks
            .audio
            .iter()
            .map(|track| {
                (
                    track.language.as_deref(),
                    track.codec.as_deref(),
                    track.channels,
                    track.atmos,
                )
            })
            .collect();
        assert_eq!(
            audio,
            [
                (Some("eng"), Some("TrueHD"), None, true),
                (Some("heb"), Some("AC-3"), Some(2), false),
            ]
        );
        let subtitles: Vec<_> = tracks
            .subtitles
            .iter()
            .map(|track| (track.language.as_deref(), track.format.as_deref()))
            .collect();
        assert_eq!(
            subtitles,
            [(Some("heb"), Some("PGS")), (Some("eng"), Some("Text"))]
        );
    }

    #[test]
    fn a_4k_disc_says_whether_it_is_hdr() {
        let hdr = |about: &[u8], additions: u8| {
            let mut table = streams([&[about], &[], &[]]);
            table[4 + 7] = additions;
            tracks(&table).unwrap().tracks.hdr
        };
        assert_eq!(hdr(&[0x24, 0x81, 0x12, 0, 0], 0), Some(Hdr::Hdr));
        assert_eq!(hdr(&[0x24, 0x81, 0x22, 0, 0], 0), Some(Hdr::DolbyVision));
        assert_eq!(hdr(&[0x24, 0x81, 0x12, 0, 0], 1), Some(Hdr::DolbyVision));
        assert_eq!(hdr(&[0x24, 0x81, 0x01, 0, 0], 0), None);
        assert_eq!(hdr(&[0x1B, 0x61, 0x12, 0, 0], 0), None);
    }

    #[test]
    fn recordings_of_a_camera_are_not_a_film() {
        let root = tempfile::tempdir().unwrap();
        assert!(!is_film(root.path()).unwrap());
        for (start, expected) in [("INDX0100", false), ("INDX0300", true), ("other", false)] {
            fs::write(root.path().join("INDEX.BDMV"), start).unwrap();
            assert_eq!(is_film(root.path()).unwrap(), expected, "{start}");
        }
    }

    #[test]
    fn damaged_playlists_never_crash() {
        let whole = playlist(&[("00000", 30), ("00001", 60)], 3, &film_streams());
        let clips = HashSet::from(["00000", "00001"]);
        assert!(describe(&whole, &clips).is_some());
        for index in 0..whole.len() {
            for value in [0x00, 0x7F, 0xFF] {
                let mut damaged = whole.clone();
                damaged[index] = value;
                describe(&damaged, &clips);
            }
            describe(&whole[..index], &clips);
        }
    }
}
