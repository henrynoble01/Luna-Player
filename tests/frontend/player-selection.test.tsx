import { transferableAbortController } from "node:util";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { PLAYER_PATH, playerRoute } from "../../src/app/navigationPaths";
import { queueAtom, selectedMediaAtom, settingsAtom } from "../../src/app/state/appAtoms";
import { PlayerPage } from "../../src/routes/PlayerPage";
import * as api from "../../src/services/tauriApi";
import * as events from "../../src/services/events";
import type { MediaItem, PlaybackSnapshot, PlaybackState } from "../../src/types";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false }),
}));

const first: MediaItem = {
  id: "video-a", canonicalPath: "C:\\Videos\\A\\music.mp4", fileName: "music.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: 100, durationMs: 60_000,
  modifiedAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z",
  width: null, height: null, thumbnailKey: null, available: true,
};
const second = { ...first, id: "video-b", canonicalPath: "C:\\Videos\\B\\music.mp4" };
const third = { ...first, id: "video-c", canonicalPath: "C:\\Videos\\C\\music.mp4" };
let snapshot: PlaybackSnapshot;
let saved: Map<string, PlaybackState>;

beforeEach(() => {
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  for (const subscribe of [events.onPlaybackEvent, events.onPlaybackError, events.onPlaybackPointerActivity]) {
    vi.mocked(subscribe).mockResolvedValue(() => undefined);
  }
  snapshot = {
    mediaId: null, positionMs: 0, durationMs: 60_000, status: "idle", volume: 100,
    speed: 1, audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null,
    mediaSource: null, error: null,
  };
  saved = new Map([first, second, third].map((media, i) => [media.id, {
    mediaId: media.id, positionMs: (i + 1) * 12_000, durationMs: 60_000,
    completed: false, lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
  }]));
  vi.mocked(api.savePreferences).mockResolvedValue(undefined);
  vi.mocked(api.readMediaMetadata).mockImplementation(async (path) => {
    const media = [first, second, third].find((item) => item.canonicalPath === path);
    if (!media) throw new Error("File not found");
    return media;
  });
  vi.mocked(api.getResumeState).mockImplementation(async (id) => saved.get(id) ?? null);
  vi.mocked(api.savePlaybackState).mockImplementation(async (input) => {
    saved.set(input.media.id, { ...saved.get(input.media.id)!, positionMs: input.positionMs });
  });
  vi.mocked(api.playbackPrepare).mockResolvedValue(undefined);
  vi.mocked(api.playbackOpen).mockImplementation(async (reference, positionMs = 0) => {
    snapshot = { ...snapshot, mediaId: reference.id, positionMs, status: "loading" };
    return { ...snapshot };
  });
  vi.mocked(api.playbackPlay).mockImplementation(async () => ({ ...snapshot, status: "playing" }));
  vi.mocked(api.playbackPause).mockImplementation(async () => ({ ...snapshot, status: "paused" }));
  vi.mocked(api.playbackSeek).mockImplementation(async (positionMs) => {
    snapshot = { ...snapshot, positionMs }; return { ...snapshot };
  });
  vi.mocked(api.playbackClose).mockImplementation(async () => ({ ...snapshot, status: "idle" }));
  vi.mocked(api.playbackResize).mockImplementation(async () => ({ ...snapshot }));
  vi.mocked(api.playbackSetVideoSizing).mockImplementation(async () => ({ ...snapshot }));
  vi.mocked(api.playbackSetEqualizer).mockImplementation(async () => ({ ...snapshot }));
  vi.mocked(api.playbackSetPresentation).mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

function mountPlayer(path: string, selected: MediaItem | null = null) {
  const store = createStore();
  store.set(settingsAtom, { ...DEFAULT_SETTINGS, lastOpenedMedia: first.canonicalPath });
  store.set(selectedMediaAtom, selected);
  store.set(queueAtom, selected ? [selected] : []);
  const router = createMemoryRouter([{ path: PLAYER_PATH, element: <PlayerPage /> }], {
    initialEntries: [playerRoute(path)],
  });
  const view = render(<Provider store={store}><RouterProvider router={router} /></Provider>);
  return { ...view, router, store };
}

async function expectOpened(media: MediaItem, positionMs: number) {
  await waitFor(() => expect(api.playbackOpen).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: media.id, canonicalPath: media.canonicalPath }), positionMs,
  ));
  await waitFor(() => expect(screen.getByRole("region", { name: "music.mp4 playback surface" }))
    .toHaveAttribute("data-playback-status", "playing"));
  expect(snapshot.mediaId).toBe(media.id);
}

it("opens the requested file after restart and starts over without changing the old file's progress", async () => {
  const old = mountPlayer(first.canonicalPath, first);
  await expectOpened(first, 12_000);
  fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  await act(async () => old.unmount());
  old.router.dispose();
  const fresh = mountPlayer(second.canonicalPath);
  await expectOpened(second, 24_000);
  fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(api.playbackSeek).toHaveBeenLastCalledWith(0));
  await act(async () => fresh.unmount());
  expect(saved.get(first.id)?.positionMs).toBe(12_000);
  expect(saved.get(second.id)?.positionMs).toBe(0);
  fresh.router.dispose();
});

it("replaces a stale selection and queue when the requested path names a different file", async () => {
  const { store, router } = mountPlayer(second.canonicalPath, first);
  await expectOpened(second, 24_000);
  expect(store.get(selectedMediaAtom)?.id).toBe(second.id);
  expect(store.get(queueAtom).map((item) => item.id)).toEqual([second.id]);
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(snapshot).toMatchObject({ mediaId: second.id, positionMs: 0 }));
  router.dispose();
});

it("shows an error for an unavailable requested file instead of playing the old selection", async () => {
  const { router } = mountPlayer("C:\\Videos\\missing.mp4", first);
  expect(await screen.findByText("Luma could not open this media")).toBeInTheDocument();
  expect(api.playbackOpen).not.toHaveBeenCalled();
  router.dispose();
});

it("ignores a delayed metadata result after a newer file was requested", async () => {
  let resolveSecond!: (media: MediaItem) => void;
  vi.mocked(api.readMediaMetadata).mockImplementation((path) => path === second.canonicalPath
    ? new Promise((resolve) => { resolveSecond = resolve; }) : Promise.resolve(third));
  const { router } = mountPlayer(second.canonicalPath);
  await waitFor(() => expect(api.readMediaMetadata).toHaveBeenCalledWith(second.canonicalPath));
  await act(async () => { await router.navigate(playerRoute(third.canonicalPath)); });
  await expectOpened(third, 36_000);
  await act(async () => resolveSecond(second));
  expect(api.playbackOpen).not.toHaveBeenCalledWith(expect.objectContaining({ id: second.id }), expect.anything());
  router.dispose();
});
