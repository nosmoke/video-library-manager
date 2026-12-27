//! MP4, MOV, M4V and M4A, which are made of boxes inside boxes (ISO/IEC 14496-12).

use super::{dolby, invalid, picture, text, Audio, Hdr, Subtitles, Tracks};
use std::io::{self, Read, Seek, SeekFrom};

#[derive(Clone, Copy)]
struct Part {
    name: [u8; 4],
    start: u64,
    end: u64,
}

/// More than any real file has, so that a damaged one ends in good time.
const MOST_PARTS: usize = 2_000;
const MOST_TRACKS: usize = 200;

/// The boxes between two places. The file's own end closes the last one.
fn parts(input: &mut (impl Read + Seek), mut at: u64, end: u64) -> io::Result<Vec<Part>> {
    let mut parts = Vec::new();
    while at + 8 <= end && parts.len() < MOST_PARTS {
        input.seek(SeekFrom::Start(at))?;
        let mut head = [0; 8];
        input.read_exact(&mut head)?;
        let mut start = at + 8;
        let size = match u32::from_be_bytes(head[..4].try_into().unwrap()) {
            0 => end - at,
            1 => {
                let mut large = [0; 8];
                input.read_exact(&mut large)?;
                start += 8;
                u64::from_be_bytes(large)
            }
            size => size.into(),
        };
        let next = at.checked_add(size).ok_or_else(invalid)?;
        if next < start {
            return Err(invalid());
        }
        parts.push(Part {
            name: head[4..].try_into().unwrap(),
            start,
            end: next.min(end),
        });
        at = next;
    }
    Ok(parts)
}

/// Follows a path of names, such as `mdia/hdlr`.
fn find(input: &mut (impl Read + Seek), inside: Part, path: &[&[u8; 4]]) -> Option<Part> {
    path.iter().try_fold(inside, |inside, name| {
        parts(input, inside.start, inside.end)
            .ok()?
            .into_iter()
            .find(|part| part.name == **name)
    })
}

/// The first bytes of a box; everything needed here is near the beginning.
fn load(input: &mut (impl Read + Seek), part: Part) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    input.seek(SeekFrom::Start(part.start)).ok()?;
    input
        .by_ref()
        .take((part.end - part.start).min(4096))
        .read_to_end(&mut data)
        .ok()?;
    Some(data)
}

