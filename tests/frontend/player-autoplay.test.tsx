import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PlayerView } from "../../src/features/player/PlayerView";
import type {
  PlaybackEvent, PlaybackEventSubscriber, PlaybackResumeState,
  PlaybackService, PlaybackSnapshot, PlayerMedia,
} from "../../src/features/player/playerTypes";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false }),
}));

function episode(number: number): PlayerMedia {
  return {
    id: String(number), canonicalPath: `C:\\Videos\\${number}.mp4`,
    fileName: `Episode ${number}.mp4`, extension: "mp4", mediaType: "video",
    available: true, durationMs: 60000, modifiedAt: "2026-11-06T00:00:00Z",
    sizeBytes: 100, width: null, height: null, thumbnailKey: null,
    updatedAt: "2026-11-06T00:00:00Z",
  };
}

const first = episode(1);
const second = episode(2);
const third = episode(3);

function renderQueue(queue: PlayerMedia[], resume: PlaybackResumeState | null = null) {
  const listeners = new Set<(event: PlaybackEvent) => void>();
  const subscribe: PlaybackEventSubscriber = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  let currentId = queue[0].id;
  const snapshot = (): PlaybackSnapshot => ({
    mediaId: currentId, positionMs: 0, durationMs: 60000,
    volume: 100, speed: 1, audioTracks: [], subtitleTracks: [],
    audioTrack: null, subtitleTrack: null, status: "paused", error: null,
  });
  const service: PlaybackService = {
    getResumeState: vi.fn(async (id) => id === resume?.mediaId ? resume : null),
    savePlaybackState: vi.fn().mockResolvedValue(undefined),
    playbackOpen: vi.fn(async (media) => { currentId = media.id; return snapshot(); }),
    playbackPlay: vi.fn(async () => ({ ...snapshot(), status: "playing" })),
    playbackPause: vi.fn(async () => snapshot()),
    playbackSeek: vi.fn(async () => snapshot()),
    playbackSetVolume: vi.fn(async () => snapshot()),
    playbackSetSpeed: vi.fn(async () => snapshot()),
    playbackSelectAudioTrack: vi.fn(async () => snapshot()),
    playbackSelectSubtitleTrack: vi.fn(async () => snapshot()),
    playbackGetState: vi.fn(async () => snapshot()),
    playbackClose: vi.fn(async () => snapshot()),
  };
  const onSelect = vi.fn();
  const onCompleted = vi.fn();
  function Harness() {
    const [media, setMedia] = useState(queue[0]);
    return <PlayerView media={media} queue={queue} playbackService={service}
      subscribeToPlaybackEvent={subscribe} onClose={() => undefined}
      onMediaCompleted={onCompleted}
      onSelectMedia={(next) => { onSelect(next); setMedia(next); }} />;
  }
  render(<Harness />);
  const emit = (media: PlayerMedia, type: PlaybackEvent["type"] = "ended") => act(() => {
    const event: PlaybackEvent = {
      ...snapshot(), mediaId: media.id, type, positionMs: 60000,
      error: type === "error" ? { code: "playback", message: "Test failure" } : null,
    };
    for (const listener of [...listeners]) listener(event);
  });
  return { service, onSelect, onCompleted, emit };
}

async function expectPlaying(media: PlayerMedia) {
  await waitFor(() => {
    const surface = screen.getByRole("region", { name: `${media.fileName} playback surface` });
    expect(surface).toHaveAttribute("data-playback-status", "playing");
  });
}

it("plays each next item once, preserves completed history, and stops at the queue end", async () => {
  const { service, onSelect, onCompleted, emit } = renderQueue([first, second, third]);
  await expectPlaying(first);
  emit(first);
  await expectPlaying(second);
  expect(onSelect.mock.calls).toEqual([[second]]);
  expect(service.playbackPlay).toHaveBeenCalledTimes(2);
  expect(onCompleted.mock.calls).toEqual([[first.id]]);

  // Late/duplicate end events from the old file cannot skip the newly opened one.
  emit(first);
  expect(onSelect).toHaveBeenCalledTimes(1);
  const completedSaves = vi.mocked(service.savePlaybackState).mock.calls
    .map(([state]) => state).filter((state) => state.media.id === first.id);
  expect(completedSaves.length).toBeGreaterThan(0);
  for (const saved of completedSaves) {
    expect(saved).toMatchObject({ positionMs: 60000, completed: true, lifecycle: "ended" });
  }

  emit(second);
  await expectPlaying(third);
  emit(third);
  emit(third);
  expect(onSelect.mock.calls).toEqual([[second], [third]]);
  expect(onCompleted.mock.calls).toEqual([[first.id], [second.id], [third.id]]);
  expect(screen.getByRole("region", { name: `${third.fileName} playback surface` }))
    .toHaveAttribute("data-playback-status", "ended");
});

it("replays the last clip from zero when Play is pressed after EOF", async () => {
  const { service, emit } = renderQueue([first]);
  await expectPlaying(first);
  emit(first);
  await act(async () => fireEvent.keyDown(document, { key: " " }));
  expect(service.playbackSeek).toHaveBeenCalledTimes(1);
  expect(service.playbackSeek).toHaveBeenCalledWith(0);
  expect(service.playbackPlay).toHaveBeenCalledTimes(2);
  expect(vi.mocked(service.playbackSeek).mock.invocationCallOrder[0])
    .toBeLessThan(vi.mocked(service.playbackPlay).mock.invocationCallOrder[1]);
  await expectPlaying(first);
});

