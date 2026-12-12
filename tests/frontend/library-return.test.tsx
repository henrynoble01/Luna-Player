import { transferableAbortController } from "node:util";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "jotai";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, expect, it, vi } from "vitest";

import App from "../../src/App";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { FOLDER_VIDEOS_PATH, PLAYER_PATH, ROUTE_PATHS, folderRoute, folderVideosRoute } from "../../src/app/navigationPaths";
import { FolderVideosPage } from "../../src/routes/FolderVideosPage";
import { FoldersPage } from "../../src/routes/FoldersPage";
import { LibraryPage } from "../../src/routes/LibraryPage";
import { PlayerPage } from "../../src/routes/PlayerPage";
import * as events from "../../src/services/events";
import * as api from "../../src/services/tauriApi";
import type { DirectorySnapshot, MediaItem, PlaybackSnapshot, ThumbnailPayload } from "../../src/types";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false }),
}));

const media = Array.from({ length: 70 }, (_, index): MediaItem => {
  const number = String(index).padStart(2, "0");
  const folder = index === 69 ? "Unrelated" : "Scene " + number;
  return {
    id: number,
    canonicalPath: "C:\\Videos\\" + folder + "\\Clip " + number + ".mp4",
    fileName: "Clip " + number + ".mp4",
    extension: "mp4",
    mediaType: "video",
    sizeBytes: 100,
    modifiedAt: null,
    durationMs: null,
    width: null,
    height: null,
    thumbnailKey: null,
    available: true,
    updatedAt: "2026-11-07T00:00:00Z",
  };
});

function snapshot(canonicalPath: string, items: MediaItem[]): DirectorySnapshot {
  return {
    canonicalPath,
    parentPath: null,
    breadcrumbs: [],
    entries: items.map((item) => ({ kind: "media", media: item })),
    totalEntries: items.length,
    scannedAt: "2026-11-07T00:00:00Z",
  };
}

const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
const thumbnail: ThumbnailPayload = {
  cacheKey: "thumbnail", src: "data:image/png;base64,AA==", width: 128, height: 72,
};

class TestResizeObserver {
  private readonly targets = new Set<HTMLElement>();

  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: HTMLElement) {
    this.targets.add(target);
    queueMicrotask(() => {
      if (!this.targets.has(target)) return;
      this.callback([{
        target,
        borderBoxSize: [{ blockSize: target.offsetHeight, inlineSize: target.offsetWidth }],
      } as ResizeObserverEntry], this);
    });
  }

  unobserve(target: HTMLElement) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

function mockLayout(measuredRowHeight: number) {
  // Supply layout measurements for the real virtualizer in JSDOM.
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-index") ? measuredRowHeight : 360;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const scroller = this.closest<HTMLElement>(".overflow-y-auto[role=region]");
    const top = scroller && this !== scroller ? 96 - scroller.scrollTop : 0;
    return new DOMRect(0, top, this.offsetWidth, this.offsetHeight);
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      const next = options.top ?? 0;
      if (next === this.scrollTop) return;
      this.scrollTop = next;
      queueMicrotask(() => this.dispatchEvent(new Event("scroll")));
    },
  });
}

function mockServices(viewMode: "grid" | "list", browseMode: "folders" | "all", items = media) {
  for (const subscribe of [events.onDirectoryInvalidated, events.onLibraryScanProgress,
    events.onLibraryCatalogBatch, events.onMetadataUpdated,
    api.onExternalFileOpened, api.onPlaybackEvent]) {
    vi.mocked(subscribe).mockResolvedValue(() => undefined);
  }
  vi.mocked(api.readyExternalFileOpen).mockResolvedValue([]);
  vi.mocked(api.getPreferences).mockResolvedValue({ ...DEFAULT_SETTINGS, viewMode, libraryBrowseMode: browseMode });
  vi.mocked(api.getDefaultMediaFolder).mockResolvedValue(null);
  vi.mocked(api.getHistory).mockResolvedValue([]);
  vi.mocked(api.listLibraryVideos).mockResolvedValue(snapshot("luna://all-videos", media));
  vi.mocked(api.startLibraryScan).mockResolvedValue(undefined);
  vi.mocked(api.savePreferences).mockResolvedValue(undefined);
  vi.mocked(api.watchDirectory).mockResolvedValue(undefined);
  vi.mocked(api.getThumbnail).mockResolvedValue(null);
  vi.mocked(api.readMediaMetadata).mockImplementation(async (path) => {
    const item = items.find((clip) => clip.canonicalPath === path);
    if (!item) throw new Error(`Unexpected video path: ${path}`);
    return item;
  });
  let playback: PlaybackSnapshot;
  vi.mocked(api.getResumeState).mockResolvedValue(null);
  vi.mocked(api.playbackPrepare).mockResolvedValue(undefined);
  vi.mocked(api.playbackOpen).mockImplementation(async (reference) => {
    playback = { mediaId: reference.id, positionMs: 0, durationMs: 60_000, status: "loading",
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null, error: null };
    return playback;
  });
  vi.mocked(api.playbackPlay).mockImplementation(async () => ({ ...playback, status: "playing" }));
  vi.mocked(api.playbackResize).mockImplementation(async () => playback);
  vi.mocked(api.playbackSetVideoSizing).mockImplementation(async () => playback);
  vi.mocked(api.playbackClose).mockImplementation(async () => ({ ...playback, status: "idle" }));
  vi.mocked(api.savePlaybackState).mockResolvedValue(undefined);
}

