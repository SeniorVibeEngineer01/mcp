use napi_derive::napi;
mod geometry;
mod ik;

#[napi]
pub fn motion_abi() -> u32 {
    1
}
