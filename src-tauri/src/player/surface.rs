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

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PointerActivity {
    Move,
    Press,
}

#[derive(Clone, Copy, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VideoSizingMode {
    #[default]
    Fit,
    Fill,
    Stretch,
}

#[derive(Clone, Copy, Debug, serde::Deserialize)]
pub struct OverlayRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfacePresentation {
    pub fullscreen: bool,
    pub controls_hidden: bool,
    pub overlays: Vec<OverlayRect>,
}

impl SurfacePresentation {
    pub fn validate(&self) -> Result<(), String> {
        if self.overlays.len() > 32
            || self.overlays.iter().any(|rect| {
                ![rect.x, rect.y, rect.width, rect.height]
                    .iter()
                    .all(|v| v.is_finite() && v.abs() <= 100_000.0)
                    || rect.width < 0.0
                    || rect.height < 0.0
            })
        {
            return Err("Invalid native player overlay bounds.".into());
        }
        Ok(())
    }
}

#[cfg(windows)]
mod windows_surface {
    use super::{NativeSurfaceTarget, PointerActivity, SurfacePresentation};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::{LazyLock, Mutex};

    type Hwnd = *mut c_void;

    const WS_CHILD: u32 = 0x4000_0000;
    const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_CLIPSIBLINGS: u32 = 0x0400_0000;
    const WS_CLIPCHILDREN: u32 = 0x0200_0000;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
    // STATIC controls otherwise return HTTRANSPARENT for WM_NCHITTEST,
    // allowing clicks to pass through the native video host to the WebView.
    const SS_NOTIFY: u32 = 0x0100;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNA: i32 = 8;
    const HWND_TOP: Hwnd = 0 as Hwnd;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_NOSENDCHANGING: u32 = 0x0400;
    const WM_LBUTTONDOWN: u32 = 0x0201;
    const WM_LBUTTONUP: u32 = 0x0202;
    const WM_LBUTTONDBLCLK: u32 = 0x0203;
    const WM_CAPTURECHANGED: u32 = 0x0215;
    const WM_NCDESTROY: u32 = 0x0082;
    const WM_MOUSEMOVE: u32 = 0x0200;
    const WM_SETCURSOR: u32 = 0x0020;
    const INPUT_SUBCLASS_ID: usize = 1;

    #[derive(Default)]
    struct SurfaceInput {
        pressed: bool,
        double_pressed: bool,
        clicks: usize,
        activity: Option<PointerActivity>,
        last_pointer: Option<isize>,
        presentation: SurfacePresentation,
    }

