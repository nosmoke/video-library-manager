//! TS, MTS and M2TS: recordings of television and cameras, and Blu-ray discs
//! (ISO/IEC 13818-1). A table near the beginning lists the tracks.

use super::{dolby, picture, text, Audio, Hdr, Subtitles, Tracks};
use std::io::{Read, Seek};

/// The tables are repeated several times a second.
pub const SEARCHED: u64 = 4 << 20;
const PACKET: usize = 188;
/// The kind of a stream with such video.
const HEVC: u8 = 0x24;

/// Where the packets begin and how far apart they are. Blu-ray adds 4 bytes to each.
fn layout(data: &[u8]) -> Option<(usize, usize)> {
    [(0, PACKET), (4, PACKET + 4)]
        .into_iter()
        .find(|(first, step)| (0..8).all(|n| data.get(first + n * step) == Some(&0x47)))
}

/// The content of a packet, without what belongs to the format. `None` if it is of another stream.
fn content(packet: &[u8], stream: u16) -> Option<&[u8]> {
    if packet[0] != 0x47 || u16::from_be_bytes([packet[1] & 0x1F, packet[2]]) != stream {
        return None;
    }
    let skip = match packet[3] >> 4 & 3 {
        1 => 4,
        3 => 5 + usize::from(packet[4]),
        _ => return None,
    };
    packet.get(skip..)
}

/// Looks into the audio itself for Atmos. `streams` tells where each track is.
pub fn find_atmos(data: &[u8], streams: &[u16], audio: &mut [Audio]) {
    let Some((first, step)) = layout(data) else {
        return;
    };
    for (track, &stream) in audio.iter_mut().zip(streams) {
        let Some(codec) = track
            .codec
            .as_deref()
            .filter(|name| dolby::may_be_atmos(name))
        else {
            continue;
        };
        let sound = collect(data, (first, step), stream);
        track.atmos = dolby::is_atmos(codec, &sound) == Some(true);
    }
}

/// All that a stream carries.
fn collect(data: &[u8], (first, step): (usize, usize), stream: u16) -> Vec<u8> {
    (first..data.len())
        .step_by(step)
        .filter_map(|start| data.get(start..start + PACKET))
        // The recording may begin in the middle of a frame.
        .skip_while(|packet| packet[1] & 0x40 == 0 || content(packet, stream).is_none())
        .filter_map(|packet| content(packet, stream))
        .flatten()
        .copied()
        .collect()
}

/// The first complete table that a stream carries.
fn table(data: &[u8], (first, step): (usize, usize), stream: u16) -> Option<Vec<u8>> {
    let mut table: Option<Vec<u8>> = None;
    for start in (first..data.len()).step_by(step) {
        let Some(packet) = data.get(start..start + PACKET) else {
            break;
        };
        let Some(mut content) = content(packet, stream) else {
            continue;
        };
        let begins = packet[1] & 0x40 != 0;
        if begins {
            let Some(&pointer) = content.first() else {
                continue;
            };
            content = content.get(1 + usize::from(pointer)..).unwrap_or_default();
            table = Some(Vec::new());
        }
        let Some(collected) = &mut table else {
            continue;
        };
        collected.extend_from_slice(content);
        if let [_, high, low, ..] = collected[..] {
            let end = 3 + usize::from(u16::from_be_bytes([high & 0x0F, low]));
            if collected.len() >= end {
                collected.truncate(end.saturating_sub(4)); // without the checksum
                return table;
            }
        }
    }
    None
}

fn descriptors(mut data: &[u8]) -> impl Iterator<Item = (u8, &[u8])> {
    std::iter::from_fn(move || {
        let (&[tag, size], rest) = data.split_first_chunk()?;
        let (content, next) = rest.split_at_checked(size.into())?;
        data = next;
        Some((tag, content))
    })
}

fn length(high: u8, low: u8) -> usize {
    u16::from_be_bytes([high & 0x0F, low]).into()
}

pub fn read(input: &mut (impl Read + Seek)) -> Option<Tracks> {
    let mut data = Vec::new();
    // Most of a large file's beginning is not needed, but one read is quick.
    input.take(SEARCHED).read_to_end(&mut data).ok()?;
    let layout = layout(&data)?;
    let programs = table(&data, layout, 0)?;
    // Program 0 is not a program but a table of networks.
    let program = programs
        .get(8..)?
        .as_chunks::<4>()
        .0
        .iter()
        .find(|entry| entry[..2] != [0, 0])?;
    let list = table(
        &data,
        layout,
        u16::from_be_bytes([program[2] & 0x1F, program[3]]),
    )?;
    let mut rest = list.get(12 + length(*list.get(10)?, *list.get(11)?)..)?;
    let mut tracks = Tracks::default();
    let mut streams = Vec::new();
    while let Some((&[kind, stream_high, stream_low, high, low], after)) = rest.split_first_chunk()
    {
        let Some((details, next)) = after.split_at_checked(length(high, low)) else {
            break;
        };
        let stream = u16::from_be_bytes([stream_high & 0x1F, stream_low]);
        read_track(kind, details, layout.0 == 4, &mut tracks);
        if tracks.audio.len() > streams.len() {
            streams.push(stream);
        }
        if descriptors(details).any(|(tag, _)| tag == 0xB0) {
            tracks.hdr = Some(Hdr::DolbyVision);
        } else if kind == HEVC && tracks.hdr.is_none() {
            tracks.hdr = picture::from_video(&collect(&data, layout, stream));
        }
        rest = next;
    }
    find_atmos(&data, &streams, &mut tracks.audio);
    Some(tracks)
}

