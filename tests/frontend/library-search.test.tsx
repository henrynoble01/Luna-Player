import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { groupMediaByDirectFolder } from "../../src/features/library/mediaGrouping";
import { useLibraryController } from "../../src/features/library/useLibraryController";
import { listLibraryVideos } from "../../src/services/tauriApi";
import { onLibraryScanProgress, onMetadataUpdated, onThumbnailReady } from "../../src/services/events";
import type { MediaItem } from "../../src/types";

it("keeps matching Library folders and videos when the search changes", async () => {
  vi.mocked(onLibraryScanProgress).mockResolvedValue(() => undefined);
  vi.mocked(onMetadataUpdated).mockResolvedValue(() => undefined);
  vi.mocked(onThumbnailReady).mockResolvedValue(() => undefined);
  const media: MediaItem[] = [
    ["one", "C:\\Library\\Holiday\\clip001.mp4", "clip001.mp4"],
    ["two", "C:\\Library\\Holiday\\clip002.mp4", "clip002.mp4"],
    ["three", "C:\\Library\\Movies\\holiday.mp4", "holiday.mp4"],
    ["four", "C:\\Library\\Other\\unrelated.mp4", "unrelated.mp4"],
  ].map(([id, canonicalPath, fileName]) => ({
    id, canonicalPath, fileName,
    extension: "mp4",
    mediaType: "video",
    sizeBytes: 100,
    modifiedAt: null,
    durationMs: null,
    width: null,
    height: null,
    thumbnailKey: null,
    available: true,
    updatedAt: "2026-08-01T00:00:00.000Z",
  }));
  vi.mocked(listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos",
    parentPath: null,
    breadcrumbs: [],
    entries: media.map((item) => ({ kind: "media", media: item })),
    totalEntries: media.length,
    scannedAt: "2026-08-01T00:00:00.000Z",
  });
  const { result } = renderHook(() => useLibraryController({
    globalLibrary: true,
    routeContext: "videos",
    settings: DEFAULT_SETTINGS,
    onSettingsChange: vi.fn(),
  }));
  await waitFor(() => expect(result.current.status).toBe("ready"));

  await act(async () => result.current.setQuery("holiday"));
  expect(groupMediaByDirectFolder(result.current.playableMedia).map((group) => ({
    name: group.folderName,
    count: group.media.length,
  }))).toEqual([{ name: "Holiday", count: 2 }, { name: "Movies", count: 1 }]);

  await act(async () => result.current.setQuery("clip001"));
  expect(result.current.playableMedia.map((item) => item.id)).toEqual(["one"]);

  await act(async () => result.current.setQuery("no match"));
  expect(result.current.visibleEntries).toEqual([]);

  await act(async () => result.current.setQuery(""));
  expect(result.current.playableMedia).toHaveLength(4);
});
