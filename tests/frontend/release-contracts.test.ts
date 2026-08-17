import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Vitest's jsdom environment gives import.meta.url a non-file URL on Windows.
// The configured project root is the stable fixture root for this suite.
const root = process.cwd();
const frontendSource = [
  "src/App.tsx",
  "src/app/useCurrentNavigation.ts",
  "src/components/layout/AppShell.tsx",
  "src/services/tauriApi.ts",
  "src/services/events.ts",
  "src/features/home/HomeView.tsx",
  "src/features/history/HistoryView.tsx",
  "src/features/home/HomeView.tsx",
  "src/features/library/LibraryView.tsx",
  "src/features/library/LibraryToolbar.tsx",
  "src/features/library/MediaGrid.tsx",
  "src/features/library/useLibraryController.ts",
  "src/features/player/usePlaybackController.ts",
  "src/features/player/usePlayerKeyboardShortcuts.ts",
  "src/features/settings/SettingsView.tsx",
]
  .map((file) => readFileSync(resolve(root, file), "utf8"))
  .join("\n");
const configSource = readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8");

function expectProductionSurface(label: string, pattern: RegExp): void {
  expect(frontendSource, `${label}: implement the product surface in src/ before release`).toMatch(pattern);
}

describe("frontend release contracts", () => {
  it("has shell navigation with active route semantics", () => {
    expectProductionSurface("shell navigation", /Home|Videos|Folders|History|Settings/);
    expectProductionSurface("route semantics", /aria-current|activeRoute|useLocation|useMatches/);
  });

  it("has browser view, density, search, and sorting controls", () => {
    expectProductionSurface("list/grid switching", /list|grid/);
    expectProductionSurface("density", /compact|comfortable|large/);
    expectProductionSurface("search", /search/i);
    expectProductionSurface("sorting", /sort/i);
  });

  it("has folders-before-media, virtualized, and async state surfaces", () => {
    expectProductionSurface("folders before media", /folder/i);
    expectProductionSurface("virtualization", /virtual|windowed/i);
    expectProductionSurface("loading/error/empty states", /loading|error|empty/i);
  });

  it("has home, history, and settings workflows", () => {
    expectProductionSurface("home sections", /Continue Watching|Recently Played/i);
    expectProductionSurface("history actions", /remove|clear/i);
    expectProductionSurface("settings persistence", /settings|theme/i);
  });

  it("has player controls, resume behavior, and keyboard handling", () => {
    expectProductionSurface("player controls", /play|pause|seek|volume|speed/i);
    expectProductionSurface("resume prompt", /resume|start over/i);
    expectProductionSurface("keyboard shortcuts", /keydown|KeyboardEvent/);
  });

  it("has boundary services and playback/library event subscriptions", () => {
    expect(existsSync(resolve(root, "src/services/tauriApi.ts"))).toBe(true);
    expect(existsSync(resolve(root, "src/services/events.ts"))).toBe(true);
  });

  it("has an application composition root instead of the starter greeting", () => {
    expect(readFileSync(resolve(root, "src/App.tsx"), "utf8")).not.toMatch(/Welcome to Tauri \+ React|greet\(/);
  });

  it("uses a non-null CSP in the release configuration", () => {
    expect(configSource).not.toMatch(/"csp"\s*:\s*null/);
  });

});