fn read_track(kind: u8, details: &[u8], is_disc: bool, tracks: &mut Tracks) {
    let find = |wanted| descriptors(details).find(|(tag, _)| *tag == wanted);
    let language = find(0x0A).and_then(|(_, data)| text(data.get(..3)?));
    if let Some((_, services)) = find(0x59) {
        for service in services.as_chunks::<8>().0 {
            tracks.subtitles.push(Subtitles {
                language: text(&service[..3]),
                format: Some("DVB".into()),
                hearing_impaired: (0x20..=0x24).contains(&service[3]),
                ..Subtitles::default()
            });
        }
        return;
    }
    if let Some((_, pages)) = find(0x56) {
        // Other kinds of pages are not subtitles.
        for page in pages
            .as_chunks::<5>()
            .0
            .iter()
            .filter(|page| [2, 5].contains(&(page[3] >> 3)))
        {
            tracks.subtitles.push(Subtitles {
                language: text(&page[..3]),
                format: Some("Teletext".into()),
                hearing_impaired: page[3] >> 3 == 5,
                ..Subtitles::default()
            });
        }
        return;
    }
    if is_disc && [0x90, 0x92].contains(&kind) {
        tracks.subtitles.push(Subtitles {
            language,
            format: Some(if kind == 0x90 { "PGS" } else { "Text" }.into()),
            ..Subtitles::default()
        });
        return;
    }
    let registered = find(0x05).map(|(_, name)| name);
    let codec = match kind {
        0x03 | 0x04 => "MP2",
        0x0F | 0x11 => "AAC",
        0x80 if is_disc => "PCM",
        0x81 => "AC-3",
        0x82 if is_disc => "DTS",
        0x83 if is_disc => "TrueHD",
        0x84 | 0x87 => "E-AC-3",
        0x85 | 0x86 if is_disc => "DTS-HD",
        0x06 if find(0x6A).is_some() || registered == Some(b"AC-3") => "AC-3",
        0x06 if find(0x7A).is_some() || registered == Some(b"EAC3") => "E-AC-3",
        0x06 if find(0x7B).is_some() || registered.is_some_and(|name| name.starts_with(b"DTS")) => {
            "DTS"
        }
        0x06 if registered == Some(b"Opus") => "Opus",
        _ => return,
    };
    tracks.audio.push(Audio {
        language,
        codec: Some(codec.into()),
        ..Audio::default()
    });
}

#[cfg(test)]
pub mod samples {
    use super::dolby;

    /// Packets of 192 bytes, each with a part of one of two tracks. Track 0x1100 has Atmos.
    pub fn disc() -> Vec<u8> {
        let mut data = Vec::new();
        for number in 0..40 {
            let is_first = number % 2 == 0;
            let sound = dolby::samples::truehd(is_first);
            let mut packet = vec![0, 0, 0, 0, 0x47, 0x51, u8::from(!is_first), 0x10];
            // The header begins at the end of one packet and goes on in the next.
            let (start, end) = sound.split_at(10);
            if number % 4 < 2 {
                packet.resize(192 - start.len(), 0);
                packet.extend(start);
            } else {
                packet.extend(end);
                packet.resize(192, 0);
            }
            data.extend(packet);
        }
        data
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_subtitles_of_television_recordings() {
        let mut tracks = Tracks::default();
        let dvb = b"\x59\x08heb\x10\x00\x01\x00\x01";
        let teletext = b"\x56\x0Aeng\x09\x00eng\x28\x88";
        for details in [dvb.as_slice(), teletext] {
            read_track(0x06, details, false, &mut tracks);
        }
        let found: Vec<_> = tracks
            .subtitles
            .iter()
            .map(|one| (one.language.as_deref().unwrap(), one.hearing_impaired))
            .collect();
        assert_eq!(found, [("heb", false), ("eng", true)]);
    }

    #[test]
    fn an_unknown_stream_is_not_audio() {
        let mut tracks = Tracks::default();
        for kind in [0x1B, 0x24, 0x80, 0x06] {
            read_track(kind, &[], false, &mut tracks);
        }
        assert_eq!(tracks, Tracks::default());
    }

    #[test]
    fn atmos_is_found_in_the_audio_of_a_disc() {
        let data = samples::disc();
        let track = || Audio {
            codec: Some("TrueHD".into()),
            ..Audio::default()
        };
        let mut audio = [track(), track(), track()];
        find_atmos(&data, &[0x1100, 0x1101, 0x1102], &mut audio);
        assert_eq!(audio.map(|track| track.atmos), [true, false, false]);
    }
}
