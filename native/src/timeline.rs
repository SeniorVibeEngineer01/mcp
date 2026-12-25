//! Shared scene clock, actor path and camera sampling. There is one time
//! interval per frame. An exact boundary belongs to the next frame.
use crate::geometry::round;
use napi::{Error, Result};
use napi_derive::napi;

fn clock(durations: &[f64]) -> Result<Vec<f64>> {
    if durations.is_empty()
        || durations.len() > 180
        || durations.iter().any(|d| !d.is_finite() || *d <= 0.)
    {
        return Err(Error::from_reason("Invalid frame times"));
    }
    let mut time = vec![0.];
    for d in durations {
        time.push(time.last().unwrap() + d)
    }
    Ok(time)
}

#[napi(object)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

#[napi(catch_unwind)]
pub fn camera_track(durations: Vec<f64>, keys: Vec<Vec<f64>>, mode: String) -> Result<Vec<View>> {
    let time = clock(&durations)?;
    let mut track = Vec::with_capacity(durations.len());
    let mut last = None;
    let mut previous = 0;
    for key in keys {
        let &[frame, x, y, z] = key.as_slice() else {
            return Err(Error::from_reason("Invalid camera entry"));
        };
        let end = frame as usize;
        if frame != end as f64 || end >= durations.len() || (last.is_some() && end <= previous) {
            return Err(Error::from_reason("Invalid camera frame"));
        }
        let left: View = last.unwrap_or(View {
            x,
            y,
            zoom: if z > 0. { z } else { 1. },
        });
        let zoom = if z > 0. { z } else { left.zoom };
        for i in previous..end {
            let t = (time[i] - time[previous]) / (time[end] - time[previous]);
            let f = match mode.as_str() {
                "step" => 0.,
                "smooth" => t * t * (3. - 2. * t),
                _ => t,
            };
            track.push(View {
                x: left.x + f * (x - left.x),
                y: left.y + f * (y - left.y),
                zoom: round(left.zoom + f * (zoom - left.zoom)),
            });
        }
        previous = end;
        last = Some(View { x, y, zoom });
    }
    track.resize(
        durations.len(),
        last.ok_or_else(|| Error::from_reason("Empty camera track"))?,
    );
    Ok(track)
}

#[napi(catch_unwind)]
pub fn actor_path(n: u32, mut x: f64, mut y: f64, path: Vec<Vec<f64>>) -> Result<Vec<Vec<f64>>> {
    if n > 181 {
        return Err(Error::from_reason("Actor path too long"));
    }
    let mut output = Vec::with_capacity(n as usize);
    let mut previous = 0.;
    for key in path {
        let &[frame, u, v] = key.as_slice() else {
            return Err(Error::from_reason("Invalid actor key"));
        };
        if frame.fract() != 0. || frame < previous {
            return Err(Error::from_reason("Invalid actor path"));
        }
        while output.len() < n as usize && (output.len() as f64) < frame {
            let t = (output.len() as f64 - previous) / (frame - previous);
            output.push(vec![round(x + t * (u - x)), round(y + t * (v - y))]);
        }
        x = u;
        y = v;
        previous = frame;
    }
    output.resize(n as usize, vec![x, y]);
    Ok(output)
}

#[napi(object)]
pub struct SceneClock {
    pub frames: Vec<u32>,
    pub continued: u32,
    pub fit: u32,
    pub cycles: Option<u32>,
}

#[napi(catch_unwind)]
pub fn scene_clock(
    scene: Vec<f64>,
    source: Vec<f64>,
    offset: f64,
    cycles: Option<u32>,
) -> Result<SceneClock> {
    let scene = clock(&scene)?;
    let source = clock(&source)?;
    let period = *source.last().unwrap();
    let length = *scene.last().unwrap();
    let fit = (round(length / period) as u32).clamp(1, scene.len() as u32 - 1);
    // None preserves authored time. Zero chooses whole cycles automatically.
    let cycles = cycles.map(|n| if n == 0 { fit } else { n });
    let sample = |ms: f64| {
        let at = cycles.map_or(ms, |c| (ms * c as f64 * period / length).floor());
        let local = (at + offset).rem_euclid(period);
        source[1..].partition_point(|end| *end <= local) as u32
    };
    Ok(SceneClock {
        frames: scene[..scene.len() - 1]
            .iter()
            .copied()
            .map(sample)
            .collect(),
        continued: sample(length),
        fit,
        cycles,
    })
}

#[napi(object)]
pub struct Slip {
    pub contacts: u32,
    pub slip: Vec<u32>,
    pub max_slip: f64,
    pub vertical: Vec<u32>,
    pub lock_miss: Vec<u32>,
}

#[napi(catch_unwind)]
pub fn foot_slip(rows: Vec<Vec<f64>>, ground: f64) -> Result<Slip> {
    let mut result = Slip {
        contacts: 0,
        slip: vec![],
        max_slip: 0.,
        vertical: vec![],
        lock_miss: vec![],
    };
    for (i, p) in rows.iter().enumerate() {
        if p.is_empty() {
            continue;
        }
        let &[contact, x, sole, miss] = p.as_slice() else {
            return Err(Error::from_reason("Invalid foot sample"));
        };
        if miss != 0. {
            result.lock_miss.push(i as u32);
        }
        if contact == 0. {
            continue;
        }
        result.contacts += 1;
        if sole != ground {
            result.vertical.push(i as u32);
        }
        if let &[prev, u, _, _] = rows[(i + rows.len() - 1) % rows.len()].as_slice() {
            if prev != 0. && u != x {
                result.slip.push(i as u32);
                result.max_slip = result.max_slip.max((x - u).abs());
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_boundaries_and_continuation_use_the_same_clock() {
        let native = scene_clock(vec![20., 50., 30.], vec![20., 50.], 0., None).unwrap();
        assert_eq!(native.frames, [0, 1, 0]);
        assert_eq!(native.continued, 1);
        let fit = scene_clock(vec![30., 30., 60., 20.], vec![20., 50.], 20., Some(0)).unwrap();
        assert_eq!(fit.cycles, Some(2));
        assert_eq!(fit.frames, [1, 1, 0, 0]);
        assert_eq!(fit.continued, 1);
    }
    #[test]
    fn path_keeps_js_rounding_for_negative_half_steps() {
        let path = actor_path(3, -1., -2., vec![vec![2., 0., -1.]]).unwrap();
        assert_eq!(path[1], [0., -1.]);
    }
    #[test]
    fn stance_across_loop_boundary_includes_first_frame() {
        let foot = foot_slip(
            vec![vec![1., 8., 12., 0.], vec![], vec![1., 11., 13., 1.]],
            12.,
        )
        .unwrap();
        assert_eq!(foot.slip, [0]);
        assert_eq!(foot.max_slip, 3.);
        assert_eq!(foot.lock_miss, [2]);
        assert_eq!(foot.vertical, [2]);
    }
}
