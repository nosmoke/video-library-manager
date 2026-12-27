//! Copies of a whole DVD in one .iso file. DVDs carry two file systems, and this
//! reads the simpler one, ISO 9660 (ECMA-119), which every DVD-Video must have.

use super::{is_dvd_folder, is_dvd_part, modified_at, Part};
use std::{
    fs::File,
    io::{self, ErrorKind, Read, Seek, SeekFrom},
    path::Path,
};

const SECTOR: u64 = 2048;
/// The first sector that describes the disc.
const DESCRIPTION: u64 = 16;
/// Where the description has the entry of the outermost folder.
const ROOT: usize = 156;
/// The list of files of a DVD fits in a few sectors. A damaged image can claim anything.
const LARGEST_FOLDER: u64 = 1 << 20;

/// A file or folder inside the image.
struct Entry {
    name: String,
    start: u64,
    size: u64,
    is_folder: bool,
}

fn le32(data: &[u8], at: usize) -> Option<u64> {
    let bytes = data.get(at..at + 4)?;
    Some(u32::from_le_bytes(bytes.try_into().ok()?).into())
}

fn entry(record: &[u8]) -> Option<Entry> {
    let length = usize::from(*record.get(32)?);
    let name = String::from_utf8_lossy(record.get(33..33 + length)?).into_owned();
    Some(Entry {
        // "VTS_01_1.VOB;1", where the number is a version.
        name: name.split(';').next().unwrap_or_default().to_owned(),
        start: le32(record, 2)? * SECTOR,
        size: le32(record, 10)?,
        is_folder: record.get(25)? & 2 != 0,
    })
}

fn read_at(file: &mut File, start: u64, size: u64) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    file.seek(SeekFrom::Start(start))?;
    file.take(size).read_to_end(&mut data)?;
    if data.len() as u64 == size {
        Ok(data)
    } else {
        Err(ErrorKind::UnexpectedEof.into())
    }
}

fn list(file: &mut File, folder: &Entry) -> io::Result<Vec<Entry>> {
    let data = read_at(file, folder.start, folder.size.min(LARGEST_FOLDER))?;
    let mut entries = Vec::new();
    // An entry never crosses into the next sector. The rest of a sector is empty.
    for sector in data.chunks(SECTOR as usize) {
        let mut rest = sector;
        while let Some(length @ 1..) = rest.first().map(|length| usize::from(*length)) {
            let Some(record) = rest.get(..length) else {
                break;
            };
            entries.extend(entry(record));
            rest = &rest[length..];
        }
    }
    Ok(entries)
}

/// The files of the DVD in an image. None for an image of anything else, and
/// for one that is not all there yet.
pub fn parts(path: &Path) -> io::Result<Vec<Part>> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    match dvd_files(&mut file) {
        Ok(files) => {
            let parts: Vec<Part> = files
                .into_iter()
                .map(|entry| Part {
                    name: entry.name.to_lowercase(),
                    path: path.to_owned(),
                    start: entry.start,
                    size: entry.size,
                    modified_at: modified_at(&metadata),
                })
                .collect();
            let is_whole = |part: &Part| part.start + part.size <= metadata.len();
            let all = parts.iter().filter(|part| part.is_video()).all(is_whole);
            Ok(if all { parts } else { Vec::new() })
        }
        Err(error) if error.kind() == ErrorKind::UnexpectedEof => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

fn dvd_files(file: &mut File) -> io::Result<Vec<Entry>> {
    let description = read_at(file, DESCRIPTION * SECTOR, SECTOR)?;
    if !description.starts_with(b"\x01CD001") {
        return Ok(Vec::new());
    }
    let Some(root) = entry(&description[ROOT..]) else {
        return Ok(Vec::new());
    };
    let folders = list(file, &root)?;
    let Some(dvd) = folders
        .iter()
        .find(|entry| entry.is_folder && is_dvd_folder(&entry.name))
    else {
        return Ok(Vec::new());
    };
    let mut files = list(file, dvd)?;
    files.retain(|entry| !entry.is_folder && is_dvd_part(&entry.name, true));
    files.sort_by_cached_key(|entry| entry.name.to_lowercase());
    Ok(files)
}
