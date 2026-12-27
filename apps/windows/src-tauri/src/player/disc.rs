//! Copies of discs in the library: a DVD or a Blu-ray as a folder of files, or
//! a DVD as an image.
//! Each player wants to be told in its own way which part of it to open.

use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Dvd,
    BluRay,
}

#[derive(Debug, PartialEq)]
pub struct Disc {
    pub kind: Kind,
    /// Holds VIDEO_TS.IFO for a DVD, and is BDMV for a Blu-ray. The file itself for
    /// an image, which VLC opens like a folder. Other players get the drive that it
    /// is opened as; see image.rs.
    pub folder: PathBuf,
}

pub use crate::disc::is_image;

impl Disc {
    /// The library names a disc by its folder, `VIDEO_TS` or `BDMV`. A DVD
    /// without one, its files lying loose, is named by its `VIDEO_TS.IFO`.
    pub fn of(path: &Path) -> Option<Self> {
        let name = path.file_name()?.to_str()?;
        let (kind, folder) = if name.eq_ignore_ascii_case("VIDEO_TS") {
            (Kind::Dvd, path)
        } else if name.eq_ignore_ascii_case("VIDEO_TS.IFO") {
            (Kind::Dvd, path.parent()?)
        } else if name.eq_ignore_ascii_case("BDMV") {
            (Kind::BluRay, path)
        } else if is_image(name) {
            (Kind::Dvd, path)
        } else {
            return None;
        };
        let folder = folder.to_path_buf();
        Some(Self { kind, folder })
    }

    /// The file that a disc starts with. Most players open the disc when given it.
    pub fn first_file(&self) -> PathBuf {
        self.folder.join(match self.kind {
            Kind::Dvd => "VIDEO_TS.IFO",
            Kind::BluRay => "index.bdmv",
        })
    }

    /// VLC opens a disc only by an address, such as `dvd:///D:/Movies/Up/VIDEO_TS`.
    pub fn vlc_address(&self) -> String {
        let (scheme, folder) = match self.kind {
            Kind::Dvd => ("dvd", self.folder.as_path()),
            // VLC looks for BDMV by itself.
            Kind::BluRay => ("bluray", self.folder.parent().unwrap_or(&self.folder)),
        };
        let path = folder.to_string_lossy().replace('\\', "/");
        // A network path brings its own two slashes, before the name of the other PC.
        let start = match (path.starts_with("//"), path.starts_with('/')) {
            (true, _) => "",
            (false, true) => "//",
            (false, false) => "///",
        };
        let mut address = format!("{scheme}:{start}");
        for byte in path.bytes() {
            // Also `#`, after which VLC expects the number of a title.
            if byte.is_ascii_alphanumeric() || b"/:-._~".contains(&byte) {
                address.push(char::from(byte));
            } else {
                address.push_str(&format!("%{byte:02X}"));
            }
        }
        address
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_discs_by_their_folder() {
        let movie = Path::new("Up");
        let dvd = |folder: PathBuf| {
            Some(Disc {
                kind: Kind::Dvd,
                folder,
            })
        };
        let folder = movie.join("Video_ts");
        assert_eq!(Disc::of(&folder), dvd(folder.clone()));
        assert_eq!(Disc::of(&movie.join("video_ts.ifo")), dvd(movie.into()));
        assert_eq!(
            Disc::of(&movie.join("BDMV")).map(|disc| disc.first_file()),
            Some(movie.join("BDMV").join("index.bdmv"))
        );
        let image = movie.join("Up.ISO");
        assert_eq!(Disc::of(&image), dvd(image.clone()));
        for other in ["Up.mkv", "VTS_01_0.IFO", "VIDEO_TS.mkv", "index.bdmv"] {
            assert_eq!(Disc::of(&movie.join(other)), None, "{other}");
        }
    }

    #[test]
    fn gives_vlc_an_address() {
        let address = |kind, folder: &str| {
            let folder = folder.into();
            Disc { kind, folder }.vlc_address()
        };
        assert_eq!(
            address(Kind::Dvd, "D:\\100% #1, é\\VIDEO_TS"),
            "dvd:///D:/100%25%20%231%2C%20%C3%A9/VIDEO_TS"
        );
        assert_eq!(
            address(Kind::Dvd, "\\\\nas\\Movies\\Up"),
            "dvd://nas/Movies/Up"
        );
        assert_eq!(
            address(Kind::BluRay, "/movies/Up/BDMV"),
            "bluray:///movies/Up"
        );
    }

    #[cfg(windows)]
    #[test]
    fn gives_vlc_the_folder_above_a_blu_ray() {
        let disc = Disc::of(Path::new("D:\\Up\\BDMV")).unwrap();
        assert_eq!(disc.vlc_address(), "bluray:///D:/Up");
    }
}
