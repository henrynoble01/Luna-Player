import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai/vanilla";

import {
  acceptSettingsAtom,
  bumpRefreshRevisionAtom,
  clearPlayerAtom,
  commandErrorAtom,
  completedMediaIdsAtom,
  equalizerSaveStatusAtom,
  handleMediaCompletedAtom,
  persistEqualizerGainsAtom,
  persistSettingsChangesAtom,
  persistSettingsAtom,
  persistSettingsPatchAtom,
  queueAtom,
  refreshPlaybackHistoryAtom,
  refreshRevisionAtom,
  selectedMediaAtom,
  settingsAtom,
} from "../../src/app/state/appAtoms";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { getHistory, savePreferences } from "../../src/services/tauriApi";

const getHistoryMock = vi.mocked(getHistory);
const savePreferencesMock = vi.mocked(savePreferences);

describe("application atoms", () => {
  beforeEach(() => {
    getHistoryMock.mockReset();
    savePreferencesMock.mockReset();
  });

  it("keeps player and completion state isolated in a store", () => {
    const store = createStore();
    const media = {
      ...{
        id: "media-1",
        canonicalPath: "C:\\Media\\clip.mp4",
        fileName: "clip.mp4",
        extension: "mp4",
        mediaType: "video" as const,
        sizeBytes: 1,
        modifiedAt: "2026-08-10T00:00:00Z",
        durationMs: 1_000,
        width: 1920,
        height: 1080,
        thumbnailKey: null,
        available: true,
        updatedAt: "2026-08-10T00:00:00Z",
      },
    };

    store.set(selectedMediaAtom, media);
    store.set(queueAtom, [media]);
    store.set(handleMediaCompletedAtom, media.id);
    store.set(bumpRefreshRevisionAtom);

    expect(store.get(selectedMediaAtom)).toEqual(media);
    expect(store.get(queueAtom)).toEqual([media]);
    expect(store.get(completedMediaIdsAtom)).toEqual(new Set([media.id]));
    expect(store.get(refreshRevisionAtom)).toBe(1);

    store.set(clearPlayerAtom);
    expect(store.get(selectedMediaAtom)).toBeNull();
    expect(store.get(queueAtom)).toEqual([]);
  });

  it("serializes preference writes while exposing the newest settings", async () => {
    let resolveFirstWrite: (() => void) | undefined;
    const firstWrite = new Promise<void>((resolve) => {
      resolveFirstWrite = resolve;
    });
    savePreferencesMock
      .mockImplementationOnce(() => firstWrite)
      .mockResolvedValueOnce(undefined);

    const store = createStore();
    const firstSettings = { ...DEFAULT_SETTINGS, theme: "dark" as const };
    const secondSettings = { ...DEFAULT_SETTINGS, theme: "light" as const };

    const firstResult = store.set(persistSettingsAtom, firstSettings);
    const secondResult = store.set(persistSettingsAtom, secondSettings);

    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(savePreferencesMock).toHaveBeenCalledTimes(1);
    expect(store.get(settingsAtom)).toEqual(secondSettings);

    resolveFirstWrite?.();
    await Promise.all([firstResult, secondResult]);
    expect(savePreferencesMock).toHaveBeenNthCalledWith(2, secondSettings);
  });

  it("preserves Library browsing mode when another preference changes", async () => {
    savePreferencesMock.mockResolvedValue(undefined);
    const store = createStore();
    await store.set(persistSettingsPatchAtom, { libraryBrowseMode: "all" });
    await store.set(persistSettingsPatchAtom, { viewMode: "list" });
    expect(savePreferencesMock).toHaveBeenLastCalledWith(expect.objectContaining({
      libraryBrowseMode: "all", viewMode: "list",
    }));
  });

  it("refreshes completed media and reports patch persistence failures", async () => {
    getHistoryMock.mockResolvedValue([
      {
        media: { id: "completed", fileName: "done.mp4" },
        playback: { completed: true },
      },
      {
        media: { id: "in-progress", fileName: "working.mp4" },
        playback: { completed: false },
      },
    ] as never);
    savePreferencesMock.mockRejectedValue(new Error("write failed"));

    const store = createStore();
    await store.set(refreshPlaybackHistoryAtom);
    expect(store.get(completedMediaIdsAtom)).toEqual(new Set(["completed"]));

    await store.set(persistSettingsPatchAtom, { theme: "dark" });
    expect(store.get(commandErrorAtom)).toEqual({
      code: "internal",
      message: "write failed",
    });

    store.set(acceptSettingsAtom, DEFAULT_SETTINGS);
    expect(store.get(settingsAtom)).toEqual(DEFAULT_SETTINGS);
  });

  it("retains equalizer gains across overlapping navigation and library preference writes", async () => {
    savePreferencesMock.mockResolvedValue(undefined);
    const store = createStore();
    await Promise.all([
      store.set(persistEqualizerGainsAtom, [-3, -1, 7, 4, 0]),
      store.set(persistSettingsChangesAtom, { lastOpenedMedia: "C:\\Media\\next.mp4" }),
      store.set(persistSettingsPatchAtom, { libraryBrowseMode: "all", viewMode: "list" }),
      store.set(persistSettingsChangesAtom, { lastFolder: "C:\\Media" }),
    ]);
    expect(store.get(settingsAtom).equalizerGains).toEqual([-3, -1, 7, 4, 0]);
    expect(savePreferencesMock).toHaveBeenLastCalledWith(expect.objectContaining({
      equalizerGains: [-3, -1, 7, 4, 0], lastOpenedMedia: "C:\\Media\\next.mp4",
      lastFolder: "C:\\Media", libraryBrowseMode: "all", viewMode: "list",
    }));
  });

  it("does not let an older failed equalizer save replace the newest save status", async () => {
    let failFirst: (reason: Error) => void = () => undefined;
    savePreferencesMock.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { failFirst = reject; }))
      .mockResolvedValueOnce(undefined);
    const store = createStore();
    const first = store.set(persistEqualizerGainsAtom, [6, 3, 0, 0, 0]);
    const second = store.set(persistEqualizerGainsAtom, [6, 3, 0, 0, 5]);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    failFirst(new Error("Temporary failure"));
    await Promise.all([first, second]);
    expect(store.get(equalizerSaveStatusAtom)).toBe("saved");
    expect(store.get(commandErrorAtom)).toBeNull();
    expect(savePreferencesMock).toHaveBeenLastCalledWith(expect.objectContaining({ equalizerGains: [6, 3, 0, 0, 5] }));
  });
});
