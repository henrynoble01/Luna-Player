import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { HomeView } from "../../src/features/home/HomeView";
import { getHomeSections, getThumbnail } from "../../src/services/tauriApi";
import type { HistoryItem } from "../../src/types";

const saved: HistoryItem = {
  media: {
    id: "clip", fileName: "Afternoon light.mp4", canonicalPath: "C:\\Videos\\Afternoon light.mp4",
    extension: "mp4", mediaType: "video", sizeBytes: 100, modifiedAt: null,
    durationMs: 90000, width: null, height: null, thumbnailKey: null, available: true, updatedAt: "",
  },
  playback: {
    mediaId: "clip", positionMs: 65000, durationMs: 90000, completed: false,
    lastPlayedAt: "2026-11-19T12:00:00Z", playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
  },
};

function openHome() {
  const open = vi.fn();
  render(<HomeView onOpenFile={vi.fn()} onOpenFolder={vi.fn()} onOpenMedia={open} onNavigate={vi.fn()} />);
  return open;
}

it("opens the most recent available unfinished video from direct-file history", async () => {
  const missing = { ...saved, media: { ...saved.media, id: "missing", available: false } };
  vi.mocked(getHomeSections).mockResolvedValue({ continueWatching: [missing, saved], recentlyPlayed: [saved], lastOpenedFolder: null });
  vi.mocked(getThumbnail).mockResolvedValue(null);
  const open = openHome();
  const resume = await screen.findByRole("button", { name: "Resume at 1:05 Afternoon light.mp4" });
  const cards = within(screen.getByRole("region", { name: "Continue watching" })).getAllByRole("article");
  expect(cards[0]).toContainElement(resume);
  expect(within(cards[1]).getByRole("button")).toBeDisabled();
  expect(screen.queryByText("Open your first video")).toBeNull();
  fireEvent.click(resume);
  expect(open).toHaveBeenCalledWith(saved.media);
});

it("shows one pair of open actions on an empty first visit", async () => {
  vi.mocked(getHomeSections).mockResolvedValue({ continueWatching: [], recentlyPlayed: [], lastOpenedFolder: null });
  openHome();
  await screen.findByRole("heading", { name: "Open your first video" });
  expect(screen.getAllByRole("button", { name: "Open folder" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Open file" })).toHaveLength(1);
  expect(screen.queryByRole("region", { name: "Continue watching" })).toBeNull();
});
