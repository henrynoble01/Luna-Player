import { transferableAbortController } from "node:util";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "jotai";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import App from "../../src/App";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { FOLDER_VIDEOS_PATH, ROUTE_PATHS } from "../../src/app/navigationPaths";
import { FolderVideosPage } from "../../src/routes/FolderVideosPage";
import { LibraryPage } from "../../src/routes/LibraryPage";
import * as events from "../../src/services/events";
import * as api from "../../src/services/tauriApi";
import type { DirectorySnapshot, MediaItem } from "../../src/types";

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

it.each(["grid", "list"] as const)("restores the Library's %s search and scroll when returning from a folder", async (viewMode) => {
  // Supply layout measurements for the real virtualizer in JSDOM.
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  const estimatedRowHeight = viewMode === "grid" ? 216 : 72;
  const measuredRowHeight = viewMode === "grid" ? 142 : 68;
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-index") ? measuredRowHeight : 360;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const scroller = this.closest<HTMLElement>('section[aria-label="Library"] > div');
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

  for (const subscribe of [events.onDirectoryInvalidated, events.onLibraryScanProgress,
    events.onLibraryCatalogBatch, events.onMetadataUpdated, events.onThumbnailReady,
    api.onExternalFileOpened, api.onPlaybackEvent]) {
    vi.mocked(subscribe).mockResolvedValue(() => undefined);
  }
  vi.mocked(api.readyExternalFileOpen).mockResolvedValue([]);
  vi.mocked(api.getPreferences).mockResolvedValue({ ...DEFAULT_SETTINGS, viewMode });
  vi.mocked(api.getDefaultMediaFolder).mockResolvedValue(null);
  vi.mocked(api.getHistory).mockResolvedValue([]);
  vi.mocked(api.listLibraryVideos).mockResolvedValue(snapshot("luna://all-videos", media));
  vi.mocked(api.startLibraryScan).mockResolvedValue(undefined);
  vi.mocked(api.savePreferences).mockResolvedValue(undefined);
  vi.mocked(api.watchDirectory).mockResolvedValue(undefined);
  vi.mocked(api.getThumbnail).mockResolvedValue(null);
  vi.mocked(api.listDirectory).mockResolvedValue(snapshot("C:\\Videos\\Scene 42", [media[42]]));

  const router = createMemoryRouter([{
    element: <App />,
    children: [
      { path: ROUTE_PATHS.library, element: <LibraryPage />, handle: { route: "library", title: "Library" } },
      { path: FOLDER_VIDEOS_PATH, element: <FolderVideosPage />, handle: { route: "library", title: "Videos" } },
    ],
  }], { initialEntries: [ROUTE_PATHS.library] });
  const view = render(<StrictMode><Provider><RouterProvider router={router} /></Provider></StrictMode>);

  const search = await screen.findByRole("searchbox", { name: "Search folders and videos" });
  await screen.findByRole("button", { name: "Folder Scene 00, 1 video" });
  fireEvent.change(search, { target: { value: "Scene" } });
  expect(screen.getByRole("heading", { name: "Folders (69)" })).toBeInTheDocument();

  const scrollRoot = () => screen.getByRole("region", { name: "Library" }).firstElementChild as HTMLElement;
  const folderLabel = "Folder Scene 42, 1 video";
  expect(screen.queryByRole("button", { name: folderLabel })).toBeNull();
  await act(async () => {
    fireEvent.scroll(scrollRoot(), { target: { scrollTop: estimatedRowHeight * (viewMode === "grid" ? 14 : 42) } });
  });
  const folder = await screen.findByRole("button", { name: folderLabel });
  const offset = scrollRoot().scrollTop;
  expect(offset).toBeGreaterThan(0);
  fireEvent.click(folder);
  expect(await screen.findByRole("button", { name: /^Clip 42\.mp4,/ })).toBeInTheDocument();
  expect(screen.getByRole("searchbox", { name: "Search this folder" })).toHaveValue("");

  fireEvent.click(screen.getByRole("button", { name: "Back to library" }));
  expect(await screen.findByRole("searchbox", { name: "Search folders and videos" })).toHaveValue("Scene");
  await waitFor(() => expect(scrollRoot().scrollTop).toBe(offset));
  expect(await screen.findByRole("button", { name: folderLabel })).toBeInTheDocument();
  expect(api.listLibraryVideos).toHaveBeenCalledTimes(1);
  expect(api.startLibraryScan).toHaveBeenCalledTimes(1);

  await act(async () => view.unmount());
  router.dispose();
});
