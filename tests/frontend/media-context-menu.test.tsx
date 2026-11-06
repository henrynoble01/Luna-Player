import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MediaCard } from "../../src/features/library/MediaCard";
import { MediaActions } from "../../src/features/library/MediaActions";
import { useMediaActions } from "../../src/features/library/useMediaActions";
import { openContainingFolder, recycleMedia } from "../../src/services/tauriApi";
import type { MediaItem, ViewMode } from "../../src/types";

const files: MediaItem[] = ["first", "second"].map((name) => ({
  id: name, canonicalPath: `C:\\Videos\\${name}.mp4`, fileName: `${name}.mp4`,
  extension: "mp4", mediaType: "video", sizeBytes: 1024, modifiedAt: "2026-08-01T12:00:00Z",
  durationMs: 60_000, width: 1280, height: 720, thumbnailKey: null, available: true,
  updatedAt: "2026-08-01T12:00:00Z",
}));
const open = vi.fn();
const refresh = vi.fn();
function Harness({ media = files, scope = "folder", viewMode = "grid" }: { media?: MediaItem[]; scope?: string; viewMode?: ViewMode }) {
  const actions = useMediaActions({ media, scope, onOpen: open, onRefresh: refresh });
  return <>
    <MediaActions actions={actions} />
    {media.map((item) => <MediaCard key={item.id} media={item} viewMode={viewMode}
      thumbnailState={{ status: "ready", payload: { cacheKey: item.id, src: "data:image/png;base64,AA==", width: 128, height: 72 } }}
      onRequestThumbnail={vi.fn()} onOpen={open} {...actions.cardInteractions}
      selected={actions.cardInteractions.selectedMediaIds.has(item.id)} />)}
    <button type="button">Outside</button>
  </>;
}
function card(name = "first") { return screen.getByRole("button", { name: new RegExp(`^${name}\\.mp4,`) }); }
function showMenu(name = "first") { fireEvent.contextMenu(card(name), { clientX: 100, clientY: 100 }); }

beforeEach(() => {
  vi.mocked(recycleMedia).mockResolvedValue(undefined);
  vi.mocked(openContainingFolder).mockResolvedValue(undefined);
});

describe("media context actions", () => {
  it.each(["grid", "list"] as const)("replaces the thumbnail menu without opening playback in %s view", (viewMode) => {
    render(<Harness viewMode={viewMode} />);
    const image = card().querySelector("img")!;
    expect(fireEvent.contextMenu(image, { clientX: 100, clientY: 100 })).toBe(false);
    expect(screen.getAllByRole("menuitem")).toHaveLength(5);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Play" }));
    expect(open).toHaveBeenCalledWith(files[0]);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("supports keyboard opening, navigation, Escape, outside clicks, and viewport bounds", async () => {
    render(<Harness />);
    card().focus();
    fireEvent.keyDown(card(), { key: "F10", shiftKey: true });
    expect(screen.getByRole("menuitem", { name: "Play" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Select" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(card()).toHaveFocus();
    fireEvent.contextMenu(card(), { clientX: 3000, clientY: 3000 });
    expect(parseFloat(screen.getByRole("menu").style.left)).toBeLessThan(window.innerWidth);
    expect(parseFloat(screen.getByRole("menu").style.top)).toBeLessThan(window.innerHeight);
    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("selects multiple files without playing them and clears hidden selections", async () => {
    const { rerender } = render(<Harness />);
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    expect(card()).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(card("second"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    rerender(<Harness media={[files[1]]} />);
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    rerender(<Harness scope="another-folder" />);
    expect(screen.queryByRole("toolbar", { name: "Selected files" })).not.toBeInTheDocument();
  });

  it("shows file details and reveals the exact file in Explorer", async () => {
    render(<Harness />);
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Info" }));
    const dialog = screen.getByRole("dialog", { name: "File info" });
    expect(within(dialog).getByText("1280 × 720")).toBeInTheDocument();
    expect(within(dialog).getByText(files[0].canonicalPath)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close", exact: true }));
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Show in folder" }));
    expect(openContainingFolder).toHaveBeenCalledWith(files[0].canonicalPath);
  });

  it("requires confirmation, supports cancellation, then refreshes after recycling", async () => {
    render(<Harness />);
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    expect(recycleMedia).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(recycleMedia).not.toHaveBeenCalled();
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await userEvent.click(screen.getByRole("button", { name: "Move to Recycle Bin" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(recycleMedia).toHaveBeenCalledWith({ id: files[0].id, canonicalPath: files[0].canonicalPath, sizeBytes: files[0].sizeBytes, modifiedAt: files[0].modifiedAt });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("retains only failed files when a multi-file deletion partly succeeds", async () => {
    vi.mocked(recycleMedia).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("File is in use"));
    render(<Harness />);
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete 2 selected files…" }));
    await userEvent.click(screen.getByRole("button", { name: "Move to Recycle Bin" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("File is in use"));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Delete this file?");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Move to Recycle Bin" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(vi.mocked(recycleMedia).mock.calls.map(([item]) => item.id)).toEqual(["first", "second", "second"]);
  });

  it("disables playback and deletion for missing files while retaining Info", () => {
    render(<Harness media={[{ ...files[0], available: false }]} />);
    showMenu();
    expect(screen.getByRole("menuitem", { name: "Play" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Delete…" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Info" })).toBeEnabled();
  });
});
