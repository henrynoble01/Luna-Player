import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai/vanilla";

import {
  acceptSettingsAtom,
  bumpRefreshRevisionAtom,
  clearPlayerAtom,
  commandErrorAtom,
  completedMediaIdsAtom,
  handleMediaCompletedAtom,
  persistSettingsAtom,
  persistSettingsPatchAtom,
  queueAtom,
  refreshCompletedMediaAtom,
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
    await store.set(refreshCompletedMediaAtom);
    expect(store.get(completedMediaIdsAtom)).toEqual(new Set(["completed"]));

    await store.set(persistSettingsPatchAtom, { theme: "dark" });
    expect(store.get(commandErrorAtom)).toEqual({
      code: "internal",
      message: "write failed",
    });

    store.set(acceptSettingsAtom, DEFAULT_SETTINGS);
    expect(store.get(settingsAtom)).toEqual(DEFAULT_SETTINGS);
  });
});
