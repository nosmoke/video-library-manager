//! Looks for library folders that this PC may reach at another place than the
//! PC they are on: another drive letter, a mapped drive or a network share.
//! Which library folder a found one is, is decided in apps/ui/src/folder-finder.ts.

use crate::scan::{in_background, MARKER, SYSTEM_FOLDERS};
use serde::Serialize;
use std::{
    collections::{HashSet, VecDeque},
    fs,
    path::{Path, PathBuf},
    thread,
};

/// How far below a drive or share a library folder is looked for.
const DEPTH: usize = 3;
/// Folders opened on each drive or share, so that a large one ends in good time.
const FOLDERS: usize = 5_000;
/// Never hold a library, and hold very many folders.
const SKIPPED: &[&str] = &[
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "appdata",
    "node_modules",
];

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    location: String,
    /// The text of the marker file, if there is one.
    marker: Option<String>,
    /// Positions in `wanted` of the folders whose names are mostly here.
    resembles: Vec<usize>,
}

/// Looks in `start` and the folders below it, the nearest first.
fn search(start: &Path, wanted: &[HashSet<String>], limit: usize) -> Vec<Found> {
    let mut found = Vec::new();
    let mut waiting = VecDeque::from([(start.to_path_buf(), 0)]);
    let mut opened = 0;
    while let Some((folder, depth)) = waiting.pop_front() {
        if opened == limit {
            break;
        }
        opened += 1;
        let Ok(entries) = fs::read_dir(&folder) else {
            continue;
        };
        let mut names = HashSet::new();
        let mut below = Vec::new();
        for entry in entries.flatten() {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let key = name.to_lowercase();
            if depth < DEPTH
                && !name.starts_with(['.', '$'])
                && !SKIPPED.contains(&key.as_str())
                && !SYSTEM_FOLDERS.contains(&key.as_str())
                && entry.file_type().is_ok_and(|kind| kind.is_dir())
            {
                below.push((entry.path(), depth + 1));
            }
            names.insert(key);
        }
        let marker = names
            .contains(MARKER)
            .then(|| fs::read_to_string(folder.join(MARKER)).ok())
            .flatten();
        let resembles: Vec<_> = wanted
            .iter()
            .enumerate()
            .filter(|(_, want)| {
                let here = want.iter().filter(|name| names.contains(*name)).count();
                here > 0 && here * 2 >= want.len()
            })
            .map(|(index, _)| index)
            .collect();
        // Library folders are never inside each other.
        if marker.is_none() {
            waiting.extend(below);
        }
        if marker.is_some() || !resembles.is_empty() {
            if let Some(location) = folder.to_str() {
                found.push(Found {
                    location: location.into(),
                    marker,
                    resembles,
                });
            }
        }
    }
    found
}

fn find(starts: &[PathBuf], wanted: &[Vec<String>]) -> Vec<Found> {
    let wanted: Vec<HashSet<String>> = wanted
        .iter()
        .map(|names| names.iter().map(|name| name.to_lowercase()).collect())
        .collect();
    // A drive that is offline answers late, and must not hold up the others.
    thread::scope(|scope| {
        let searches: Vec<_> = starts
            .iter()
            .map(|start| scope.spawn(|| search(start, &wanted, FOLDERS)))
            .collect();
        searches
            .into_iter()
            .flat_map(|search| search.join().expect("a search does not panic"))
            .collect()
    })
}

/// "\\PC\Movies\Old" → "PC".
#[cfg_attr(not(windows), allow(dead_code))]
fn server_of(location: &str) -> Option<&str> {
    location
        .strip_prefix(r"\\")?
        .split('\\')
        .next()
        .filter(|name| !name.is_empty() && !["?", "."].contains(name))
}

#[cfg(windows)]
mod places {
    use super::server_of;
    use std::{collections::BTreeMap, path::PathBuf};
    use windows::{
        core::{HSTRING, PCWSTR, PWSTR},
        Win32::{
            Foundation::NO_ERROR,
            NetworkManagement::{NetManagement::NetApiBufferFree, WNet::WNetGetConnectionW},
            Storage::FileSystem::{
                GetDriveTypeW, GetLogicalDrives, NetShareEnum, SHARE_INFO_1, STYPE_DISKTREE,
            },
        },
    };

    const REMOVABLE: u32 = 2;
    const FIXED: u32 = 3;
    const REMOTE: u32 = 4;

    /// The share behind a mapped drive such as "M:".
    fn share_of(drive: &str) -> Option<String> {
        let mut buffer = [0u16; 1024];
        let mut length = buffer.len() as u32;
        let result = unsafe {
            WNetGetConnectionW(
                &HSTRING::from(drive),
                Some(PWSTR(buffer.as_mut_ptr())),
                &mut length,
            )
        };
        let end = buffer.iter().position(|&unit| unit == 0)?;
        (result == NO_ERROR).then(|| String::from_utf16_lossy(&buffer[..end]))
    }

