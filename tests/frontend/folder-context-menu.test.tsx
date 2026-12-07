import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { createMemoryRouter, RouterProvider } from "react-router";
import { transferableAbortController } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { folderRoute, folderVideosRoute } from "../../src/app/navigationPaths";
import { currentFolderAtom, settingsAtom } from "../../src/app/state/appAtoms";
import { FolderVideosPage } from "../../src/routes/FolderVideosPage";
import { FoldersPage } from "../../src/routes/FoldersPage";
import { LibraryPage } from "../../src/routes/LibraryPage";
import * as api from "../../src/services/tauriApi";
import { onDirectoryInvalidated, onMetadataUpdated, onThumbnailReady } from "../../src/services/events";
import type { DirectoryEntry, DirectorySnapshot, FolderItem, MediaItem, ViewMode } from "../../src/types";

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { count: number; scrollMargin?: number }) => ({
    options: { scrollMargin: options.scrollMargin ?? 0 }, measure: () => {}, measureElement: () => {},
    resizeItem: () => {}, takeSnapshot: () => [], getTotalSize: () => options.count * 100,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, key: index, start: index * 100, size: 100,
    })),
  }),
}));

const parent = "C:\\Videos";
const path = parent + "\\Lucky";
const folder: FolderItem = { kind: "folder", name: "Lucky", canonicalPath: path, modifiedAt: null };
const reference = { canonicalPath: path, identity: "original directory" };
const video: MediaItem = {
  id: "episode", canonicalPath: path + "\\episode.mp4", fileName: "episode.mp4", mediaType: "video",
  extension: "mp4", sizeBytes: 100, durationMs: null, modifiedAt: null, width: null, height: null,
  thumbnailKey: null, available: true, updatedAt: "",
};
function snapshot(canonicalPath: string, entries: DirectoryEntry[]): DirectorySnapshot {
  return { canonicalPath, entries, parentPath: parent, breadcrumbs: [], totalEntries: entries.length, scannedAt: "" };
}
beforeEach(() => {
  vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
  for (const subscribe of [onDirectoryInvalidated, onMetadataUpdated, onThumbnailReady]) {
    vi.mocked(subscribe).mockResolvedValue(() => undefined);
  }
  vi.mocked(api.watchDirectory).mockResolvedValue(undefined);
  vi.mocked(api.savePreferences).mockResolvedValue(undefined);
  let moved = false;
  vi.mocked(api.getThumbnail).mockResolvedValue(null);
  vi.mocked(api.listDirectory).mockImplementation(async (location) => snapshot(location, moved ? [] :
    location === parent ? [folder] : [{ kind: "media", media: video }]));
  vi.mocked(api.listLibraryVideos).mockImplementation(async () => snapshot("luna://all-videos",
    moved ? [] : [{ kind: "media", media: video }]));
  vi.mocked(api.getFolderInfo).mockResolvedValue({
    canonicalPath: path, modifiedAt: null, files: 7, folders: 2, sizeBytes: 1_610_612_736,
    recycleReference: reference,
  });
  vi.mocked(api.recycleFolder).mockImplementation(async () => { moved = true; return parent; });
});
afterEach(() => vi.unstubAllGlobals());

function openPage(location: string, viewMode: ViewMode = "grid", savedFolder: string | null = null) {
  const store = createStore();
  store.set(currentFolderAtom, savedFolder);
  store.set(settingsAtom, { ...DEFAULT_SETTINGS, viewMode });
  const router = createMemoryRouter([
    { path: "/library", element: <LibraryPage /> },
    { path: "/folders", element: <FoldersPage /> },
    { path: "/library/folder", element: <FolderVideosPage /> },
  ], { initialEntries: [location] });
  render(<Provider store={store}><RouterProvider router={router} /></Provider>);
  return store;
}
const choose = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name }));
async function confirmMove() {
  const button = screen.getByRole("button", { name: "Move to Recycle Bin" });
  await waitFor(() => expect(button).toBeEnabled());
  await act(async () => { fireEvent.click(button); });
}

