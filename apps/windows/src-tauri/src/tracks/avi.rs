//! AVI, which is made of RIFF chunks. It has no place for languages.

use super::{text, wave_format, Audio, Tracks};
use std::io::{Read, Seek};

/// The list of streams comes first and is a few KB.
const LARGEST_HEAD: u64 = 1 << 20;

fn chunks(mut data: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    std::iter::from_fn(move || {
        let (head, rest) = data.split_at_checked(8)?;
        let size = u32::from_le_bytes(head[4..].try_into().ok()?) as usize;
        let content = &rest[..size.min(rest.len())];
        // Chunks begin at even places.
        data = rest.get(size.checked_add(size & 1)?..).unwrap_or_default();
        Some((&head[..4], content))
    })
}

/// The content of a list of this kind, without its name.
fn list<'a>((name, content): (&[u8], &'a [u8]), kind: &[u8; 4]) -> Option<&'a [u8]> {
    (name == b"LIST").then(|| content.strip_prefix(kind))?
}

pub fn read(input: &mut (impl Read + Seek)) -> Option<Tracks> {
    let mut head = Vec::new();
    input.take(LARGEST_HEAD).read_to_end(&mut head).ok()?;
    if !head.starts_with(b"RIFF") || head.get(8..12)? != b"AVI " {
        return None;
    }
    let streams = chunks(&head[12..]).find_map(|chunk| list(chunk, b"hdrl"))?;
    let audio = chunks(streams)
        .filter_map(|chunk| list(chunk, b"strl"))
        .filter_map(|stream| {
            let find = |wanted: &[u8]| chunks(stream).find(|(name, _)| *name == wanted);
            if !find(b"strh")?.1.starts_with(b"auds") {
                return None;
            }
            Some(Audio {
                title: find(b"strn").and_then(|(_, name)| text(name)),
                ..wave_format(find(b"strf")?.1)
            })
        })
        .collect();
    Some(Tracks {
        audio,
        subtitles: Vec::new(),
    })
}
