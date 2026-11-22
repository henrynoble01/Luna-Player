import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider } from "jotai";
import { expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { groupMediaByDirectFolder } from "../../src/features/library/mediaGrouping";
import { useLibraryCatalogUpdates } from "../../src/features/library/useLibraryCatalogUpdates";
import { useLibraryController } from "../../src/features/library/useLibraryController";
import { onDirectoryInvalidated, onLibraryCatalogBatch, onLibraryScanProgress, onMetadataUpdated } from "../../src/services/events";
import { listLibraryVideos } from "../../src/services/tauriApi";
import type { DirectorySnapshot, MediaItem } from "../../src/types";

it("shows newly discovered folders during the scan and keeps them across an in-flight catalog read", async () => {
  vi.mocked(onDirectoryInvalidated).mockResolvedValue(() => undefined);
  vi.mocked(onLibraryScanProgress).mockResolvedValue(() => undefined);
  vi.mocked(onMetadataUpdated).mockResolvedValue(() => undefined);
  const { promise, resolve } = Promise.withResolvers<DirectorySnapshot>();
  vi.mocked(listLibraryVideos).mockReturnValue(promise);
  const media: MediaItem = {
    id: "new-video",
    canonicalPath: "C:\\Videos\\New Folder\\clip.mp4",
    fileName: "clip.mp4",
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
  const { result } = renderHook(() => {
    useLibraryCatalogUpdates();
    return useLibraryController({ globalLibrary: true, routeContext: "videos",
      settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn() });
  }, { wrapper: Provider });

  const recycled = { ...media, id: "deleted", canonicalPath: "D:\\$Recycle.Bin\\S-1-5-21\\$R123.mp4" };
  await act(async () => vi.mocked(onLibraryCatalogBatch).mock.calls[0][0]([media, recycled]));
  const folders = () => groupMediaByDirectFolder(result.current.playableMedia).map((group) => group.folderName);
  await waitFor(() => expect(folders()).toEqual(["New Folder"]));
  expect(result.current.status).toBe("loading");

  await act(async () => resolve({
    canonicalPath: "luna://all-videos",
    parentPath: null,
    breadcrumbs: [],
    entries: [],
    totalEntries: 0,
    scannedAt: media.updatedAt,
  }));
  expect(result.current.status).toBe("ready");
  expect(folders()).toEqual(["New Folder"]);
  expect(result.current.snapshot?.totalEntries).toBe(1);
  expect(listLibraryVideos).toHaveBeenCalledTimes(1);
});
