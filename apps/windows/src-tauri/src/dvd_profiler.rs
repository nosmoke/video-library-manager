//! Gets the collection out of DVD Profiler, with DVD Profiler's own export. This app
//! never opens the database itself: it only looks when its files were changed.
//! Reading what is in the export is done in packages/core/src/dvd-profiler.ts.

use crate::{picker, player::locate};
use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::ipc::Response;
use tauri_plugin_dialog::DialogExt;
use tokio::{process::Command, sync::oneshot, time::timeout};

const PROGRAM: &str = "dvdpro.exe";
/// A collection of 2,700 discs takes about 80 seconds.
const TIME_TO_EXPORT: Duration = Duration::from_secs(15 * 60);
/// The interface recognises these texts and explains what to do.
const NOT_INSTALLED: &str = "dvd-profiler-not-installed";
const IS_OPEN: &str = "dvd-profiler-open";
const NOT_FINISHED: &str = "dvd-profiler-not-finished";
const NO_EXPORT: &str = "dvd-profiler-no-export";

#[derive(Debug, PartialEq)]
struct Collection {
    /// As DVD Profiler wrote it, to give it back in exactly the same way.
    name: Vec<u8>,
    folder: Vec<u8>,
}

/// DVD Profiler lists its collections in this file.
fn list_file() -> Option<PathBuf> {
    let folder = PathBuf::from(env::var_os("LOCALAPPDATA")?);
    Some(folder.join("DVD Profiler").join("Databases.dod"))
}

/// Finds the name of each collection, which is followed by its folder. Both have their length in
/// front. Everything else in the file is skipped without looking at what it means.
fn collections_in(list: &[u8]) -> Vec<Collection> {
    let text_at = |at: usize| -> Option<&[u8]> {
        let length = u16::from_le_bytes([*list.get(at)?, *list.get(at + 1)?]) as usize;
        let text = list.get(at + 2..at + 2 + length)?;
        (length > 0 && text.iter().all(|byte| *byte >= 0x20)).then_some(text)
    };
    let mut found = Vec::new();
    let mut at = 0;
    while at < list.len() {
        let pair = text_at(at).and_then(|name| Some((name, text_at(at + 2 + name.len())?)));
        match pair {
            Some((name, folder)) if is_folder(folder) => {
                found.push(Collection {
                    name: name.to_vec(),
                    folder: folder.to_vec(),
                });
                at += 4 + name.len() + folder.len();
            }
            _ => at += 1,
        }
    }
    found
}

/// "C:\…\" or "\\PC\…\"
fn is_folder(path: &[u8]) -> bool {
    let is_absolute = matches!(path, [drive, b':', b'\\', ..] if drive.is_ascii_alphabetic())
        || path.starts_with(b"\\\\");
    is_absolute && path.ends_with(b"\\")
}

/// Text in the language that Windows uses for older programs.
#[cfg(windows)]
fn decode(text: &[u8]) -> String {
    use windows_sys::Win32::Globalization::{MultiByteToWideChar, CP_ACP};
    let length = text.len() as i32;
    let mut wide = vec![0u16; text.len()];
    // One byte never becomes more than one unit, so the buffer is large enough.
    let written = unsafe {
        MultiByteToWideChar(
            CP_ACP,
            0,
            text.as_ptr(),
            length,
            wide.as_mut_ptr(),
            wide.len() as i32,
        )
    };
    String::from_utf16_lossy(&wide[..written.max(0) as usize])
}

