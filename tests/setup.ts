import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// Keep all frontend integration tests deterministic once the service boundary exists.
// The mock is intentionally explicit: tests should never invoke a native Tauri command.
vi.mock("../src/services/tauriApi", () => ({
  chooseFolder: vi.fn(),
  chooseFile: vi.fn(),
  chooseSubtitleFile: vi.fn(),
  listDirectory: vi.fn(),
  watchDirectory: vi.fn(async () => undefined),
  listLibraryVideos: vi.fn(),
  startLibraryScan: vi.fn(),
  readMediaMetadata: vi.fn(),
  recycleMedia: vi.fn(),
  getFolderInfo: vi.fn(),
  recycleFolder: vi.fn(),
  getThumbnail: vi.fn(),
  getHomeSections: vi.fn(),
  getResumeState: vi.fn(),
  savePlaybackState: vi.fn(),
  getHistory: vi.fn(async () => []),
  removeHistory: vi.fn(),
  clearHistory: vi.fn(),
  getPreferences: vi.fn(),
  getDefaultMediaFolder: vi.fn(),
  savePreferences: vi.fn(),
  openContainingFolder: vi.fn(),
  readyExternalFileOpen: vi.fn().mockResolvedValue([]),
  ackExternalFileOpen: vi.fn().mockResolvedValue(undefined),
  onExternalFileOpened: vi.fn().mockResolvedValue(() => undefined),
  onPlaybackEvent: vi.fn().mockResolvedValue(() => undefined),
  playbackOpen: vi.fn(),
  playbackPrepare: vi.fn().mockResolvedValue(undefined),
  playbackPlay: vi.fn(),
  playbackPause: vi.fn(),
  playbackSeek: vi.fn(),
  playbackSetVolume: vi.fn(),
  playbackGetAudioState: vi.fn(async () => ({ volume: 100, lastNonZeroVolume: 100, revision: 0, saveError: null })),
  playbackAdjustVolume: vi.fn(),
  playbackToggleMute: vi.fn(),
  playbackRetryAudioSave: vi.fn(),
  playbackAudioFlushComplete: vi.fn(async () => undefined),
  playbackSetSpeed: vi.fn(),
  playbackSetEqualizer: vi.fn().mockResolvedValue(undefined),
  playbackSetAudioCleanup: vi.fn().mockResolvedValue(undefined),
  playbackSelectAudioTrack: vi.fn(),
  playbackSelectSubtitleTrack: vi.fn(),
  playbackLoadSubtitle: vi.fn(),
  playbackSetSubtitleAutomatic: vi.fn(),
  playbackGetState: vi.fn(),
  playbackClose: vi.fn(),
  playbackResize: vi.fn(),
  playbackSetFullscreen: vi.fn(),
  playbackSetVideoSizing: vi.fn().mockResolvedValue(undefined),
  playbackSetUpscalePreset: vi.fn().mockResolvedValue(undefined),
  playbackGetUpscaleState: vi.fn(async () => ({
    requestedPreset: "off",
    effectiveProfile: "off",
    status: "off",
    reason: "Enhancement off.",
    error: null,
    revision: 0,
  })),
  playbackSetPresentation: vi.fn().mockResolvedValue(undefined),
  normalizeCommandError: vi.fn((error: unknown) => ({
    code: "internal",
    message: error instanceof Error ? error.message : "The Tauri command failed.",
  })),
}));

vi.mock("../src/services/events", () => ({
  onDirectoryInvalidated: vi.fn().mockResolvedValue(() => undefined),
  onScanProgress: vi.fn().mockResolvedValue(() => undefined),
  onLibraryScanProgress: vi.fn().mockResolvedValue(() => undefined),
  onLibraryCatalogBatch: vi.fn(async () => () => undefined),
  onMetadataUpdated: vi.fn().mockResolvedValue(() => undefined),
  onThumbnailReady: vi.fn().mockResolvedValue(() => undefined),
  onPlaybackEvent: vi.fn().mockResolvedValue(() => undefined),
  onPlaybackError: vi.fn().mockResolvedValue(() => undefined),
  onPlaybackPointerActivity: vi.fn().mockResolvedValue(() => undefined),
  onPlaybackAudioChanged: vi.fn(async () => () => undefined),
  onPlaybackUpscaleChanged: vi.fn(async () => () => undefined),
  onPlaybackAudioFlush: vi.fn(async () => () => undefined),
  onExternalFileOpened: vi.fn().mockResolvedValue(() => undefined),
}));
