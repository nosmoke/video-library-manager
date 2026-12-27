//! Finds out whether a picture is HDR. Most files say so in their list of
//! tracks. For the others, the description that begins each HEVC video does
//! (ITU-T H.265, "sequence parameter set").

use super::Hdr;

/// The parts of an HEVC video are numbered by what they hold.
const DESCRIPTION: u8 = 33;
/// More than any real description has.
const LARGEST_DESCRIPTION: usize = 4096;

/// By the number for the "transfer characteristics" that all formats share (ITU-T H.273).
pub fn from_transfer(number: u64) -> Option<Hdr> {
    // PQ, which HDR10 and HDR10+ use too, and HLG of television.
    matches!(number, 16 | 18).then_some(Hdr::Hdr)
}

/// The names that MP4 and MKV give to the details of Dolby Vision.
pub fn is_dolby_vision(name: &[u8]) -> bool {
    [b"dvcC", b"dvvC", b"dvwC"].iter().any(|one| name == *one)
}

/// From the "decoder configuration" that MP4 and MKV keep outside of the video.
pub fn from_configuration(data: &[u8]) -> Option<Hdr> {
    let mut rest = data.get(23..)?;
    for _ in 0..data[22] {
        let (&[kind, high, low], after) = rest.split_first_chunk()?;
        rest = after;
        for _ in 0..u16::from_be_bytes([high, low]) {
            let (&[high, low], after) = rest.split_first_chunk()?;
            let (part, next) = after.split_at_checked(u16::from_be_bytes([high, low]).into())?;
            if kind & 0x3F == DESCRIPTION {
                return from_transfer(transfer(part)?);
            }
            rest = next;
        }
    }
    None
}

/// From the video itself, as television recordings and discs hold it.
pub fn from_video(data: &[u8]) -> Option<Hdr> {
    let at = data.windows(4).position(|start| {
        start[..3] == [0, 0, 1] && start[3] & 0x80 == 0 && start[3] >> 1 == DESCRIPTION
    })?;
    let part = &data[at + 3..];
    from_transfer(transfer(&part[..part.len().min(LARGEST_DESCRIPTION)])?)
}

struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}

impl Bits<'_> {
    fn bit(&mut self) -> Option<bool> {
        let byte = self.data.get(self.at / 8)?;
        let bit = byte >> (7 - self.at % 8) & 1 == 1;
        self.at += 1;
        Some(bit)
    }

    fn take(&mut self, count: u32) -> Option<u64> {
        (0..count).try_fold(0, |all, _| Some(all << 1 | u64::from(self.bit()?)))
    }

    /// A number that has as many bits after its first 1 as there are zeros before it.
    fn number(&mut self) -> Option<u64> {
        let mut zeros = 0;
        while !self.bit()? {
            zeros += 1;
            if zeros > 32 {
                return None;
            }
        }
        Some((1 << zeros) - 1 + self.take(zeros)?)
    }

    fn numbers(&mut self, count: u64) -> Option<()> {
        (0..count).try_for_each(|_| self.number().map(drop))
    }
}

/// The "transfer characteristics" are near the end, so everything before them has to be read.
fn transfer(part: &[u8]) -> Option<u64> {
    // A 3 after two zeros only keeps the data from looking like the start of a part.
    let mut data = Vec::with_capacity(part.len());
    let mut zeros = 0;
    for &byte in part.get(2..)? {
        zeros = match byte {
            0 => zeros + 1,
            3 if zeros >= 2 => {
                zeros = 0;
                continue;
            }
            _ => 0,
        };
        data.push(byte);
    }
    let mut bits = Bits { data: &data, at: 0 };
    bits.take(4)?;
    let layers = bits.take(3)?;
    bits.bit()?;
    skip_profile(&mut bits, layers)?;
    bits.number()?;
    if bits.number()? == 3 {
        bits.bit()?;
    }
    bits.numbers(2)?;
    if bits.bit()? {
        bits.numbers(4)?;
    }
    bits.numbers(2)?;
    let order_bits = u32::try_from(bits.number()?).ok()? + 4;
    let described = if bits.bit()? { layers + 1 } else { 1 };
    bits.numbers(3 * described + 6)?;
    if bits.bit()? && bits.bit()? {
        skip_scaling(&mut bits)?;
    }
    bits.take(2)?;
    if bits.bit()? {
        bits.take(8)?;
        bits.numbers(2)?;
        bits.bit()?;
    }
    skip_references(&mut bits)?;
    if bits.bit()? {
        for _ in 0..bits.number()? {
            bits.take(order_bits + 1)?;
        }
    }
    bits.take(2)?;
    // From here on it is about how to show the video.
    if !bits.bit()? {
        return None;
    }
    if bits.bit()? && bits.take(8)? == 255 {
        bits.take(32)?;
    }
    if bits.bit()? {
        bits.bit()?;
    }
    if !bits.bit()? {
        return None;
    }
    bits.take(4)?;
    if !bits.bit()? {
        return None;
    }
    bits.take(8)?;
    bits.take(8)
}

fn skip_profile(bits: &mut Bits, layers: u64) -> Option<()> {
    bits.take(96)?;
    if layers == 0 {
        return Some(());
    }
    let mut size = 0;
    for layer in 0..8 {
        let (has_profile, has_level) = (bits.bit()?, bits.bit()?);
        if layer < layers {
            size += if has_profile { 88 } else { 0 } + if has_level { 8 } else { 0 };
        }
    }
    bits.take(size).map(drop)
}

fn skip_scaling(bits: &mut Bits) -> Option<()> {
    for size in 0..4 {
        for _ in 0..if size == 3 { 2 } else { 6 } {
            if bits.bit()? {
                bits.numbers(if size > 1 { 1 } else { 0 } + 64.min(16 << (2 * size)))?;
            } else {
                bits.number()?;
            }
        }
    }
    Some(())
}

/// The sets of pictures that others are made from. Each can be told by its difference to the last.
fn skip_references(bits: &mut Bits) -> Option<()> {
    let mut last = 0;
    for index in 0..bits.number()? {
        if index > 0 && bits.bit()? {
            bits.bit()?;
            bits.number()?;
            let mut count = 0;
            for _ in 0..=last {
                // The second bit is there only when the first is not set.
                if bits.bit()? || bits.bit()? {
                    count += 1;
                }
            }
            last = count;
        } else {
            last = bits.number()?.checked_add(bits.number()?)?;
            // No video may have more.
            if last > 32 {
                return None;
            }
            for _ in 0..last {
                bits.number()?;
                bits.bit()?;
            }
        }
    }
    Some(())
}
