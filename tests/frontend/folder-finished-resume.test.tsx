import { StrictMode } from "react";
import { transferableAbortController } from "node:util";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { FOLDER_VIDEOS_PATH, PLAYER_PATH, folderVideosRoute } from "../../src/app/navigationPaths";
import { completedMediaIdsAtom, lastPlayedTargetsAtom, queueAtom, refreshPlaybackHistoryAtom, settingsAtom } from "../../src/app/state/appAtoms";
import { FolderVideosPage } from "../../src/routes/FolderVideosPage";
import { PlayerPage } from "../../src/routes/PlayerPage";
import * as api from "../../src/services/tauriApi";
import * as events from "../../src/services/events";
import type { HistoryItem, MediaItem, PlaybackSnapshot, PlaybackState } from "../../src/types";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false }),
}));

// JSDOM has no layout. Render the virtual rows while retaining the real
// folder cards, routes, navigation commands, adapter, and player controller.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { count: number; scrollMargin?: number; getItemKey?: (i: number) => string | number }) => ({
    options: { ...options, scrollMargin: options.scrollMargin ?? 0 },
    measure: () => undefined,
    measureElement: () => undefined,
    resizeItem: () => undefined,
    takeSnapshot: () => [],
    getTotalSize: () => options.count * 100,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, key: options.getItemKey?.(index) ?? index, start: index * 100, size: 100,
    })),
  }),
}));

const folder = "C:\\Videos\\Season 1";
const finished: MediaItem = {
  id: "finished-episode", canonicalPath: `${folder}\\Episode 1.mp4`, fileName: "Episode 1.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: 100, modifiedAt: "2026-11-07T00:00:00Z",
  durationMs: 60_000, width: 1280, height: 720, thumbnailKey: null, available: true,
  updatedAt: "2026-11-07T00:00:00Z",
};
const next: MediaItem = {
  ...finished, id: "next-episode", canonicalPath: `${folder}\\Episode 2.mp4`, fileName: "Episode 2.mp4",
};
let saved: PlaybackState;
let snapshot: PlaybackSnapshot;

beforeEach(() => {
  // React Router's data router uses Node's Request in JSDOM; both must use
  // the same AbortSignal implementation for navigation/cancellation to work.
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  for (const subscribe of [events.onDirectoryInvalidated, events.onMetadataUpdated,
    events.onThumbnailReady, events.onPlaybackEvent, events.onPlaybackError,
    events.onPlaybackPointerActivity]) {
    vi.mocked(subscribe).mockResolvedValue(() => undefined);
  }
  vi.mocked(api.watchDirectory).mockResolvedValue(undefined);
  vi.mocked(api.playbackPrepare).mockResolvedValue(undefined);
  vi.mocked(api.playbackSetPresentation).mockResolvedValue(undefined);
  saved = {
    mediaId: finished.id, positionMs: 12_000, durationMs: 60_000, completed: true,
    lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
  };
  snapshot = {
    mediaId: finished.id, positionMs: 0, durationMs: 60_000, status: "paused",
    volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], audioTrack: null,
    subtitleTrack: null, mediaSource: null, error: null,
  };
  vi.mocked(api.listDirectory).mockResolvedValue({
    canonicalPath: folder, parentPath: "C:\\Videos", breadcrumbs: [],
    entries: [finished, next].map((media) => ({ kind: "media", media })),
    totalEntries: 2, scannedAt: "2026-11-07T00:00:00Z",
  });
  vi.mocked(api.getThumbnail).mockResolvedValue({
    cacheKey: "thumbnail", src: "data:image/png;base64,AA==", width: 128, height: 72,
  });
  vi.mocked(api.savePreferences).mockResolvedValue(undefined);
  vi.mocked(api.readMediaMetadata).mockResolvedValue(finished);
  const other = { ...finished, id: "other-drive", canonicalPath: finished.canonicalPath.replace("C:", "D:") };
  let history: HistoryItem[] = [
    { media: other, playback: { ...saved, mediaId: other.id, positionMs: 2_000 } },
    { media: finished, playback: { ...saved } },
  ];
  vi.mocked(api.getHistory).mockImplementation(async () => history);
  vi.mocked(api.getResumeState).mockImplementation(async (id) => history.find((row) => row.media.id === id)?.playback ?? null);
  vi.mocked(api.savePlaybackState).mockImplementation(async (input) => {
    saved = { ...saved, mediaId: input.media.id, positionMs: input.positionMs, completed: input.completed };
    history = [{ media: input.media, playback: saved }, ...history.filter((row) => row.media.id !== input.media.id)];
  });
  vi.mocked(api.playbackOpen).mockImplementation(async (reference, positionMs = 0) => {
    snapshot = { ...snapshot, mediaId: reference.id, positionMs, status: "loading" };
    return { ...snapshot };
  });
  vi.mocked(api.playbackPlay).mockImplementation(async () => {
    snapshot = { ...snapshot, status: "playing" }; return { ...snapshot };
  });
  vi.mocked(api.playbackPause).mockImplementation(async () => ({ ...snapshot, status: "paused" }));
  vi.mocked(api.playbackSeek).mockImplementation(async (positionMs) => {
    snapshot = { ...snapshot, positionMs }; return { ...snapshot };
  });
  vi.mocked(api.playbackClose).mockImplementation(async () => ({ ...snapshot, status: "idle" }));
  vi.mocked(api.playbackResize).mockImplementation(async () => ({ ...snapshot }));
  vi.mocked(api.playbackSetVideoSizing).mockImplementation(async () => ({ ...snapshot }));
  vi.mocked(api.playbackSetEqualizer).mockImplementation(async () => ({ ...snapshot }));
});

