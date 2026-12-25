//! Running time and picture size of a video.

use crate::matroska;
use std::{fs::File, io::BufReader, path::Path};

#[derive(Debug, Default, PartialEq)]
pub struct MediaInfo {
    pub duration_seconds: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// Everything is empty for a damaged file or an unknown format.
pub fn read(path: &Path) -> MediaInfo {
    let own = File::open(path)
        .map(|file| matroska::read(&mut BufReader::new(file)))
        .unwrap_or_default();
    if own.duration_seconds.is_some() && own.height.is_some() {
        return own;
    }
    let windows = read_with_windows(path);
    MediaInfo {
        duration_seconds: own.duration_seconds.or(windows.duration_seconds),
        width: own.width.or(windows.width),
        height: own.height.or(windows.height),
    }
}

/// What Explorer shows in the details of a file.
#[cfg(windows)]
fn read_with_windows(path: &Path) -> MediaInfo {
    use windows::{
        core::{GUID, HSTRING},
        Win32::{
            Foundation::PROPERTYKEY,
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
            UI::Shell::{IShellItem2, SHCreateItemFromParsingName},
        },
    };
    // System.Media.Duration, System.Video.FrameWidth and System.Video.FrameHeight.
    const DURATION: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x64440490_4c8b_11d1_8b70_080036b11a03),
        pid: 3,
    };
    const VIDEO: GUID = GUID::from_u128(0x64440491_4c8b_11d1_8b70_080036b11a03);
    const WIDTH: PROPERTYKEY = PROPERTYKEY {
        fmtid: VIDEO,
        pid: 3,
    };
    const HEIGHT: PROPERTYKEY = PROPERTYKEY {
        fmtid: VIDEO,
        pid: 4,
    };

    // SAFETY: COM is started on this thread for as long as `item` lives, and
    // stopped once for each successful start.
    unsafe {
        let started = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let info = SHCreateItemFromParsingName::<_, _, IShellItem2>(
            &HSTRING::from(path.as_os_str()),
            None,
        )
        .map(|item| MediaInfo {
            duration_seconds: item
                .GetUInt64(&DURATION)
                .ok()
                .filter(|&units| units > 0)
                .map(|units| units as f64 / 1e7), // units of 100 ns
            width: item.GetUInt32(&WIDTH).ok().filter(|&size| size > 0),
            height: item.GetUInt32(&HEIGHT).ok().filter(|&size| size > 0),
        })
        .unwrap_or_default();
        if started {
            CoUninitialize();
        }
        info
    }
}

/// Only so that the other tests also run on a developer's Mac or Linux PC.
#[cfg(not(windows))]
fn read_with_windows(_: &Path) -> MediaInfo {
    MediaInfo::default()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn running_time_and_size_of_common_formats() {
        let folder: PathBuf = [env!("CARGO_MANIFEST_DIR"), "fixtures"].iter().collect();
        for name in ["two-seconds.mp4", "two-seconds.mkv"] {
            let info = read(&folder.join(name));
            assert_eq!((info.width, info.height), (Some(320), Some(240)), "{name}");
            let seconds = info.duration_seconds.unwrap();
            assert!((1.9..2.3).contains(&seconds), "{name}: {seconds}");
        }
    }

    #[test]
    fn music_has_a_running_time_and_no_size() {
        let path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "fixtures", "surround.m4a"]
            .iter()
            .collect();
        let info = read(&path);
        assert_eq!((info.width, info.height), (None, None));
        let seconds = info.duration_seconds.unwrap();
        assert!((1.9..2.3).contains(&seconds), "{seconds}");
    }

    #[test]
    fn a_damaged_file_gives_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("damaged.mp4");
        std::fs::write(&path, [7; 5000]).unwrap();
        assert_eq!(read(&path), MediaInfo::default());
    }
}
