//! Starts the app when the person signs in to Windows. Windows keeps this in
//! the registry of that person, so nothing here needs an administrator.

/// The former name of the app, so that an update keeps the choice. Nobody sees it.
/// installer-hooks.nsh removes it when the app is uninstalled.
#[cfg(windows)]
const NAME: &str = "Video Library Manager";

#[cfg(windows)]
mod registry {
    use super::NAME;
    use std::{io, path::Path};
    use winreg::{enums::*, RegKey};

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Where Task Manager and Settings note the apps that were turned off there.
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    fn missing_is_fine(result: io::Result<()>) -> io::Result<()> {
        match result {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            other => other,
        }
    }

    fn remove(root: &RegKey, key: &str) -> io::Result<()> {
        missing_is_fine(
            root.open_subkey_with_flags(key, KEY_SET_VALUE)
                .and_then(|key| key.delete_value(NAME)),
        )
    }

    pub fn is_on(root: &RegKey) -> bool {
        let listed = root
            .open_subkey(RUN)
            .and_then(|key| key.get_value::<String, _>(NAME))
            .is_ok();
        // An odd first byte means that it was turned off there.
        let turned_off = root
            .open_subkey(APPROVED)
            .and_then(|key| key.get_raw_value(NAME))
            .is_ok_and(|value| value.bytes.first().is_some_and(|first| first % 2 == 1));
        listed && !turned_off
    }

    pub fn set(root: &RegKey, program: &Path, on: bool) -> io::Result<()> {
        if on {
            let (key, _) = root.create_subkey(RUN)?;
            // Without quotes, Windows could take a part of a path with spaces for the program.
            key.set_value(NAME, &format!("\"{}\"", program.display()))?;
        } else {
            remove(root, RUN)?;
        }
        remove(root, APPROVED)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use winreg::RegValue;

        #[test]
        fn is_turned_on_and_off_also_after_task_manager() {
            let user = RegKey::predef(HKEY_CURRENT_USER);
            let place = format!(r"Software\vlm-test-{}", std::process::id());
            let (root, _) = user.create_subkey(&place).unwrap();
            let program = Path::new(r"C:\Some Folder\app.exe");

            assert!(!is_on(&root));
            set(&root, program, false).unwrap();
            set(&root, program, true).unwrap();
            assert!(is_on(&root));
            let command: String = root.open_subkey(RUN).unwrap().get_value(NAME).unwrap();
            assert_eq!(command, r#""C:\Some Folder\app.exe""#);

            let (approved, _) = root.create_subkey(APPROVED).unwrap();
            let turned_off = RegValue {
                vtype: REG_BINARY,
                bytes: vec![3, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8].into(),
            };
            approved.set_raw_value(NAME, &turned_off).unwrap();
            assert!(!is_on(&root));
            set(&root, program, true).unwrap();
            assert!(is_on(&root));
            set(&root, program, false).unwrap();
            assert!(!is_on(&root));

            user.delete_subkey_all(&place).unwrap();
        }
    }
}

/// Reads it from Windows each time, because it can be changed there too.
#[tauri::command]
pub fn starts_with_windows() -> bool {
    #[cfg(windows)]
    return registry::is_on(&winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER));
    #[cfg(not(windows))]
    false
}

#[tauri::command]
pub fn set_starts_with_windows(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    return std::env::current_exe()
        .and_then(|program| {
            let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
            registry::set(&user, &program, on)
        })
        .map_err(|error| error.to_string());
    #[cfg(not(windows))]
    Err(format!("only Windows can do this, not turn it {on}"))
}
