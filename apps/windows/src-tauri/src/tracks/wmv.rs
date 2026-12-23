//! WMV and ASF, whose header is a list of objects. Languages are not read.

use super::{wave_format, Tracks};
use std::io::{Read, Seek};

const HEADER: u128 = 0x75B22630_668E_11CF_A6D9_00AA0062CE6C;
const STREAM: u128 = 0xB7DC0791_A9B7_11CF_8EE6_00C00C205365;
const AUDIO: u128 = 0xF8699E40_5B4D_11CF_A8FD_00805F5C442B;
const LARGEST_HEADER: u64 = 4 << 20;

/// The first three parts of an ID are stored backwards.
fn id(data: &[u8]) -> Option<u128> {
    let mut bytes: [u8; 16] = data.get(..16)?.try_into().ok()?;
    bytes[..4].reverse();
    bytes[4..6].reverse();
    bytes[6..8].reverse();
    Some(u128::from_be_bytes(bytes))
}

fn size(data: &[u8]) -> Option<usize> {
    let size = u64::from_le_bytes(data.get(16..24)?.try_into().ok()?);
    usize::try_from(size).ok().filter(|&size| size >= 24)
}

pub fn read(input: &mut (impl Read + Seek)) -> Option<Tracks> {
    let mut head = vec![0; 30];
    input.read_exact(&mut head).ok()?;
    if id(&head)? != HEADER {
        return None;
    }
    let mut data = Vec::new();
    input
        .take((size(&head)? as u64).min(LARGEST_HEADER).saturating_sub(30))
        .read_to_end(&mut data)
        .ok()?;
    let mut tracks = Tracks::default();
    let mut rest = data.as_slice();
    while let (Some(kind), Some(size)) = (id(rest), size(rest)) {
        let Some((object, next)) = rest.split_at_checked(size) else {
            break;
        };
        if kind == STREAM && object.get(24..).and_then(id) == Some(AUDIO) {
            tracks
                .audio
                .push(wave_format(object.get(78..).unwrap_or_default()));
        }
        rest = next;
    }
    Some(tracks)
}
