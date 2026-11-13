import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PlayerView } from "../../src/features/player/PlayerView";
import type { PlaybackEvent, PlaybackService, PlaybackSnapshot, PlayerMedia } from "../../src/features/player/playerTypes";

// Audio routing is tested separately; these tests exercise input and controls.
vi.mock("../../src/features/player/fallbackAudio", () => ({
  acquireFallbackAudio: () => ({ setVolume: () => undefined, resume: () => undefined, release: () => undefined }),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false, setFullscreen: async () => undefined }),
}));

const media: PlayerMedia = {
  id: "volume-video", canonicalPath: "C:\\Videos\\volume.mp4", fileName: "volume.mp4",
  extension: "mp4", mediaType: "video", sizeBytes: 100, durationMs: 60_000,
  modifiedAt: null, updatedAt: "2026-11-11T00:00:00Z", width: null, height: null,
  thumbnailKey: null, available: true,
};

function mountPlayer(volume = 50) {
  let snapshot: PlaybackSnapshot = {
    mediaId: media.id, positionMs: 0, durationMs: 60_000, status: "paused", volume,
    speed: 1, audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null, error: null,
  };
  let emit!: (event: PlaybackEvent) => void;
  const service: PlaybackService = {
    getResumeState: vi.fn(async () => null), savePlaybackState: vi.fn(async () => undefined),
    playbackOpen: vi.fn(async () => snapshot), playbackPlay: vi.fn(async () => snapshot),
    playbackPause: vi.fn(async () => snapshot), playbackSeek: vi.fn(async () => snapshot),
    playbackSetVolume: vi.fn(async (value) => { snapshot = { ...snapshot, volume: value }; return snapshot; }),
    playbackSetSpeed: vi.fn(async () => snapshot), playbackSelectAudioTrack: vi.fn(async () => snapshot),
    playbackSelectSubtitleTrack: vi.fn(async () => snapshot), playbackGetState: vi.fn(async () => snapshot),
    playbackClose: vi.fn(async () => snapshot), playbackSetFullscreen: vi.fn(async () => snapshot),
  };
  const view = render(<PlayerView media={media} queue={[media]} playbackService={service} autoPlay={false}
    fallbackSource="blob:volume-fixture" onClose={() => undefined} onSelectMedia={() => undefined}
    subscribeToPlaybackEvent={(listener) => { emit = listener; return () => undefined; }} />);
  const surface = () => screen.getByRole("region", { name: "volume.mp4 playback surface" });
  return { ...view, service, surface, emitNativeVolume: (value: number) => act(() => emit({
    ...snapshot, volume: value, type: "timeUpdated",
  })) };
}
afterEach(() => vi.useRealTimers());

