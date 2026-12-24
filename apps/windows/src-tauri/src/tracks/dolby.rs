//! Finds out whether Dolby audio is Atmos. No list of tracks tells it, only the
//! audio itself: TrueHD has a fourth part for it, and Dolby Digital Plus a mark
//! in the header of each frame (ETSI TS 103 420).

/// The marks that begin a TrueHD header, with four other bytes between them.
const TRUEHD: [u8; 4] = [0xF8, 0x72, 0x6F, 0xBA];
const TRUEHD_SIGNATURE: [u8; 2] = [0xB7, 0x52];
const PLUS: [u8; 2] = [0x0B, 0x77];

pub fn may_be_atmos(codec: &str) -> bool {
    ["TrueHD", "E-AC-3"].contains(&codec)
}

/// `None` when `data` has no complete header, so that more of the track is needed.
pub fn is_atmos(codec: &str, data: &[u8]) -> Option<bool> {
    match codec {
        "TrueHD" => data.windows(18).find_map(|header| {
            (header.starts_with(&TRUEHD) && header[8..10] == TRUEHD_SIGNATURE)
                .then(|| header[16] >> 4 == 4 && header[17] & 0x80 != 0)
        }),
        "E-AC-3" => {
            let mut found = None;
            let mut rest = data;
            while let Some(at) = rest.windows(2).position(|part| part == PLUS) {
                rest = &rest[at..];
                let Some((size, has_mark)) = plus_frame(rest) else {
                    rest = &rest[1..];
                    continue;
                };
                // Further channels are in frames of their own, which may have it instead.
                found = Some(found == Some(true) || has_mark);
                rest = rest.get(size..).unwrap_or_default();
            }
            found
        }
        _ => None,
    }
}

struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}

impl Bits<'_> {
    fn take(&mut self, count: usize) -> Option<usize> {
        let mut value = 0;
        for _ in 0..count {
            let byte = self.data.get(self.at / 8)?;
            value = value << 1 | usize::from(byte >> (7 - self.at % 8) & 1);
            self.at += 1;
        }
        Some(value)
    }
    fn flag(&mut self) -> Option<bool> {
        self.take(1).map(|bit| bit == 1)
    }
    /// A flag, and after it `count` more bits if it is set.
    fn optional(&mut self, count: usize) -> Option<()> {
        if self.flag()? {
            self.take(count)?;
        }
        Some(())
    }
}

/// The size of a Dolby Digital Plus frame and whether it has the mark, which is
/// at the end of its header (ETSI TS 102 366, annex E.1.2.2).
fn plus_frame(data: &[u8]) -> Option<(usize, bool)> {
    let mut bits = Bits { data, at: 16 };
    let kind = bits.take(2)?;
    bits.take(3)?;
    let size = (bits.take(11)? + 1) * 2;
    let is_slow = bits.take(2)? == 3;
    let blocks = bits.take(2)?;
    let blocks = if is_slow { 6 } else { [1, 2, 3, 6][blocks] };
    let mode = bits.take(3)?;
    let has_bass = bits.flag()?;
    // Others are plain Dolby Digital, or chance.
    if !(11..=16).contains(&bits.take(5)?) || kind == 3 {
        return None;
    }
    let programs = if mode == 0 { 2 } else { 1 };
    for _ in 0..programs {
        bits.take(5)?;
        bits.optional(8)?;
    }
    if kind == 1 {
        bits.optional(16)?;
    }
    if bits.flag()? {
        mixing(&mut bits, kind, mode, has_bass, blocks)?;
    }
    if bits.flag()? {
        bits.take(5)?;
        if mode == 2 {
            bits.take(4)?;
        }
        if mode >= 6 {
            bits.take(2)?;
        }
        for _ in 0..programs {
            bits.optional(8)?;
        }
        if !is_slow {
            bits.take(1)?;
        }
    }
    if kind == 0 && blocks != 6 {
        bits.take(1)?;
    }
    if kind == 2 && (blocks == 6 || bits.flag()?) {
        bits.take(6)?;
    }
    let has_mark = bits.flag()? && {
        bits.take(6 + 7)?;
        bits.flag()?
    };
    Some((size, has_mark))
}

