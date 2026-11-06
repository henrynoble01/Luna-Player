import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { groupMediaByDirectFolder } from "../../src/features/library/mediaGrouping";
import { useLibraryController } from "../../src/features/library/useLibraryController";
import { onLibraryScanProgress, onMetadataUpdated, onThumbnailReady } from "../../src/services/events";
import { listLibraryVideos } from "../../src/services/tauriApi";
import type { DirectorySnapshot, MediaItem } from "../../src/types";

it.each(["focus", "scan completion"])("removes missing Library folders after %s", async (trigger) => {
  vi.mocked(onLibraryScanProgress).mockResolvedValue(() => undefined);
  vi.mocked(onMetadataUpdated).mockResolvedValue(() => undefined);
  vi.mocked(onThumbnailReady).mockResolvedValue(() => undefined);
  const media: MediaItem = {
    id: "episode",
    canonicalPath: "C:\\Library\\Series\\episode.mp4",
    fileName: "episode.mp4",
    extension: "mp4",
    mediaType: "video",
    sizeBytes: 100,
    modifiedAt: "2026-08-01T00:00:00.000Z",
    durationMs: null,
    width: null,
    height: null,
    thumbnailKey: null,
    available: true,
    updatedAt: "2026-08-01T00:00:00.000Z",
  };
  const snapshot: DirectorySnapshot = {
    canonicalPath: "luna://all-videos",
    parentPath: null,
    breadcrumbs: [],
    entries: [{ kind: "media", media }],
    totalEntries: 1,
    scannedAt: "2026-08-01T00:00:00.000Z",
  };
  vi.mocked(listLibraryVideos).mockResolvedValue(snapshot);
  const { result, unmount } = renderHook(() => useLibraryController({
    globalLibrary: true,
    routeContext: "videos",
    settings: DEFAULT_SETTINGS,
    onSettingsChange: vi.fn(),
  }));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(groupMediaByDirectFolder(result.current.playableMedia).map((group) => group.folderName))
    .toEqual(["Series"]);

  await act(async () => result.current.setQuery("Series"));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  vi.mocked(listLibraryVideos).mockResolvedValue({ ...snapshot, entries: [], totalEntries: 0 });
  await act(async () => {
    if (trigger === "focus") {
      window.dispatchEvent(new Event("focus"));
    } else {
      vi.mocked(onLibraryScanProgress).mock.calls[0][0]({
        scannedEntries: 1,
        mediaFound: 0,
        rootsScanned: 1,
        rootsTotal: 1,
        currentRoot: null,
        completed: true,
        error: null,
      });
    }
  });
  await waitFor(() => expect(result.current.visibleEntries).toEqual([]));
  expect(groupMediaByDirectFolder(result.current.playableMedia)).toEqual([]);
  expect(result.current.query).toBe("Series");

  unmount();
  const requests = vi.mocked(listLibraryVideos).mock.calls.length;
  window.dispatchEvent(new Event("focus"));
  expect(listLibraryVideos).toHaveBeenCalledTimes(requests);
});