it.each([false, true])("adjusts compatibility volume in 5% steps and respects boundaries (fullscreen=%s)", async (fullscreen) => {
  const { service, surface } = mountPlayer(195);
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  if (fullscreen) fireEvent.click(screen.getByRole("button", { name: /Enter fullscreen/i }));
  fireEvent.wheel(surface(), { deltaY: -100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(200));
  fireEvent.wheel(surface(), { deltaY: -100 });
  fireEvent.wheel(surface(), { deltaY: 100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(195));
  expect(screen.getByRole("slider", { name: "Mouse volume" })).toHaveValue("195");
  expect(screen.getByRole("slider", { name: "Mouse volume" })).toHaveAttribute("aria-orientation", "vertical");
  fireEvent.wheel(surface(), { deltaY: 5000 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(0));
  fireEvent.wheel(surface(), { deltaY: -100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(5));
});

it("normalizes pixel, line and page deltas without hijacking the queue or equalizer", async () => {
  const { service, surface } = mountPlayer();
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  fireEvent.wheel(surface(), { deltaY: 25 });
  fireEvent.wheel(surface(), { deltaY: 25 });
  fireEvent.wheel(surface(), { deltaY: 25 });
  expect(service.playbackSetVolume).not.toHaveBeenCalled();
  fireEvent.wheel(surface(), { deltaY: 25 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(45));
  fireEvent.wheel(surface(), { deltaY: -3, deltaMode: 1 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(50));
  fireEvent.wheel(surface(), { deltaY: -1, deltaMode: 2 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(55));
  const count = vi.mocked(service.playbackSetVolume).mock.calls.length;
  fireEvent.wheel(screen.getByRole("complementary", { name: "Playback queue" }), { deltaY: 100 });
  fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  fireEvent.wheel(screen.getByRole("group", { name: "Audio equalizer" }), { deltaY: 100 });
  fireEvent.wheel(surface(), { deltaY: -100, ctrlKey: true });
  fireEvent.wheel(surface(), { deltaY: 0, deltaX: 100 });
  expect(service.playbackSetVolume).toHaveBeenCalledTimes(count);
});

it("coalesces rapid commands while retaining every adjustment and keeps the volume panel synchronized", async () => {
  const { service, surface } = mountPlayer();
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  let finish!: (value: PlaybackSnapshot) => void;
  vi.mocked(service.playbackSetVolume).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.wheel(surface(), { deltaY: 100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenCalledWith(45));
  fireEvent.wheel(surface(), { deltaY: 100 });
  fireEvent.wheel(surface(), { deltaY: 100 });
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  expect(screen.getByRole("slider", { name: "Volume", exact: true })).toHaveValue("35");
  expect(service.playbackSetVolume).toHaveBeenCalledTimes(1);
  await act(async () => finish({} as PlaybackSnapshot));
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(35));
  expect(service.playbackSetVolume).toHaveBeenCalledTimes(2);
  fireEvent.wheel(screen.getByRole("slider", { name: "Volume", exact: true }), { deltaY: -100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(40));
});

it("shows native volume events in the vertical slider and keeps the horizontal control separate", async () => {
  const { emitNativeVolume, surface } = mountPlayer();
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  vi.useFakeTimers();
  emitNativeVolume(0);
  expect(screen.getByRole("slider", { name: "Mouse volume" })).toHaveValue("0");
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  expect(screen.getByRole("button", { name: "Unmute audio" })).toBeInTheDocument();
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
  emitNativeVolume(5);
  expect(screen.getByRole("slider", { name: "Volume", exact: true })).toHaveValue("5");
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  emitNativeVolume(10);
  expect(screen.getByRole("slider", { name: "Mouse volume" })).toHaveValue("10");
  act(() => vi.advanceTimersByTime(1_200));
  expect(screen.getByRole("group", { name: "Mouse volume control" })).toHaveClass("is-leaving");
  act(() => vi.advanceTimersByTime(180));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
});

it("lets the vertical mouse slider change the volume without toggling playback", async () => {
  const { service, surface } = mountPlayer();
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
  fireEvent.wheel(surface(), { deltaY: -100 });
  const slider = await screen.findByRole("slider", { name: "Mouse volume" });
  fireEvent.change(slider, { target: { value: "80" } });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(80));
  expect(slider).toHaveAttribute("aria-valuetext", "80%");
  expect(screen.getByLabelText("Volume level")).toHaveTextContent("80%");
  fireEvent.wheel(slider, { deltaY: 100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(75));
  expect(service.playbackPlay).not.toHaveBeenCalled();
  expect(service.playbackPause).toHaveBeenCalledTimes(1); // Startup's explicit paused state.
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  expect(screen.getByRole("slider", { name: "Volume", exact: true })).toHaveValue("75");
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
});

it("shows the wheel control at the volume ceiling even when the value does not change", async () => {
  const { surface } = mountPlayer(200);
  await waitFor(() => expect(surface()).toHaveAttribute("data-playback-status", "paused"));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
  fireEvent.wheel(surface(), { deltaY: -100 });
  expect(await screen.findByRole("slider", { name: "Mouse volume" })).toHaveValue("200");
});
