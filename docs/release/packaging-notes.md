# Windows packaging notes

## Current baseline

- Target architecture: Windows x64 (`x86_64-pc-windows-msvc`).
- Installer targets: MSI (WiX) and NSIS are enabled in `src-tauri/tauri.conf.json`.
- Installation mode: NSIS defaults to current-user installation so normal users do
  not need administrator rights. MSI behavior follows the WiX defaults until a
  product deployment policy is selected.
- WebView2: the installer uses the silent online bootstrapper and requests at
  least `109.0.1518.78`. A clean-machine test must verify both an existing runtime
  and the installer path on a machine without WebView2.
- Native playback resources: none are committed yet. The libmpv adapter remains
  a compile-safe seam; valid native-open failures now recover through the
  secure WebView2 capability-URI fallback. Native DLL approval and first-frame
  evidence are still required before release.

## Native dependency record

When a native engine is approved, record each shipped file here:

| File | Version | Architecture | License/source | Verification |
| --- | --- | --- | --- | --- |
| `resources/media-tools/ffmpeg.exe` | pending | x64 | pending | manifest entry |
| `resources/media-tools/ffprobe.exe` | pending | x64 | pending | manifest entry |
| `resources/playback/libmpv-2.dll` | pending | x64 | pending | manifest entry |

If a required DLL cannot be redistributed, leave the file out of the repository
and record the blocker, licensing owner, and expected installation prerequisite
in this section.

## Release prerequisites

- Build on a Windows 10/11 x64 machine with the Rust MSVC toolchain, WiX, and NSIS
  available to the Tauri CLI.
- Decide whether the selected engine needs the Microsoft Visual C++ runtime or
  another runtime prerequisite. The current build statically links the app's VC
  runtime; that does not prove a future sidecar/DLL has no runtime dependency.
- Supply a release code-signing certificate/thumbprint and signing command to the
  release environment. Use SHA-256 signatures and an RFC 3161 timestamp service;
  do not commit certificate material or private keys.

## Clean-machine verification

1. Install the MSI and NSIS artifacts on a clean Windows 10/11 x64 machine.
2. Confirm WebView2 installation or detection, start the app, verify the
   compatibility fallback can open a supported sample, and verify native
   first-frame playback once the approved libmpv runtime is supplied.
3. Test Explorer “Open with”, paths containing spaces, Unicode names, UNC paths,
   drag/drop, and a second launch with one or more files.
4. Disconnect and reconnect a removable/network drive and verify the UI reports a
   stale or unavailable path with a Choose Folder recovery action.
5. Uninstall both installation forms and confirm the app is removed without
   deleting user media or the user's separately managed app data unexpectedly.

## Configuration status

The application now initializes these plugins before registering the command
handler (`single-instance` is registered first because its callback receives
second-launch arguments):

```rust
tauri_plugin_single_instance::init(|app, argv, _cwd| {
    /* enqueue and emit external_file_opened */
})
tauri_plugin_window_state::Builder::default().build()
tauri_plugin_dialog::init()
tauri_plugin_opener::init()
```

The initial window label is `main` and is hidden until window-state restoration
has run. The composition root calls `crate::windows::initialize()`, normalizes
process arguments with `crate::windows::external_paths_from_args`, and forwards
only the typed `external_file_opened` event to the frontend. The
`open_containing_folder` command is registered in the shared command list.

Use `scripts/windows/Invoke-WindowsValidation.ps1` for the remaining artifact,
clean-machine, signing, accessibility, DPI, multi-monitor, and performance
gates. No installer or signed artifact is checked into this repository.
