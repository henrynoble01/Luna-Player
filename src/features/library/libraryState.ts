import { atom } from "jotai";
import type { VirtualItem } from "@tanstack/react-virtual";

import { listLibraryVideos, normalizeCommandError } from "../../services/tauriApi";
import type { DirectorySnapshot, LibraryScanProgressEvent, MediaItem } from "../../types";
import type { CachedThumbnails, LibraryFailure, LibraryRequestStatus } from "./libraryTypes";

interface LibraryCatalog {
  snapshot: DirectorySnapshot | null;
  status: LibraryRequestStatus;
  error: LibraryFailure | null;
}

export const libraryCatalogAtom = atom<LibraryCatalog>({
  snapshot: null,
  status: "idle",
  error: null,
});
export const libraryScanProgressAtom = atom<LibraryScanProgressEvent | null>(null);
export const libraryQueryAtom = atom("");
export const libraryScrollOffsetAtom = atom(0);
export const libraryVideoScrollOffsetAtom = atom(0);
export const libraryGridMeasurementsAtom = atom<{
  width: number;
  layout: string;
  rows: VirtualItem[];
} | null>(null);
interface MediaMeasurements {
  scope?: string;
  width: number;
  layout: string;
  rows: VirtualItem[];
}

export const libraryMediaMeasurementsAtom = atom<MediaMeasurements | null>(null);
export const folderMediaMeasurementsAtom = atom<MediaMeasurements | null>(null);
export const playbackBrowseViewAtom = atom<{
  scope: string;
  query: string;
  mediaOffset: number;
  pageOffset: number;
  snapshot: DirectorySnapshot | null;
  thumbnails: CachedThumbnails;
} | null>(null);

const refreshPendingAtom = atom(false);
const updatesDuringReadAtom = atom<Map<string, MediaItem> | null>(null);

function putNewer(updates: Map<string, MediaItem>, media: MediaItem): void {
  const previous = updates.get(media.canonicalPath);
  if (!previous || previous.updatedAt <= media.updatedAt) updates.set(media.canonicalPath, media);
}

function mergeVideos(snapshot: DirectorySnapshot, videos: Iterable<MediaItem>): DirectorySnapshot {
  const byPath = new Map<string, MediaItem>();
  for (const entry of snapshot.entries) {
    if (entry.kind === "media") byPath.set(entry.media.canonicalPath, entry.media);
  }
  for (const media of videos) putNewer(byPath, media);
  const entries = Array.from(byPath.values(), (media) => ({ kind: "media" as const, media }));
  return { ...snapshot, entries, totalEntries: entries.length };
}

export const applyLibraryVideosAtom = atom(null, (get, set, videos: MediaItem[]) => {
  const current = get(libraryCatalogAtom);
  if (!videos.length || current.status === "idle") return;
  const pending = get(updatesDuringReadAtom);
  if (pending) {
    for (const media of videos) putNewer(pending, media);
  }
  const snapshot = current.snapshot ?? {
    canonicalPath: "luna://all-videos",
    parentPath: null,
    breadcrumbs: [],
    entries: [],
    totalEntries: 0,
    scannedAt: videos[0].updatedAt,
  };
  set(libraryCatalogAtom, { ...current, snapshot: mergeVideos(snapshot, videos) });
});

export const loadLibraryCatalogAtom = atom(null, async (get, set, reason: "initial" | "refresh") => {
  const { status } = get(libraryCatalogAtom);
  if (reason === "initial" ? status !== "idle" : status === "idle") return;
  if (status === "loading") {
    // Changes during a read may have arrived after the backend took its snapshot.
    set(refreshPendingAtom, true);
    return;
  }

  set(libraryCatalogAtom, (current) => ({ ...current, status: "loading", error: null }));
  do {
    set(refreshPendingAtom, false);
    const updates = new Map<string, MediaItem>();
    set(updatesDuringReadAtom, updates);
    try {
      const snapshot = await listLibraryVideos();
      set(libraryCatalogAtom, (current) => ({
        ...current,
        snapshot: updates.size ? mergeVideos(snapshot, updates.values()) : snapshot,
        error: null,
      }));
    } catch (error) {
      const failure = normalizeCommandError(error);
      set(libraryCatalogAtom, (current) => ({
        ...current,
        error: { ...failure, path: failure.path ?? null },
      }));
    } finally {
      set(updatesDuringReadAtom, null);
    }
  } while (get(refreshPendingAtom));
  set(libraryCatalogAtom, (current) => ({
    ...current,
    status: current.error ? "error" : "ready",
  }));
});
