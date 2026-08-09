# Windows validation implementation

The repository now contains a repeatable Windows release-gate runner at
`scripts/windows/Invoke-WindowsValidation.ps1`. It produces JSON evidence and
keeps destructive actions opt-in.

## Build and preflight

On a Windows 10/11 x64 machine with Node.js, Rust/MSVC, WiX, NSIS, and the
Windows SDK installed:

```powershell
npm ci
npm run build
npm run tauri build

.\scripts\windows\Invoke-WindowsValidation.ps1 `
  -ArtifactDirectory .\src-tauri\target\release\bundle `
  -OutputDirectory .\artifacts\windows-validation
```

The preflight records the OS/build, x64 architecture, WebView2 version,
installer hashes, and Authenticode status. Unsigned artifacts are a failure,
not a pass with a warning.

## Signing

Private keys and certificate files must stay outside the repository. Sign the
MSI and NSIS artifacts from a protected release environment:

```powershell
.\scripts\windows\Sign-WindowsArtifacts.ps1 `
  -ArtifactDirectory .\src-tauri\target\release\bundle `
  -CertificateThumbprint $env:LUNA_SIGNING_THUMBPRINT `
  -TimestampUrl https://YOUR-RFC3161-TIMESTAMP-SERVICE `
  -WhatIf
```

Remove `-WhatIf` only after reviewing the resolved artifact list. The script
uses SHA-256 file digests and RFC 3161 timestamping, then verifies the result
with `Get-AuthenticodeSignature`, including the timestamp certificate.
`Test-WindowsSignature.ps1` can be run as a standalone gate in CI.

## Clean-install and UI run

Use a disposable snapshot for each OS version. `-Install` is required before
the runner changes installer state; `-KeepInstalled` prevents cleanup so the
installed app can be inspected. Pass `-Uninstall` after evidence capture.

```powershell
.\scripts\windows\Invoke-WindowsValidation.ps1 `
  -ArtifactDirectory .\src-tauri\target\release\bundle `
  -Installer msi `
  -Install `
  -RunUi `
  -MeasurePerformance `
  -ExecutablePath "$env:LOCALAPPDATA\Luna Player\luna-player.exe" `
  -MediaFixtureDirectory D:\LunaCorpus `
  -KeepInstalled

# Revert the snapshot, then repeat with: -Installer nsis

.\scripts\windows\Invoke-WindowsValidation.ps1 `
  -Installer both `
  -Uninstall
```

The interactive runner covers:

- launch with a missing path and process survival for recovery;
- second-instance forwarding and original-process survival;
- installed Explorer association registration;
- UI Automation exposure of the main window and named buttons;
- `GetDpiForWindow` and multi-monitor movement when two monitors are present;
- a bounded idle CPU/private-memory sample and evidence JSON.

The runner intentionally leaves these as explicit manual gates: physically
dragging from Explorer, changing Windows scaling, suspend/resume, crash/relaunch,
and the 2,500-item library timing corpus. They are recorded as `NOT_RUN` until
performed, so a partial workstation run cannot look like a release pass.

## OS matrix and evidence

Run the same artifact hashes on clean Windows 10 x64 and Windows 11 x64
profiles. For each profile record:

| Gate | Evidence to retain |
| --- | --- |
| MSI and NSIS install | installer log, exit code, installed version, screenshot |
| Uninstall | uninstall log, registry absence, user-media preservation check |
| Explorer Open With | association registry values and one file-open capture |
| Second instance | first PID/window handle, second launch args, final PID list |
| Drag/drop | supported file, unsupported file, directory, and recovery result |
| Accessibility | UI Automation output plus keyboard-only pass/fail notes |
| High-DPI | 100/125/150/200% screenshots and window-state evidence |
| Multi-monitor | monitor count, positions, scaling, move/fullscreen result |
| Performance | launch latency, 2,500-item timings, 30-minute memory samples |
| Signing | Authenticode status, signer subject/thumbprint, timestamp evidence |

The generated `windows-validation.json` is the machine-readable handoff. Do
not commit media binaries, certificates, private keys, or installer logs that
contain user paths.
