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
#[serde(rename_all = "camelCase")]
pub enum PointerActivity {
    Move,
    Press,
    DoublePress,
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
#[serde(rename_all = "camelCase")]
pub struct OverlayRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub border_radius: f64,
}

#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfacePresentation {
    pub fullscreen: bool,
    pub controls_hidden: bool,
    #[serde(default)]
    pub cursor_hidden: bool,
    pub overlays: Vec<OverlayRect>,
    pub bottom_controls_bounds: Option<OverlayRect>,
    #[serde(default)]
    pub subtitle_bottom_inset: f64,
    #[serde(default)]
    pub animate_subtitle_position: bool,
}

impl SurfacePresentation {
    pub fn validate(&self) -> Result<(), String> {
        if !self.subtitle_bottom_inset.is_finite()
            || !(0.0..=1.0).contains(&self.subtitle_bottom_inset)
            || self.overlays.len() > 32
            || self
                .overlays
                .iter()
                .chain(&self.bottom_controls_bounds)
                .any(|rect| {
                    ![rect.x, rect.y, rect.width, rect.height, rect.border_radius]
                        .iter()
                        .all(|v| v.is_finite() && v.abs() <= 100_000.0)
                        || rect.width < 0.0
                        || rect.height < 0.0
                        || rect.border_radius < 0.0
                })
        {
            return Err("Invalid native player overlay bounds.".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod presentation_tests {
    use super::SurfacePresentation;

    #[test]
    fn subtitle_inset_defaults_to_zero_and_rejects_invalid_values() {
        let presentation: SurfacePresentation = serde_json::from_value(serde_json::json!({
            "fullscreen": true, "controlsHidden": false, "overlays": [],
        }))
        .unwrap();
        assert_eq!(presentation.subtitle_bottom_inset, 0.0);
        assert!(presentation.validate().is_ok());
        for inset in [-0.01, 1.01, f64::NAN, f64::INFINITY] {
            assert!(SurfacePresentation {
                subtitle_bottom_inset: inset,
                ..Default::default()
            }
            .validate()
            .is_err());
        }
    }
}

#[cfg(windows)]
mod windows_surface {
    use super::{NativeSurfaceTarget, OverlayRect, PointerActivity, SurfacePresentation};
    use std::collections::{HashMap, VecDeque};
    use std::ffi::c_void;
    use std::sync::{LazyLock, Mutex};
    use std::time::{Duration, Instant};

    type Hwnd = *mut c_void;

    const WS_CHILD: u32 = 0x4000_0000;
    const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_CLIPCHILDREN: u32 = 0x0200_0000;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
    // STATIC controls otherwise return HTTRANSPARENT for WM_NCHITTEST,
    // allowing clicks to pass through the native video host to the WebView.
    const SS_NOTIFY: u32 = 0x0100;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNA: i32 = 8;
    const HWND_BOTTOM: Hwnd = 1 as Hwnd;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_NOSENDCHANGING: u32 = 0x0400;
    const WM_LBUTTONDOWN: u32 = 0x0201;
    const WM_LBUTTONUP: u32 = 0x0202;
    const WM_LBUTTONDBLCLK: u32 = 0x0203;
    const WM_CAPTURECHANGED: u32 = 0x0215;
    const WM_NCDESTROY: u32 = 0x0082;
    const WM_MOUSEMOVE: u32 = 0x0200;
    const WM_MOUSEWHEEL: u32 = 0x020A;
    const WM_SETCURSOR: u32 = 0x0020;
    const INPUT_SUBCLASS_ID: usize = 1;

    #[derive(Default)]
    struct SurfaceInput {
        pressed: bool,
        double_pressed: bool,
        pending_press: Option<Instant>,
        presses: VecDeque<PointerActivity>,
        wheel_delta: i32,
        wheel_steps: Vec<i32>,
        wheel_at: Option<std::time::Instant>,
        activity: Option<PointerActivity>,
        last_pointer: Option<isize>,
        presentation: SurfacePresentation,
        bottom_controls_hit_area: Option<Rect>,
    }

    impl SurfaceInput {
        fn over_bottom_controls(&self, x: i32, y: i32) -> bool {
            self.bottom_controls_hit_area
                .as_ref()
                .is_some_and(|area| area.contains(x, y))
        }

        fn take_activity(&mut self, now: Instant) -> Option<PointerActivity> {
            if !self.double_pressed && self.pending_press.is_some_and(|deadline| now >= deadline) {
                self.pending_press = None;
                self.presses.push_back(PointerActivity::Press);
            }
            if let Some(press) = self.presses.pop_front() {
                self.activity = None;
                return Some(press);
            }
            self.activity.take()
        }

        fn clear_presses(&mut self) {
            self.pressed = false;
            self.double_pressed = false;
            self.pending_press = None;
            self.presses.clear();
        }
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

    impl Rect {
        fn contains(&self, x: i32, y: i32) -> bool {
            x >= self.left && x < self.right && y >= self.top && y < self.bottom
        }
    }

    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    type SubclassProc = unsafe extern "system" fn(Hwnd, u32, usize, isize, usize, usize) -> isize;

    fn mouse_position(lparam: isize) -> (i32, i32) {
        (i32::from(lparam as i16), i32::from((lparam >> 16) as i16))
    }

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
        fn ScreenToClient(window: Hwnd, point: *mut Point) -> i32;
        #[cfg(test)]
        fn ClientToScreen(window: Hwnd, point: *mut Point) -> i32;
        fn SetCapture(window: Hwnd) -> Hwnd;
        fn ReleaseCapture() -> i32;
        fn GetDoubleClickTime() -> u32;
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
        fn CreateRoundRectRgn(
            left: i32,
            top: i32,
            right: i32,
            bottom: i32,
            ellipse_width: i32,
            ellipse_height: i32,
        ) -> *mut c_void;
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
            WM_MOUSEWHEEL => {
                // Wheel coordinates are screen coordinates; clicks use client coordinates.
                let mut point = Point {
                    x: (lparam as u16 as i16) as i32,
                    y: ((lparam >> 16) as u16 as i16) as i32,
                };
                let mut rect = Rect::default();
                if wparam & 0x0008 == 0
                    && ScreenToClient(window, &mut point) != 0
                    && GetClientRect(window, &mut rect) != 0
                    && point.x >= 0
                    && point.y >= 0
                    && point.x < rect.right
                    && point.y < rect.bottom
                {
                    let delta = ((wparam >> 16) as u16 as i16) as i32;
                    if let Ok(mut input) = INPUT.lock() {
                        let state = input.entry(window as usize).or_default();
                        // Wake fullscreen controls even before a fine scroll reaches a volume step.
                        if state.presentation.fullscreen && delta != 0 {
                            state.activity.get_or_insert(PointerActivity::Move);
                        }
                        let now = std::time::Instant::now();
                        if state.wheel_delta.signum() != delta.signum()
                            || state
                                .wheel_at
                                .is_some_and(|last| now.duration_since(last).as_millis() > 250)
                        {
                            state.wheel_delta = 0;
                        }
                        state.wheel_at = Some(now);
                        state.wheel_delta = state.wheel_delta.saturating_add(delta);
                        let steps = state.wheel_delta / 120;
                        state.wheel_delta %= 120;
                        if steps != 0 {
                            if let Some(last) = state
                                .wheel_steps
                                .last_mut()
                                .filter(|last| last.signum() == steps.signum())
                            {
                                *last = last.saturating_add(steps);
                            } else {
                                state.wheel_steps.push(steps);
                            }
                        }
                    }
                }
                // Consume once here; do not forward to mpv or the WebView.
                return 0;
            }
            WM_SETCURSOR => {
                let hidden = INPUT
                    .lock()
                    .ok()
                    .and_then(|input| {
                        input.get(&(window as usize)).map(|state| {
                            state.presentation.fullscreen && state.presentation.cursor_hidden
                        })
                    })
                    .unwrap_or(false);
                if hidden {
                    SetCursor(std::ptr::null_mut());
                    return 1;
                }
            }
            WM_MOUSEMOVE => {
                let reveal = if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    let changed = state.last_pointer.replace(lparam) != Some(lparam);
                    if changed {
                        state.activity.get_or_insert(PointerActivity::Move);
                    }
                    // Restore the cursor while the WebView restarts its idle timer.
                    changed
                        && state.presentation.fullscreen
                        && std::mem::take(&mut state.presentation.cursor_hidden)
                } else {
                    false
                };
                if reveal {
                    SetCursor(LoadCursorW(std::ptr::null_mut(), 32512usize as *const u16));
                }
            }
            WM_LBUTTONDOWN | WM_LBUTTONDBLCLK => {
                let (x, y) = mouse_position(lparam);
                let pressed = if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    state.pressed = !state.over_bottom_controls(x, y);
                    state.double_pressed = state.pressed
                        && message == WM_LBUTTONDBLCLK
                        && state.pending_press.is_some();
                    // Capture changes can send a synthetic move at this point.
                    state.last_pointer = Some(lparam);
                    state.pressed
                } else {
                    false
                };
                if pressed {
                    SetCapture(window);
                }
                return 0;
            }
            WM_LBUTTONUP => {
                let (x, y) = mouse_position(lparam);
                let mut rect = Rect::default();
                let inside = GetClientRect(window, &mut rect) != 0 && rect.contains(x, y);
                let pressed = if let Ok(mut input) = INPUT.lock() {
                    let state = input.entry(window as usize).or_default();
                    let pressed = std::mem::take(&mut state.pressed);
                    let double_pressed = std::mem::take(&mut state.double_pressed);
                    if pressed && inside && !state.over_bottom_controls(x, y) {
                        if double_pressed {
                            state.pending_press = None;
                            state.presses.push_back(PointerActivity::DoublePress);
                        } else {
                            // Leave time for Windows to recognize a second click.
                            let deadline = Instant::now()
                                + Duration::from_millis(u64::from(GetDoubleClickTime()));
                            if state.pending_press.replace(deadline).is_some() {
                                state.presses.push_back(PointerActivity::Press);
                            }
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

    pub fn clear_pointer_presses(child: usize) {
        if let Ok(mut input) = INPUT.lock() {
            if let Some(state) = input.get_mut(&child) {
                state.clear_presses();
            }
        }
    }

    pub fn take_wheel_steps(child: usize) -> Vec<i32> {
        INPUT
            .lock()
            .ok()
            .and_then(|mut input| {
                input
                    .get_mut(&child)
                    .map(|state| std::mem::take(&mut state.wheel_steps))
            })
            .unwrap_or_default()
    }

    pub fn clear_wheel(child: usize) {
        if let Ok(mut input) = INPUT.lock() {
            if let Some(state) = input.get_mut(&child) {
                state.wheel_delta = 0;
                state.wheel_steps.clear();
                state.wheel_at = None;
            }
        }
    }

    pub fn take_activity(child: usize) -> Option<PointerActivity> {
        INPUT.lock().ok().and_then(|mut input| {
            input
                .get_mut(&child)
                .and_then(|state| state.take_activity(Instant::now()))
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
        let hidden = presentation.fullscreen && presentation.cursor_hidden;
        if let Ok(mut input) = INPUT.lock() {
            let state = input.entry(target.child).or_default();
            if state.presentation.fullscreen != presentation.fullscreen {
                state.clear_presses();
                state.activity = None;
                state.last_pointer = None;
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

    fn child_bounds(rect: OverlayRect, target: NativeSurfaceTarget, scale: f64) -> Rect {
        Rect {
            left: (rect.x * scale).floor() as i32 - target.x,
            top: (rect.y * scale).floor() as i32 - target.y,
            right: ((rect.x + rect.width) * scale).ceil() as i32 - target.x,
            bottom: ((rect.y + rect.height) * scale).ceil() as i32 - target.y,
        }
    }

    // Keep the renderer's full dimensions when a WebView panel requests a cutout.
    fn apply_region(target: NativeSurfaceTarget) -> Result<(), String> {
        let scale = f64::from(unsafe { GetDpiForWindow(target.parent as Hwnd) }.max(96)) / 96.0;
        let presentation = INPUT
            .lock()
            .ok()
            .and_then(|mut input| {
                let state = input.get_mut(&target.child)?;
                // The bottom controls blend over the video and still reserve their click area.
                state.bottom_controls_hit_area = state
                    .presentation
                    .bottom_controls_bounds
                    .filter(|_| !state.presentation.controls_hidden)
                    .map(|rect| child_bounds(rect, target, scale));
                Some(state.presentation.clone())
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
            for rect in presentation.overlays {
                let Rect {
                    left,
                    top,
                    right,
                    bottom,
                } = child_bounds(rect, target, scale);
                // Match the CSS panel rather than exposing its transparent
                // square corners to the black WebView behind the native video.
                let diameter = (rect.border_radius * scale * 2.0)
                    .round()
                    .min(f64::from((right - left).min(bottom - top)))
                    as i32;
                let cutout = if diameter > 0 {
                    // GDI's rounded region omits the last right/bottom pixel.
                    // Include it so its straight edges match CreateRectRgn/CSS.
                    CreateRoundRectRgn(left, top, right + 1, bottom + 1, diameter, diameter)
                } else {
                    CreateRectRgn(left, top, right, bottom)
                };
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
                // The transparent WebView sibling must not clip video beneath it.
                WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | SS_NOTIFY,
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
                HWND_BOTTOM,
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
            clear_pointer_presses(child);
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
            fn GetWindow(window: Hwnd, command: u32) -> Hwnd;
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
        fn video_stays_behind_the_webview_on_resize() {
            const GW_HWNDNEXT: u32 = 2;
            let host = test_host();
            let webview_sibling = create(host.parent).unwrap() as Hwnd;
            let child = host.child as Hwnd;
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                width: 80,
                height: 60,
                ..Default::default()
            };

            apply(target).unwrap();
            assert_eq!(unsafe { GetWindow(webview_sibling, GW_HWNDNEXT) }, child);
            apply(NativeSurfaceTarget { width: 90, ..target }).unwrap();
            assert_eq!(unsafe { GetWindow(webview_sibling, GW_HWNDNEXT) }, child);
        }

        fn send_wheel(host: &TestHost, delta: i16, control: bool, x: i32, y: i32) {
            let mut point = Point { x, y };
            assert_ne!(unsafe { ClientToScreen(host.child as Hwnd, &mut point) }, 0);
            let lparam = ((u32::from(point.y as u16) << 16) | u32::from(point.x as u16)) as isize;
            let wparam = ((delta as u16 as usize) << 16) | if control { 0x0008 } else { 0 };
            unsafe { SendMessageW(host.child as Hwnd, WM_MOUSEWHEEL, wparam, lparam) };
        }

        #[test]
        fn native_wheel_accumulates_fractional_steps_and_consumes_each_input_once() {
            let host = test_host();
            for fullscreen in [false, true] {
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
                        fullscreen,
                        controls_hidden: fullscreen,
                        overlays: vec![],
                        ..Default::default()
                    },
                )
                .unwrap();
                for _ in 0..3 {
                    send_wheel(&host, 30, false, 25, 25);
                }
                let expected_activity = fullscreen.then_some(PointerActivity::Move);
                assert_eq!(take_activity(host.child), expected_activity);
                assert_eq!(take_activity(host.child), None);
                assert!(take_wheel_steps(host.child).is_empty());
                send_wheel(&host, 30, false, 25, 25);
                assert_eq!(take_wheel_steps(host.child), vec![1]);
                assert!(take_wheel_steps(host.child).is_empty());
                send_wheel(&host, -240, false, 25, 25);
                assert_eq!(take_wheel_steps(host.child), vec![-2]);
                assert_eq!(take_activity(host.child), expected_activity);
                send_wheel(&host, 120, true, 25, 25);
                send_wheel(&host, 120, false, -1, 25);
                assert_eq!(take_activity(host.child), None);
                assert!(take_wheel_steps(host.child).is_empty());
                send_wheel(&host, 120, false, 25, 25);
                send_wheel(&host, -120, false, 25, 25);
                assert_eq!(take_wheel_steps(host.child), vec![1, -1]);
                send_wheel(&host, 60, false, 25, 25);
                clear_wheel(host.child);
                send_wheel(&host, 60, false, 25, 25);
                assert!(take_wheel_steps(host.child).is_empty());
                clear_wheel(host.child);
            }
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
            assert_ne!(
                unsafe { GetClassLongPtrW(host.child as Hwnd, -26) } & 0x0008,
                0,
                "the host class must receive OS double-click messages"
            );
        }

        #[test]
        fn single_and_double_clicks_emit_distinct_gestures_in_both_modes() {
            let host = test_host();
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                width: 100,
                height: 100,
                ..Default::default()
            };
            for fullscreen in [false, true] {
                set_presentation(target, SurfacePresentation { fullscreen, ..Default::default() }).unwrap();
                send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
                assert_eq!(take_activity(host.child), None, "wait for release");
                send_mouse(&host, WM_LBUTTONUP, 25, 25);
                assert_eq!(take_activity(host.child), None, "wait for the second click");
                assert_eq!(
                    take_activity_after_double_click_interval(host.child),
                    Some(PointerActivity::Press)
                );
                assert_eq!(take_activity(host.child), None);

                send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
                send_mouse(&host, WM_LBUTTONUP, 25, 25);
                send_mouse(&host, WM_LBUTTONDBLCLK, 25, 25);
                assert_eq!(take_activity(host.child), None, "wait for the second release");
                send_mouse(&host, WM_LBUTTONUP, 25, 25);
                assert_eq!(take_activity(host.child), Some(PointerActivity::DoublePress));
                assert_eq!(take_activity_after_double_click_interval(host.child), None);
            }
        }

        fn take_activity_after_double_click_interval(child: usize) -> Option<PointerActivity> {
            let now = Instant::now()
                + Duration::from_millis(u64::from(unsafe { GetDoubleClickTime() }));
            INPUT.lock().unwrap().get_mut(&child).and_then(|state| state.take_activity(now))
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
            assert_eq!(take_activity_after_double_click_interval(host.child), None);
        }

        #[test]
        fn visible_toolbar_gaps_ignore_clicks_without_clipping_video() {
            let host = test_host();
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                x: 10,
                y: 14,
                width: 100,
                height: 100,
            };
            apply(target).unwrap();
            let scale = f64::from(unsafe { GetDpiForWindow(host.parent as Hwnd) }.max(96)) / 96.0;
            let bottom_controls_bounds = Some(OverlayRect {
                x: 10.0 / scale,
                y: 74.0 / scale,
                width: 100.0 / scale,
                height: 40.0 / scale,
                border_radius: 0.0,
            });
            for fullscreen in [false, true] {
                let mut presentation = SurfacePresentation {
                    fullscreen,
                    bottom_controls_bounds,
                    ..Default::default()
                };
                set_presentation(target, presentation.clone()).unwrap();
                unsafe {
                    let region = CreateRectRgn(0, 0, 0, 0);
                    assert_eq!(GetWindowRgn(host.child as Hwnd, region), 0);
                    DeleteObject(region);
                }
                for down in [WM_LBUTTONDOWN, WM_LBUTTONDBLCLK] {
                    for (start, end) in [(70, 70), (70, 55), (55, 70)] {
                        send_mouse(&host, down, 25, start);
                        send_mouse(&host, WM_LBUTTONUP, 25, end);
                    }
                }
                assert_eq!(take_activity_after_double_click_interval(host.child), None);

                send_mouse(&host, WM_LBUTTONDOWN, 25, 55);
                send_mouse(&host, WM_LBUTTONUP, 25, 55);
                assert_eq!(take_activity_after_double_click_interval(host.child), Some(PointerActivity::Press), "video above the toolbar");

                presentation.controls_hidden = true;
                set_presentation(target, presentation).unwrap();
                send_mouse(&host, WM_LBUTTONDOWN, 25, 70);
                send_mouse(&host, WM_LBUTTONUP, 25, 70);
                assert_eq!(take_activity_after_double_click_interval(host.child), Some(PointerActivity::Press), "video under the hidden toolbar");
            }
        }

        #[test]
        fn destroying_the_host_discards_pending_clicks() {
            let host = test_host();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            let child = host.child;
            drop(host);
            assert_eq!(take_activity_after_double_click_interval(child), None);
            assert!(!INPUT.lock().unwrap().contains_key(&child));
        }

        #[test]
        fn fullscreen_mouse_movement_restores_the_cursor_and_notifies_the_webview() {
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
                    cursor_hidden: true,
                    ..Default::default()
                },
            )
            .unwrap();
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_activity_after_double_click_interval(host.child), Some(PointerActivity::Press));
            assert_eq!(take_activity(host.child), None);
            send_mouse(&host, WM_MOUSEMOVE, 25, 25);
            assert_eq!(
                take_activity(host.child),
                None,
                "capture changes must not wake controls"
            );
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            send_mouse(&host, WM_LBUTTONDBLCLK, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, -1, 25);
            assert_eq!(take_activity_after_double_click_interval(host.child), Some(PointerActivity::Press), "keep the first click when the second is cancelled");
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert_eq!(take_activity(host.child), Some(PointerActivity::Move));
            let presentation = INPUT.lock().unwrap()[&host.child].presentation.clone();
            assert!(presentation.controls_hidden);
            assert!(!presentation.cursor_hidden);
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert_eq!(take_activity(host.child), None);
            set_presentation(target, SurfacePresentation::default()).unwrap();
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert_eq!(take_activity(host.child), Some(PointerActivity::Move));
            send_mouse(&host, WM_MOUSEMOVE, 30, 30);
            assert_eq!(take_activity(host.child), None);
            send_mouse(&host, WM_LBUTTONDOWN, 25, 25);
            send_mouse(&host, WM_LBUTTONUP, 25, 25);
            assert_eq!(take_activity_after_double_click_interval(host.child), Some(PointerActivity::Press));
        }

        #[test]
        fn overlay_corner_radius_defaults_to_square_and_rejects_invalid_values() {
            let mut overlay: super::super::OverlayRect =
                serde_json::from_value(serde_json::json!({
                    "x": 20, "y": 10, "width": 64, "height": 80,
                }))
                .unwrap();
            assert_eq!(overlay.border_radius, 0.0);
            for invalid in [-1.0, f64::NAN, f64::INFINITY, 100_001.0] {
                overlay.border_radius = invalid;
                let presentation = SurfacePresentation {
                    overlays: vec![overlay],
                    ..Default::default()
                };
                assert!(presentation.validate().is_err());
            }
        }

        #[test]
        fn rounded_overlay_keeps_video_visible_in_all_four_corners() {
            let host = test_host();
            let target = NativeSurfaceTarget {
                parent: host.parent,
                child: host.child,
                width: 100,
                height: 100,
                ..Default::default()
            };
            let scale = f64::from(unsafe { GetDpiForWindow(host.parent as Hwnd).max(96) }) / 96.0;
            let overlay = serde_json::from_value(serde_json::json!({
                "x": 20.0 / scale, "y": 10.0 / scale,
                "width": 64.0 / scale, "height": 80.0 / scale, "borderRadius": 18.0 / scale,
            }))
            .unwrap();
            set_presentation(
                target,
                SurfacePresentation {
                    overlays: vec![overlay],
                    ..Default::default()
                },
            )
            .unwrap();
            unsafe {
                let region = CreateRectRgn(0, 0, 0, 0);
                assert_ne!(GetWindowRgn(host.child as Hwnd, region), 0);
                for (x, y) in [(20, 10), (83, 10), (20, 89), (83, 89)] {
                    assert_ne!(
                        PtInRegion(region, x, y),
                        0,
                        "video must show through rounded corner ({x}, {y})"
                    );
                }
                for (x, y) in [(52, 10), (20, 50), (83, 50), (52, 88), (52, 50)] {
                    assert_eq!(
                        PtInRegion(region, x, y),
                        0,
                        "the rounded panel itself must be exposed to the WebView at ({x}, {y})"
                    );
                }
                set_presentation(target, SurfacePresentation::default()).unwrap();
                assert_eq!(
                    GetWindowRgn(host.child as Hwnd, region),
                    0,
                    "dismissal must restore the full video surface"
                );
                DeleteObject(region);
            }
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
                        border_radius: 0.0,
                    }],
                    ..Default::default()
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
    apply, clear_pointer_presses, clear_wheel, create, destroy, hide, is_valid, scale_css_bounds,
    set_presentation, take_activity, take_wheel_steps,
};

#[cfg(not(windows))]
pub fn take_activity(_child: usize) -> Option<PointerActivity> {
    None
}

#[cfg(not(windows))]
pub fn take_wheel_steps(_child: usize) -> Vec<i32> {
    Vec::new()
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
