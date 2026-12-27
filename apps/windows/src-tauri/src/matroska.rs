//! Reads running time, picture size and tracks from the start of an MKV or WebM file.
//! Not every Windows can do this itself. The format is described in RFC 9559.

use crate::{
    media::MediaInfo,
    tracks::{
        dolby::{is_atmos, may_be_atmos},
        picture, text, Audio, Hdr, Subtitles, Tracks,
    },
};
use std::io::{self, Read, Seek};

const EBML: u32 = 0x1A45_DFA3;
const SEGMENT: u32 = 0x1853_8067;
const CLUSTER: u32 = 0x1F43_B675;
const BLOCK_GROUP: u32 = 0xA0;
const BLOCK: u32 = 0xA1;
const SIMPLE_BLOCK: u32 = 0xA3;
const INFO: u32 = 0x1549_A966;
const TIMESTAMP_SCALE: u32 = 0x2A_D7B1;
const DURATION: u32 = 0x4489;
const TRACKS: u32 = 0x1654_AE6B;
const TRACK: u32 = 0xAE;
const TRACK_NUMBER: u32 = 0xD7;
const VIDEO: u32 = 0xE0;
const WIDTH: u32 = 0xB0;
const HEIGHT: u32 = 0xBA;
const COLOR: u32 = 0x55B0;
const TRANSFER: u32 = 0x55BA;
/// What is added to each picture, such as the details of Dolby Vision.
const ADDITION: u32 = 0x41E4;
const ADDITION_KIND: u32 = 0x41E7;
const KIND: u32 = 0x83;
const CODEC: u32 = 0x86;
const CODEC_DETAILS: u32 = 0x63A2;
const NAME: u32 = 0x536E;
const LANGUAGE: u32 = 0x22_B59C;
const LANGUAGE_TAG: u32 = 0x22_B59D;
const FORCED: u32 = 0x55AA;
const HEARING_IMPAIRED: u32 = 0x55AB;
const AUDIO: u32 = 0xE1;
const CHANNELS: u32 = 0x9F;

/// Real ones are a few KB. The limit keeps a damaged file from using up memory.
const LARGEST_PART: u64 = 16 << 20;

/// How far to look for the first sound of each track; it is normally right at the beginning.
const MOST_ELEMENTS: usize = 3_000;
/// More than any audio block needs.
const LARGEST_SOUND: u64 = 64 << 10;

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

/// The tracks, and the number that the file gives to each audio track.
fn list_tracks(data: &[u8]) -> (Tracks, Vec<u64>) {
    let mut tracks = Tracks::default();
    let mut numbers = Vec::new();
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
            Some(1) => tracks.hdr = tracks.hdr.max(hdr(track, &codec)),
            Some(2) => {
                numbers.push(find(TRACK_NUMBER).map_or(0, unsigned));
                tracks.audio.push(Audio {
                    language,
                    codec: audio_codec(&codec).map(Into::into),
                    channels: find(AUDIO).and_then(|audio| {
                        let (_, data) = children(audio).find(|(id, _)| *id == CHANNELS)?;
                        u32::try_from(unsigned(data))
                            .ok()
                            .filter(|count| (1..=64).contains(count))
                    }),
                    title,
                    atmos: false,
                });
            }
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
    (tracks, numbers)
}

fn hdr(track: &[u8], codec: &str) -> Option<Hdr> {
    let find = |inside, wanted| {
        children(inside)
            .find(|(id, _)| *id == wanted)
            .map(|(_, data)| data)
    };
    let is_dolby_vision = children(track)
        .filter(|(id, _)| *id == ADDITION)
        .filter_map(|(_, addition)| find(addition, ADDITION_KIND))
        .any(|kind| picture::is_dolby_vision(&(unsigned(kind) as u32).to_be_bytes()));
    if is_dolby_vision {
        return Some(Hdr::DolbyVision);
    }
    find(track, VIDEO)
        .and_then(|video| find(find(video, COLOR)?, TRANSFER))
        .and_then(|number| picture::from_transfer(unsigned(number)))
        .or_else(|| {
            let details = find(track, CODEC_DETAILS).filter(|_| codec == "V_MPEGH/ISO/HEVC")?;
            picture::from_configuration(details)
        })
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
    let mut found = None;
    let _ = read_parts(input, |id, data| {
        if id == TRACKS {
            found = Some(list_tracks(data));
        }
    });
    let (mut tracks, numbers) = found?;
    // An error only means that it is not known.
    let _ = find_atmos(input, &numbers, &mut tracks.audio);
    Some(tracks)
}

