use crate::linux::wayland_screenshot::wayland_screenshot;
use anyhow::Result;
use display_info::DisplayInfo;
use image::RgbaImage;

pub fn wayland_capture_screen(display_info: &DisplayInfo) -> Result<RgbaImage> {
    wayland_capture_screen_area(display_info, 0, 0, display_info.width, display_info.height)
}

pub fn wayland_capture_screen_area(
    display_info: &DisplayInfo,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<RgbaImage> {
    wayland_screenshot(
        x.checked_add(display_info.x)
            .ok_or_else(|| anyhow::anyhow!("invalid x"))?,
        y.checked_add(display_info.y)
            .ok_or_else(|| anyhow::anyhow!("invalid y"))?,
        width,
        height,
        display_info.scale_factor,
    )
}
