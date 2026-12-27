//! DVD-Video. A disc has up to 99 title sets, each with a VTS_nn_0.IFO that
//! describes it and with its video in VTS_nn_1.VOB to VTS_nn_9.VOB. The format
//! was never published; this follows http://dvd.sourceforge.net/dvdinfo/.

use super::{be16, be32, description, language, Feature, Part};
use crate::{
    media::MediaInfo,
    tracks::{Audio, Subtitles, Tracks},
};
use std::collections::BTreeMap;

const SECTOR: usize = 2048;
/// Where the parts of VTS_nn_0.IFO are.
const PROGRAM_TABLE: usize = 0xCC;
const VIDEO: usize = 0x200;
const AUDIO: usize = 0x202;
const SUBTITLES: usize = 0x254;

/// "video_ts", or "vts_01_1".
pub fn is_standard(stem: &str) -> bool {
    stem == "video_ts" || title_set(stem).is_some()
}

/// The title set and the number of the file in it. Number 0 holds menus.
fn title_set(stem: &str) -> Option<(u8, u8)> {
    let (set, number) = stem.strip_prefix("vts_")?.split_once('_')?;
    let digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    if set.len() != 2 || number.len() != 1 || !digits(set) || !digits(number) {
        return None;
    }
    Some((set.parse().ok()?, number.parse().ok()?))
}

/// The title set with the most video, and the files with its video.
fn main_title_set(parts: &[Part]) -> Option<(u8, Vec<&Part>)> {
    let mut sets: BTreeMap<u8, Vec<&Part>> = BTreeMap::new();
    for part in parts {
        match part.name.strip_suffix(".vob").and_then(title_set) {
            Some((set, 1..)) => sets.entry(set).or_default().push(part),
            _ => continue,
        }
    }
    sets.into_iter()
        .max_by_key(|(_, files)| files.iter().map(|part| part.size).sum::<u64>())
}

/// Not the first file, which often begins with a logo or a warning.
pub fn sample(parts: &[Part]) -> Option<&Part> {
    let (_, files) = main_title_set(parts)?;
    files.get(files.len() / 2).copied()
}

pub fn read(parts: &[Part]) -> Option<Feature> {
    let (set, _) = main_title_set(parts)?;
    // The second one is a copy of the first, for when that is damaged.
    ["ifo", "bup"].iter().find_map(|extension| {
        let name = format!("vts_{set:02}_0.{extension}");
        let part = parts.iter().find(|part| part.name == name)?;
        describe(&description(&part.path)?)
    })
}

/// Two decimal digits in one byte.
fn decimal(byte: u8) -> Option<u32> {
    let (tens, ones) = (byte >> 4, byte & 15);
    (tens < 10 && ones < 10).then(|| u32::from(tens * 10 + ones))
}

/// The longest program of the title set: its length in seconds, and where it begins.
fn longest_program(data: &[u8]) -> Option<(u32, usize)> {
    let table = be32(data, PROGRAM_TABLE)?.checked_mul(SECTOR)?;
    let mut longest: Option<(u32, usize)> = None;
    for index in 0..be16(data, table)? {
        let Some(offset) = be32(data, table + 8 + index * 8 + 4) else {
            break;
        };
        let start = table + offset;
        let Some(&[hours, minutes, seconds]) = data
            .get(start + 4..start + 7)
            .and_then(|time| time.first_chunk::<3>())
        else {
            continue;
        };
        let (Some(hours), Some(minutes), Some(seconds)) =
            (decimal(hours), decimal(minutes), decimal(seconds))
        else {
            continue;
        };
        let length = hours * 3600 + minutes * 60 + seconds;
        if longest.is_none_or(|(before, _)| length > before) {
            longest = Some((length, start));
        }
    }
    longest.filter(|(length, _)| *length > 0)
}

fn describe(data: &[u8]) -> Option<Feature> {
    if !data.starts_with(b"DVDVIDEO-VTS") {
        return None;
    }
    let program = longest_program(data);
    let format = data.get(VIDEO..VIDEO + 2)?;
    let lines = if format[0] >> 4 & 3 == 1 { 576 } else { 480 };
    let (width, height) = match format[1] >> 2 & 3 {
        0 => (720, lines),
        1 => (704, lines),
        2 => (352, lines),
        _ => (352, lines / 2),
    };

    // A title set can list tracks that its main film does not have. The film
    // marks its own with the highest bit.
    let marked = |at: usize| data.get(at).is_some_and(|byte| byte & 0x80 != 0);
    let film = program
        .map(|(_, start)| start)
        .filter(|start| (0..8).any(|index| marked(start + 0x0C + index * 2)));
    let in_film = |offset: usize| film.is_none_or(|start| marked(start + offset));

    let audio = (0..be16(data, AUDIO)?.min(8))
        .filter(|index| in_film(0x0C + index * 2))
        .filter_map(|index| audio(data.get(AUDIO + 2 + index * 8..)?.first_chunk()?))
        .collect();
    let subtitles = (0..be16(data, SUBTITLES)?.min(32))
        .filter(|index| in_film(0x1C + index * 4))
        .filter_map(|index| {
            Some(subtitles(
                data.get(SUBTITLES + 2 + index * 6..)?.first_chunk()?,
            ))
        })
        .collect();
    Some(Feature {
        info: MediaInfo {
            duration_seconds: program.map(|(length, _)| length.into()),
            width: Some(width),
            height: Some(height),
        },
        tracks: Some(Tracks {
            audio,
            subtitles,
            hdr: None,
        }),
    })
}

fn audio(data: &[u8; 8]) -> Option<Audio> {
    let codec = match data[0] >> 5 {
        0 => "AC-3",
        2 | 3 => "MP2",
        4 => "PCM",
        6 => "DTS",
        _ => return None,
    };
    Some(Audio {
        language: (data[0] >> 2 & 3 == 1)
            .then(|| language(&data[2..4]))
            .flatten(),
        codec: Some(codec.into()),
        channels: Some(u32::from(data[1] & 7) + 1),
        title: matches!(data[5], 3 | 4).then(|| "Commentary".into()),
        atmos: false,
    })
}

fn subtitles(data: &[u8; 6]) -> Subtitles {
    Subtitles {
        language: (data[0] & 3 == 1).then(|| language(&data[2..4])).flatten(),
        format: Some("VobSub".into()),
        title: matches!(data[5], 13..=15).then(|| "Commentary".into()),
        forced: data[5] == 9,
        hearing_impaired: matches!(data[5], 5..=7),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_names_of_a_dvd_belong_to_it() {
        for stem in ["video_ts", "vts_01_0", "vts_99_9"] {
            assert!(is_standard(stem), "{stem}");
        }
        for stem in ["movie", "vts_1_1", "vts_01_10", "vts_01", "vts_é1_1", ""] {
            assert!(!is_standard(stem), "{stem}");
        }
    }

    #[test]
    fn damaged_files_never_crash() {
        let whole = include_bytes!("../../fixtures/dvd/VTS_02_0.IFO");
        assert!(describe(whole).is_some());
        for index in 0..whole.len().min(6000) {
            for value in [0x00, 0x7F, 0xFF] {
                let mut damaged = whole.to_vec();
                damaged[index] = value;
                describe(&damaged);
            }
            describe(&whole[..index]);
        }
    }
}
