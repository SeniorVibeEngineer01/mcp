//! Interpret one layer per call, sharing the work budget across nested repetitions.
use crate::raster::Surface;
use napi_derive::napi;

type Result<T> = std::result::Result<T, String>;
type Point = (i32, i32);
struct Pen {
    img: Surface,
    palette: [Option<u32>; 128],
    keys: String,
    remaining: i64,
    clipped: u32,
}
fn integer(s: &str) -> Result<i32> {
    if !s.starts_with('+') {
        if let Ok(v @ -2048..=2048) = s.parse() {
            return Ok(v);
        }
    }
    Err(format!("Expected integer -2048..2048, got {s}"))
}
impl Pen {
    fn color(&self, s: &str) -> Result<u32> {
        if s.len() == 1 {
            if let Some(c) = self.palette[s.as_bytes()[0] as usize] {
                return Ok(c);
            }
        }
        Err(format!("Unknown color {s}, available {}", self.keys))
    }
    fn spend(&mut self, n: i32) -> Result<()> {
        self.remaining -= n as i64;
        if self.remaining < 0 {
            Err("Drawing too complex for one layer".into())
        } else {
            Ok(())
        }
    }
    fn set(&mut self, x: i32, y: i32, c: u32) {
        self.clipped += self.img.set(x, y, c)
    }
    fn polygon(&mut self, pts: &[Point], c: u32) -> Result<()> {
        let (mut l, mut top) = pts[0];
        let (mut r, mut b) = pts[0];
        for &(x, y) in pts {
            l = l.min(x);
            r = r.max(x);
            top = top.min(y);
            b = b.max(y)
        }
        let (w, h) = (r - l + 1, b - top + 1);
        self.spend((w + h) * pts.len() as i32 + w * h)?;
        let edges = || pts.iter().zip(pts.iter().cycle().skip(1));
        let mut hits = Vec::new();
        for y in top..b {
            hits.clear();
            for (&(x0, y0), &(x1, y1)) in edges() {
                if (y0 > y) != (y1 > y) {
                    hits.push(x0 as f64 + ((y - y0) * (x1 - x0)) as f64 / (y1 - y0) as f64)
                }
            }
            hits.sort_unstable_by(f64::total_cmp);
            for pair in hits.as_chunks::<2>().0 {
                for x in pair[0].ceil() as i32..=pair[1].floor() as i32 {
                    self.set(x, y, c)
                }
            }
        }
        for (&a, &b) in edges() {
            self.clipped += self.img.line(c, a, b)
        }
        Ok(())
    }
    fn command(&mut self, tokens: &[&str], ox: i32, oy: i32, repeat: bool) -> Result<()> {
        let (&op, a) = tokens.split_first().ok_or("Unknown command")?;
        let invalid = || format!("Invalid arguments for {op}");
        let numbers = |s: &[&str]| s.iter().map(|t| integer(t)).collect::<Result<Vec<i32>>>();
        match op {
            "rep" => {
                if repeat || a.len() < 4 {
                    return Err(invalid());
                }
                let (n, dx, dy) = (integer(a[0])?, integer(a[1])?, integer(a[2])?);
                if !(1..=256).contains(&n) {
                    return Err(invalid());
                }
                for i in 0..n {
                    self.command(&a[3..], dx * i, dy * i, true)?
                }
            }
            "grid" => {
                let [x, y, grid] = a else {
                    return Err(invalid());
                };
                let (x, y) = (integer(x)? + ox, integer(y)? + oy);
                self.spend(grid.len() as i32)?;
                for (j, row) in grid.split('/').enumerate() {
                    for (i, dot) in row.chars().enumerate() {
                        if dot != '.' {
                            let mut bytes = [0; 4];
                            let color = dot.encode_utf8(&mut bytes);
                            self.set(x + i as i32, y + j as i32, self.color(color)?);
                        }
                    }
                }
            }
            "flipX" | "flipY" | "move" | "copy" | "recolor" => {
                let shift = matches!(op, "move" | "copy");
                let (from, to, rect) = if op == "recolor" {
                    if a.len() < 2 {
                        return Err(invalid());
                    }
                    (self.color(a[0])?, self.color(a[1])?, &a[2..])
                } else {
                    (0, 0, a)
                };
                let values = if op == "recolor" && rect.is_empty() {
                    vec![0, 0, self.img.w, self.img.h]
                } else {
                    numbers(rect)?
                };
                if values.len() != if shift { 6 } else { 4 } || values[2] <= 0 || values[3] <= 0 {
                    return Err(invalid());
                }
                let (x, y, w, h) = (values[0] + ox, values[1] + oy, values[2], values[3]);
                let (dx, dy) = if shift {
                    (values[4], values[5])
                } else {
                    (0, 0)
                };
                self.spend(w * h)?;
                let mut copy = Vec::with_capacity((w * h) as usize);
                for j in 0..h {
                    for i in 0..w {
                        copy.push(self.img.get(x + i, y + j));
                        if op == "move" {
                            self.set(x + i, y + j, 0)
                        }
                    }
                }
                for j in 0..h {
                    for i in 0..w {
                        let u = if op == "flipX" { w - 1 - i } else { i };
                        let v = if op == "flipY" { h - 1 - j } else { j };
                        let c = copy[(v * w + u) as usize];
                        if op == "recolor" {
                            if c == from {
                                self.set(x + i, y + j, to)
                            }
                        } else if c != 0 || !shift {
                            self.set(x + i + dx, y + j + dy, c)
                        }
                    }
                }
            }
            "dot" | "line" | "poly" | "box" | "oval" => {
                let (token, coords) = a.split_first().ok_or_else(invalid)?;
                let c = self.color(token)?;
                let nums = numbers(coords)?;
                if matches!(op, "box" | "oval") {
                    let &[x, y, w, h] = nums.as_slice() else {
                        return Err(invalid());
                    };
                    if w <= 0 || h <= 0 {
                        return Err(invalid());
                    }
                    self.spend(w * h)?;
                    for j in 0..h {
                        for i in 0..w {
                            let u = (2 * i + 1 - w) as f64 / w as f64;
                            let v = (2 * j + 1 - h) as f64 / h as f64;
                            if op == "box" || u * u + v * v <= 1. {
                                self.set(x + ox + i, y + oy + j, c)
                            }
                        }
                    }
                    return Ok(());
                }
                if nums.is_empty() || nums.len() > 2048 || nums.len() % 2 != 0 {
                    return Err(invalid());
                }
                let pts: Vec<_> = nums
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|p| (p[0] + ox, p[1] + oy))
                    .collect();
                match op {
                    "dot" => {
                        self.spend(pts.len() as i32)?;
                        for (x, y) in pts {
                            self.set(x, y, c)
                        }
                    }
                    "line" if pts.len() >= 2 => {
                        for pts in pts.windows(2) {
                            let ((x, y), (u, v)) = (pts[0], pts[1]);
                            self.spend((x - u).abs().max((y - v).abs()) + 1)?;
                            self.clipped += self.img.line(c, pts[0], pts[1]);
                        }
                    }
                    "poly" if pts.len() >= 3 => self.polygon(&pts, c)?,
                    _ => return Err(invalid()),
                }
            }
            _ => {
                return Err(format!(
                    "Unknown command {}. Separate tokens with spaces, e.g. grid 2 4 .A./AAA",
                    op.chars().take(30).collect::<String>()
                ))
            }
        }
        Ok(())
    }
}

#[napi(catch_unwind)]
pub fn paint(
    img: Surface,
    mut keys: String,
    colors: Vec<u32>,
    commands: Vec<String>,
) -> napi::Result<u32> {
    img.check()?;
    if keys.len() != colors.len() || !keys.is_ascii() {
        return Err(napi::Error::from_reason("Invalid palette"));
    }
    let mut palette = [None; 128];
    for (k, c) in keys.bytes().zip(colors) {
        palette[k as usize] = Some(c)
    }
    keys.push('-');
    palette[b'-' as usize] = Some(0);
    let mut pen = Pen {
        img,
        palette,
        keys,
        remaining: 8_000_000,
        clipped: 0,
    };
    for (i, s) in commands.iter().enumerate() {
        let tokens = s.split_whitespace().collect::<Vec<_>>();
        pen.command(&tokens, 0, 0, false).map_err(|why| {
            napi::Error::from_reason(format!(
                "Command {} ({}): {why}",
                i + 1,
                s.chars().take(65).collect::<String>()
            ))
        })?;
    }
    Ok(pen.clipped)
}
