//! Finds programs, such as the usual media players, where they are normally installed.

use serde::Deserialize;
use std::path::PathBuf;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Preset {
    Mpc,
    Vlc,
    Custom,
}

/// Best first. MPC-HC and MPC-BE are both called MPC.
const MPC: [&str; 4] = ["mpc-hc64.exe", "mpc-be64.exe", "mpc-hc.exe", "mpc-be.exe"];
const MPC_FOLDERS: [&str; 6] = [
    "MPC-HC",
    "MPC-HC64",
    "K-Lite Codec Pack\\MPC-HC64",
    "MPC-BE x64",
    "MPC-BE",
    "K-Lite Codec Pack\\MPC-HC",
];
const VLC: [&str; 1] = ["vlc.exe"];
const VLC_FOLDERS: [&str; 1] = ["VideoLAN\\VLC"];

pub fn find(preset: Preset) -> Option<PathBuf> {
    let (programs, folders): (&[&str], &[&str]) = match preset {
        Preset::Mpc => (&MPC, &MPC_FOLDERS),
        Preset::Vlc => (&VLC, &VLC_FOLDERS),
        Preset::Custom => return None,
    };
    installed(programs, folders)
}

/// Where the installer of a program put it, by the names of its files and folders.
pub fn installed(programs: &[&str], folders: &[&str]) -> Option<PathBuf> {
    let bases: Vec<PathBuf> = ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    let usual = folders.iter().flat_map(|folder| {
        bases.iter().flat_map(move |base| {
            programs
                .iter()
                .map(move |program| base.join(folder).join(program))
        })
    });
    registered(programs)
        .into_iter()
        .chain(usual)
        .find(|path| path.is_absolute() && path.is_file())
}

/// Places noted in the registry, which also covers other drives.
#[cfg(windows)]
fn registered(programs: &[&str]) -> Vec<PathBuf> {
    use winreg::{enums::*, RegKey};
    let read = |hive, key: String, value: &str| {
        RegKey::predef(hive)
            .open_subkey(key)
            .and_then(|key| key.get_value::<String, _>(value))
            .ok()
            .map(|path| PathBuf::from(path.trim_matches('"')))
    };
    let mut found = Vec::new();
    for program in programs {
        let key = format!("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{program}");
        for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            found.extend(read(hive, key.clone(), ""));
        }
    }
    // MPC writes down where it last ran from, even without an installer.
    if programs == MPC.as_slice() {
        for key in ["Software\\MPC-HC\\MPC-HC", "Software\\MPC-BE"] {
            found.extend(read(HKEY_CURRENT_USER, key.into(), "ExePath"));
        }
    }
    found
}

#[cfg(not(windows))]
fn registered(_programs: &[&str]) -> Vec<PathBuf> {
    Vec::new()
}