/// `None` when this is another format, or has no complete list of tracks.
pub fn read(input: &mut (impl Read + Seek)) -> Option<Tracks> {
    let mut head = [0; 8];
    input.read_exact(&mut head).ok()?;
    if ![b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip"].contains(&head[4..].try_into().ok()?)
    {
        return None;
    }
    let end = input.seek(SeekFrom::End(0)).ok()?;
    let movie = parts(input, 0, end)
        .ok()?
        .into_iter()
        .find(|part| &part.name == b"moov")?;
    let mut tracks = Tracks::default();
    let all = parts(input, movie.start, movie.end).ok()?;
    let all = all.into_iter().filter(|part| &part.name == b"trak");
    for track in all.take(MOST_TRACKS) {
        // A track that cannot be read does not hide the others.
        read_track(input, track, &mut tracks);
    }
    Some(tracks)
}

fn read_track(input: &mut (impl Read + Seek), track: Part, tracks: &mut Tracks) -> Option<()> {
    let media = find(input, track, &[b"mdia"])?;
    let handler = find(input, media, &[b"hdlr"])?;
    let handler = load(input, handler)?;
    let kind = handler.get(8..12)?;
    // "text" is left out: those are chapter names.
    let is_audio = kind == b"soun";
    if kind == b"vide" {
        tracks.hdr = tracks.hdr.max(hdr(&description(input, media)));
        return None;
    }
    if !is_audio
        && ![b"sbtl", b"subt", b"subp", b"clcp"]
            .iter()
            .any(|name| kind == *name)
    {
        return None;
    }
    let language = language(input, media);
    let title = find(input, track, &[b"udta", b"name"])
        .and_then(|part| load(input, part))
        .and_then(|data| text(&data));
    let format = description(input, media);
    let name = format.get(4..8).unwrap_or_default();
    if is_audio {
        let (codec, channels) = audio_format(name, &format);
        tracks.audio.push(Audio {
            language,
            codec: codec.map(Into::into),
            channels,
            title,
            atmos: name == b"ec-3" && is_atmos(&format)
                || codec.is_some_and(|codec| sounds_atmos(input, media, codec)),
        });
    } else {
        tracks.subtitles.push(Subtitles {
            language,
            format: match name {
                b"tx3g" => Some("Timed text"),
                b"wvtt" => Some("WebVTT"),
                b"stpp" => Some("TTML"),
                b"c608" | b"c708" => Some("Closed captions"),
                b"mp4s" => Some("VobSub"),
                _ => None,
            }
            .map(Into::into),
            title,
            // "All samples are forced", in the display flags of timed text.
            forced: name == b"tx3g" && format.get(16).is_some_and(|flags| flags & 0x80 != 0),
            hearing_impaired: kind == b"clcp",
        });
    }
    Some(())
}

/// What the format of a track is.
fn description(input: &mut (impl Read + Seek), media: Part) -> Vec<u8> {
    find(input, media, &[b"minf", b"stbl", b"stsd"])
        .and_then(|part| load(input, part))
        // Version, flags and the number of descriptions come first; one is enough.
        .and_then(|data| Some(data.get(8..)?.to_vec()))
        .unwrap_or_default()
}

fn hdr(format: &[u8]) -> Option<Hdr> {
    let is_dolby_vision = matches!(
        format.get(4..8)?,
        b"dvh1" | b"dvhe" | b"dvav" | b"dva1" | b"dav1"
    ) || format.windows(4).any(picture::is_dolby_vision);
    if is_dolby_vision {
        return Some(Hdr::DolbyVision);
    }
    // The primary colors come first, and in VP9 the profile, level and depth before them.
    let color = inside(format, b"colr")
        .filter(|data| data.starts_with(b"nclx") || data.starts_with(b"nclc"))
        .and_then(|data| Some(u16::from_be_bytes([*data.get(6)?, *data.get(7)?]).into()))
        .or_else(|| Some(u64::from(*inside(format, b"vpcC")?.get(8)?)));
    color
        .and_then(picture::from_transfer)
        .or_else(|| picture::from_configuration(inside(format, b"hvcC")?))
}

fn language(input: &mut (impl Read + Seek), media: Part) -> Option<String> {
    // Newer and more exact, but rare.
    if let Some(tag) = find(input, media, &[b"elng"])
        .and_then(|part| load(input, part))
        .and_then(|data| text(data.get(4..)?))
    {
        return Some(tag);
    }
    let header = find(input, media, &[b"mdhd"])?;
    let header = load(input, header)?;
    let at = if header.first()? == &1 { 32 } else { 20 };
    let packed = u16::from_be_bytes(header.get(at..at + 2)?.try_into().ok()?);
    // Below this are the numbers of old QuickTime files, where 0 often means "not set".
    if !(0x400..0x7FFF).contains(&packed) {
        return None;
    }
    let letter = |shift: u16| char::from((packed >> shift & 31) as u8 + 0x60);
    Some([letter(10), letter(5), letter(0)].iter().collect())
}

/// The content of a box inside a description that is loaded already.
fn inside<'a>(description: &'a [u8], name: &[u8; 4]) -> Option<&'a [u8]> {
    let at = description.windows(4).position(|part| part == name)?;
    description.get(at + 4..)
}

fn audio_format(name: &[u8], format: &[u8]) -> (Option<&'static str>, Option<u32>) {
    let stated = format
        .get(24..26)
        .map(|data| u16::from_be_bytes([data[0], data[1]]).into())
        .filter(|&count| count > 0);
    // Many files state 2 channels here, whatever there are, so look further.
    match name {
        b"mp4a" => {
            let (codec, channels) = inside(format, b"esds").map_or((None, None), elementary);
            (codec.or(Some("AAC")), channels.or(stated))
        }
        b"ac-3" => {
            let exact = inside(format, b"dac3").and_then(|data| {
                let bits = u32::from_be_bytes([0, *data.first()?, *data.get(1)?, *data.get(2)?]);
                dolby_channels(bits >> 11 & 7, bits >> 10 & 1)
            });
            (Some("AC-3"), exact.or(stated))
        }
        b"ec-3" => {
            let exact = inside(format, b"dec3").and_then(|data| {
                let bits = u32::from(*data.get(3)?);
                let more = u32::from(*data.get(4)?);
                // A dependent stream adds channels, nearly always up to 7.1.
                let count = dolby_channels(bits >> 1 & 7, bits & 1)?;
                Some(if more >> 1 & 15 > 0 { 8 } else { count })
            });
            (Some("E-AC-3"), exact.or(stated))
        }
        b"dtsc" => (Some("DTS"), stated),
        b"dtsh" | b"dtsl" | b"dtse" => (Some("DTS-HD"), stated),
        b"mlpa" => (Some("TrueHD"), None),
        b"alac" => {
            // The details are in a box with the same name as the description around them.
            let exact = inside(format.get(8..).unwrap_or_default(), b"alac")
                .and_then(|data| Some(u32::from(*data.get(13)?)))
                .filter(|&count| count > 0);
            (Some("ALAC"), exact.or(stated))
        }
        b"fLaC" => (Some("FLAC"), stated),
        b"Opus" => (Some("Opus"), stated),
        b".mp3" => (Some("MP3"), stated),
        b"samr" | b"sawb" => (Some("AMR"), Some(1)),
        b"lpcm" | b"sowt" | b"twos" | b"in24" | b"raw " => (Some("PCM"), stated),
        _ => (None, stated),
    }
}

