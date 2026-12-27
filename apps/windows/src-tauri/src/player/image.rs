//! Opens the image of a DVD as a drive, as File Explorer does on a double-click.
//! Players then find the same files as on a real disc. It is only read.
//! Windows 11 allows it without administrator rights, tried in December 2026.
//! Windows Server does not.

#[cfg(not(windows))]
pub struct Image;

#[cfg(not(windows))]
impl Image {
    pub fn open(_: &std::path::Path) -> std::io::Result<Self> {
        Err(std::io::ErrorKind::Unsupported.into())
    }
    pub fn folder(&self) -> &std::path::Path {
        std::path::Path::new("")
    }
    pub fn close(self, _until_the_app_ends: bool) {}
}

#[cfg(windows)]
pub use windows::Image;

#[cfg(windows)]
mod windows {
    use std::{
        ffi::OsStr,
        io,
        os::windows::ffi::OsStrExt,
        path::{Path, PathBuf},
        ptr, thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        Storage::{
            FileSystem::{GetLogicalDrives, QueryDosDeviceW},
            Vhd::{
                AttachVirtualDisk, GetVirtualDiskPhysicalPath, OpenVirtualDisk,
                ATTACH_VIRTUAL_DISK_FLAG_READ_ONLY, OPEN_VIRTUAL_DISK_FLAG_NONE,
                VIRTUAL_DISK_ACCESS_READ, VIRTUAL_STORAGE_TYPE, VIRTUAL_STORAGE_TYPE_DEVICE_ISO,
                VIRTUAL_STORAGE_TYPE_VENDOR_MICROSOFT,
            },
        },
    };

    /// Windows gives the drive its letter a moment later.
    const TIME_TO_APPEAR: Duration = Duration::from_secs(20);

    /// Windows closes the drive when this is dropped, or when the app ends.
    struct Handle(HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: opened by `Image::open`, and closed only here.
            unsafe { CloseHandle(self.0) };
        }
    }

    pub struct Image {
        _handle: Handle,
        folder: PathBuf,
    }

    fn wide(text: &OsStr) -> Vec<u16> {
        text.encode_wide().chain([0]).collect()
    }

    fn text(units: &[u16]) -> String {
        let end = units.iter().position(|unit| *unit == 0);
        String::from_utf16_lossy(&units[..end.unwrap_or(units.len())])
    }

    fn check(code: u32) -> io::Result<()> {
        match code {
            0 => Ok(()),
            code => Err(io::Error::from_raw_os_error(code as i32)),
        }
    }

    impl Image {
        pub fn open(path: &Path) -> io::Result<Self> {
            let kind = VIRTUAL_STORAGE_TYPE {
                DeviceId: VIRTUAL_STORAGE_TYPE_DEVICE_ISO,
                VendorId: VIRTUAL_STORAGE_TYPE_VENDOR_MICROSOFT,
            };
            let path = wide(path.as_os_str());
            let mut handle = ptr::null_mut();
            // SAFETY: the path ends in 0, and everything outlives the call.
            check(unsafe {
                OpenVirtualDisk(
                    &kind,
                    path.as_ptr(),
                    VIRTUAL_DISK_ACCESS_READ,
                    OPEN_VIRTUAL_DISK_FLAG_NONE,
                    ptr::null(),
                    &mut handle,
                )
            })?;
            let handle = Handle(handle);
            // SAFETY: the handle is open, and the other values may be missing.
            check(unsafe {
                AttachVirtualDisk(
                    handle.0,
                    ptr::null_mut(),
                    ATTACH_VIRTUAL_DISK_FLAG_READ_ONLY,
                    0,
                    ptr::null(),
                    ptr::null(),
                )
            })?;
            let device = device(&handle)?;
            let since = Instant::now();
            loop {
                if let Some(folder) = dvd_on(&device) {
                    return Ok(Self {
                        _handle: handle,
                        folder,
                    });
                }
                if since.elapsed() > TIME_TO_APPEAR {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                thread::sleep(Duration::from_millis(100));
            }
        }

        /// The folder VIDEO_TS on the drive.
        pub fn folder(&self) -> &Path {
            &self.folder
        }

        /// Closes the drive, now or when the app ends.
        pub fn close(self, until_the_app_ends: bool) {
            if until_the_app_ends {
                std::mem::forget(self);
            }
        }
    }

    /// The name of the drive for Windows, such as "CDROM1".
    fn device(handle: &Handle) -> io::Result<String> {
        let mut path = [0u16; 260];
        let mut bytes = size_of_val(&path) as u32;
        // SAFETY: the size is that of `path`, in bytes.
        check(unsafe { GetVirtualDiskPhysicalPath(handle.0, &mut bytes, path.as_mut_ptr()) })?;
        let path = text(&path);
        Ok(path.rsplit('\\').next().unwrap_or_default().to_owned())
    }

    fn dvd_on(device: &str) -> Option<PathBuf> {
        // SAFETY: a plain call.
        let drives = unsafe { GetLogicalDrives() };
        (0..26u8)
            .filter(|index| drives >> index & 1 == 1)
            .map(|index| format!("{}:", char::from(b'A' + index)))
            .find(|drive| {
                let name = wide(OsStr::new(drive));
                let mut target = [0u16; 260];
                // SAFETY: the name ends in 0, and the size is that of `target`, in characters.
                let length = unsafe {
                    QueryDosDeviceW(name.as_ptr(), target.as_mut_ptr(), target.len() as u32)
                };
                // Such as "\Device\CdRom1".
                let target = text(&target);
                let target = target.rsplit('\\').next().unwrap_or_default();
                length > 0 && target.eq_ignore_ascii_case(device)
            })
            .map(|drive| PathBuf::from(format!("{drive}\\VIDEO_TS")))
            .filter(|folder| folder.is_dir())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::{fs, fs::File, process::Command};

        #[test]
        fn an_image_is_a_drive_until_it_is_dropped() {
            let root = tempfile::tempdir().unwrap();
            let packed = concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../../e2e/discs/dvd-image.tar.gz"
            );
            let unpacked = Command::new("tar")
                .args(["-xzf", "-"])
                .stdin(File::open(packed).unwrap())
                .current_dir(root.path())
                .status();
            assert!(unpacked.unwrap().success());
            let path = root.path().join("dvd.iso");
            let image = Image::open(&path).unwrap();
            let start = image.folder().join("VIDEO_TS.IFO");
            assert!(fs::read(&start).unwrap().starts_with(b"DVDVIDEO-VMG"));

            // A second player gets a drive of its own.
            let second = Image::open(&path).unwrap();
            assert_ne!(second.folder(), image.folder());
            assert!(second.folder().join("VIDEO_TS.IFO").is_file());
            drop(second);
            assert!(start.is_file());

            drop(image);
            let since = Instant::now();
            while start.is_file() {
                assert!(since.elapsed() < TIME_TO_APPEAR, "the drive stays");
                thread::sleep(Duration::from_millis(100));
            }
            fs::write(&path, b"no image").unwrap();
            assert!(Image::open(&path).is_err());
        }
    }
}