function renderRoutes(initialPath = ROUTE_PATHS.library) {
  const router = createMemoryRouter([{
    element: <App />,
    children: [
      { path: ROUTE_PATHS.library, element: <LibraryPage />, handle: { route: "library", title: "Library" } },
      { path: FOLDER_VIDEOS_PATH, element: <FolderVideosPage />, handle: { route: "library", title: "Videos" } },
      { path: ROUTE_PATHS.folders, element: <FoldersPage />, handle: { route: "folders", title: "Folders" } },
      { path: PLAYER_PATH, element: <PlayerPage /> },
    ],
  }], { initialEntries: [initialPath] });
  const view = render(<StrictMode><Provider><RouterProvider router={router} /></Provider></StrictMode>);
  return { router, view };
}

it.each((["grid", "list"] as const).flatMap((viewMode) =>
  (["folders", "all"] as const).map((browseMode) => ({ viewMode, browseMode })),
))("restores Library $browseMode search and scroll in $viewMode view", async ({ viewMode, browseMode }) => {
  const estimatedRowHeight = browseMode === "all" ? (viewMode === "grid" ? 252 : 82) : (viewMode === "grid" ? 92 : 72);
  const measuredRowHeight = viewMode === "grid" ? (browseMode === "folders" ? 94 : 142) : 68;
  mockLayout(measuredRowHeight);
  mockServices(viewMode, browseMode);
  if (browseMode === "all") vi.mocked(api.getThumbnail).mockResolvedValue(thumbnail);
  vi.mocked(api.listDirectory).mockResolvedValue(snapshot("C:\\Videos\\Scene 42", [media[42]]));
  const { router, view } = renderRoutes();

  const search = await screen.findByRole("searchbox", { name: "Search folders and videos" });
  await screen.findByRole("button", { name: browseMode === "all" ? /^Clip 00\.mp4,/ : "Folder Scene 00, 1 video" });
  fireEvent.change(search, { target: { value: "Scene" } });
  expect(screen.getByRole("heading", { name: `${browseMode === "all" ? "Videos" : "Folders"} (69)` })).toBeInTheDocument();

  const scrollRoot = () => screen.getByRole("region", { name: "Library" });
  expect(scrollRoot()).toHaveClass("overflow-y-auto");
  expect(scrollRoot().querySelector(".overflow-auto, .overflow-y-auto")).toBeNull();
  const folderLabel = browseMode === "all" ? /^Clip 42\.mp4,/ : "Folder Scene 42, 1 video";
  expect(screen.queryByRole("button", { name: folderLabel })).toBeNull();
  await act(async () => {
    fireEvent.scroll(scrollRoot(), { target: { scrollTop: estimatedRowHeight * (viewMode === "grid" ? 21 : 42) } });
  });
  const folder = await screen.findByRole("button", { name: folderLabel });
  if (browseMode === "all") {
    await waitFor(() => expect(folder.querySelector("img")).toHaveAttribute("src", thumbnail.src));
    vi.mocked(api.getThumbnail).mockImplementation(() => new Promise(() => undefined));
  }
  const offset = scrollRoot().scrollTop;
  expect(offset).toBeGreaterThan(0);
  fireEvent.click(folder);
  if (browseMode === "folders") {
    expect(await screen.findByRole("button", { name: /^Clip 42\.mp4,/ })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search this folder" })).toHaveValue("");
  } else {
    await waitFor(() => expect(screen.getByRole("region", { name: "Clip 42.mp4 playback surface" }))
      .toHaveAttribute("data-playback-status", "playing"));
    expect(new URLSearchParams(router.state.location.search).get("path")).toBe(media[42].canonicalPath);
  }

  fireEvent.click(screen.getByRole("button", { name: browseMode === "all" ? "Back" : "Back to library", exact: true }));
  expect(await screen.findByRole("searchbox", { name: "Search folders and videos" })).toHaveValue("Scene");
  await waitFor(() => expect(scrollRoot().scrollTop).toBe(offset));
  const restored = await screen.findByRole("button", { name: folderLabel });
  if (browseMode === "all") expect(restored.querySelector("img")).toHaveAttribute("src", thumbnail.src);
  expect(api.listLibraryVideos).toHaveBeenCalledTimes(1);
  expect(api.startLibraryScan).toHaveBeenCalledTimes(1);

  if (browseMode === "all") {
    fireEvent.click(screen.getByRole("button", { name: /^Library browsing:/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Folders" }));
    await waitFor(() => expect(scrollRoot().scrollTop).toBe(0));
    fireEvent.click(screen.getByRole("button", { name: /^Library browsing:/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "All videos" }));
    await waitFor(() => expect(scrollRoot().scrollTop).toBe(offset));
    expect(await screen.findByRole("button", { name: folderLabel })).toBeInTheDocument();
  }

  await act(async () => view.unmount());
  router.dispose();
});

it.each([
  { route: folderVideosRoute, viewMode: "grid" as const, exitWithEscape: false },
  { route: folderRoute, viewMode: "list" as const, exitWithEscape: true },
])("restores the $viewMode folder scroll and filter after exiting playback", async ({ route, viewMode, exitWithEscape }) => {
  const folderPath = "C:\\Videos\\Season 1";
  const initialPath = route(folderPath);
  const items = media.map((clip) => ({ ...clip, canonicalPath: `${folderPath}\\${clip.fileName}` }));
  mockLayout(viewMode === "grid" ? 142 : 68);
  mockServices(viewMode, "folders", items);
  vi.mocked(api.getThumbnail).mockResolvedValue(thumbnail);
  vi.mocked(api.listDirectory).mockImplementation(async (path, options) =>
    snapshot(path, items.filter((item) => item.fileName.toLowerCase().includes(options.query.toLowerCase()))));
  const { router, view } = renderRoutes(initialPath);
  const search = await screen.findByRole("searchbox", { name: "Search this folder" });
  await screen.findByRole("button", { name: /^Clip 00\.mp4,/ });
  fireEvent.change(search, { target: { value: "Clip" } });
  await waitFor(() => expect(api.listDirectory).toHaveBeenLastCalledWith(folderPath, expect.objectContaining({ query: "Clip" })));
  const scroller = () => screen.getByRole("region", { name: exitWithEscape ? "Folders" : "Season 1" });
  const firstPage = scroller();
  expect(firstPage).toHaveClass("overflow-y-auto");
  expect(firstPage).toContainElement(search);
  expect(firstPage).toContainElement(screen.getByRole("region", { name: "Media in this directory" }));
  expect(firstPage.querySelector(".overflow-auto, .overflow-y-auto")).toBeNull();
  await act(async () => {
    fireEvent.scroll(firstPage, { target: { scrollTop: viewMode === "grid" ? 2600 : 2550 } });
  });
  const target = await screen.findByRole("button", { name: /^Clip 42\.mp4,/ });
  await waitFor(() => expect(target.querySelector("img")).toHaveAttribute("src", thumbnail.src));
  const offset = firstPage.scrollTop;
  expect(offset).toBeGreaterThan(0);
  fireEvent.click(target);
  await waitFor(() => {
    const surface = screen.getByRole("region", { name: "Clip 42.mp4 playback surface" });
    expect(surface.getAttribute("data-playback-status"), surface.querySelector('[role="alert"]')?.textContent ?? undefined)
      .toBe("playing");
  });
  const refresh = Promise.withResolvers<DirectorySnapshot>();
  vi.mocked(api.listDirectory).mockReturnValue(refresh.promise);
  vi.mocked(api.getThumbnail).mockImplementation(() => new Promise(() => undefined));
  if (exitWithEscape) fireEvent.keyDown(document.body, { key: "Escape" });
  else fireEvent.click(screen.getByRole("button", { name: "Back", exact: true }));

  expect(await screen.findByRole("searchbox", { name: "Search this folder" })).toHaveValue("Clip");
  expect(router.state.location.pathname + router.state.location.search).toBe(initialPath);
  await waitFor(() => expect(scroller().scrollTop).toBe(offset));
  const restored = await screen.findByRole("button", { name: /^Clip 42\.mp4,/ });
  expect(restored.querySelector("img")).toHaveAttribute("src", thumbnail.src);
  expect(screen.queryByText(/Scanning folder|Refreshing folder/)).not.toBeInTheDocument();
  expect(screen.getByRole("main").scrollTop).toBe(0);
  await act(async () => refresh.resolve(snapshot(folderPath, [...items, {
    ...items[0], id: "new", fileName: "Clip Extra.mp4", canonicalPath: folderPath + "\\Clip Extra.mp4",
  }])));
  expect(screen.getByRole("heading", { name: "Media (71)" })).toBeInTheDocument();
  expect(scroller().scrollTop).toBe(offset);
  await act(async () => view.unmount());
  router.dispose();
});
