import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { LibraryView } from "../../src/features/library/LibraryView";
import { applyLibraryVideosAtom } from "../../src/features/library/libraryState";
import * as api from "../../src/services/tauriApi";
import type { MediaItem } from "../../src/types";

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

it.each(["grid", "list"] as const)("browses all videos in %s mode with folder context, search, scan updates and the visible queue", async (viewMode) => {
  vi.mocked(api.listLibraryVideos).mockResolvedValue({
    canonicalPath: "luna://all-videos", parentPath: null, breadcrumbs: [],
    entries: clips.map((media) => ({ kind: "media", media })), totalEntries: clips.length,
    scannedAt: "2026-11-11T00:00:00Z",
  });
  vi.mocked(api.getThumbnail).mockResolvedValue(null);
  const store = createStore();
  const onOpen = vi.fn();
  function Harness() {
    const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS, viewMode });
    return <LibraryView globalLibrary routeContext="videos" settings={settings}
      onSettingsChange={(patch) => setSettings((current) => ({ ...current, ...patch }))}
      onOpenMedia={onOpen} onSelectFolder={vi.fn()} completedMediaIds={new Set([clips[0].id])} />;
  }
  render(<Provider store={store}><Harness /></Provider>);
  await screen.findByRole("button", { name: "Folder Concert, 1 video" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Library browsing" }));
  expect(screen.getByRole("menuitemradio", { name: "Folders" })).toHaveAttribute("aria-checked", "true");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "All videos" }));
  const cards = await screen.findAllByRole("button", { name: /^song\.mp4,/ });
  expect(cards).toHaveLength(2);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Library browsing" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(screen.getByRole("menuitemradio", { name: "All videos" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(screen.getByRole("menuitemradio", { name: "Folders" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Library browsing" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Library browsing" }));
  fireEvent.pointerDown(screen.getByRole("searchbox"));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(cards[0]).toHaveTextContent("C:\\Videos\\Concert");
  expect(cards[1]).toHaveTextContent("C:\\Videos\\Music");
  expect(cards[0]).toHaveClass("opacity-60");
  expect(screen.queryByRole("heading", { name: /^Folders \(/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "size" } });
  fireEvent.click(screen.getByRole("button", { name: "Sort ascending" }));
  fireEvent.click(screen.getAllByRole("button", { name: /^song\.mp4,/ })[1]);
  expect(onOpen).toHaveBeenLastCalledWith(clips[0], [clips[1], clips[0]]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Music" } });
  expect(screen.getAllByRole("button", { name: /^song\.mp4,/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /^song\.mp4,/ }));
  expect(onOpen).toHaveBeenLastCalledWith(clips[1], [clips[1]]);
  const discovered = { ...clips[1], id: "new", fileName: "new.mp4", canonicalPath: "C:\\Videos\\Music\\new.mp4" };
  await act(async () => store.set(applyLibraryVideosAtom, [discovered]));
  expect(await screen.findByRole("button", { name: /^new\.mp4,/ })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no matches" } });
  await waitFor(() => expect(screen.queryByRole("button", { name: /^song\.mp4,/ })).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
  expect(api.listLibraryVideos).toHaveBeenCalledTimes(1);
});
