//! Small Windows child-surface host used by native playback backends.
//!
//! The surface is created on the Tauri command thread so it shares the UI
//! thread's message pump. The playback worker only moves and hides it while
//! libmpv owns the actual video rendering.

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NativeSurfaceTarget {
    pub parent: usize,
    pub child: usize,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[cfg(windows)]
mod windows_surface {
    use super::NativeSurfaceTarget;
    use std::ffi::c_void;

    type Hwnd = *mut c_void;

    const WS_CHILD: u32 = 0x4000_0000;
    const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_CLIPSIBLINGS: u32 = 0x0400_0000;
    const WS_CLIPCHILDREN: u32 = 0x0200_0000;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNA: i32 = 8;
    const HWND_TOP: Hwnd = 0 as Hwnd;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_NOSENDCHANGING: u32 = 0x0400;

    #[link(name = "user32")]
    extern "system" {
        fn CreateWindowExW(
            ex_style: u32,
            class_name: *const u16,
            window_name: *const u16,
            style: u32,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            parent: Hwnd,
            menu: Hwnd,
            instance: Hwnd,
            param: *mut c_void,
        ) -> Hwnd;
        fn DestroyWindow(window: Hwnd) -> i32;
        fn IsWindow(window: Hwnd) -> i32;
        fn SetWindowPos(
            window: Hwnd,
            insert_after: Hwnd,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
        fn ShowWindow(window: Hwnd, command: i32) -> i32;
        fn GetDpiForWindow(window: Hwnd) -> u32;
    }

    pub fn create(parent: usize) -> Result<usize, String> {
        if parent == 0 {
            return Err("The native playback parent window is unavailable.".into());
        }
        let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let title = [0_u16];
        let child = unsafe {
            CreateWindowExW(
                WS_EX_NOACTIVATE,
                class_name.as_ptr(),
                title.as_ptr(),
                WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
                0,
                0,
                1,
                1,
                parent as Hwnd,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if child.is_null() {
            return Err("Windows could not create the native playback surface.".into());
        }
        Ok(child as usize)
    }

    pub fn destroy(child: usize) {
        if child != 0 {
            unsafe {
                let _ = DestroyWindow(child as Hwnd);
            }
        }
    }

    pub fn is_valid(child: usize) -> bool {
        child != 0 && unsafe { IsWindow(child as Hwnd) != 0 }
    }

    pub fn apply(target: NativeSurfaceTarget) -> Result<(), String> {
        if !is_valid(target.child) {
            return Err("The native playback surface no longer exists.".into());
        }
        let width = i32::try_from(target.width).unwrap_or(i32::MAX);
        let height = i32::try_from(target.height).unwrap_or(i32::MAX);
        let ok = unsafe {
            SetWindowPos(
                target.child as Hwnd,
                HWND_TOP,
                target.x,
                target.y,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOSENDCHANGING,
            )
        };
        if ok == 0 {
            return Err("Windows could not resize the native playback surface.".into());
        }
        unsafe {
            let _ = ShowWindow(target.child as Hwnd, SW_SHOWNA);
        }
        Ok(())
    }

    pub fn hide(child: usize) {
        if is_valid(child) {
            unsafe {
                let _ = ShowWindow(child as Hwnd, SW_HIDE);
            }
        }
    }

    pub fn scale_css_bounds(
        parent: usize,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> NativeSurfaceTarget {
        let dpi = if parent == 0 {
            96
        } else {
            unsafe { GetDpiForWindow(parent as Hwnd).max(96) }
        };
        let scale = f64::from(dpi) / 96.0;
        NativeSurfaceTarget {
            parent,
            child: 0,
            x: (x * scale).round() as i32,
            y: (y * scale).round() as i32,
            width: (width.max(1.0) * scale).round() as u32,
            height: (height.max(1.0) * scale).round() as u32,
        }
    }
}

#[cfg(windows)]
pub use windows_surface::{apply, create, destroy, hide, is_valid, scale_css_bounds};

#[cfg(not(windows))]
pub fn create(_parent: usize) -> Result<usize, String> {
    Err("Native playback surfaces are only available on Windows x64.".into())
}

#[cfg(not(windows))]
pub fn destroy(_child: usize) {}

#[cfg(not(windows))]
pub fn is_valid(_child: usize) -> bool {
    false
}

#[cfg(not(windows))]
pub fn apply(_target: NativeSurfaceTarget) -> Result<(), String> {
    Err("Native playback surfaces are only available on Windows x64.".into())
}

#[cfg(not(windows))]
pub fn hide(_child: usize) {}

#[cfg(not(windows))]
pub fn scale_css_bounds(
    parent: usize,
    _x: f64,
    _y: f64,
    width: f64,
    height: f64,
) -> NativeSurfaceTarget {
    NativeSurfaceTarget {
        parent,
        child: 0,
        x: 0,
        y: 0,
        width: width.max(1.0) as u32,
        height: height.max(1.0) as u32,
    }
}
