//! Reads running time, picture size and tracks from the start of an MKV or WebM file.
//! Not every Windows can do this itself. The format is described in RFC 9559.

use crate::{
    media::MediaInfo,
    tracks::{text, Audio, Subtitles, Tracks},
};
use std::io::{self, Read, Seek, SeekFrom};

const EBML: u32 = 0x1A45_DFA3;
const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const INFO: u32 = 0x1549_A966;
const TIMESTAMP_SCALE: u32 = 0x2A_D7B1;
const DURATION: u32 = 0x4489;
const TRACKS: u32 = 0x1654_AE6B;
const TRACK: u32 = 0xAE;
const VIDEO: u32 = 0xE0;
const WIDTH: u32 = 0xB0;
const HEIGHT: u32 = 0xBA;
const KIND: u32 = 0x83;
const CODEC: u32 = 0x86;
const NAME: u32 = 0x536E;
const LANGUAGE: u32 = 0x22_B59C;
const LANGUAGE_TAG: u32 = 0x22_B59D;
const FORCED: u32 = 0x55AA;
const HEARING_IMPAIRED: u32 = 0x55AB;
const AUDIO: u32 = 0xE1;
const CHANNELS: u32 = 0x9F;

/// Real ones are a few KB. The limit keeps a damaged file from using up memory.
const LARGEST_PART: u64 = 16 << 20;

/// A number whose length is given by the zero bits it begins with.
fn number(input: &mut impl Read, keep_marker: bool) -> io::Result<(u64, usize)> {
    let mut first = [0];
    input.read_exact(&mut first)?;
    let length = first[0].leading_zeros() as usize + 1;
    if length > 8 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let marker = 0x80 >> (length - 1);
    let mut value = u64::from(if keep_marker {
        first[0]
    } else {
        first[0] & !marker
    });
    let mut rest = [0; 7];
    input.read_exact(&mut rest[..length - 1])?;
    for byte in &rest[..length - 1] {
        value = value << 8 | u64::from(*byte);
    }
    Ok((value, length))
}

/// The ID and size of the next element. A size of `None` means "until the end".
fn header(input: &mut impl Read) -> io::Result<(u32, Option<u64>)> {
    let (id, _) = number(input, true)?;
    let (size, length) = number(input, false)?;
    let unknown = (1 << (7 * length)) - 1;
    let id = u32::try_from(id).map_err(|_| io::Error::from(io::ErrorKind::InvalidData))?;
    Ok((id, (size != unknown).then_some(size)))
}

/// The complete elements inside `data`, up to the first damaged one.
fn children(mut data: &[u8]) -> impl Iterator<Item = (u32, &[u8])> {
    std::iter::from_fn(move || {
        let (id, size) = header(&mut data).ok()?;
        let size = usize::try_from(size?).ok()?;
        let (content, rest) = data.split_at_checked(size)?;
        data = rest;
        Some((id, content))
    })
}

fn unsigned(data: &[u8]) -> u64 {
    data.iter()
        .take(8)
        .fold(0, |value, byte| value << 8 | u64::from(*byte))
}

fn float(data: &[u8]) -> Option<f64> {
    match data.len() {
        4 => Some(f32::from_be_bytes(data.try_into().ok()?).into()),
        8 => Some(f64::from_be_bytes(data.try_into().ok()?)),
        _ => None,
    }
}

fn running_time(info: &[u8]) -> Option<f64> {
    let find = |wanted| children(info).find(|(id, _)| *id == wanted).map(|(_, d)| d);
    let scale = find(TIMESTAMP_SCALE).map_or(1_000_000, unsigned) as f64;
    let seconds = float(find(DURATION)?)? * scale / 1e9;
    (seconds.is_finite() && seconds > 0.0).then_some(seconds)
}

fn picture_size(tracks: &[u8]) -> Option<(u32, u32)> {
    let video = children(tracks)
        .filter(|(id, _)| *id == TRACK)
        .find_map(|(_, track)| children(track).find(|(id, _)| *id == VIDEO))?
        .1;
    let find = |wanted| {
        let (_, data) = children(video).find(|(id, _)| *id == wanted)?;
        u32::try_from(unsigned(data)).ok().filter(|&size| size > 0)
    };
    Some((find(WIDTH)?, find(HEIGHT)?))
}

fn list_tracks(data: &[u8]) -> Tracks {
    let mut tracks = Tracks::default();
    for (_, track) in children(data).filter(|(id, _)| *id == TRACK) {
        let find = |wanted| {
            children(track)
                .find(|(id, _)| *id == wanted)
                .map(|(_, d)| d)
        };
        let is_set = |wanted| find(wanted).is_some_and(|data| unsigned(data) == 1);
        // The format says that a missing language means English.
        let language = find(LANGUAGE_TAG)
            .or(find(LANGUAGE))
            .map_or(Some("eng".into()), text);
        let title = find(NAME).and_then(text);
        let codec = find(CODEC).and_then(text).unwrap_or_default();
        match find(KIND).map(unsigned) {
            Some(2) => tracks.audio.push(Audio {
                language,
                codec: audio_codec(&codec).map(Into::into),
                channels: find(AUDIO).and_then(|audio| {
                    let (_, data) = children(audio).find(|(id, _)| *id == CHANNELS)?;
                    u32::try_from(unsigned(data))
                        .ok()
                        .filter(|count| (1..=64).contains(count))
                }),
                title,
            }),
            Some(17) => tracks.subtitles.push(Subtitles {
                language,
                format: subtitle_format(&codec).map(Into::into),
                title,
                forced: is_set(FORCED),
                hearing_impaired: is_set(HEARING_IMPAIRED),
            }),
            _ => {}
        }
    }
    tracks
}