afterEach(() => vi.unstubAllGlobals());

it.each(["list", "grid"] as const)("resumes a finished video opened from the folder %s and preserves its marker on return", async (viewMode) => {
  const store = createStore();
  store.set(settingsAtom, { ...DEFAULT_SETTINGS, viewMode });
  await store.set(refreshPlaybackHistoryAtom);
  const router = createMemoryRouter([
    { path: FOLDER_VIDEOS_PATH, element: <FolderVideosPage /> },
    { path: PLAYER_PATH, element: <PlayerPage /> },
  ], { initialEntries: [folderVideosRoute(folder)] });
  const view = render(<StrictMode><Provider store={store}><RouterProvider router={router} /></Provider></StrictMode>);

  const card = await screen.findByRole("button", { name: /^Episode 1\.mp4,/ });
  expect(card).toHaveClass("opacity-60");
  expect(card).toHaveAccessibleDescription("Last played");
  expect(screen.getByRole("button", { name: "Resume Episode 1.mp4 at 0:12" })).toBeInTheDocument();
  fireEvent.click(card);
  await waitFor(() => expect(screen.getByRole("region", { name: "Episode 1.mp4 playback surface" }))
    .toHaveAttribute("data-playback-status", "playing"));
  expect(api.getResumeState).toHaveBeenCalledWith(finished.id);
  expect(api.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: finished.id }), 12_000);
  expect(api.playbackOpen).toHaveBeenCalledTimes(1);
  expect(store.get(queueAtom).map((media) => media.id)).toEqual([finished.id, next.id]);
  expect(screen.getByRole("region", { name: "Resumed playback" })).toHaveTextContent("Resumed at 0:12");

  // A different position during the rewatch must be used on the next folder open.
  const seek = screen.getByRole("slider", { name: /seek/i });
  fireEvent.change(seek, { target: { value: "25000" } });
  fireEvent.pointerUp(seek);
  await waitFor(() => expect(api.playbackSeek).toHaveBeenLastCalledWith(25_000));
  fireEvent.click(screen.getByRole("button", { name: "Back", exact: true }));
  const returnedCard = await screen.findByRole("button", { name: /^Episode 1\.mp4,/ });
  expect(screen.getByRole("region", { name: "Season 1" })).toBeInTheDocument();
  expect(returnedCard).toHaveClass("opacity-60");
  await waitFor(() => expect(saved).toMatchObject({ positionMs: 25_000, completed: true }));

  expect(returnedCard).toHaveTextContent("Last played");
  fireEvent.click(await screen.findByRole("button", { name: "Resume Episode 1.mp4 at 0:25" }));
  await waitFor(() => expect(api.playbackOpen).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: finished.id }), 25_000,
  ));
  await waitFor(() => expect(screen.getByRole("region", { name: "Episode 1.mp4 playback surface" }))
    .toHaveAttribute("data-playback-status", "playing"));
  expect(screen.getByRole("region", { name: "Resumed playback" })).toHaveTextContent("Resumed at 0:25");
  expect(store.get(completedMediaIdsAtom).has(finished.id)).toBe(true);
  expect(api.playbackOpen).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Play next video" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Episode 2.mp4 playback surface" }))
    .toHaveAttribute("data-playback-status", "playing"));
  fireEvent.click(screen.getByRole("button", { name: "Back", exact: true }));
  await screen.findByRole("button", { name: "Play Episode 2.mp4" });
  expect(await screen.findByRole("button", { name: /^Episode 2\.mp4,/ })).toHaveAccessibleDescription("Last played");
  expect(screen.getByRole("button", { name: /^Episode 1\.mp4,/ })).not.toHaveAccessibleDescription("Last played");
  const restarted = createStore();
  await restarted.set(refreshPlaybackHistoryAtom);
  expect(restarted.get(lastPlayedTargetsAtom).latest?.media.id).toBe(next.id);
  await act(async () => view.unmount());
  router.dispose();
});