    /// The folders that a server shares openly; nothing if it does not say.
    fn shares(server: &str) -> Vec<String> {
        let mut buffer = std::ptr::null_mut();
        let (mut read, mut total) = (0, 0);
        let mut names = Vec::new();
        unsafe {
            let result = NetShareEnum(
                &HSTRING::from(server),
                1,
                &mut buffer,
                u32::MAX,
                &mut read,
                &mut total,
                None,
            );
            if result == 0 && !buffer.is_null() {
                let all = std::slice::from_raw_parts(buffer.cast::<SHARE_INFO_1>(), read as usize);
                for share in all {
                    let name = PCWSTR(share.shi1_netname.0).to_string().unwrap_or_default();
                    // Hidden shares have other flags too, and end with "$".
                    if share.shi1_type == STYPE_DISKTREE && !name.is_empty() && !name.ends_with('$')
                    {
                        names.push(name);
                    }
                }
            }
            if !buffer.is_null() {
                NetApiBufferFree(Some(buffer.cast()));
            }
        }
        names
    }

    /// Every drive, and the shares of the servers that this PC uses already.
    pub fn starts(near: &[String]) -> Vec<PathBuf> {
        let mut starts = Vec::new();
        let mut mapped = Vec::new();
        let mut servers = BTreeMap::new();
        let mut know = |location: &str| {
            if let Some(server) = server_of(location) {
                servers.insert(server.to_lowercase(), server.to_owned());
            }
        };
        let present = unsafe { GetLogicalDrives() };
        for letter in ('A'..='Z').filter(|&letter| present & (1 << (letter as u32 - 65)) != 0) {
            let root = format!("{letter}:\\");
            let kind = unsafe { GetDriveTypeW(&HSTRING::from(&root)) };
            if kind == REMOTE {
                if let Some(share) = share_of(&format!("{letter}:")) {
                    know(&share);
                    mapped.push(share.to_lowercase());
                }
            }
            if [REMOVABLE, FIXED, REMOTE].contains(&kind) {
                starts.push(PathBuf::from(root));
            }
        }
        near.iter().for_each(|location| know(location));
        for server in servers.values() {
            for share in shares(server) {
                let share = format!(r"\\{server}\{share}");
                // It would be found twice.
                if !mapped.contains(&share.to_lowercase()) {
                    starts.push(PathBuf::from(share));
                }
            }
        }
        starts
    }
}

#[cfg(not(windows))]
mod places {
    pub fn starts(_near: &[String]) -> Vec<std::path::PathBuf> {
        Vec::new()
    }
}

/// Finds folders that hold a marker file, or most of the names of one of the
/// `wanted` folders. `near` are folders whose servers may share others as well.
#[tauri::command]
pub async fn find_folders(
    wanted: Vec<Vec<String>>,
    near: Vec<String>,
) -> Result<Vec<Found>, String> {
    in_background(move || Ok(find(&places::starts(&near), &wanted))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(root: &Path, path: &str) {
        fs::create_dir_all(root.join(path)).unwrap();
    }

    #[test]
    fn finds_marked_and_similar_folders_and_skips_the_rest() {
        let disk = tempfile::tempdir().unwrap();
        let root = disk.path();
        folder(root, "Media/Movies/Inside");
        fs::write(root.join("Media/Movies").join(MARKER), "marker").unwrap();
        // Below a library folder there is no other one.
        fs::write(root.join("Media/Movies/Inside").join(MARKER), "x").unwrap();
        for name in ["Friends", "סדרה", "Other"] {
            folder(root, &format!("Shows/{name}"));
        }
        folder(root, "Windows/Friends");
        folder(root, "a/b/c/d");
        fs::write(root.join("a/b/c/d").join(MARKER), "too deep").unwrap();

        let wanted = [vec!["friends".into(), "סדרה".into(), "gone".into()]];
        let found = find(&[root.to_path_buf(), root.join("offline")], &wanted);
        let at = |path: &str| root.join(path).to_str().unwrap().to_owned();
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found.contains(&Found {
            location: at("Shows"),
            marker: None,
            resembles: vec![0],
        }));
        let movies = found.iter().find(|one| one.marker.is_some()).unwrap();
        assert_eq!(movies.marker.as_deref(), Some("marker"));
        assert_eq!(
            Path::new(&movies.location),
            root.join("Media").join("Movies")
        );
    }

    #[test]
    fn a_large_disk_does_not_take_forever() {
        let disk = tempfile::tempdir().unwrap();
        for n in 0..20 {
            folder(disk.path(), &format!("{n}/Friends"));
        }
        let wanted = [HashSet::from(["friends".to_owned()])];
        assert_eq!(search(disk.path(), &wanted, 11).len(), 10);
    }

    #[test]
    fn servers_are_read_from_network_locations() {
        assert_eq!(server_of(r"\\PC\Movies\Old"), Some("PC"));
        for other in [r"D:\Movies", r"\\?\D:\Movies", r"\\"] {
            assert_eq!(server_of(other), None);
        }
    }

    /// Asks the real Windows. The drive it runs from must be there.
    #[cfg(windows)]
    #[test]
    fn drives_and_shares_are_listed() {
        let here = std::env::current_dir().unwrap();
        let starts = places::starts(&[r"\\localhost\any".into()]);
        assert!(
            starts.iter().any(|start| here.starts_with(start)),
            "{starts:?}"
        );
    }
}
