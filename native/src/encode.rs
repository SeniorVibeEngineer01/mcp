//! PNG and animated GIF, including transparent pixels, variable timing and loop disposal.
use crate::raster::Surface;
use napi::{bindgen_prelude::Buffer, Error, Result};
use napi_derive::napi;
use std::collections::HashMap;
use zlib_rs::{compress_bound, compress_slice, crc32::crc32, DeflateConfig, ReturnCode, Strategy};

fn chunk(bytes: &mut Vec<u8>, kind: &[u8; 4], content: &[u8]) {
    bytes.extend_from_slice(&(content.len() as u32).to_be_bytes());
    bytes.extend_from_slice(kind);
    bytes.extend_from_slice(content);
    bytes.extend_from_slice(&crc32(crc32(0, kind), content).to_be_bytes());
}
fn paeth(a: i32, b: i32, c: i32) -> i32 {
    let (da, db, dc) = ((b - c).abs(), (a - c).abs(), (a + b - 2 * c).abs());
    if da <= db && da <= dc {
        a
    } else if db <= dc {
        b
    } else {
        c
    }
}

// Choose the filter with the smallest sum of absolute (unwrapped) residuals.
// Ties prefer earlier filters so that flat regions are encoded consistently.
fn rows(img: &Surface, quick: bool) -> Vec<u8> {
    let stride = img.w as usize * 4;
    let mut raw = Vec::with_capacity((stride + 1) * img.h as usize);
    if quick {
        for pixels in img.data.chunks_exact(img.w as usize) {
            raw.push(0);
            for c in pixels {
                raw.extend_from_slice(&c.to_le_bytes());
            }
        }
        return raw;
    }
    let mut prev = vec![0; stride];
    let mut row = vec![0; stride];
    let mut candidates = vec![0; stride * 4];
    let mut previous = stride..0;
    for pixels in img.data.chunks_exact(img.w as usize) {
        // A transparent row always selects filter 0, even after an opaque
        // row. A nonempty copy of its predecessor always selects Up.
        let Some(first) = pixels.iter().position(|&p| p != 0) else {
            raw.resize(raw.len() + 1 + stride, 0);
            if !previous.is_empty() {
                prev.fill(0)
            }
            previous = stride..0;
            continue;
        };
        let last = pixels.iter().rposition(|&p| p != 0).unwrap();
        let active = first * 4..(last + 1) * 4;
        for (c, b) in pixels.iter().zip(row.as_chunks_mut::<4>().0) {
            b.copy_from_slice(&c.to_le_bytes());
        }
        if row == prev {
            raw.push(2);
            raw.resize(raw.len() + stride, 0);
            continue;
        }
        // All predictors are zero outside the union of the two ink spans
        // plus one pixel on the right for the left and upper-left taps.
        let start = active.start.min(previous.start);
        let end = (active.end.max(previous.end) + 4).min(stride);
        previous = active;
        let mut sums = [0u32; 5];
        for i in start..end {
            let x = row[i] as i32;
            let (left, up, corner) = (
                if i >= 4 { row[i - 4] as i32 } else { 0 },
                prev[i] as i32,
                if i >= 4 { prev[i - 4] as i32 } else { 0 },
            );
            sums[0] += x as u32;
            for (j, predict) in [left, up, (left + up) / 2, paeth(left, up, corner)]
                .into_iter()
                .enumerate()
            {
                let delta = x - predict;
                sums[j + 1] += delta.unsigned_abs();
                candidates[j * stride + i] = delta as u8;
            }
        }
        let filter = (0..5).min_by_key(|&j| sums[j]).unwrap();
        raw.push(filter as u8);
        if filter == 0 {
            raw.extend_from_slice(&row);
        } else {
            let offset = (filter - 1) * stride;
            raw.resize(raw.len() + start, 0);
            raw.extend_from_slice(&candidates[offset + start..offset + end]);
            raw.resize(raw.len() + stride - end, 0);
        }
        std::mem::swap(&mut row, &mut prev);
    }
    raw
}

#[napi(catch_unwind)]
pub fn png(img: Surface, quick: bool) -> Result<Buffer> {
    img.check()?;
    let raw = rows(&img, quick);
    let mut temp = vec![0; compress_bound(raw.len())];
    let mut config = DeflateConfig::new(if quick { 6 } else { 9 });
    if !quick {
        config.strategy = Strategy::Rle
    }
    let (compressed, status) = compress_slice(&mut temp, &raw, config);
    if status != ReturnCode::Ok {
        return Err(Error::from_reason(format!(
            "PNG compression failed: {status:?}"
        )));
    }
    let mut out = Vec::with_capacity(compressed.len() + 57);
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    let mut header = [0; 13];
    header[..4].copy_from_slice(&img.w.to_be_bytes());
    header[4..8].copy_from_slice(&img.h.to_be_bytes());
    header[8] = 8;
    header[9] = 6;
    chunk(&mut out, b"IHDR", &header);
    chunk(&mut out, b"IDAT", compressed);
    chunk(&mut out, b"IEND", &[]);
    Ok(out.into())
}