    static INPUT: LazyLock<Mutex<HashMap<usize, SurfaceInput>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));

    #[repr(C)]
    #[derive(Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    type SubclassProc = unsafe extern "system" fn(Hwnd, u32, usize, isize, usize, usize) -> isize;

    #[link(name = "comctl32")]
    extern "system" {
        fn SetWindowSubclass(window: Hwnd, callback: SubclassProc, id: usize, data: usize) -> i32;
        fn RemoveWindowSubclass(window: Hwnd, callback: SubclassProc, id: usize) -> i32;
        fn DefSubclassProc(window: Hwnd, message: u32, wparam: usize, lparam: isize) -> isize;
    }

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
        fn GetClientRect(window: Hwnd, rect: *mut Rect) -> i32;
        fn SetCapture(window: Hwnd) -> Hwnd;
        fn ReleaseCapture() -> i32;
        fn SetWindowRgn(window: Hwnd, region: *mut c_void, redraw: i32) -> i32;
        fn SetCursor(cursor: *mut c_void) -> *mut c_void;
        fn LoadCursorW(instance: *mut c_void, name: *const u16) -> *mut c_void;
        fn GetCursorPos(point: *mut Point) -> i32;
        fn WindowFromPoint(point: Point) -> Hwnd;
        fn IsChild(parent: Hwnd, child: Hwnd) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> *mut c_void;
        fn CombineRgn(
            destination: *mut c_void,
            first: *mut c_void,
            second: *mut c_void,
            mode: i32,
        ) -> i32;
        fn DeleteObject(object: *mut c_void) -> i32;
    }

    // libmpv deliberately disables its embedded child window. Windows sends
    // pointer input to this host instead, so mpv key bindings cannot handle it.
    // Record completed clicks here; only the playback worker touches libmpv.
    unsafe extern "system" fn input_proc(
        window: Hwnd,
        message: u32,
        wparam: usize,
        lparam: isize,
        _id: usize,
        _data: usize,
    ) -> isize {
        match message {
            WM_SETCURSOR => {
                let hidden = INPUT
                    .lock()
                    .ok()
                    .and_then(|input| {
                        input
                            .get(&(window as usize))
                            .map(|state| state.presentation.controls_hidden)
                    })
                    .unwrap_or(false);
                if hidden {
                    SetCursor(std::ptr::null_mut());
                    return 1;
                }
            }
            WM_MOUSEMOVE => {
                let changed = if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    let changed = state.last_pointer != Some(lparam);
                    state.last_pointer = Some(lparam);
                    if changed {
                        state.activity.get_or_insert(PointerActivity::Move);
                        state.presentation.controls_hidden = false;
                    }
                    changed
                } else {
                    false
                };
                if changed {
                    SetCursor(LoadCursorW(std::ptr::null_mut(), 32512usize as *const u16));
                }
            }
            WM_LBUTTONDOWN | WM_LBUTTONDBLCLK => {
                if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    state.pressed = true;
                    state.double_pressed = message == WM_LBUTTONDBLCLK;
                    // Windows can send a synthetic move after capture changes.
                    // Only an actual cursor move should reveal hidden controls.
                    state.last_pointer = Some(lparam);
                }
                SetCapture(window);
                return 0;
            }
            WM_LBUTTONUP => {
                let x = (lparam as u16 as i16) as i32;
                let y = ((lparam >> 16) as u16 as i16) as i32;
                let mut rect = Rect::default();
                let inside = GetClientRect(window, &mut rect) != 0
                    && x >= 0
                    && y >= 0
                    && x < rect.right
                    && y < rect.bottom;
                let pressed = if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    let pressed = std::mem::take(&mut state.pressed);
                    let double_pressed = std::mem::take(&mut state.double_pressed);
                    if pressed && inside {
                        state.activity = Some(PointerActivity::Press);
                        // Fullscreen single clicks only dismiss the chrome.
                        // The OS-recognized second click toggles playback once.
                        if !state.presentation.fullscreen || double_pressed {
                            state.clicks = state.clicks.saturating_add(1);
                        }
                    }
                    pressed
                } else {
                    false
                };
                // ReleaseCapture sends WM_CAPTURECHANGED synchronously. Never
                // hold the input mutex while calling it.
                if pressed {
                    ReleaseCapture();
                }
                return 0;
            }
            WM_CAPTURECHANGED => {
                if let Ok(mut input) = INPUT.lock() {
                    if let Some(state) = input.get_mut(&(window as usize)) {
                        state.pressed = false;
                        state.double_pressed = false;
                    }
                }
            }
            WM_NCDESTROY => {
                if let Ok(mut input) = INPUT.lock() {
                    input.remove(&(window as usize));
                }
                RemoveWindowSubclass(window, input_proc, INPUT_SUBCLASS_ID);
            }
            _ => {}
        }
        DefSubclassProc(window, message, wparam, lparam)
    }

    pub fn take_clicks(child: usize) -> usize {
        INPUT
            .lock()
            .ok()
            .and_then(|mut input| {
                input
                    .get_mut(&child)
                    .map(|state| std::mem::take(&mut state.clicks))
            })
            .unwrap_or(0)
    }

    pub fn take_activity(child: usize) -> Option<PointerActivity> {
        INPUT.lock().ok().and_then(|mut input| {
            input
                .get_mut(&child)
                .and_then(|state| state.activity.take())
        })
    }

    pub fn set_presentation(
        target: NativeSurfaceTarget,
        presentation: SurfacePresentation,
    ) -> Result<(), String> {
        presentation.validate()?;
        if !is_valid(target.child) {
            return Ok(());
        }
        let hidden = presentation.controls_hidden;
        if let Ok(mut input) = INPUT.lock() {
            let state = input.entry(target.child).or_default();
            if state.presentation.fullscreen != presentation.fullscreen {
                state.clicks = 0;
                state.pressed = false;
                state.double_pressed = false;
                state.activity = None;
            }
            state.presentation = presentation;
        }
        apply_region(target)?;
        // Do not hide the system cursor when the user is over another window.
        unsafe {
            let mut point = Point::default();
            if GetCursorPos(&mut point) != 0 {
                let hovered = WindowFromPoint(point);
                if hovered == target.child as Hwnd || IsChild(target.child as Hwnd, hovered) != 0 {
                    SetCursor(if hidden {
                        std::ptr::null_mut()
                    } else {
                        LoadCursorW(std::ptr::null_mut(), 32512usize as *const u16)
                    });
                }
            }
        }
        Ok(())
    }

    // Keep the renderer's full dimensions. Cut out only the opaque WebView
    // controls, so changing chrome visibility never rescales the picture.
    fn apply_region(target: NativeSurfaceTarget) -> Result<(), String> {
        let presentation = INPUT
            .lock()
            .ok()
            .and_then(|input| {
                input
                    .get(&target.child)
                    .map(|state| state.presentation.clone())
            })
            .unwrap_or_default();
        unsafe {
            if presentation.overlays.is_empty() {
                if SetWindowRgn(target.child as Hwnd, std::ptr::null_mut(), 1) == 0 {
                    return Err("Windows could not reset the video region.".into());
                }
                return Ok(());
            }
            let region = CreateRectRgn(0, 0, target.width as i32, target.height as i32);
            if region.is_null() {
                return Err("Windows could not create the video region.".into());
            }
            let scale = f64::from(GetDpiForWindow(target.parent as Hwnd).max(96)) / 96.0;
            for rect in presentation.overlays {
                let left = (rect.x * scale).floor() as i32 - target.x;
                let top = (rect.y * scale).floor() as i32 - target.y;
                let right = ((rect.x + rect.width) * scale).ceil() as i32 - target.x;
                let bottom = ((rect.y + rect.height) * scale).ceil() as i32 - target.y;
                let cutout = CreateRectRgn(left, top, right, bottom);
                if cutout.is_null() {
                    DeleteObject(region);
                    return Err("Windows could not create a control region.".into());
                }
                let result = CombineRgn(region, region, cutout, 4); // RGN_DIFF
                DeleteObject(cutout);
                if result == 0 {
                    DeleteObject(region);
                    return Err("Windows could not combine video regions.".into());
                }
            }
            // Windows takes ownership of the region only on success.
            if SetWindowRgn(target.child as Hwnd, region, 1) == 0 {
                DeleteObject(region);
                return Err("Windows could not apply the video region.".into());
            }
        }
        Ok(())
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
                WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN | SS_NOTIFY,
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
        if unsafe { SetWindowSubclass(child, input_proc, INPUT_SUBCLASS_ID, 0) } == 0 {
            unsafe {
                DestroyWindow(child);
            }
            return Err("Windows could not attach native playback mouse input.".into());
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
        apply_region(target)?;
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

    #[cfg(test)]
    mod tests {
        use super::*;

        #[link(name = "user32")]
        extern "system" {
            fn SendMessageW(window: Hwnd, message: u32, wparam: usize, lparam: isize) -> isize;
            fn GetWindowRgn(window: Hwnd, region: *mut c_void) -> i32;
            fn GetClassLongPtrW(window: Hwnd, index: i32) -> usize;
        }

        #[link(name = "gdi32")]
        extern "system" {
            fn PtInRegion(region: *mut c_void, x: i32, y: i32) -> i32;
        }

        struct TestHost {
            parent: usize,
            child: usize,
        }

        impl Drop for TestHost {
            fn drop(&mut self) {
                destroy(self.parent);
            }
        }

        fn test_host() -> TestHost {
            // A hidden parent keeps this test off the user's desktop while
            // exercising the real Windows control and its window procedure.
            let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let parent = unsafe {
                CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    [0_u16].as_ptr(),
                    0,
                    0,
                    0,
                    100,
                    100,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };
            assert!(!parent.is_null(), "hidden test parent should be created");
            let child = create(parent as usize).expect("video host should be created");
            apply(NativeSurfaceTarget {
                parent: parent as usize,
                child,
                width: 100,
                height: 100,
                ..Default::default()
            })
            .expect("video host should be sized");
            TestHost {
                parent: parent as usize,
                child,
            }
        }

        fn send_mouse(host: &TestHost, message: u32, x: i16, y: i16) {
            let point = ((u32::from(y as u16) << 16) | u32::from(x as u16)) as isize;
            unsafe { SendMessageW(host.child as Hwnd, message, 0, point) };
        }

        #[test]
        fn native_video_host_accepts_mouse_hit_tests() {
            let host = test_host();
            const WM_NCHITTEST: u32 = 0x0084;
            const HTCLIENT: isize = 1;
            let hit = unsafe { SendMessageW(host.child as Hwnd, WM_NCHITTEST, 0, 0) };

            assert_eq!(
                hit, HTCLIENT,
                "the video host must not pass mouse clicks through"
            );
            assert_ne!(unsafe { GetClassLongPtrW(host.child as Hwnd, -26) } & 0x0008, 0,
                "the host class must receive OS double-click messages");
        }

        #[test]
        fn completed_left_clicks_are_delivered_once() {
            let host = test_host();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            assert_eq!(take_clicks(host.child), 0, "wait for release");
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_clicks(host.child), 1);
            assert_eq!(take_clicks(host.child), 0, "do not replay a click");

            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            send_mouse(&host, WM_LBUTTONDBLCLK, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_clicks(host.child), 2, "preserve rapid clicks");
        }

        #[test]
        fn incomplete_outside_and_other_button_clicks_are_ignored() {
            let host = test_host();
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            send_mouse(&host, 0x0204, 25, 25); // WM_RBUTTONDOWN
            send_mouse(&host, 0x0205, 25, 25); // WM_RBUTTONUP
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, -1, 25);
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 100, 25);
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            unsafe { ReleaseCapture() };
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_clicks(host.child), 0);
        }

        #[test]
        fn destroying_the_host_discards_pending_clicks() {
            let host = test_host();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            let child = host.child;
            drop(host);
            assert_eq!(take_clicks(child), 0);
            assert!(!INPUT.lock().unwrap().contains_key(&child));
        }

        #[test]
        fn fullscreen_single_clicks_dismiss_and_double_clicks_toggle_once() {
            let host = test_host();
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                width: 100,
                height: 100,
                ..Default::default()
            };
            set_presentation(
                target,
                SurfacePresentation {
                    fullscreen: true,
                    controls_hidden: true,
                    ..Default::default()
                },
            )
            .unwrap();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_activity(host.child), Some(PointerActivity::Press));
            assert_eq!(take_clicks(host.child), 0);
            assert_eq!(take_activity(host.child), None);
            send_mouse(&host, WM_MOUSEMOVE, 25, 25);
            assert_eq!(take_activity(host.child), None, "capture changes must not wake controls");
            send_mouse(&host, WM_LBUTTONDBLCLK, 25, 25);
            assert_eq!(take_clicks(host.child), 0, "wait for the second release");
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_clicks(host.child), 1, "toggle once per double-click");
            assert_eq!(take_clicks(host.child), 0);
            assert_eq!(take_activity(host.child), Some(PointerActivity::Press));
            send_mouse(&host, WM_LBUTTONDBLCLK, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, -1, 25);
            assert_eq!(take_clicks(host.child), 0, "ignore cancelled double-clicks");
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert_eq!(take_activity(host.child), Some(PointerActivity::Move));
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert!(
                take_activity(host.child).is_none(),
                "synthetic unchanged moves must not keep chrome visible"
            );
            set_presentation(target, SurfacePresentation::default()).unwrap();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_clicks(host.child), 1);
        }

        #[test]
        fn overlay_regions_clip_controls_without_resizing_the_video() {
            let host = test_host();
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                x: 10,
                y: 20,
                width: 100,
                height: 100,
            };
            apply(target).unwrap();
            let scale = f64::from(unsafe { GetDpiForWindow(host.parent as Hwnd).max(96) }) / 96.0;
            set_presentation(
                target,
                SurfacePresentation {
                    fullscreen: true,
                    controls_hidden: false,
                    overlays: vec![super::super::OverlayRect {
                        x: 10.0 / scale,
                        y: 20.0 / scale,
                        width: 100.0 / scale,
                        height: 30.0 / scale,
                    }],
                },
            )
            .unwrap();
            unsafe {
                let region = CreateRectRgn(0, 0, 0, 0);
                assert_ne!(GetWindowRgn(host.child as Hwnd, region), 0);
                assert_eq!(
                    PtInRegion(region, 50, 15),
                    0,
                    "controls are exposed to the WebView"
                );
                assert_ne!(PtInRegion(region, 50, 70), 0, "the picture remains visible");
                DeleteObject(region);
                let mut rect = Rect::default();
                GetClientRect(host.child as Hwnd, &mut rect);
                assert_eq!((rect.right, rect.bottom), (100, 100));
                set_presentation(
                    target,
                    SurfacePresentation {
                        fullscreen: true,
                        controls_hidden: true,
                        ..Default::default()
                    },
                )
                .unwrap();
                GetClientRect(host.child as Hwnd, &mut rect);
                assert_eq!(
                    (rect.right, rect.bottom),
                    (100, 100),
                    "fading chrome must not resize video"
                );
            }
        }
    }
}

#[cfg(windows)]
pub use windows_surface::{
    apply, create, destroy, hide, is_valid, scale_css_bounds, set_presentation, take_activity,
    take_clicks,
};

#[cfg(not(windows))]
pub fn take_activity(_child: usize) -> Option<PointerActivity> {
    None
}

#[cfg(not(windows))]
pub fn set_presentation(
    _target: NativeSurfaceTarget,
    presentation: SurfacePresentation,
) -> Result<(), String> {
    presentation.validate()
}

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
