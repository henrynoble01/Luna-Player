import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PlaybackAudioStore } from "../../src/features/player/playbackAudioStore";
import { usePlaybackController } from "../../src/features/player/usePlaybackController";
import { VolumeControl } from "../../src/features/player/VolumeControl";
import type { PlaybackAudioState } from "../../src/types";
import type { PlaybackService, PlaybackSnapshot, PlayerMedia } from "../../src/features/player/playerTypes";

const media: PlayerMedia = { id: "one", canonicalPath: "C:\\one.mp4", fileName: "one.mp4", extension: "mp4",
  mediaType: "video", sizeBytes: 1, durationMs: 60000, modifiedAt: null, updatedAt: "", width: null,
  height: null, thumbnailKey: null, available: true };

function fixture(volume = 160, lastNonZeroVolume = volume || 160) {
  let audio: PlaybackAudioState = { volume, lastNonZeroVolume, revision: 0, saveError: null };
  let listener: ((value: PlaybackAudioState) => void) | undefined;
  let exitListener: (() => void) | undefined;
  const snapshot = (): PlaybackSnapshot => ({ mediaId: media.id, positionMs: 0, durationMs: 60000,
    volume: audio.volume, audioState: { ...audio }, speed: 1, audioTracks: [], subtitleTracks: [], audioTrack: null,
    subtitleTrack: null, status: "loaded", error: null });
  const update = (volume: number) => {
    audio = { ...audio, volume: Math.max(0, Math.min(200, volume)), revision: audio.revision + 1 };
    if (audio.volume) audio.lastNonZeroVolume = audio.volume;
    listener?.({ ...audio });
    return snapshot();
  };
  const service: PlaybackService = {
    getResumeState: vi.fn(async () => null), savePlaybackState: vi.fn(async () => undefined),
    playbackOpen: vi.fn(async (reference) => ({ ...snapshot(), mediaId: reference.id })),
    playbackPlay: vi.fn(async () => snapshot()), playbackPause: vi.fn(async () => snapshot()),
    playbackSeek: vi.fn(async () => snapshot()), playbackGetState: vi.fn(async () => snapshot()),
    playbackClose: vi.fn(async () => snapshot()), playbackSetSpeed: vi.fn(async () => snapshot()),
    playbackSelectAudioTrack: vi.fn(async () => snapshot()), playbackSelectSubtitleTrack: vi.fn(async () => snapshot()),
    playbackGetAudioState: vi.fn(async () => ({ ...audio })),
    playbackSetVolume: vi.fn(async (value) => update(value)),
    playbackAdjustVolume: vi.fn(async (delta) => update(audio.volume + delta)),
    playbackToggleMute: vi.fn(async () => update(audio.volume ? 0 : audio.lastNonZeroVolume)),
    playbackRetryAudioSave: vi.fn(async () => { audio.saveError = null; return update(audio.volume); }),
    subscribeToAudioState: (callback) => { listener = callback; return () => { listener = undefined; }; },
    subscribeToAudioFlush: (callback) => { exitListener = callback; return () => undefined; },
    playbackAudioFlushComplete: vi.fn(async () => undefined),
  };
  return { service, update, snapshot, emit: (value: PlaybackAudioState) => listener?.(value),
    exit: () => exitListener?.(), failSave: () => { audio.saveError = "Could not save volume"; } };
}

it("restores boosted volume before opening and preserves it across videos and controller remounts", async () => {
  const { service } = fixture();
  const hook = renderHook(({ media }) => usePlaybackController({ media, service, autoPlay: false }), { initialProps: { media } });
  await waitFor(() => expect(service.playbackOpen).toHaveBeenCalled());
  expect(hook.result.current.volume).toBe(160);
  expect(vi.mocked(service.playbackGetAudioState!).mock.invocationCallOrder[0])
    .toBeLessThan(vi.mocked(service.playbackOpen).mock.invocationCallOrder[0]);
  await act(() => hook.result.current.setVolume(200));
  hook.rerender({ media: { ...media, id: "two" } });
  await waitFor(() => expect(service.playbackOpen).toHaveBeenCalledTimes(2));
  expect(hook.result.current.volume).toBe(200);
  hook.unmount();
  const next = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
  expect(next.result.current.volume).toBe(200);
});