#[napi(object, object_to_js = false)]
pub struct GifFrame {
    pub image: Surface,
    pub delay: u32,
    pub dispose: u32,
}

// GIF uses LSB-first codes. Increase the code width one entry behind the
// writer's dictionary, exactly when the decoder has consumed the prefix.
fn lzw(indexes: &[u8], out: &mut Vec<u8>, dict: &mut [u32; 8192], bytes: &mut Vec<u8>) {
    bytes.clear();
    dict.fill(0);
    let (mut value, mut bits) = (0u32, 0);
    let mut emit = |code: u16, width: u32| {
        value |= (code as u32) << bits;
        bits += width;
        while bits >= 8 {
            bytes.push(value as u8);
            value >>= 8;
            bits -= 8;
        }
    };
    let (mut width, mut next) = (9, 258u16);
    let mut prefix = indexes[0] as u16;
    emit(256, width);
    for &v in &indexes[1..] {
        // A GIF dictionary has at most 3838 entries. Pack the 20-bit
        // prefix/suffix pair and its nonzero 12-bit code in one slot.
        let key = (u32::from(prefix) << 8) | u32::from(v);
        let mut slot = (key.wrapping_mul(0x9e37_79b9) >> 19) as usize;
        while dict[slot] != 0 && dict[slot] >> 12 != key {
            slot = (slot + 1) & 8191;
        }
        if dict[slot] != 0 {
            prefix = (dict[slot] & 4095) as u16;
            continue;
        }
        emit(prefix, width);
        if next == 4096 {
            emit(256, width);
            dict.fill(0);
            width = 9;
            next = 258;
        } else {
            if next == 1 << width {
                width += 1
            }
            dict[slot] = (key << 12) | u32::from(next);
            next += 1;
        }
        prefix = v as u16;
    }
    emit(prefix, width);
    if next == 1 << width && width < 12 {
        width += 1
    }
    emit(257, width);
    if bits != 0 {
        bytes.push(value as u8)
    }
    out.push(8);
    for block in bytes.chunks(254) {
        out.push(block.len() as u8);
        out.extend_from_slice(block)
    }
    out.push(0);
}
#[napi(catch_unwind)]
pub fn gif(frames: Vec<GifFrame>) -> Result<Buffer> {
    let first = &frames
        .first()
        .ok_or_else(|| Error::from_reason("Empty GIF"))?
        .image;
    let mut table = HashMap::from([(0, 0u8)]);
    let mut colors = vec![0u8; 3];
    let mut last = 0;
    for f in &frames {
        f.image.matching(first)?;
        for &c in f.image.data.iter() {
            if c == 0 || c == last {
                continue;
            }
            last = c;
            let index = table.len();
            if let std::collections::hash_map::Entry::Vacant(slot) = table.entry(c) {
                if index >= 256 {
                    return Err(Error::from_reason(
                        "GIF supports 255 opaque colors. Reduce the scene palette.",
                    ));
                }
                colors.extend_from_slice(&c.to_le_bytes()[..3]);
                slot.insert(index as u8);
            }
        }
    }
    let entries = table.len().max(2).next_power_of_two();
    colors.resize(entries * 3, 0);
    let mut out = b"GIF89a".to_vec();
    let size = [
        (first.w as u16).to_le_bytes(),
        (first.h as u16).to_le_bytes(),
    ]
    .concat();
    out.extend_from_slice(&size);
    out.extend_from_slice(&[0xf0 | (entries.ilog2() as u8 - 1), 0, 0]);
    out.extend_from_slice(&colors);
    out.extend_from_slice(b"\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0");
    let mut indices = vec![0; first.data.len()];
    let mut dict = Box::new([0u32; 8192]);
    let mut bytes = Vec::new();
    let mut cached = (0, 0);
    for frame in frames {
        out.extend_from_slice(&[0x21, 0xf9, 4, 1 | (frame.dispose as u8) << 2]);
        out.extend_from_slice(&((frame.delay.saturating_add(5) / 10) as u16).to_le_bytes());
        out.extend_from_slice(&[0, 0, 0x2c, 0, 0, 0, 0]);
        out.extend_from_slice(&size);
        out.push(0);
        for (v, &c) in indices.iter_mut().zip(frame.image.data.iter()) {
            if c == 0 {
                *v = 0;
                continue;
            }
            if cached.0 != c {
                cached = (c, table[&c])
            }
            *v = cached.1;
        }
        lzw(&indices, &mut out, &mut dict, &mut bytes);
    }
    out.push(0x3b);
    Ok(out.into())
}
