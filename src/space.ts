// Sprite space: x right, y down, z toward the viewer. Matrices store columns.
export type Vec = [number, number, number];
export type Basis = [Vec, Vec, Vec];
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (v: Vec) => Math.hypot(...v);
export const unit = (v: Vec, fallback: Vec = [0, 1, 0]): Vec => {
  const d = length(v);
  return d > 1e-8 ? mul(v, 1 / d) : fallback;
};
export const mix = (a: Vec, b: Vec, t: number) => add(a, mul(sub(b, a), t));
export const perpendicular = (normal: Vec, ref: Vec) => sub(ref, mul(normal, dot(normal, ref)));
export function rotate(m: Basis, v: Vec): Vec {
  return add(add(mul(m[0], v[0]), mul(m[1], v[1])), mul(m[2], v[2]));
}
// Apply pitch, yaw, then the existing screen roll. Positive yaw brings
// the right side toward the viewer. Compose, rather than adding Euler angles.
export function axes(roll: number, yaw: number, pitch: number, parent?: Basis): Basis {
  const [r, y, p] = [roll, yaw, pitch].map((v) => (v * Math.PI) / 180);
  const c = Math.cos,
    s = Math.sin;
  const x: Vec = [c(r) * c(y), s(r) * c(y), s(y)];
  const down: Vec = [-s(r), c(r), 0];
  const z = cross(x, down);
  const local: Basis = [x, add(mul(down, c(p)), mul(z, s(p))), sub(mul(z, c(p)), mul(down, s(p)))];
  return parent ? [rotate(parent, local[0]), rotate(parent, local[1]), rotate(parent, local[2])] : local;
}