fn audio_codec(id: &str) -> Option<&'static str> {
    Some(match id {
        "A_AC3" | "A_AC3/BSID9" | "A_AC3/BSID10" => "AC-3",
        "A_EAC3" => "E-AC-3",
        "A_TRUEHD" | "A_MLP" => "TrueHD",
        "A_DTS" | "A_DTS/EXPRESS" => "DTS",
        "A_DTS/LOSSLESS" => "DTS-HD",
        "A_MPEG/L3" => "MP3",
        "A_MPEG/L2" | "A_MPEG/L1" => "MP2",
        "A_FLAC" => "FLAC",
        "A_OPUS" => "Opus",
        "A_VORBIS" => "Vorbis",
        "A_ALAC" => "ALAC",
        _ if id.starts_with("A_AAC") => "AAC",
        _ if id.starts_with("A_PCM") => "PCM",
        _ => return None,
    })
}

fn subtitle_format(id: &str) -> Option<&'static str> {
    Some(match id {
        "S_TEXT/UTF8" | "S_TEXT/ASCII" => "SRT",
        "S_TEXT/ASS" | "S_ASS" | "S_TEXT/SSA" | "S_SSA" => "ASS",
        "S_TEXT/WEBVTT" => "WebVTT",
        "S_HDMV/PGS" => "PGS",
        "S_HDMV/TEXTST" => "Text",
        "S_VOBSUB" => "VobSub",
        "S_DVBSUB" => "DVB",
        _ => return None,
    })
}

/// `None` when this is another format, or its list of tracks cannot be reached.
pub fn tracks(input: &mut (impl Read + Seek)) -> Option<Tracks> {
    let mut tracks = None;
    let _ = read_parts(input, |id, data| {
        if id == TRACKS {
            tracks = Some(list_tracks(data));
        }
    });
    tracks
}

/// Empty when this is another format. A damaged file gives what can be read.
pub fn read(input: &mut (impl Read + Seek)) -> MediaInfo {
    let mut info = MediaInfo::default();
    // An error only means that nothing more can be read.
    let _ = read_parts(input, |id, data| {
        if id == INFO {
            info.duration_seconds = running_time(data);
        } else if let Some((width, height)) = picture_size(data) {
            info.width = Some(width);
            info.height = Some(height);
        }
    });
    info
}

/// Hands over the general information and the list of tracks.
fn read_parts(input: &mut (impl Read + Seek), mut found: impl FnMut(u32, &[u8])) -> io::Result<()> {
    let (EBML, Some(size)) = header(input)? else {
        return Ok(());
    };
    skip(input, size)?;
    let (SEGMENT, _) = header(input)? else {
        return Ok(());
    };
    let mut parts_left = 2;
    while parts_left > 0 {
        let (id, size) = header(input)?;
        // The video itself begins here.
        let (Some(size), true) = (size, id != CLUSTER) else {
            break;
        };
        if (id != INFO && id != TRACKS) || size > LARGEST_PART {
            skip(input, size)?;
            continue;
        }
        let mut data = Vec::new();
        input.by_ref().take(size).read_to_end(&mut data)?;
        found(id, &data);
        parts_left -= 1;
    }
    Ok(())
}

fn skip(input: &mut impl Seek, size: u64) -> io::Result<()> {
    let size = i64::try_from(size).map_err(|_| io::Error::from(io::ErrorKind::InvalidData))?;
    input.seek(SeekFrom::Current(size)).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const SAMPLE: &[u8] = include_bytes!("../fixtures/two-seconds.mkv");

    #[test]
    fn reads_running_time_and_picture_size() {
        let info = read(&mut Cursor::new(SAMPLE));
        assert_eq!((info.width, info.height), (Some(320), Some(240)));
        let seconds = info.duration_seconds.unwrap();
        assert!((1.9..2.3).contains(&seconds), "{seconds}");
    }

    #[test]
    fn other_formats_give_nothing() {
        let mp4 = include_bytes!("../fixtures/two-seconds.mp4");
        assert_eq!(read(&mut Cursor::new(mp4)), MediaInfo::default());
        assert_eq!(read(&mut Cursor::new([])), MediaInfo::default());
    }

    #[test]
    fn damaged_files_never_crash() {
        for end in 0..SAMPLE.len() {
            read(&mut Cursor::new(&SAMPLE[..end]));
        }
        for index in 0..SAMPLE.len() {
            for value in [0x00, 0x01, 0x7F, 0xFF] {
                let mut damaged = SAMPLE.to_vec();
                damaged[index] = value;
                read(&mut Cursor::new(damaged));
            }
        }
    }

    #[test]
    fn numbers_have_different_lengths() {
        let size = |bytes: &[u8]| {
            let mut data = vec![0xAE];
            data.extend_from_slice(bytes);
            header(&mut data.as_slice()).unwrap().1
        };
        assert_eq!(size(&[0x85]), Some(5));
        assert_eq!(size(&[0x40, 0x05]), Some(5));
        assert_eq!(size(&[0x01, 0, 0, 0, 0, 0, 1, 2]), Some(258));
        assert_eq!(size(&[0xFF]), None);
        assert_eq!(size(&[0x01, 255, 255, 255, 255, 255, 255, 255]), None);
    }
}
