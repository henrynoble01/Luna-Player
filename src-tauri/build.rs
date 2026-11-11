use std::path::Path;

/// Fails a packaging build when the libmpv runtime was never provisioned.
///
/// Without this the bundle still builds and installs, but every open silently
/// degrades to the WebView2 compatibility backend, which cannot demux Matroska
/// or decode AC-3. `LUNA_REQUIRE_LIBMPV=1` is set by the `tauri:build` npm
/// script; plain `cargo build`/`cargo test` only get a warning so unrelated
/// work is never blocked on provisioning the native package.
fn check_playback_runtime() {
    let shared = Path::new("resources").join("media-tools");
    let playback = if shared.join("libmpv-2.dll").is_file() {
        shared
    } else {
        Path::new("resources").join("playback")
    };
    let dll = playback.join("libmpv-2.dll");
    let manifest = playback.join("native-runtime.json");

    println!("cargo::rerun-if-changed=resources/playback/libmpv-2.dll");
    println!("cargo::rerun-if-changed=resources/playback/native-runtime.json");
    println!("cargo::rerun-if-changed=resources/media-tools/libmpv-2.dll");
    println!("cargo::rerun-if-changed=resources/media-tools/native-runtime.json");
    println!("cargo::rerun-if-env-changed=LUNA_REQUIRE_LIBMPV");

    let missing = if !dll.is_file() {
        Some(dll.display().to_string())
    } else if !manifest.is_file() {
        Some(manifest.display().to_string())
    } else {
        None
    };

    let Some(missing) = missing else {
        return;
    };

    let required = std::env::var("LUNA_REQUIRE_LIBMPV").is_ok_and(|value| value == "1");
    let message = format!(
        "{missing} is missing. Run `npm run runtime:libmpv` to provision the \
         native playback runtime; otherwise playback falls back to WebView2, \
         which cannot play Matroska or AC-3 audio."
    );

    if required {
        panic!("{message}");
    }
    println!("cargo::warning={message}");
}

fn main() {
    check_playback_runtime();
    tauri_build::build()
}
