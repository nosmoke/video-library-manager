//! Looks for library folders that this PC may reach at another place than the
//! PC they are on: another drive letter, a mapped drive or a network share.
//! Which library folder a found one is, is decided in apps/ui/src/folder-finder.ts.

use crate::scan::{in_background, MARKER, SYSTEM_FOLDERS};
use serde::Serialize;
use std::{
    collections::{HashSet, VecDeque},
    fs, io,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

/// How far below a drive or share a library folder is looked for.
const DEPTH: usize = 3;
/// Folders opened on each drive or share, so that a large one ends in good time.
const FOLDERS: usize = 5_000;
/// After this, a search ends with what it has found.
const TIME: Duration = Duration::from_secs(60);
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

/// What was found in one drive, server or folder.
#[derive(Debug, Default, Serialize)]
pub struct Search {
    found: Vec<Found>,
    /// False when it was too large to look everywhere.
    complete: bool,
}

/// Looks in `start` and the folders below it, the nearest first. Fails when
/// `start` itself cannot be opened.
fn search(
    start: &Path,
    wanted: &[HashSet<String>],
    limit: usize,
    until: Instant,
) -> io::Result<Search> {
    fs::read_dir(start)?;
    let mut found = Vec::new();
    let mut waiting = VecDeque::from([(start.to_path_buf(), 0)]);
    let mut opened = 0;
    while let Some((folder, depth)) = waiting.pop_front() {
        if opened == limit || Instant::now() >= until {
            return Ok(Search {
                found,
                complete: false,
            });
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
    Ok(Search {
        found,
        complete: true,
    })
}

/// Looks in several places at once. Fails when none of them can be opened.
fn search_all(starts: &[PathBuf], wanted: &[Vec<String>]) -> io::Result<Search> {
    let wanted: Vec<HashSet<String>> = wanted
        .iter()
        .map(|names| names.iter().map(|name| name.to_lowercase()).collect())
        .collect();
    let until = Instant::now() + TIME;
    let results: Vec<_> = thread::scope(|scope| {
        let searches: Vec<_> = starts
            .iter()
            .map(|start| scope.spawn(|| search(start, &wanted, FOLDERS, until)))
            .collect();
        searches
            .into_iter()
            .map(|search| search.join().expect("a search does not panic"))
            .collect()
    });
    let mut all = Search {
        found: Vec::new(),
        complete: true,
    };
    let mut failure = None;
    let mut opened = false;
    for result in results {
        match result {
            Ok(one) => {
                opened = true;
                all.complete &= one.complete;
                all.found.extend(one.found);
            }
            Err(error) => failure = Some(error),
        }
    }
    match failure {
        Some(error) if !opened => Err(error),
        _ => Ok(all),
    }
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

/// "\\\\PC" → "PC", and nothing for a folder on it.
fn bare_server(place: &str) -> Option<&str> {
    let place = place.trim_end_matches('\\');
    server_of(place).filter(|server| place.len() == server.len() + 2)
}

#[cfg(windows)]
mod places {
    use super::server_of;
    use std::{collections::BTreeMap, io, path::PathBuf};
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

    /// The folders that a server shares openly. Fails if it does not answer.
    fn shares(server: &str) -> io::Result<Vec<String>> {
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
            if result != 0 {
                return Err(io::Error::from_raw_os_error(result as i32));
            }
        }
        Ok(names)
    }

    /// The drives of this PC, with the share behind each mapped one.
    fn drives() -> Vec<(String, Option<String>)> {
        let present = unsafe { GetLogicalDrives() };
        ('A'..='Z')
            .filter(|&letter| present & (1 << (letter as u32 - 65)) != 0)
            .filter_map(|letter| {
                let root = format!("{letter}:\\");
                let kind = unsafe { GetDriveTypeW(&HSTRING::from(&root)) };
                let share = (kind == REMOTE)
                    .then(|| share_of(&format!("{letter}:")))
                    .flatten();
                [REMOVABLE, FIXED, REMOTE]
                    .contains(&kind)
                    .then_some((root, share))
            })
            .collect()
    }

    /// Every drive, and the servers that this PC uses already.
    pub fn all(near: &[String]) -> Vec<String> {
        let mut servers = BTreeMap::new();
        let mut places = Vec::new();
        let drives = drives();
        let shares = drives.iter().filter_map(|(_, share)| share.as_ref());
        for location in shares.chain(near) {
            if let Some(server) = server_of(location) {
                servers.insert(server.to_lowercase(), format!(r"\\{server}"));
            }
        }
        places.extend(drives.into_iter().map(|(root, _)| root));
        places.extend(servers.into_values());
        places
    }

    /// What a server shares, without what this PC has as a drive: that would be found twice.
    pub fn on_server(server: &str) -> io::Result<Vec<PathBuf>> {
        let mapped: Vec<_> = drives()
            .into_iter()
            .filter_map(|(_, share)| Some(share?.to_lowercase()))
            .collect();
        Ok(shares(server)?
            .into_iter()
            .map(|share| format!(r"\\{server}\{share}"))
            .filter(|share| !mapped.contains(&share.to_lowercase()))
            .map(PathBuf::from)
            .collect())
    }
}

#[cfg(not(windows))]
mod places {
    pub fn all(_near: &[String]) -> Vec<String> {
        Vec::new()
    }
    pub fn on_server(_server: &str) -> std::io::Result<Vec<std::path::PathBuf>> {
        Ok(Vec::new())
    }
}

/// Where library folders of other PCs may be: drives such as "M:\", and
/// servers such as "\\PC". `near` are folders whose servers count too.
#[tauri::command]
pub async fn places_to_search(near: Vec<String>) -> Result<Vec<String>, String> {
    in_background(move || Ok(places::all(&near))).await
}

/// Looks in one drive, server or folder for folders that hold a marker file, or
/// most of the names of one of the `wanted` folders.
#[tauri::command]
pub async fn search_place(place: String, wanted: Vec<Vec<String>>) -> Result<Search, String> {
    in_background(move || match bare_server(&place) {
        Some(server) => search_all(&places::on_server(server)?, &wanted),
        None => search_all(&[PathBuf::from(place)], &wanted),
    })
    .await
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
        let offline = root.join("offline");
        let result = search_all(&[root.to_path_buf(), offline.clone()], &wanted).unwrap();
        assert!(result.complete);
        assert!(search_all(&[offline], &wanted).is_err());
        let found = result.found;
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
        let later = Instant::now() + TIME;
        let some = search(disk.path(), &wanted, 11, later).unwrap();
        assert_eq!((some.found.len(), some.complete), (10, false));
        let late = search(disk.path(), &wanted, 11, Instant::now()).unwrap();
        assert_eq!((late.found.len(), late.complete), (0, false));
        assert!(search(disk.path(), &wanted, 99, later).unwrap().complete);
    }

    #[test]
    fn servers_are_read_from_network_locations() {
        assert_eq!(server_of(r"\\PC\Movies\Old"), Some("PC"));
        for other in [r"D:\Movies", r"\\?\D:\Movies", r"\\"] {
            assert_eq!(server_of(other), None);
        }
        assert_eq!(bare_server(r"\\PC"), Some("PC"));
        assert_eq!(bare_server(r"\\PC\"), Some("PC"));
        assert_eq!(bare_server(r"\\PC\Movies"), None);
        assert_eq!(bare_server(r"D:\"), None);
    }

    /// Asks the real Windows. The drive it runs from must be there.
    #[cfg(windows)]
    #[test]
    fn drives_and_servers_are_listed() {
        let here = std::env::current_dir().unwrap();
        let places = places::all(&[r"\\localhost\any".into()]);
        assert!(
            places.iter().any(|place| here.starts_with(place)),
            "{places:?}"
        );
        assert!(places.contains(&r"\\localhost".to_owned()), "{places:?}");
        assert!(places::on_server("no-such-server.invalid").is_err());
    }
}
