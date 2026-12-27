//! The audio tracks and subtitles inside a video, and whether it is HDR. Windows does not tell them,
//! so the common formats are read here. Languages are passed on as the file
//! writes them; packages/core/src/tracks.ts makes them comparable.

mod avi;
pub mod dolby;
mod mp4;
pub mod mpeg_ts;
pub mod picture;
mod wmv;

use crate::matroska;
use serde::Serialize;
use std::{
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom},
    path::Path,
};

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Tracks {
    pub audio: Vec<Audio>,
    pub subtitles: Vec<Subtitles>,
    /// `None` also when it could not be found out.
    pub hdr: Option<Hdr>,
}

/// More colors and brighter lights than in other videos.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Hdr {
    /// HDR10, HDR10+ or HLG.
    Hdr,
    DolbyVision,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Audio {
    pub language: Option<String>,
    pub codec: Option<String>,
    pub channels: Option<u32>,
    pub title: Option<String>,
    /// False also when it could not be found out.
    pub atmos: bool,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtitles {
    pub language: Option<String>,
    pub format: Option<String>,
    pub title: Option<String>,
    /// Only translates what is said in a foreign language.
    pub forced: bool,
    pub hearing_impaired: bool,
}

/// `None` for a damaged file or an unknown format, so never "it has no tracks".
pub fn read(path: &Path) -> Option<Tracks> {
    let mut input = BufReader::new(File::open(path).ok()?);
    let mut tracks = read_from(&mut input)?;
    // Real videos have far fewer. Everything together has to fit in one database record.
    tracks.audio.truncate(50);
    tracks.subtitles.truncate(100);
    Some(tracks)
}

/// Asks each format whether the file is one of its own; the name may be wrong.
fn read_from<T: Read + Seek>(input: &mut T) -> Option<Tracks> {
    let formats: [fn(&mut T) -> Option<Tracks>; 5] = [
        matroska::tracks,
        mp4::read,
        avi::read,
        wmv::read,
        mpeg_ts::read,
    ];
    formats.into_iter().find_map(|format| {
        input.seek(SeekFrom::Start(0)).ok()?;
        format(input)
    })
}

/// Text from a file, without the padding that some programs write.
pub fn text(data: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(data);
    let text = text.split('\0').next()?.trim();
    (!text.is_empty()).then(|| text.chars().take(200).collect())
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

/// The part of a Windows WAVEFORMATEX that AVI and WMV files share.
fn wave_format(data: &[u8]) -> Audio {
    let number = |at: usize| Some(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?));
    // More than two channels are described by a longer form, which has the tag further on.
    let tag = number(0).and_then(|tag| if tag == 0xFFFE { number(24) } else { Some(tag) });
    let codec = tag.and_then(|tag| {
        Some(match tag {
            0x0001 | 0x0003 => "PCM",
            0x0050 => "MP2",
            0x0055 => "MP3",
            0x00FF | 0x1600 | 0x1610 | 0x706D => "AAC",
            0x0160..=0x0162 => "WMA",
            0x0163 => "WMA Lossless",
            0x2000 => "AC-3",
            0x2001 => "DTS",
            _ => return None,
        })
    });
    Audio {
        codec: codec.map(Into::into),
        channels: number(2).filter(|&count| count > 0).map(Into::into),
        ..Audio::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Cursor, path::PathBuf};

    fn sample(name: &str) -> Vec<u8> {
        let folder: PathBuf = [env!("CARGO_MANIFEST_DIR"), "fixtures"].iter().collect();
        std::fs::read(folder.join(name)).unwrap()
    }
    fn audio(language: Option<&str>, codec: &str, channels: Option<u32>) -> Audio {
        Audio {
            language: language.map(Into::into),
            codec: Some(codec.into()),
            channels,
            ..Audio::default()
        }
    }
    fn subtitles(language: &str, format: &str) -> Subtitles {
        Subtitles {
            language: Some(language.into()),
            format: Some(format.into()),
            ..Subtitles::default()
        }
    }

    /// The samples were made by ffmpeg, from what is expected here.
    #[test]
    fn reads_the_tracks_of_each_format() {
        let read = |name| read_from(&mut Cursor::new(sample(name))).expect(name);
        let mkv = read("tracks.mkv");
        let commentary = |codec| Audio {
            title: Some("Commentary".into()),
            ..audio(Some("heb"), codec, Some(2))
        };
        assert_eq!(
            mkv.audio,
            [audio(Some("eng"), "AC-3", Some(6)), commentary("AAC")]
        );
        let forced = Subtitles {
            forced: true,
            hearing_impaired: true,
            ..subtitles("eng", "ASS")
        };
        assert_eq!(mkv.subtitles, [subtitles("heb", "SRT"), forced]);

        let mp4 = read("tracks.mp4");
        assert_eq!(
            mp4.audio,
            [audio(Some("eng"), "AAC", Some(6)), commentary("AC-3")]
        );
        assert_eq!(mp4.subtitles.len(), 2);
        assert_eq!(mp4.subtitles[0], subtitles("heb", "Timed text"));
        assert_eq!(mp4.subtitles[1].language.as_deref(), Some("eng"));

        assert_eq!(
            read("tracks.m2t").audio,
            [
                audio(Some("eng"), "AC-3", None),
                audio(Some("heb"), "AAC", None)
            ]
        );
        assert_eq!(
            read("tracks.avi").audio,
            [
                audio(None, "AC-3", Some(6)),
                Audio {
                    language: None,
                    ..commentary("MP3")
                }
            ]
        );
        assert_eq!(read("tracks.wmv").audio, [audio(None, "WMA", Some(2))]);
        for silent in ["two-seconds.mkv", "two-seconds.mp4"] {
            assert_eq!(read(silent), Tracks::default(), "{silent}");
        }
    }

    /// The first track of these samples has the mark of Atmos, and the second does not.
    /// ffmpeg made them, and names the first one "Dolby Digital Plus + Dolby Atmos" too.
    #[test]
    fn finds_atmos_in_each_format() {
        for name in ["atmos.mkv", "atmos.mp4", "atmos.m2t"] {
            let tracks = read_from(&mut Cursor::new(sample(name))).expect(name);
            let atmos: Vec<_> = tracks.audio.iter().map(|track| track.atmos).collect();
            assert_eq!(atmos, [true, false], "{name}");
        }
        // Music without a picture has only the first.
        let music = read_from(&mut Cursor::new(sample("atmos.m4a"))).unwrap();
        let atmos: Vec<_> = music.audio.iter().map(|track| track.atmos).collect();
        assert_eq!(atmos, [true]);
    }

    /// ffmpeg made these samples in HDR10 and HLG, and removed the color from the list of tracks
    /// of those called "plain", so that only the video itself tells it.
    #[test]
    fn finds_hdr_in_each_format() {
        for name in [
            "hdr10.mkv",
            "hdr10-plain.mkv",
            "hlg.mp4",
            "hlg-plain.mp4",
            "hdr10.m2t",
        ] {
            let tracks = read_from(&mut Cursor::new(sample(name))).expect(name);
            assert_eq!(tracks.hdr, Some(Hdr::Hdr), "{name}");
        }
        for name in ["sdr.mkv", "tracks.mkv", "tracks.mp4", "tracks.m2t"] {
            let tracks = read_from(&mut Cursor::new(sample(name))).expect(name);
            assert_eq!(tracks.hdr, None, "{name}");
        }
    }

    #[test]
    fn an_unknown_format_is_not_a_video_without_tracks() {
        for data in [vec![], vec![7; 5000], b"RIFF1234WAVE".to_vec()] {
            assert_eq!(read_from(&mut Cursor::new(data)), None);
        }
    }

    #[test]
    fn damaged_files_never_crash() {
        for name in [
            "tracks.mkv",
            "tracks.mp4",
            "tracks.m2t",
            "tracks.avi",
            "tracks.wmv",
            "atmos.mkv",
            "atmos.mp4",
            "atmos.m2t",
            "atmos.m4a",
            "hdr10-plain.mkv",
            "hlg-plain.mp4",
            "hdr10.m2t",
        ] {
            let whole = sample(name);
            // Where each format keeps its list of tracks.
            let start = whole
                .windows(4)
                .position(|part| part == b"moov")
                .map_or(0, |at| at - 4);
            for index in start..whole.len().min(start + 6000) {
                for value in [0x00, 0xFF] {
                    let mut damaged = whole.clone();
                    damaged[index] = value;
                    read_from(&mut Cursor::new(damaged));
                }
                if index % 7 == 0 {
                    read_from(&mut Cursor::new(&whole[..index]));
                }
            }
        }
    }
}
