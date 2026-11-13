import { transferableAbortController } from "node:util";
import { act, render, screen, within } from "@testing-library/react";
import { Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { FolderGrid } from "../../src/features/library/FolderGrid";
import { MediaGrid } from "../../src/features/library/MediaGrid";
import type { FolderItem, MediaItem } from "../../src/types";

// Real ResizeObservers notify on initial observation and changed geometry, not
// when a virtualizer merely clears its measurement cache.
class TestResizeObserver {
  private readonly targets = new Set<HTMLElement>();
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: HTMLElement) {
    if (this.targets.has(target)) return;
    this.targets.add(target);
    queueMicrotask(() => {
      if (!this.targets.has(target)) return;
      this.callback([{
        target,
        borderBoxSize: [{ blockSize: target.offsetHeight, inlineSize: target.offsetWidth }],
      } as ResizeObserverEntry], this);
    });
  }
  unobserve(target: HTMLElement) { this.targets.delete(target); }
  disconnect() { this.targets.clear(); }
}

const folders: FolderItem[] = Array.from({ length: 40 }, (_, index) => ({
  kind: "folder", name: `Folder ${index}`, canonicalPath: `C:\\Videos\\Folder ${index}`,
  modifiedAt: null, mediaCount: 1,
}));
const media: MediaItem[] = folders.map((folder, index) => ({
  id: String(index), canonicalPath: `${folder.canonicalPath}\\clip.mp4`, fileName: "clip.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: 100, modifiedAt: null, durationMs: null,
  width: null, height: null, thumbnailKey: null, available: true, updatedAt: "2026-11-13T00:00:00Z",
}));

afterEach(() => vi.unstubAllGlobals());

it.each(["folders", "videos"] as const)("keeps measured %s rows adjacent after resizing cards", async (kind) => {
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  const rowHeight = kind === "folders" ? 146 : 230;
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1210);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1210);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-index") ? rowHeight : 600;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.offsetWidth, this.offsetHeight);
  });
  const renderGrid = (thumbnailSize: number) => <Provider>
    {kind === "folders"
      ? <FolderGrid folders={folders} viewMode="grid" density="comfortable"
          thumbnailSize={thumbnailSize} onOpenFolder={vi.fn()} />
      : <MediaGrid media={media} viewMode="grid" density="comfortable"
          thumbnailSize={thumbnailSize} onOpenMedia={vi.fn()}
          onRequestThumbnail={vi.fn().mockResolvedValue(null)}
          getThumbnailState={() => ({ status: "missing", payload: null })} />}
  </Provider>;
  let view: ReturnType<typeof render>;
  await act(async () => { view = render(renderGrid(224)); });
  const region = screen.getByRole("region", { name: kind === "folders" ? "Folders in this directory" : "Media in this directory" });
  const assertAdjacentRows = () => {
    const rows = within(region).getAllByRole("listitem");
    expect(rows.length).toBeGreaterThan(1);
    rows.forEach((row, index) => {
      expect(row).toHaveStyle({ transform: `translateY(${index * rowHeight}px)` });
    });
  };
  assertAdjacentRows();

  // 224 -> 240 retains four columns and reuses the same measured DOM nodes.
  // Larger changes regroup cards; both must retain actual heights, not estimates.
  for (const size of [240, 320, 160, 224]) {
    await act(async () => { view.rerender(renderGrid(size)); });
    assertAdjacentRows();
  }
});
