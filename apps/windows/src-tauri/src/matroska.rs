//! Reads running time and picture size from the start of an MKV or WebM file.
//! Not every Windows can do this itself. The format is described in RFC 9559.

use crate::media::MediaInfo;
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

/// Empty when this is another format. A damaged file gives what can be read.
pub fn read(input: &mut (impl Read + Seek)) -> MediaInfo {
    let mut info = MediaInfo::default();
    // An error only means that nothing more can be read.
    let _ = read_into(input, &mut info);
    info
}

fn read_into(input: &mut (impl Read + Seek), info: &mut MediaInfo) -> io::Result<()> {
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
        if id == INFO {
            info.duration_seconds = running_time(&data);
        } else if let Some((width, height)) = picture_size(&data) {
            info.width = Some(width);
            info.height = Some(height);
        }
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
