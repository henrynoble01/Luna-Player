# Luna Player: Multi-Agent Delivery Coordination

This directory decomposes `docs/video-player-plan.md` into implementation plans that can be handed to separate agents. The repository is currently the default Tauri 2 + React + TypeScript starter, so the plans assume that the product work starts from the existing small codebase rather than from a partially implemented player.

## Dispatch model

Use one agent per numbered plan. Every agent must read this file and its own plan before editing. The ownership table below is authoritative.

The work is organized into three practical waves:

1. **Contract/toolchain wave:** Agent 01 freezes shared TypeScript/Rust contracts and installs shared dependencies.
2. **Parallel feature wave:** Agents 02–10 work in their owned directories. They may scaffold independently while Agent 01 is finishing, but they must use the contracts in Agent 01's plan and must not invent incompatible command or event names.
3. **Composition and verification wave:** Agent 11 wires the modules through the two application entry points. Agent 12 runs cross-workstream tests and Windows validation after composition exists.

If agents are working in separate branches or worktrees, merge by path ownership. If they share one worktree, they must not run repository-wide formatters or edit files outside their ownership.

## Non-overlap rules

- A plan's **Owned paths** are the only files that agent may create, edit, move, or delete.
- `docs/agent-plans/**` is planning-only and is frozen while implementation is in progress.
- If an agent needs a change in another plan's path, it must record the request in its handoff instead of editing that path.
- Only Agent 01 may change `package.json`, `package-lock.json`, `Cargo.toml`, or TypeScript build configuration.
- Only Agent 11 may edit `src/App.tsx`, `src/App.css`, `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`, or `src-tauri/src/commands/mod.rs`.
- Feature agents must export components and helpers from their own feature directories; they must not wire themselves into `App.tsx`.
- Backend agents must expose commands/events from their own module files; they must not register commands or plugins in `lib.rs`.
- Do not use broad auto-fixes, repository-wide formatting, resets, or cleanup commands. Format only owned files.
- Keep filesystem paths opaque at the UI boundary. React may display a path returned by Rust, but it must never enumerate folders, read media bytes, or construct arbitrary local-file URLs itself.

## Ownership matrix

| Agent | Owns | Must not edit |
| --- | --- | --- |
| 01 — contracts/toolchain | `package.json`, `package-lock.json`, `tsconfig*.json`, `vite.config.ts`, `src/types/**`, `src/services/tauriApi.ts`, `src/services/events.ts`, `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/src/contracts.rs` | UI, feature directories, Rust modules, app wiring |
| 02 — design system/shell | `src/main.tsx`, `src/index.css`, `src/components/ui/**`, `src/components/layout/**` | `src/App.tsx`, feature directories, package manifests |
| 03 — library UI | `src/features/library/**` | shell, player, home/history/settings, services, app wiring |
| 04 — player UI | `src/features/player/**` | shell, library, home/history/settings, Rust player, app wiring |
| 05 — home/history/settings UI | `src/features/home/**`, `src/features/history/**`, `src/features/settings/**` | shell, library, player, services, app wiring |
| 06 — Rust library/scanner | `src-tauri/src/library/**`, `src-tauri/src/commands/library.rs` | database, thumbnails, player, Windows/config, `lib.rs` |
| 07 — Rust thumbnails | `src-tauri/src/thumbnails/**`, `src-tauri/src/commands/thumbnails.rs` | library scanner, database, player, `lib.rs`, manifests |
| 08 — Rust playback | `src-tauri/src/player/**`, `src-tauri/src/commands/playback.rs`, `docs/spikes/playback-engine-spike.md` | database/history, thumbnail code, Windows config, manifests, `lib.rs` |
| 09 — Rust persistence | `src-tauri/src/database/**`, `src-tauri/src/commands/media.rs`, `src-tauri/src/commands/history.rs`, `src-tauri/src/commands/home.rs`, `src-tauri/src/commands/settings.rs` | scanner, player, thumbnail code, `lib.rs`, manifests |
| 10 — Windows integration | `src-tauri/src/windows/**`, `src-tauri/src/commands/system.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src-tauri/resources/**`, `docs/release/**` | `lib.rs`, Rust manifests, frontend entry points/features |
| 11 — composition | `src/App.tsx`, `src/App.css`, `src-tauri/src/lib.rs`, `src-tauri/src/main.rs`, `src-tauri/src/commands/mod.rs`, `README.md` | feature internals, backend module internals, manifests, Windows config |
| 12 — QA/release validation | `tests/**`, `vitest.config.ts`, `src-tauri/tests/**`, `docs/qa/**` | all production source and manifests |

No two rows own the same file. A directory may be shared conceptually, but each concrete file inside it has one owner.

## Frozen cross-module contracts

Agent 01's plan defines the exact serialized field names, command names, and event names. All agents should use these shapes even when the other side is not implemented yet.

The important seams are:

- React features call `src/services/tauriApi.ts`; they do not call `invoke` directly.
- Rust commands return `Result<T, CommandError>` serialized with camelCase fields.
- Directory results contain folders first and media entries second. A media item's identity is derived from canonical path, file size, and modified timestamp.
- Player backend emits typed playback events; it does not write history. The UI or composition layer calls persistence commands using debounced state updates.
- Thumbnails return an app-owned source/payload, never an arbitrary source path chosen by the UI.
- Settings are one object with `viewMode`, `density`, `thumbnailSize`, `sortField`, `sortDirection`, and `theme`; features may read/write through the shared service but must not duplicate persistence logic.

## Handoff format

At completion, every agent should report:

- files created or changed, limited to owned paths;
- commands/events/types implemented or consumed;
- tests run and their results;
- unresolved dependency requests for Agent 01 or integration requests for Agent 11;
- known limitations and the exact next action.

## Global acceptance bar

The integrated app must:

- build with `npm run build` and the Tauri build command on Windows;
- browse a selected local folder without blocking React rendering;
- support list/grid, search, sorting, and density changes;
- play supported local videos through the selected playback path with responsive controls;
- save and restore folder, preferences, resume position, Continue Watching, and history;
- handle missing files, access denied, disconnected drives, Unicode names, and paths containing spaces;
- use a restrictive CSP and an installer configuration suitable for a clean Windows 10/11 test machine.