/// Some programs leave the mark out of the details, so this looks into the first sound itself.
fn sounds_atmos(input: &mut (impl Read + Seek), media: Part, codec: &str) -> bool {
    if !dolby::may_be_atmos(codec) {
        return false;
    }
    // A number inside one of the tables of the track.
    let first = |input: &mut _, name, at: usize, length: usize| {
        let part = find(input, media, &[b"minf", b"stbl", name])?;
        let data = load(input, part)?;
        let number = data.get(at..at + length)?;
        Some(
            number
                .iter()
                .fold(0, |all, byte| all << 8 | u64::from(*byte)),
        )
    };
    let mut answer = || {
        // One size for all, or a list of sizes after their count.
        let size = first(input, b"stsz", 4, 4)
            .filter(|&size| size > 0)
            .or_else(|| first(input, b"stsz", 12, 4))?;
        let start = first(input, b"stco", 8, 4).or_else(|| first(input, b"co64", 8, 8))?;
        let end = start.checked_add(size.min(4096))?;
        let sound = load(
            input,
            Part {
                name: *b"mdat",
                start,
                end,
            },
        )?;
        dolby::is_atmos(codec, &sound)
    };
    answer().unwrap_or(false)
}

/// Whether the details of Dolby Digital Plus end with the mark of Atmos (ETSI TS 103 420).
fn is_atmos(format: &[u8]) -> bool {
    let mark = || {
        let at = format.windows(4).position(|part| part == b"dec3")?;
        let size = u32::from_be_bytes(format.get(at.checked_sub(4)?..at)?.try_into().ok()?);
        let details = format.get(at + 4..(at - 4).checked_add(size as usize)?)?;
        let streams = 1 + (details.get(1)? & 7);
        let mut end = 2;
        for _ in 0..streams {
            // One that adds channels to it takes another byte.
            let has_more = details.get(end + 2)? >> 1 & 15 > 0;
            end += if has_more { 4 } else { 3 };
        }
        Some(details.get(end)? & 1 == 1)
    };
    mark().unwrap_or(false)
}

/// Channels of a Dolby Digital "audio coding mode", with the bass channel.
fn dolby_channels(mode: u32, bass: u32) -> Option<u32> {
    Some([2, 1, 2, 3, 3, 4, 4, 5].get(mode as usize)? + bass)
}

/// Reads the descriptors of an `esds` box (ISO/IEC 14496-1).
fn elementary(data: &[u8]) -> (Option<&'static str>, Option<u32>) {
    let mut at = 4;
    let mut codec = None;
    // Each descriptor holds the next one, after some fields of its own.
    while let Some(&tag) = data.get(at) {
        at += 1;
        while data.get(at).is_some_and(|byte| byte & 0x80 != 0) {
            at += 1;
        }
        at += 1;
        match tag {
            3 => {
                let flags = data.get(at + 2).copied().unwrap_or(0);
                if flags & 0xE0 != 0 {
                    break; // never seen in files
                }
                at += 3;
            }
            4 => {
                codec = match data.get(at) {
                    Some(0x40 | 0x66..=0x68) => Some("AAC"),
                    Some(0x69 | 0x6B) => Some("MP3"),
                    Some(0xA5) => Some("AC-3"),
                    Some(0xA6) => Some("E-AC-3"),
                    Some(0xA9) => Some("DTS"),
                    _ => None,
                };
                at += 13;
            }
            5 => {
                let bits = data
                    .get(at..)
                    .unwrap_or_default()
                    .iter()
                    .take(16)
                    .fold((0u128, 0), |(all, count), byte| {
                        (all << 8 | u128::from(*byte), count + 8)
                    });
                return (codec, aac_channels(bits));
            }
            _ => break,
        }
    }
    (codec, None)
}