/// Looks into the first sound of each track that may be Atmos.
fn find_atmos(
    input: &mut (impl Read + Seek),
    numbers: &[u64],
    audio: &mut [Audio],
) -> io::Result<()> {
    let mut wanted: Vec<(u64, &str, &mut bool)> = audio
        .iter_mut()
        .zip(numbers)
        .filter_map(|(track, &number)| {
            let codec = track.codec.as_deref().filter(|name| may_be_atmos(name))?;
            Some((number, codec, &mut track.atmos))
        })
        .collect();
    for _ in 0..MOST_ELEMENTS {
        if wanted.is_empty() {
            break;
        }
        let (id, size) = header(input)?;
        // What is inside these comes next, as if it were beside them.
        if id == CLUSTER || id == BLOCK_GROUP {
            continue;
        }
        let size = size.ok_or(io::ErrorKind::InvalidData)?;
        if id != BLOCK && id != SIMPLE_BLOCK {
            skip(input, size)?;
            continue;
        }
        let (track, length) = number(input, false)?;
        let left = size
            .checked_sub(length as u64)
            .ok_or(io::ErrorKind::InvalidData)?;
        let Some(index) = wanted.iter().position(|(number, ..)| *number == track) else {
            skip(input, left)?;
            continue;
        };
        let mut sound = Vec::new();
        let read = left.min(LARGEST_SOUND);
        input.by_ref().take(read).read_to_end(&mut sound)?;
        skip(input, left - read)?;
        if let Some(answer) = is_atmos(wanted[index].1, &sound) {
            *wanted.swap_remove(index).2 = answer;
        }
    }
    Ok(())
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
    // Unlike `seek`, this keeps what is read ahead already.
    input.seek_relative(size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tracks::dolby::samples;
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

    fn element(id: &[u8], content: &[u8]) -> Vec<u8> {
        let size = (content.len() as u32 | 0x1000_0000).to_be_bytes();
        [id, &size, content].concat()
    }

    #[test]
    fn dolby_vision_is_an_addition_to_the_video() {
        let hdr = |addition: &[u8]| {
            let color = element(&[0x55, 0xB0], &element(&[0x55, 0xBA], &[16]));
            let track = [
                element(&[0x83], &[1]),
                element(&[0xE0], &color),
                element(&[0x41, 0xE4], &element(&[0x41, 0xE7], addition)),
            ];
            list_tracks(&element(&[0xAE], &track.concat())).0.hdr
        };
        assert_eq!(hdr(b"dvvC"), Some(Hdr::DolbyVision));
        assert_eq!(hdr(b"dvcC"), Some(Hdr::DolbyVision));
        assert_eq!(hdr(&[4]), Some(Hdr::Hdr)); // HDR10+
    }

    #[test]
    fn atmos_is_found_in_the_first_sound_of_each_track() {
        let track = |number: u8, codec: &str| {
            let content = [
                element(&[0xD7], &[number]),
                element(&[0x83], &[2]),
                element(&[0x86], codec.as_bytes()),
            ];
            element(&[0xAE], &content.concat())
        };
        let block = |number: u8, content: &[u8]| {
            let content = [&[0x80 | number, 0, 0, 0], content].concat();
            element(&[0xA3], &content)
        };
        let codecs = ["A_EAC3", "A_TRUEHD", "A_EAC3", "A_AC3", "A_EAC3"];
        let tracks: Vec<u8> = (2..)
            .zip(codecs)
            .flat_map(|(number, codec)| track(number, codec))
            .collect();
        let first = [
            element(&[0xE7], &[0]),
            block(1, &samples::plus(true)),
            block(2, &samples::plus(true)),
            // Not every block of TrueHD has a header.
            block(3, &[7; 90]),
            block(5, &samples::plus(true)),
        ];
        let second = [
            block(3, &samples::truehd(true)),
            element(
                &[0xA0],
                &element(
                    &[0xA1],
                    &[&[0x84, 0, 0, 0][..], &samples::plus(false)].concat(),
                ),
            ),
        ];
        let segment = [
            element(&[0x16, 0x54, 0xAE, 0x6B], &tracks),
            element(&[0x1F, 0x43, 0xB6, 0x75], &first.concat()),
            element(&[0x1F, 0x43, 0xB6, 0x75], &second.concat()),
        ];
        let file = [
            element(&[0x1A, 0x45, 0xDF, 0xA3], &[]),
            element(&[0x18, 0x53, 0x80, 0x67], &segment.concat()),
        ]
        .concat();
        let atmos = |data: &[u8]| {
            let found = super::tracks(&mut Cursor::new(data)).unwrap();
            found
                .audio
                .iter()
                .map(|track| track.atmos)
                .collect::<Vec<_>>()
        };
        assert_eq!(atmos(&file), [true, true, false, false, false]);
        for end in file.len() - segment[1].len() - segment[2].len()..file.len() {
            atmos(&file[..end]);
        }
    }
}
