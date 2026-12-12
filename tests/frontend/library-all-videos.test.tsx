import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { refreshPlaybackHistoryAtom } from "../../src/app/state/appAtoms";
import { LibraryView } from "../../src/features/library/LibraryView";
import { applyLibraryVideosAtom, libraryScanProgressAtom } from "../../src/features/library/libraryState";
import * as api from "../../src/services/tauriApi";
import type { MediaItem, ThumbnailPayload } from "../../src/types";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { count: number; scrollMargin?: number; getItemKey?: (i: number) => string | number }) => ({
    options: { ...options, scrollMargin: options.scrollMargin ?? 0 }, measure: () => undefined,
    measureElement: () => undefined, resizeItem: () => undefined, takeSnapshot: () => [], getTotalSize: () => options.count * 100,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, key: options.getItemKey?.(index) ?? index, start: index * 100, size: 100,
    })),
  }),
}));

const clips: MediaItem[] = ["Concert", "Music"].map((folder, index) => ({
  id: String(index), canonicalPath: `C:\\Videos\\${folder}\\song.mp4`, fileName: "song.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: (index + 1) * 100, modifiedAt: null, durationMs: 60_000,
  width: null, height: null, thumbnailKey: null, available: true, updatedAt: "2026-11-11T00:00:00Z",
}));

it("keeps a thumbnail pending and retries a busy worker while browsing stays available", async () => {
  const media = clips[0];
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [],
    entries: [{ kind: "media", media }], totalEntries: 1, scannedAt: media.updatedAt,
  });
  const busy = { code: "thumbnail_busy", message: "thumbnail queue is full" } as const;
  vi.mocked(api.normalizeCommandError).mockReturnValueOnce(busy);
  const src = "data:image/jpeg;base64,thumbnail";
  let finishThumbnail!: (payload: ThumbnailPayload) => void;
  const thumbnail = new Promise<ThumbnailPayload>((resolve) => {
    finishThumbnail = resolve;
  });
  vi.mocked(api.getThumbnail).mockRejectedValueOnce(busy).mockReturnValueOnce(thumbnail);
  render(<Provider store={createStore()}><LibraryView globalLibrary
    settings={{ ...DEFAULT_SETTINGS, libraryBrowseMode: "all" }}
    onSettingsChange={vi.fn()} onOpenMedia={vi.fn()} onSelectFolder={vi.fn()} /></Provider>);

  const card = await screen.findByRole("button", { name: /^song\.mp4,/ });
  await within(card).findByRole("img", { name: "Loading thumbnail" });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "song" } });
  expect(card).toBeInTheDocument();
  await waitFor(() => expect(api.getThumbnail).toHaveBeenCalledTimes(2));
  finishThumbnail({ mediaId: media.id, cacheKey: "thumbnail", width: 128, height: 72, src });
  await waitFor(() => expect(card.querySelector("img")).toHaveAttribute("src", src));
});