#[cfg(not(windows))]
fn decode(text: &[u8]) -> String {
    text.iter().map(|byte| char::from(*byte)).collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundCollection {
    name: String,
    folder: String,
    /// Milliseconds since 1970.
    changed_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    is_installed: bool,
    is_open: bool,
    collections: Vec<FoundCollection>,
}

/// When the discs or the box sets were last changed. Opening DVD Profiler or exporting writes to
/// neither of these files, but to others in the same folder.
fn changed_at(folder: &Path) -> Option<SystemTime> {
    let changed = |file: &str| {
        fs::metadata(folder.join(file))
            .and_then(|found| found.modified())
            .ok()
    };
    let discs = changed("Collection.DAT")?;
    Some(changed("BoxSets.DAT").map_or(discs, |sets| sets.max(discs)))
}

/// Only those that are still there.
fn existing(list: &[u8]) -> Vec<(Collection, FoundCollection)> {
    collections_in(list)
        .into_iter()
        .filter_map(|collection| {
            let folder = decode(&collection.folder);
            let changed = changed_at(Path::new(&folder))?;
            let found = FoundCollection {
                name: decode(&collection.name),
                folder,
                changed_at: changed
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64,
            };
            Some((collection, found))
        })
        .collect()
}

fn program() -> Option<PathBuf> {
    locate::installed(&[PROGRAM], &["DVD Profiler"])
}

fn read_list() -> Vec<u8> {
    list_file()
        .and_then(|path| fs::read(path).ok())
        .unwrap_or_default()
}

/// Whether DVD Profiler is here, and the collections it knows. Starts and changes nothing.
#[tauri::command]
pub async fn find_dvd_profiler() -> Result<Found, String> {
    tokio::task::spawn_blocking(|| Found {
        is_installed: program().is_some(),
        is_open: is_running(PROGRAM),
        collections: existing(&read_list())
            .into_iter()
            .map(|(_, found)| found)
            .collect(),
    })
    .await
    .map_err(|error| error.to_string())
}

/// Prices, loans and the like cannot be left out here, but the interface never reads them.
const LEFT_OUT: &str = "NoCast NoCrew NoEasterEggs NoLocks NoNotes NoOverview NoTags";

/// What DVD Profiler should do, one command on each line.
fn commands(name: &[u8], export: &str) -> Vec<u8> {
    [
        b"OpenDatabase ",
        name,
        format!("\r\nExportXMLAll {export} {LEFT_OUT}\r\nClose\r\n").as_bytes(),
    ]
    .concat()
}

/// A folder of its own for one export, which is removed again afterwards.
struct Workplace(PathBuf);

impl Workplace {
    fn new(inside: &Path) -> Result<Self, String> {
        let folder = inside.join(format!("vlm-dvd-profiler-{:08x}", rand::random::<u32>()));
        fs::create_dir(&folder).map_err(|error| error.to_string())?;
        Ok(Self(folder))
    }
}

impl Drop for Workplace {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            eprintln!("The exported collection could not be removed: {error}");
        }
    }
}

/// The commands separate their parts by spaces, so the short form of a path is used.
#[cfg(windows)]
fn without_spaces(path: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;
    let long: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut short = vec![0u16; 1024];
    let length = unsafe { GetShortPathNameW(long.as_ptr(), short.as_mut_ptr(), short.len() as u32) }
        as usize;
    let short = String::from_utf16(short.get(..length)?).ok()?;
    is_plain(&short).then_some(short)
}

#[cfg(not(windows))]
fn without_spaces(path: &Path) -> Option<String> {
    path.to_str().filter(|path| is_plain(path)).map(Into::into)
}

/// The command file cannot hold every letter, so only the simple ones are safe.
fn is_plain(path: &str) -> bool {
    !path.is_empty() && path.chars().all(|c| c.is_ascii_graphic())
}

#[cfg(windows)]
fn is_running(program: &str) -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
    };
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        let mut found = false;
        while more && !found {
            let end = entry.szExeFile.iter().position(|unit| *unit == 0);
            let name = String::from_utf16_lossy(&entry.szExeFile[..end.unwrap_or(0)]);
            found = name.eq_ignore_ascii_case(program);
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
        found
    }
}

#[cfg(not(windows))]
fn is_running(_: &str) -> bool {
    false
}

/// Starts DVD Profiler, which exports the collection in this folder and closes by itself.
/// Its window is visible meanwhile. Returns the XML as it is.
#[tauri::command]
pub async fn export_dvd_profiler(folder: String) -> Result<Response, String> {
    let program = program().ok_or(NOT_INSTALLED)?;
    let (collection, _) = existing(&read_list())
        .into_iter()
        .find(|(_, found)| found.folder == folder)
        .ok_or("this collection is no longer in DVD Profiler")?;
    // A second DVD Profiler would work on the same database.
    if is_running(PROGRAM) {
        return Err(IS_OPEN.into());
    }
    export(&program, &collection.name, &env::temp_dir())
        .await
        .map(Response::new)
}

async fn export(program: &Path, name: &[u8], temporary: &Path) -> Result<Vec<u8>, String> {
    let workplace = Workplace::new(temporary)?;
    let place = without_spaces(&workplace.0).ok_or(NO_EXPORT)?;
    let inside = |file: &str| format!("{place}{}{file}", std::path::MAIN_SEPARATOR);
    let (list, result) = (inside("commands.txt"), inside("collection.xml"));
    fs::write(&list, commands(name, &result)).map_err(|error| error.to_string())?;
    let mut process = Command::new(program)
        .arg("/CommandFile")
        .arg(&list)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("DVD Profiler could not be started: {error}"))?;
    // It is never forced to close, because it may be writing to its database.
    timeout(TIME_TO_EXPORT, process.wait())
        .await
        .map_err(|_| NOT_FINISHED)?
        .map_err(|error| error.to_string())?;
    fs::read(&result).map_err(|_| NO_EXPORT.into())
}

