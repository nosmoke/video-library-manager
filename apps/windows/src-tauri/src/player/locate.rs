//! Finds programs, such as the usual media players, where they are normally installed.

use serde::Deserialize;
use std::path::PathBuf;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Preset {
    Mpc,
    Vlc,
    PotPlayer,
    Mpv,
    SmPlayer,
    KmPlayer,
    Gom,
    Wmp,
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

pub fn find(preset: Preset) -> Option<PathBuf> {
    let (programs, folders): (&[&str], &[&str]) = match preset {
        Preset::Mpc => (&MPC, &MPC_FOLDERS),
        Preset::Vlc => (&["vlc.exe"], &["VideoLAN\\VLC"]),
        Preset::PotPlayer => (
            &["PotPlayerMini64.exe", "PotPlayerMini.exe"],
            &["DAUM\\PotPlayer", "Kakao\\PotPlayer", "PotPlayer"],
        ),
        Preset::Mpv => (&["mpv.exe"], &["mpv"]),
        Preset::SmPlayer => (&["smplayer.exe"], &["SMPlayer"]),
        Preset::KmPlayer => (
            &["KMPlayer64.exe", "KMPlayer.exe"],
            &["KMPlayer 64X", "The KMPlayer", "KMPlayer"],
        ),
        Preset::Gom => (
            &["GOM64.exe", "GOM.exe"],
            &["GOM\\GOMPlayer", "GRETECH\\GomPlayer", "GOMPlayer"],
        ),
        Preset::Wmp => (&["wmplayer.exe"], &["Windows Media Player"]),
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde::de::{value::Error, IntoDeserializer};

    /// The names in localSettingsSchema, packages/core/src/format.ts.
    #[test]
    fn knows_every_player_of_the_settings() {
        for name in [
            "mpc",
            "vlc",
            "potplayer",
            "mpv",
            "smplayer",
            "kmplayer",
            "gom",
            "wmp",
            "custom",
        ] {
            let preset: Result<Preset, Error> = Preset::deserialize(name.into_deserializer());
            assert!(preset.is_ok(), "{name}");
        }
    }
}