it.each(["grid", "list"] as const)("browses all videos in %s mode with folder context, search, scan updates and the visible queue", async (viewMode) => {
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [],
    entries: clips.map((media) => ({ kind: "media", media })), totalEntries: clips.length,
    scannedAt: "2026-11-11T00:00:00Z",
  });
  vi.mocked(api.getThumbnail).mockResolvedValue(null);
  const store = createStore();
  const playback = { mediaId: clips[0].id, positionMs: 14_000, durationMs: 60_000, completed: true,
    lastPlayedAt: clips[0].updatedAt, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null };
  vi.mocked(api.getHistory).mockResolvedValue([
    { media: { ...clips[1], available: false }, playback: { ...playback, mediaId: clips[1].id } },
    { media: clips[0], playback },
  ]);
  await store.set(refreshPlaybackHistoryAtom);
  const onOpen = vi.fn();
  function Harness() {
    const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS, viewMode });
    return <LibraryView globalLibrary routeContext="videos" settings={settings}
      onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
      onOpenMedia={onOpen} onSelectFolder={vi.fn()} completedMediaIds={new Set([clips[0].id])} />;
  }
  render(<Provider store={store}><Harness /></Provider>);
  const folder = await screen.findByRole("button", { name: "Folder Concert, 1 video" });
  expect(folder).toHaveAccessibleDescription("Last played");
  fireEvent.click(screen.getByRole("button", { name: "Resume song.mp4 at 0:14" }));
  expect(onOpen).toHaveBeenLastCalledWith(clips[0], clips);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Library browsing:/ }));
  expect(screen.getByRole("menuitemradio", { name: "Folders" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "All videos" }));
  const cards = await screen.findAllByRole("button", { name: /^song\.mp4,/ });
  expect(cards).toHaveLength(2);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Library browsing:/ })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(screen.getByRole("menuitemradio", { name: "All videos" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(screen.getByRole("menuitemradio", { name: "Folders" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Library browsing:/ })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: /^Library browsing:/ }));
  fireEvent.pointerDown(screen.getByRole("searchbox"));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(cards[0]).toHaveTextContent("C:\\Videos\\Concert");
  expect(cards[1]).toHaveTextContent("C:\\Videos\\Music");
  expect(cards[0]).toHaveClass("opacity-60");
  expect(cards[0]).toHaveAccessibleDescription("Last played");
  expect(cards[1]).not.toHaveAccessibleDescription("Last played");
  expect(screen.queryByRole("heading", { name: /^Folders \(/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "size" } });
  fireEvent.click(screen.getByRole("button", { name: "Sort ascending" }));
  fireEvent.click(screen.getAllByRole("button", { name: /^song\.mp4,/ })[1]);
  expect(onOpen).toHaveBeenLastCalledWith(clips[0], [clips[1], clips[0]]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Music" } });
  expect(screen.getAllByRole("button", { name: /^song\.mp4,/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /^song\.mp4,/ }));
  expect(onOpen).toHaveBeenLastCalledWith(clips[1], [clips[1]]);
  fireEvent.click(screen.getByRole("button", { name: "Resume song.mp4 at 0:14" }));
  expect(onOpen).toHaveBeenLastCalledWith(clips[0], [clips[0]]);
  const discovered = { ...clips[1], id: "new", fileName: "new.mp4", canonicalPath: "C:\\Videos\\Music\\new.mp4" };
  await act(async () => store.set(applyLibraryVideosAtom, [discovered]));
  expect(await screen.findByRole("button", { name: /^new\.mp4,/ })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no matches" } });
  await waitFor(() => expect(screen.queryByRole("button", { name: /^song\.mp4,/ })).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "No matches in your library" })).toBeInTheDocument();
  expect(screen.getByText("0 matches")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByRole("searchbox")).toHaveFocus();
  expect(screen.getAllByRole("button", { name: /^song\.mp4,/ })).toHaveLength(2);
  expect(api.listLibraryVideos).toHaveBeenCalledTimes(1);
  vi.mocked(api.getHistory).mockResolvedValue([]);
  await act(() => store.set(refreshPlaybackHistoryAtom));
  expect(screen.queryByRole("button", { name: /^Resume song/ })).toBeNull();
  expect(screen.queryByText("Last played")).toBeNull();
});

it("sorts visible folder names independently of the filenames they contain", async () => {
  const entries = clips.map((clip, i) => ({
    kind: "media" as const,
    media: { ...clip, fileName: i === 0 ? "Z.mp4" : "A.mp4" },
  }));
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [], entries,
    totalEntries: entries.length, scannedAt: "2026-11-19T00:00:00Z",
  });
  const store = createStore();
  const folderView = (sortDirection: "asc" | "desc") => <Provider store={store}>
    <LibraryView globalLibrary settings={{ ...DEFAULT_SETTINGS, sortDirection }} onSettingsChange={vi.fn()}
      onOpenMedia={vi.fn()} onSelectFolder={vi.fn()} />
  </Provider>;
  const view = render(folderView("asc"));
  const folderNames = () => screen.getAllByRole("button", { name: /^Folder / }).map((b) => b.title);
  await screen.findByRole("button", { name: "Folder Concert, 1 video" });
  expect(folderNames()).toEqual(["Concert", "Music"]);
  view.rerender(folderView("desc"));
  expect(folderNames()).toEqual(["Music", "Concert"]);
});

it("shows scanning progress until an empty scan completes", async () => {
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [], entries: [],
    totalEntries: 0, scannedAt: "2026-11-19T00:00:00Z",
  });
  const store = createStore();
  const progress = { scannedEntries: 10, mediaFound: 0, rootsScanned: 0, rootsTotal: 1,
    currentRoot: "Test drive", completed: false, error: null };
  store.set(libraryScanProgressAtom, progress);
  render(<Provider store={store}><LibraryView globalLibrary settings={DEFAULT_SETTINGS}
    onSettingsChange={vi.fn()} onOpenMedia={vi.fn()} onSelectFolder={vi.fn()} /></Provider>);
  await screen.findByText("0 videos");
  expect(screen.getByText(/Scanning Test drive/)).toBeInTheDocument();
  expect(screen.queryByText("No videos found yet")).toBeNull();
  act(() => store.set(libraryScanProgressAtom, { ...progress, completed: true }));
  expect(screen.getByText("No videos found yet")).toBeInTheDocument();
});