it.each([
  ["/library", "grid"], ["/library", "list"],
  [folderRoute(parent), "grid"], [folderRoute(parent), "list"],
] as const)("shows folder info and recycles the whole folder from %s in %s view", async (location, mode) => {
  const store = openPage(location, mode, path + "\\Extras");
  await screen.findByRole("button", { name: /^Folder Lucky,/ });
  await act(async () => { fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Lucky" } }); });
  const card = await screen.findByRole("button", { name: /^Folder Lucky,/ });
  fireEvent.keyDown(card, { key: "F10", shiftKey: true });
  expect(screen.getByRole("menuitem", { name: "Open folder" })).toHaveFocus();
  choose("Open in Explorer");
  expect(api.openContainingFolder).toHaveBeenCalledWith(path);
  fireEvent.contextMenu(card);
  choose("Info");
  const dialog = within(screen.getByRole("dialog", { name: "Folder info" }));
  expect(await dialog.findByText("7")).toBeVisible();
  expect(dialog.getByText("2")).toBeVisible();
  expect(dialog.getByText(path)).toBeVisible();
  expect(dialog.getByText("Size")).toBeVisible();
  expect(dialog.getByText("1.50 GB")).toBeVisible();
  expect(api.getFolderInfo).toHaveBeenCalledWith(path, true);
  fireEvent.click(dialog.getByRole("button", { name: "Close", exact: true }));
  expect(card).toHaveFocus();
  fireEvent.contextMenu(card);
  choose("Delete…");
  expect(api.getFolderInfo).toHaveBeenLastCalledWith(path, false);
  expect(screen.getByRole("dialog")).toHaveTextContent("all files and subfolders");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(api.recycleFolder).not.toHaveBeenCalled();
  fireEvent.contextMenu(card);
  choose("Delete…");
  await confirmMove();
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Folder Lucky,/ })).toBeNull());
  expect(api.recycleFolder).toHaveBeenCalledExactlyOnceWith(reference);
  expect(api.recycleMedia).not.toHaveBeenCalled();
  expect(store.get(currentFolderAtom)).toBe(parent);
});

it.each([folderRoute(path), folderVideosRoute(path)])("leaves the open folder after moving it from %s", async (route) => {
  const store = openPage(route);
  await screen.findByRole("button", { name: /^episode\.mp4,/ });
  fireEvent.click(screen.getByRole("button", { name: "Folder actions for Lucky" }));
  expect(screen.queryByRole("menuitem", { name: "Open folder" })).toBeNull();
  choose("Info");
  const info = within(screen.getByRole("dialog", { name: "Folder info" }));
  expect(await info.findByText("1.50 GB")).toBeVisible();
  fireEvent.click(info.getByRole("button", { name: "Close", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Folder actions for Lucky" }));
  choose("Delete…");
  await confirmMove();
  expect(await screen.findByRole("button", { name: "Folder actions for Videos" })).toBeVisible();
  expect(store.get(currentFolderAtom)).toBe(parent);
});

it("returns to Library if the deleted folder's parent is unavailable", async () => {
  vi.mocked(api.recycleFolder).mockResolvedValue(null);
  const store = openPage(folderVideosRoute(path));
  fireEvent.click(await screen.findByRole("button", { name: "Folder actions for Lucky" }));
  choose("Delete…");
  await confirmMove();
  expect(await screen.findByRole("heading", { name: "Library" })).toBeVisible();
  expect(store.get(currentFolderAtom)).toBeNull();
});

it("keeps the folder visible when the native command rejects a stale reference", async () => {
  vi.mocked(api.recycleFolder).mockRejectedValue(new Error("The folder changed."));
  openPage("/library");
  const card = await screen.findByRole("button", { name: /^Folder Lucky,/ });
  fireEvent.contextMenu(card);
  choose("Delete…");
  await confirmMove();
  expect(await screen.findByRole("alert")).toHaveTextContent("The folder changed.");
  expect(card).toBeInTheDocument();
});

it("disables deletion for a drive root", async () => {
  openPage(folderRoute("C:\\"));
  await screen.findByRole("button", { name: /^episode\.mp4,/ });
  fireEvent.click(await screen.findByRole("button", { name: "Folder actions for C:\\" }));
  expect(screen.getByRole("menuitem", { name: "Delete…" })).toBeDisabled();
});