/// Reads an AudioSpecificConfig (ISO/IEC 14496-3).
fn aac_channels((bits, count): (u128, u32)) -> Option<u32> {
    let mut left = count;
    let mut take = |length: u32| {
        left = left.checked_sub(length)?;
        Some(bits >> left & ((1 << length) - 1))
    };
    let kind = take(5)?;
    if kind == 31 {
        take(6)?;
    }
    if take(4)? == 15 {
        take(24)?;
    }
    match take(4)? as u32 {
        // A list of its own, such as for 5.1 with speakers at the sides.
        0 if kind == 2 => {
            take(1)?;
            if take(1)? == 1 {
                take(14)?;
            }
            take(1 + 4 + 2 + 4)?;
            let speakers = take(4)? + take(4)? + take(4)?;
            let bass = take(2)?;
            take(3 + 4)?;
            for length in [4, 4, 3] {
                if take(1)? == 1 {
                    take(length)?;
                }
            }
            let mut channels = bass as u32;
            for _ in 0..speakers {
                channels += if take(1)? == 1 { 2 } else { 1 };
                take(4)?;
            }
            Some(channels).filter(|&count| count > 0)
        }
        count @ 1..=6 => Some(count),
        7 | 12 | 14 => Some(8),
        11 => Some(7),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channels_of_aac_are_counted_also_without_a_number_for_them() {
        // Written by ffmpeg for stereo, 5.1, 5.1 with side speakers, 7.1 (wide) and four speakers.
        for (config, expected) in [
            (&[0x11_u8, 0x90, 0x56, 0xE5, 0x00][..], Some(2)),
            (&[0x11, 0xB0, 0x56, 0xE5, 0x00], Some(6)),
            (
                &[0x11, 0x80, 0x04, 0xC8, 0x44, 0x00, 0x20, 0x00, 0xC4, 0x0D],
                Some(6),
            ),
            (
                &[
                    0x11, 0x80, 0x04, 0xC8, 0x48, 0x00, 0x20, 0x00, 0xC6, 0x40, 0x0D,
                ],
                Some(8),
            ),
            (
                &[0x11, 0x80, 0x04, 0xC4, 0x04, 0x00, 0x21, 0x10, 0x0D],
                Some(4),
            ),
            (&[0x11, 0x80, 0x04], None),
        ] {
            let bits = config.iter().fold((0u128, 0), |(all, count), byte| {
                (all << 8 | u128::from(*byte), count + 8)
            });
            assert_eq!(aac_channels(bits), expected, "{config:02X?}");
        }
    }

    #[test]
    fn channels_of_alac_come_from_its_details() {
        // iTunes states 2 channels in the description, whatever there are.
        let mut format = vec![0; 36];
        format[4..8].copy_from_slice(b"alac");
        format[25] = 2;
        format.extend(b"\0\0\0\x24alac\0\0\0\0\0\0\x10\0\0\x10\x28\x0A\x0E\x06");
        assert_eq!(audio_format(b"alac", &format), (Some("ALAC"), Some(6)));
        assert_eq!(
            audio_format(b"alac", &format[..36]),
            (Some("ALAC"), Some(2))
        );
    }

    #[test]
    fn dolby_vision_is_told_by_its_name_or_its_details() {
        let format = |name: &[u8], details: &[u8]| {
            let mut data = vec![0; 86];
            data[4..8].copy_from_slice(name);
            data.extend(details);
            data
        };
        let color = b"\0\0\0\x13colrnclx\0\x09\0\x10\0\x09\0";
        let vision = b"\0\0\0\x20dvvC\x01\0";
        for (data, expected) in [
            (format(b"dvh1", b""), Some(Hdr::DolbyVision)),
            (
                format(b"hvc1", &[&color[..], vision].concat()),
                Some(Hdr::DolbyVision),
            ),
            (format(b"hvc1", color), Some(Hdr::Hdr)),
            (
                format(
                    b"vp09",
                    b"\0\0\0\x14vpcC\x01\0\0\0\x02\x33\xA2\x09\x10\x09\0\0",
                ),
                Some(Hdr::Hdr),
            ),
            (format(b"avc1", b""), None),
            (Vec::new(), None),
        ] {
            assert_eq!(hdr(&data), expected, "{data:?}");
        }
    }

    #[test]
    fn atmos_is_told_by_the_details_of_dolby_digital_plus() {
        let format = |details: &[u8]| {
            let mut data = vec![0; 36];
            data.extend((details.len() as u32 + 8).to_be_bytes());
            data.extend(b"dec3");
            data.extend(details);
            data.extend(b"\0\0\0\x15btrt");
            data
        };
        for (details, expected) in [
            (&[0x18, 0x00, 0x20, 0x0F, 0x00, 0x01, 0x10][..], true),
            (&[0x18, 0x00, 0x20, 0x0F, 0x00], false),
            (&[0x18, 0x00, 0x20, 0x0F, 0x02, 0x01, 0x01, 0x10], true),
            (&[0x18, 0x00, 0x20, 0x0F, 0x02, 0x01], false),
            (&[0x18], false),
        ] {
            assert_eq!(is_atmos(&format(details)), expected, "{details:?}");
        }
    }
}