/// Lets the person choose a file that they exported themselves. Empty when they cancel.
#[tauri::command]
pub async fn pick_dvd_export(window: tauri::WebviewWindow) -> Result<Response, String> {
    let (send, answer) = oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("DVD Profiler XML", &["xml"])
        .pick_file(move |path| {
            let _ = send.send(path);
        });
    let bytes = match picker::chosen(answer).await? {
        Some(path) => fs::read(path).map_err(|error| error.to_string())?,
        None => Vec::new(),
    };
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_length(text: &[u8]) -> Vec<u8> {
        [&(text.len() as u16).to_le_bytes(), text].concat()
    }

    #[test]
    fn finds_each_collection_and_skips_the_rest() {
        let mut list = vec![6, 0, 0, 0, 2, 0, 0, 0];
        for (name, folder) in [
            (
                &b"Default"[..],
                &b"C:\\Users\\Dana\\Databases\\Default\\"[..],
            ),
            (b"Caf\xe9", b"\\\\PC\\Discs\\"),
        ] {
            list.extend(with_length(name));
            list.extend(with_length(folder));
            list.extend(2439u32.to_le_bytes());
            list.extend(46_000.5f64.to_le_bytes());
            list.extend(with_length(b"someone"));
            list.extend(with_length(&[0x91, 0x02, 0xfe]));
        }
        let found = collections_in(&list);
        let names: Vec<_> = found.iter().map(|one| one.name.as_slice()).collect();
        assert_eq!(names, [&b"Default"[..], b"Caf\xe9"]);
        assert_eq!(found[1].folder, b"\\\\PC\\Discs\\");
    }

    #[test]
    fn a_damaged_list_has_no_collections() {
        assert_eq!(collections_in(&[]), []);
        assert_eq!(collections_in(&[0xff; 50]), []);
        assert_eq!(collections_in(&with_length(b"cut off")), []);
    }

    #[test]
    fn writes_the_name_as_dvd_profiler_did() {
        assert_eq!(
            commands(b"Caf\xe9 1", "C:\\T\\c.xml"),
            [
                &b"OpenDatabase Caf\xe9 1\r\nExportXMLAll C:\\T\\c.xml "[..],
                LEFT_OUT.as_bytes(),
                b"\r\nClose\r\n"
            ]
            .concat()
        );
    }

    #[test]
    fn only_a_change_of_the_discs_counts() {
        let folder = tempfile::tempdir().unwrap();
        let write = |name: &str, seconds: u64| {
            let file = fs::File::create(folder.path().join(name)).unwrap();
            file.set_modified(UNIX_EPOCH + Duration::from_secs(seconds))
                .unwrap();
        };
        let changed = || {
            let time = changed_at(folder.path())?;
            Some(time.duration_since(UNIX_EPOCH).unwrap().as_secs())
        };
        write("BoxSets.DAT", 50);
        assert_eq!(changed(), None);
        write("Collection.DAT", 100);
        // DVD Profiler writes this one whenever it starts.
        write("PluginCustomDataDef.DAT", 900);
        assert_eq!(changed(), Some(100));
        write("BoxSets.DAT", 200);
        assert_eq!(changed(), Some(200));
    }

    #[test]
    fn a_path_must_be_simple() {
        assert!(is_plain("C:\\Users\\DANAQU~1\\Temp"));
        assert!(!is_plain("C:\\Users\\Dana Q\\Temp"));
        assert!(!is_plain("C:\\משתמש"));
        assert!(!is_plain(""));
    }

    /// A script stands in for DVD Profiler.
    #[cfg(unix)]
    #[tokio::test]
    async fn returns_the_export_and_leaves_nothing_behind() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let script = |name: &str, body: &str| {
            let path = folder.path().join(name);
            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let temporary = folder.path().join("temporary");
        fs::create_dir(&temporary).unwrap();
        let works = script(
            "works",
            "[ \"$1\" = /CommandFile ] && cp \"$2\" \"$(dirname \"$2\")/collection.xml\"",
        );
        let exported = export(&works, b"Mine", &temporary).await.unwrap();
        assert!(exported.starts_with(b"OpenDatabase Mine\r\n"));

        let refuses = script("refuses", "exit 0");
        let failed = export(&refuses, b"Mine", &temporary).await;
        assert_eq!(failed.unwrap_err(), NO_EXPORT);
        assert_eq!(fs::read_dir(&temporary).unwrap().count(), 0);
    }

    #[cfg(windows)]
    #[test]
    fn knows_which_programs_run() {
        let own = env::current_exe().unwrap();
        assert!(is_running(&own.file_name().unwrap().to_string_lossy()));
        assert!(!is_running("no-such-program.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn reads_older_text_and_shortens_paths() {
        assert_eq!(decode(b"Default"), "Default");
        let folder = tempfile::tempdir().unwrap();
        assert!(without_spaces(folder.path()).is_some());
    }
}