fn mixing(bits: &mut Bits, kind: usize, mode: usize, has_bass: bool, blocks: usize) -> Option<()> {
    if mode > 2 {
        bits.take(2)?;
        if mode & 1 != 0 {
            bits.take(6)?;
        }
        if mode & 4 != 0 {
            bits.take(6)?;
        }
    }
    if has_bass {
        bits.optional(5)?;
    }
    if kind != 0 {
        return Some(());
    }
    let programs = if mode == 0 { 2 } else { 1 };
    for _ in 0..=programs {
        bits.optional(6)?;
    }
    match bits.take(2)? {
        1 => bits.take(5)?,
        2 => bits.take(12)?,
        3 => {
            let size = bits.take(5)? + 2;
            bits.take(size * 8)?
        }
        _ => 0,
    };
    if mode < 2 {
        for _ in 0..programs {
            bits.optional(14)?;
        }
    }
    if bits.flag()? {
        for _ in 0..blocks {
            if blocks == 1 {
                bits.take(5)?;
            } else {
                bits.optional(5)?;
            }
        }
    }
    Some(())
}

/// The headers that the tests of each format use.
#[cfg(test)]
pub mod samples {
    /// A frame of Dolby Digital Plus 5.1 with all optional parts, filled up to 64 bytes.
    pub fn plus(is_atmos: bool) -> Vec<u8> {
        let header = [
            "0000101101110111", // begins
            "00",
            "000",
            "00000011111", // 64 bytes
            "00",
            "11", // six blocks
            "111",
            "1", // 5.1
            "10000",
            "11111",
            "111111111", // compression
            "1",         // mixing
            "01",
            "100100",
            "100100",
            "101010",
            "1000000",
            "0",
            "11",
            "00001", // 3 more bytes
            "101010101010101010101010",
            "1",
            "1111110111111000",
            "1", // about the content
            "00011",
            "00",
            "101010101",
            "0",
            if is_atmos { "1" } else { "0" },
            "000001",
            "00000001",
            "00010000",
        ]
        .concat();
        let mut frame: Vec<u8> = header
            .as_bytes()
            .chunks(8)
            .map(|bits| {
                (0..8).fold(0, |byte, at| {
                    byte << 1 | u8::from(bits.get(at) == Some(&b'1'))
                })
            })
            .collect();
        frame.resize(64, 0);
        frame
    }

    /// The beginning of TrueHD 7.1.
    pub fn truehd(is_atmos: bool) -> Vec<u8> {
        let mut unit = vec![
            0xC0, 0x30, 0x12, 0x34, 0xF8, 0x72, 0x6F, 0xBA, 0, 0x17, 0x80, 0x4F,
        ];
        unit.extend([0xB7, 0x52, 0, 0, 0, 0, 0x81, 0x2C]);
        unit.extend(if is_atmos { [0x41, 0xBC] } else { [0x31, 0x3C] });
        unit.resize(80, 0);
        unit
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atmos_is_told_from_the_audio() {
        for is_so in [true, false] {
            assert_eq!(is_atmos("E-AC-3", &samples::plus(is_so)), Some(is_so));
            assert_eq!(is_atmos("TrueHD", &samples::truehd(is_so)), Some(is_so));
        }
    }

    #[test]
    fn every_frame_of_dolby_digital_plus_counts() {
        let mut data = b"\0\0\x01 a header of the file \x0B\x77".to_vec();
        data.extend(samples::plus(false));
        assert_eq!(is_atmos("E-AC-3", &data), Some(false));
        data.extend(b"another");
        data.extend(samples::plus(true));
        data.extend(samples::plus(false));
        assert_eq!(is_atmos("E-AC-3", &data), Some(true));
    }

    #[test]
    fn without_a_header_it_is_not_known() {
        for codec in ["E-AC-3", "TrueHD"] {
            for data in [vec![], vec![0; 500], PLUS.to_vec(), TRUEHD.to_vec()] {
                assert_eq!(is_atmos(codec, &data), None);
            }
        }
        // Cut off before the mark.
        assert_eq!(is_atmos("E-AC-3", &samples::plus(true)[..20]), None);
        // Plain Dolby Digital inside a TrueHD track, as on discs.
        let mut plain = samples::plus(true);
        plain[5] = 0x40;
        assert_eq!(is_atmos("E-AC-3", &plain), None);
    }
}