it("follows the displayed queue order and skips known unavailable files", async () => {
  const fourth = episode(4);
  const { onSelect, emit } = renderQueue([first, fourth, { ...second, available: false }, third]);
  await expectPlaying(first);
  fireEvent.change(screen.getByLabelText("Sort queue by"), { target: { value: "name" } });
  emit(first);
  await expectPlaying(third);
  expect(onSelect).toHaveBeenCalledWith(third);
  emit(third);
  await expectPlaying(fourth);
  expect(onSelect.mock.calls).toEqual([[third], [fourth]]);
});

it("resumes saved progress for both automatic and manual queue selection without a dialog", async () => {
  const { service, emit } = renderQueue([first, second], {
    mediaId: second.id, positionMs: 12000, durationMs: 60000, completed: false,
    lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
  });
  await expectPlaying(first);
  emit(first);
  await expectPlaying(second);
  expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: second.id }), 12000);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  const queue = within(screen.getByRole("complementary", { name: "Playback queue" }));
  fireEvent.click(queue.getByRole("button", { name: /Episode 1.mp4/ }));
  await expectPlaying(first);
  fireEvent.click(queue.getByRole("button", { name: /Episode 2.mp4/ }));
  await expectPlaying(second);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const banner = screen.getByRole("region", { name: "Resumed playback" });
  expect(banner).toHaveTextContent("Resumed at 0:12. Start from the beginning?");
  expect(banner.parentElement).toHaveClass("lp-player-upper", "lp-player-chrome");
  expect(banner.previousElementSibling).toHaveClass("lp-player-header");
  expect(banner).not.toHaveAttribute("aria-modal");
  expect(service.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: second.id }), 12000);
  const seekCount = vi.mocked(service.playbackSeek).mock.calls.length;
  fireEvent.click(within(banner).getByRole("button", { name: "Dismiss resume banner" }));
  expect(screen.queryByRole("region", { name: "Resumed playback" })).not.toBeInTheDocument();
  expect(service.playbackSeek).toHaveBeenCalledTimes(seekCount);
  await expectPlaying(second);
});

it("offers Start over in the small banner while playback is already running", async () => {
  const { service } = renderQueue([first], {
    mediaId: first.id, positionMs: 12000, durationMs: 60000, completed: false,
    lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
  });
  await expectPlaying(first);
  expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: first.id }), 12000);
  const banner = screen.getByRole("region", { name: "Resumed playback" });
  expect(banner).not.toContainElement(document.activeElement as HTMLElement);
  fireEvent.click(within(banner).getByRole("button", { name: "Start over" }));
  await waitFor(() => expect(service.playbackSeek).toHaveBeenLastCalledWith(0));
  expect(screen.queryByRole("region", { name: "Resumed playback" })).not.toBeInTheDocument();
  await expectPlaying(first);
});

it("does not advance on a pause, buffering, error, or an unrelated file's end event", async () => {
  const { emit, onSelect, onCompleted } = renderQueue([first, second]);
  await expectPlaying(first);
  emit(first, "paused");
  emit(first, "buffering");
  emit(first, "error");
  emit(second);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onCompleted).not.toHaveBeenCalled();
});

it("repeats the current video from zero without selecting the next item", async () => {
  const { service, onSelect, emit } = renderQueue([first, second]);
  await expectPlaying(first);
  fireEvent.click(screen.getByRole("button", { name: "Repeat: Off" }));
  expect(screen.getByRole("button", { name: "Repeat: One" })).toHaveAttribute("aria-pressed", "true");
  emit(first);
  emit(first);
  await expectPlaying(first);
  expect(service.playbackSeek).toHaveBeenCalledTimes(1);
  expect(service.playbackSeek).toHaveBeenLastCalledWith(0);
  expect(service.playbackPlay).toHaveBeenCalledTimes(2);
  expect(onSelect).not.toHaveBeenCalled();
  emit(first);
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(3));
});

it("repeat all wraps to the first available video, and off stops at the end", async () => {
  const { onSelect, emit } = renderQueue([first, { ...second, available: false }, third]);
  await expectPlaying(first);
  fireEvent.click(screen.getByRole("button", { name: "Repeat: Off" }));
  fireEvent.click(screen.getByRole("button", { name: "Repeat: One" }));
  emit(first);
  await expectPlaying(third);
  emit(third);
  await expectPlaying(first);
  expect(onSelect.mock.calls).toEqual([[third], [first]]);
  fireEvent.click(screen.getByRole("button", { name: "Repeat: All" }));
  emit(first);
  await expectPlaying(third);
  emit(third);
  expect(onSelect.mock.calls).toEqual([[third], [first], [third]]);
});

it("repeat all restarts a queue containing only one playable video", async () => {
  const { service, onSelect, emit } = renderQueue([first]);
  await expectPlaying(first);
  fireEvent.click(screen.getByRole("button", { name: "Repeat: Off" }));
  fireEvent.click(screen.getByRole("button", { name: "Repeat: One" }));
  emit(first);
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(2));
  expect(service.playbackSeek).toHaveBeenLastCalledWith(0);
  expect(onSelect).not.toHaveBeenCalled();
});