it("restores mute and the pre-mute boosted level, and accepts native input without a media event", async () => {
  const f = fixture(0, 160);
  const store = new PlaybackAudioStore(f.service);
  await store.ready();
  expect(store.getSnapshot().volume).toBe(0);
  await store.toggleMute(); await store.flush();
  expect(store.getSnapshot().volume).toBe(160);
  f.update(195);
  await store.adjustVolume(5); await store.adjustVolume(5); await store.flush();
  expect(store.getSnapshot().volume).toBe(200);
  await store.toggleMute(); await store.flush();
  expect(store.getSnapshot()).toMatchObject({ volume: 0, lastNonZeroVolume: 200 });
  store.dispose();
  const restarted = new PlaybackAudioStore(f.service);
  await restarted.ready();
  await restarted.toggleMute(); await restarted.flush();
  expect(restarted.getSnapshot().volume).toBe(200);
  restarted.dispose();
});

it("flushes the final coalesced slider choice on exit and ignores stale native events", async () => {
  const f = fixture();
  const store = new PlaybackAudioStore(f.service);
  await store.ready();
  let finish!: (value: PlaybackSnapshot) => void;
  vi.mocked(f.service.playbackSetVolume).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const first = store.setVolume(170);
  await waitFor(() => expect(f.service.playbackSetVolume).toHaveBeenCalledTimes(1));
  const second = store.setVolume(180);
  const third = store.setVolume(200);
  f.exit();
  expect(f.service.playbackAudioFlushComplete).not.toHaveBeenCalled();
  finish(f.update(170));
  await Promise.all([first, second, third]); await store.flush();
  await waitFor(() => expect(f.service.playbackAudioFlushComplete).toHaveBeenCalledTimes(1));
  expect(vi.mocked(f.service.playbackSetVolume).mock.calls.map(([value]) => value)).toEqual([170, 200]);
  f.emit({ volume: 100, lastNonZeroVolume: 100, revision: 0, saveError: null });
  expect(store.getSnapshot().volume).toBe(200);
  store.dispose();
});

it("displays retryable save errors and reconciles failed commands", async () => {
  const f = fixture();
  const store = new PlaybackAudioStore(f.service);
  await store.ready();
  f.failSave();
  await store.setVolume(175); await store.flush();
  expect(store.getSnapshot()).toMatchObject({ volume: 175, saveError: "Could not save volume" });
  await store.retrySave(); await store.flush();
  expect(store.getSnapshot().saveError).toBeNull();
  vi.mocked(f.service.playbackSetVolume).mockRejectedValueOnce(new Error("Audio device failed"));
  await store.setVolume(190); await store.flush();
  expect(store.getSnapshot()).toMatchObject({ volume: 175, error: "Audio device failed" });
  store.dispose();
});

it("finishes a delayed volume change when the player switches videos", async () => {
  const f = fixture();
  const hook = renderHook(({ media }) => usePlaybackController({ media, service: f.service, autoPlay: false }), { initialProps: { media } });
  await waitFor(() => expect(f.service.playbackOpen).toHaveBeenCalledOnce());
  let finish!: () => void;
  vi.mocked(f.service.playbackSetVolume).mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve(f.update(190));
  }));
  let change!: Promise<void>;
  act(() => { change = hook.result.current.setVolume(190); });
  await waitFor(() => expect(f.service.playbackSetVolume).toHaveBeenCalledOnce());
  hook.rerender({ media: { ...media, id: "two" } });
  expect(hook.result.current.volume).toBe(190);
  await act(async () => { finish(); await change; });
  await waitFor(() => expect(f.service.playbackOpen).toHaveBeenCalledTimes(2));
  expect(hook.result.current.volume).toBe(190);
});

it("renders a 200% slider with normalized fill, boost feedback, and a retry action", () => {
  const retry = vi.fn();
  render(<VolumeControl volume={160} muted={false} open onVolumeChange={vi.fn()} onToggleMute={vi.fn()}
    error="Volume could not be saved" onRetry={retry} />);
  const slider = screen.getByRole("slider", { name: "Volume" });
  expect(slider).toHaveAttribute("max", "200");
  expect(slider).toHaveAttribute("aria-valuetext", "160%, boosted");
  expect(slider.style.getPropertyValue("--player-volume")).toBe("80%");
  expect(screen.getByText("100%")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});
