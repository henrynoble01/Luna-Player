import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { LibraryView } from "../../src/features/library/LibraryView";
import * as api from "../../src/services/tauriApi";
import type { MediaItem } from "../../src/types";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { count: number; scrollMargin?: number; getItemKey?: (i: number) => string | number }) => ({
    options: { ...options, scrollMargin: options.scrollMargin ?? 0 },
    measure: () => undefined, measureElement: () => undefined, resizeItem: () => undefined, takeSnapshot: () => [],
    getTotalSize: () => options.count * 100,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, key: options.getItemKey?.(index) ?? index, start: index * 100, size: 100,
    })),
  }),
}));

const clips: MediaItem[] = Array.from({ length: 40 }, (_, index) => ({
  id: String(index), canonicalPath: `C:\\Videos\\Folder ${index}\\clip.mp4`, fileName: "clip.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: 100, modifiedAt: null, durationMs: null,
  width: null, height: null, thumbnailKey: null, available: true, updatedAt: "2026-11-13T00:00:00Z",
}));

afterEach(() => vi.unstubAllGlobals());

it.each((["folders", "all"] as const).flatMap((browseMode) =>
  (["compact", "comfortable", "large"] as const).map((density) => ({ browseMode, density })),
))("resizes $browseMode cards with the slider after maximizing at $density density", async ({ browseMode, density }) => {
  let width = 1024;
  const resizeCallbacks = new Set<() => void>();
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe() { resizeCallbacks.add(this.callback); }
    disconnect() { resizeCallbacks.delete(this.callback); }
  });
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [],
    entries: clips.map((media) => ({ kind: "media", media })), totalEntries: clips.length,
    scannedAt: "2026-11-13T00:00:00Z",
  });
  vi.mocked(api.getThumbnail).mockResolvedValue(null);

  function Harness() {
    const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS, libraryBrowseMode: browseMode, density });
    return <LibraryView globalLibrary settings={settings}
      onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
      onOpenMedia={vi.fn()} onSelectFolder={vi.fn()} />;
  }
  await act(async () => { render(<Provider><Harness /></Provider>); });
  const region = await screen.findByRole("region", {
    name: browseMode === "folders" ? "Folders in this directory" : "All videos",
  });
  const cardsPerRow = () => within(within(region).getAllByRole("listitem")[0]).getAllByRole("button").length;
  const windowedColumns = cardsPerRow();
  await act(async () => {
    width = 1856;
    resizeCallbacks.forEach((callback) => callback());
  });
  expect(cardsPerRow()).toBeGreaterThan(windowedColumns);

  const slider = screen.getByRole("slider", { name: "Thumbnail size" });
  let previousColumns = Infinity;
  for (const size of [96, 160, 224, 320]) {
    await act(async () => { fireEvent.change(slider, { target: { value: size } }); });
    expect(slider).toHaveValue(String(size));
    expect(cardsPerRow()).toBeLessThan(previousColumns);
    previousColumns = cardsPerRow();
  }
  await act(async () => { fireEvent.change(slider, { target: { value: 96 } }); });
  expect(cardsPerRow()).toBeGreaterThan(previousColumns);

  const maximizedColumns = cardsPerRow();
  await act(async () => {
    width = 1024;
    resizeCallbacks.forEach((callback) => callback());
  });
  expect(cardsPerRow()).toBeLessThan(maximizedColumns);
  expect(within(region).getAllByRole("button")).toHaveLength(clips.length);
});
