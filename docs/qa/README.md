# Luna Player QA

This directory contains Agent 12's reproducible integration QA records. The
tests are intentionally limited to `tests/**`, `src-tauri/tests/**`, and this
directory; production fixes belong to the owning implementation agent.

## Running the checks

From the repository root:

```powershell
npm install
npm run build
npx vitest run --config vitest.config.ts
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build

# after a Windows bundle exists, on a disposable Windows 10/11 VM
npm run test:windows -- -Installer msi -Install -RunUi
```

The current `package.json` declares Vitest, jsdom, React Testing Library, and
`@testing-library/jest-dom`, but the checked-out `node_modules` directory does
not contain them and this validation shell has no Node/npm runtime. The
toolchain/foundation owner must refresh the install and add a convenient test
script; Agent 12 is not allowed to edit package manifests.

## Test corpus

Automated fixtures cover Unicode and long paths, mixed directory snapshots, a
2,500-item directory, playback events, resume/settings state, and normalized
command errors. Large media binaries are deliberately not committed. The
Windows manual corpus location must be recorded by the release owner in the
release report.

## Manual matrix

Use the checklist in `release-validation-2026-08-08.md` on clean Windows 10
and Windows 11 x64 machines. Record the OS build, app version, media corpus
revision, result, evidence path, and issue/owner for every non-pass item.

The executable runner and its evidence contract are documented in
[`windows-validation.md`](./windows-validation.md). Run MSI and NSIS on
separate clean snapshots; do not install both into one profile when producing
upgrade or uninstall evidence.
