import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { Profiler, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HtmlVideoFallback } from "../../src/features/player/HtmlVideoFallback";
import { PlayerQueue } from "../../src/features/player/PlayerQueue";
import { PlayerView } from "../../src/features/player/PlayerView";
import { TransportControls } from "../../src/features/player/TransportControls";
import { usePlaybackController } from "../../src/features/player/usePlaybackController";
import { usePlayerKeyboardShortcuts } from "../../src/features/player/usePlayerKeyboardShortcuts";
import type {
  PlaybackEvent,
  PlaybackEventSubscriber,
  PlaybackService,
  PlayerMedia,
} from "../../src/features/player/playerTypes";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false }),
}));

const media: PlayerMedia = {
  id: "player-test-media",
  canonicalPath: "C:\\Media\\player-test.mp4",
  fileName: "player-test.mp4",
  extension: "mp4",
  mediaType: "video",
  sizeBytes: 100,
  modifiedAt: "2026-08-01T00:00:00.000Z",
  durationMs: 60_000,
  width: null,
  height: null,
  thumbnailKey: null,
  available: true,
  updatedAt: "2026-08-01T00:00:00.000Z",
};

function createService(
  resumeState: Awaited<ReturnType<PlaybackService["getResumeState"]>> = null,
): PlaybackService {
  return {
    getResumeState: vi.fn().mockResolvedValue(resumeState),
    savePlaybackState: vi.fn().mockResolvedValue(undefined),
    playbackOpen: vi.fn().mockImplementation(async (reference) => ({
      mediaId: reference.id,
      positionMs: 0,
      durationMs: media.durationMs ?? 0,
      volume: 100,
      speed: 1,
      audioTracks: [],
      subtitleTracks: [],
      audioTrack: null,
      subtitleTrack: null,
      status: "loaded",
      error: null,
    })),
    playbackPlay: vi.fn().mockResolvedValue({}),
    playbackPause: vi.fn().mockResolvedValue({}),
    playbackSeek: vi.fn().mockResolvedValue({}),
    playbackSetVolume: vi.fn().mockResolvedValue({}),
    playbackSetSpeed: vi.fn().mockResolvedValue({}),
    playbackSelectAudioTrack: vi.fn().mockResolvedValue({}),
    playbackSelectSubtitleTrack: vi.fn().mockResolvedValue({}),
    playbackGetState: vi.fn().mockResolvedValue({}),
    playbackClose: vi.fn().mockResolvedValue({}),
  };
}

async function flushPlaybackEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("player controller behavior", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates only visible seek steps while the native clock advances", async () => {
    const service = createService();
    const commits = vi.fn();
    let emit!: (event: PlaybackEvent) => void;
    render(
      <Profiler id="player" onRender={commits}>
        <PlayerView media={media} queue={[media]} playbackService={service}
          subscribeToPlaybackEvent={(listener) => { emit = listener; return () => {}; }}
          onClose={vi.fn()} onSelectMedia={vi.fn()} />
      </Profiler>,
    );
    await flushPlaybackEffects();
    const tick = (positionMs: number) => emit({
      type: "timeUpdated", mediaId: media.id, positionMs, durationMs: 60_000,
      sampledAtMs: Date.now(), volume: 100, speed: 1, error: null,
    });
    const advance = (start: number) => {
      commits.mockClear();
      for (let frame = 1; frame <= 60; frame++) {
        act(() => vi.advanceTimersByTime(16));
        if (frame % 3 === 0) act(() => tick(start + frame * 16));
      }
      return commits.mock.calls.length;
    };
    const shown = advance(0);
    act(() => vi.advanceTimersByTime(3_100));
    const hidden = advance(4_060);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThanOrEqual(11);
    expect(hidden).toBe(0);
    act(() => fireEvent.pointerMove(screen.getByLabelText("Video player")));
    act(() => vi.advanceTimersByTime(16));
    expect(screen.getByLabelText("Seek through video")).toHaveValue("5000");
    await act(async () => fireEvent.keyDown(document, { key: "ArrowRight" }));
    expect(service.playbackSeek).toHaveBeenCalledWith(15_020, expect.anything());
  });

  it("does not revisit the playback queue when pausing or seeking", async () => {
    const service = createService();
    const completed = new Set<string>();
    const visited = vi.spyOn(completed, "has");
    const next = { ...media, id: "next", fileName: "next.mp4" };
    render(
      <PlayerView media={media} queue={[media, next]} completedMediaIds={completed}
        playbackService={service} onClose={vi.fn()} onSelectMedia={vi.fn()} />,
    );
    await flushPlaybackEffects();
    expect(visited).toHaveBeenCalledWith(next.id);
    visited.mockClear();
    await act(async () => fireEvent.keyDown(document.body, { key: " " }));
    await act(async () => fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    expect(service.playbackPause).toHaveBeenCalledOnce();
    expect(service.playbackSeek).toHaveBeenCalledOnce();
    expect(visited).not.toHaveBeenCalled();
  });

  it("accounts for IPC delay only on the display and saves the confirmed pause position", async () => {
    const service = createService();
    const clockRef = { current: null as { positionMs: number; timestampMs: number } | null };
    const { result } = renderHook(() => usePlaybackController({ media, service, clockRef }));
    await flushPlaybackEffects();
    act(() => result.current.handlePlaybackEvent({
      type: "timeUpdated", mediaId: media.id, positionMs: 2_500, durationMs: 60_000,
      sampledAtMs: Date.now() - 45, volume: 100, speed: 1, error: null,
    }));
    expect(clockRef.current).toEqual({ positionMs: 2_500, timestampMs: performance.now() - 45 });
    act(() => vi.advanceTimersByTime(3000));
    await flushPlaybackEffects();
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 2_500 }));
    vi.mocked(service.playbackPause).mockResolvedValue({
      ...await service.playbackOpen(media), positionMs: 2_555, status: "paused",
    });
    await act(async () => result.current.pause());
    expect(result.current.positionMs).toBe(2_555);
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({
      positionMs: 2_555, lifecycle: "paused",
    }));
  });

  it("sends a seek immediately while an earlier history write is pending, then saves in order", async () => {
    const service = createService();
    let finish!: () => void;
    vi.mocked(service.savePlaybackState).mockImplementationOnce(() =>
      new Promise<void>((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    act(() => vi.advanceTimersByTime(3000));
    await flushPlaybackEffects();
    await act(async () => result.current.seek(18_000));
    expect(service.playbackSeek).toHaveBeenCalledWith(18_000);
    expect(service.savePlaybackState).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 18_000 }));
  });

  it("toggles playback when the fallback video is clicked", () => {
    const onTogglePlayback = vi.fn();

    const { container } = render(
      <HtmlVideoFallback
        source="http://luna-media.localhost/test"
        mediaId={media.id}
        isPlaying={false}
        positionMs={0}
        volume={100}
        speed={1}
        onTogglePlayback={onTogglePlayback}
      />,
    );

    fireEvent.click(container.querySelector("video")!);

    expect(onTogglePlayback).toHaveBeenCalledTimes(1);
  });

  it("applies an explicit resume seek before starting the fallback video", () => {
    const operations: string[] = [];
    const { container, rerender } = render(
      <HtmlVideoFallback
        source="http://luna-media.localhost/test"
        mediaId={media.id}
        isPlaying={false}
        positionMs={0}
        seekRevision={0}
        volume={100}
        speed={1}
      />,
    );
    const video = container.querySelector("video")!;
    let currentTimeSeconds = 0;
    Object.defineProperty(video, "readyState", {
      configurable: true,
      value: 1,
    });
    Object.defineProperty(video, "duration", {
      configurable: true,
      value: 60,
    });
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => currentTimeSeconds,
      set: (value: number) => {
        currentTimeSeconds = value;
        operations.push(`seek:${value}`);
      },
    });
    vi.spyOn(video, "play").mockImplementation(async () => {
      operations.push("play");
    });

    rerender(
      <HtmlVideoFallback
        source="http://luna-media.localhost/test"
        mediaId={media.id}
        isPlaying
        positionMs={12_000}
        seekRevision={1}
        volume={100}
        speed={1}
      />,
    );

    expect(operations).toEqual(["seek:12", "play"]);
  });

  it("dims completed queue items without adding a completion label", () => {
    const completedMedia = {
      ...media,
      id: "completed-queue-media",
      canonicalPath: "C:\\Media\\completed-queue-media.mp4",
      fileName: "completed-queue-media.mp4",
    };
    const { container } = render(
      <PlayerQueue
        queue={[media, completedMedia]}
        currentMediaId={media.id}
        completedMediaIds={new Set([completedMedia.id])}
        onSelectMedia={vi.fn()}
      />,
    );

    const rows = container.querySelectorAll(".lp-player-queue-list > li");
    expect(rows[1]).toHaveClass("is-completed");
    expect(rows[1]?.textContent).not.toMatch(/watched|finished|played/i);
  });

  it("restores saved progress even when autoplay is disabled", async () => {
    const service = createService({
      mediaId: media.id,
      positionMs: 12_000,
      durationMs: 60_000,
      completed: false,
      lastPlayedAt: null,
      playCount: 1,
      lastAudioTrack: null,
      lastSubtitleTrack: null,
    });

    const { result } = renderHook(() =>
      usePlaybackController({ media, service, autoPlay: false })
    );
    await flushPlaybackEffects();

    expect(result.current.resumeNotice).toEqual({
      positionMs: 12_000,
      durationMs: 60_000,
    });
    expect(result.current.positionMs).toBe(12_000);
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(service.playbackSeek).not.toHaveBeenCalled();
    expect(service.playbackPlay).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.close();
    });
    expect(service.savePlaybackState).toHaveBeenCalledWith(
      expect.objectContaining({ positionMs: 12_000 }),
    );
  });

  it("opens at saved progress before autoplay and dismisses the banner without changing playback", async () => {
    const service = createService({
      mediaId: media.id,
      positionMs: 12_000,
      durationMs: 60_000,
      completed: false,
      lastPlayedAt: null,
      playCount: 1,
      lastAudioTrack: null,
      lastSubtitleTrack: null,
    });

    const { result } = renderHook(() =>
      usePlaybackController({ media, service })
    );
    await flushPlaybackEffects();

    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(service.playbackPlay).toHaveBeenCalledTimes(1);
    expect(vi.mocked(service.playbackOpen).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(service.playbackPlay).mock.invocationCallOrder[0]);
    expect(result.current.resumeNotice?.positionMs).toBe(12_000);
    expect(result.current.positionMs).toBe(12_000);
    expect(result.current.isPlaying).toBe(true);
    act(() => result.current.dismissResumeNotice());
    expect(result.current.resumeNotice).toBeNull();
    expect(service.playbackSeek).not.toHaveBeenCalled();
    expect(service.playbackPlay).toHaveBeenCalledTimes(1);
    expect(service.playbackPause).not.toHaveBeenCalled();
  });

  it("preserves saved progress when Strict Mode restarts the loading effect", async () => {
    let savedState = {
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    };
    const service = createService();
    vi.mocked(service.getResumeState).mockImplementation(async () => savedState);
    vi.mocked(service.savePlaybackState).mockImplementation(async (input) => {
      savedState = { ...savedState, positionMs: input.positionMs };
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }), {
      wrapper: StrictMode,
    });
    await flushPlaybackEffects();

    expect(savedState.positionMs).toBe(12_000);
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(result.current.resumeNotice?.positionMs).toBe(12_000);
    expect(result.current.isPlaying).toBe(true);
  });

  it("prepares the decoder while history loads, then opens at saved progress before playing", async () => {
    const service = createService();
    service.playbackPrepare = vi.fn().mockResolvedValue(undefined);
    vi.mocked(service.playbackOpen).mockResolvedValue({
      mediaId: media.id, positionMs: 0, durationMs: 0, volume: 100, speed: 1,
      audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null,
      status: "loading", error: null,
    });
    let finishHistory!: (value: Awaited<ReturnType<PlaybackService["getResumeState"]>>) => void;
    vi.mocked(service.getResumeState).mockReturnValue(new Promise((resolve) => { finishHistory = resolve; }));
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    expect(service.playbackPrepare).toHaveBeenCalledTimes(1);
    expect(service.playbackOpen).not.toHaveBeenCalled();
    expect(service.playbackPlay).not.toHaveBeenCalled();
    expect(result.current.status).toBe("loading");
    act(() => result.current.handlePlaybackEvent({
      type: "loaded", mediaId: media.id, positionMs: 0, durationMs: 60_000,
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], error: null,
      mediaSource: "http://luna-media.localhost/test",
    }));
    await act(async () => finishHistory({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    }));
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(service.playbackSeek).not.toHaveBeenCalled();
    expect(vi.mocked(service.playbackOpen).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(service.playbackPlay).mock.invocationCallOrder[0]);
    expect(result.current.positionMs).toBe(12_000);
    expect(result.current.mediaSource).toBe("http://luna-media.localhost/test");
  });

  it("does not save a decoder's initial zero when leaving during resume", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    let finishOpen!: () => void;
    vi.mocked(service.playbackOpen).mockImplementation(() => new Promise((resolve) => {
      finishOpen = () => resolve({} as Awaited<ReturnType<PlaybackService["playbackOpen"]>>);
    }));
    const { result, unmount } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    act(() => result.current.handlePlaybackEvent({
      type: "loaded", mediaId: media.id, positionMs: 0, durationMs: 60_000,
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], error: null,
    }));
    expect(result.current.status).toBe("loading");
    expect(result.current.positionMs).toBe(12_000);
    unmount();
    await act(async () => finishOpen());
    expect(service.savePlaybackState).not.toHaveBeenCalled();
    expect(service.playbackPlay).not.toHaveBeenCalled();
  });

  it.each(["loaded", "playing", "paused"] as const)("ignores a delayed %s event's zero after resuming", async (type) => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    act(() => result.current.handlePlaybackEvent({
      type, mediaId: media.id, positionMs: 0, durationMs: 60_000,
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], error: null,
    }));
    expect(result.current.positionMs).toBe(12_000);
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.status).toBe("playing");
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 12_000 }));
  });

  it("resumes a near-end saved position while retaining completed status", async () => {
    const service = createService({
      mediaId: media.id,
      positionMs: 59_000,
      durationMs: 60_000,
      completed: false,
      lastPlayedAt: null,
      playCount: 1,
      lastAudioTrack: null,
      lastSubtitleTrack: null,
    });

    const { result } = renderHook(() =>
      usePlaybackController({ media, service, autoPlay: false })
    );
    await flushPlaybackEffects();

    expect(result.current.resumeNotice?.positionMs).toBe(59_000);
    expect(result.current.positionMs).toBe(59_000);
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 59_000);
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionMs: 59_000, completed: true }),
    );
  });

  it.each([
    { positionMs: 59_959, savedDurationMs: 60_000, completed: true },
    { positionMs: 60_000, savedDurationMs: 60_000, completed: true },
    { positionMs: 65_000, savedDurationMs: 90_000, completed: false },
  ])("starts from zero for an end-of-file resume position of $positionMs", async ({ positionMs, savedDurationMs, completed }) => {
    const service = createService({
      mediaId: media.id, positionMs, durationMs: savedDurationMs, completed,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await flushPlaybackEffects();

    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 0);
    expect(result.current.resumeNotice).toBeNull();
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 0, completed }));
  });

  it("reopens a failed resume from the beginning when requested", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    vi.mocked(service.playbackPlay).mockRejectedValueOnce({
      code: "playback", message: "The playback engine did not respond in time.",
    });
    let emitEvent!: (event: PlaybackEvent) => void;
    const subscribe: PlaybackEventSubscriber = (listener) => {
      emitEvent = listener;
      return vi.fn();
    };
    render(<PlayerView
      media={media} queue={[media]} playbackService={service} subscribeToPlaybackEvent={subscribe}
      onClose={vi.fn()} onSelectMedia={vi.fn()}
    />);
    await flushPlaybackEffects();

    act(() => emitEvent({ type: "playing", mediaId: media.id, positionMs: 12_000,
      durationMs: 60_000, volume: 100, speed: 1, error: null }));
    expect(screen.getByRole("alert")).toHaveTextContent("The playback engine did not respond in time.");
    expect(service.savePlaybackState).not.toHaveBeenCalled();
    expect(service.playbackOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Start from beginning" }));
    await flushPlaybackEffects();

    expect(service.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: media.id }), 0);
    expect(vi.mocked(service.playbackClose).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(service.playbackOpen).mock.invocationCallOrder[1]);
    expect(service.playbackPlay).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: `${media.fileName} playback surface` })).toHaveAttribute("data-playback-status", "playing");
  });

  it.each([true, false])("resumes finished videos without clearing their marker (autoplay=%s)", async (autoPlay) => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: true,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(result.current.resumeNotice?.positionMs).toBe(12_000);
    expect(result.current.positionMs).toBe(12_000);
    expect(result.current.isPlaying).toBe(autoPlay);
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionMs: 12_000, completed: true }),
    );
  });

  it.each(["seek", "startOver"] as const)("keeps a finished video marked when %s restarts it", async (action) => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: true,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    await act(async () => {
      if (action === "seek") await result.current.seek(0);
      else await result.current.startOver();
      await result.current.pause();
      await result.current.play();
    });
    act(() => result.current.handlePlaybackEvent({
      type: "playing", mediaId: media.id, positionMs: 0, durationMs: 60_000,
      volume: 100, speed: 1, error: null,
    }));
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionMs: 0, completed: true }),
    );
  });

  it("reopens a finished video at its latest rewatch position", async () => {
    let saved = {
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: true,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    };
    const service = createService();
    vi.mocked(service.getResumeState).mockImplementation(async () => saved);
    vi.mocked(service.savePlaybackState).mockImplementation(async (input) => {
      saved = { ...saved, positionMs: input.positionMs, completed: input.completed };
    });
    const first = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    await act(async () => { await first.result.current.seek(25_000); await first.result.current.close(); });
    first.unmount();
    const second = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: media.id }), 25_000);
    expect(second.result.current.positionMs).toBe(25_000);
    expect(saved.completed).toBe(true);
  });

  it("preserves the old video's completed flag during a switch without applying it to the next video", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 500, durationMs: 60_000, completed: true,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const next = { ...media, id: "unwatched-video" };
    const { result, rerender } = renderHook(({ selected }) => usePlaybackController({ media: selected, service }), {
      initialProps: { selected: media },
    });
    await flushPlaybackEffects();
    vi.mocked(service.getResumeState).mockResolvedValue(null);
    rerender({ selected: next });
    await flushPlaybackEffects();
    expect(service.savePlaybackState).toHaveBeenCalledWith(expect.objectContaining({
      media: expect.objectContaining({ id: media.id }), positionMs: 500, completed: true,
    }));
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(expect.objectContaining({
      media: expect.objectContaining({ id: next.id }), completed: false,
    }));
  });

  it("retains saved progress when duration is not available until the file opens", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 0, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const unknownDurationMedia = { ...media, durationMs: null };
    const { result } = renderHook(() => usePlaybackController({
      media: unknownDurationMedia, service,
    }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 12_000);
    expect(result.current.positionMs).toBe(12_000);
  });

  it("does not persist a paused resume until the native open has completed", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    let finishPause!: () => void;
    vi.mocked(service.playbackPause).mockImplementation(() => new Promise((resolve) => {
      finishPause = () => resolve({} as Awaited<ReturnType<PlaybackService["playbackPause"]>>);
    }));
    const { result, unmount } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await flushPlaybackEffects();
    expect(result.current.status).toBe("loading");
    expect(result.current.positionMs).toBe(12_000);
    unmount();
    await act(async () => finishPause());
    expect(service.savePlaybackState).not.toHaveBeenCalled();
    expect(service.playbackClose).toHaveBeenCalledTimes(1);
  });

  it("closes a prepared player if selection changes before history finishes", async () => {
    const service = createService();
    service.playbackPrepare = vi.fn().mockResolvedValue(undefined);
    let finishHistory!: (value: null) => void;
    vi.mocked(service.getResumeState).mockImplementationOnce(() => new Promise((resolve) => { finishHistory = resolve; }));
    const second = { ...media, id: "next-media", canonicalPath: "C:\\Media\\next.mp4" };
    const { rerender } = renderHook(({ selected }) => usePlaybackController({ media: selected, service }), {
      initialProps: { selected: media },
    });
    await flushPlaybackEffects();
    rerender({ selected: second });
    await act(async () => finishHistory(null));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledTimes(1);
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: second.id }), 0);
    expect(vi.mocked(service.playbackClose).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(service.playbackOpen).mock.invocationCallOrder[0]);
    expect(service.savePlaybackState).not.toHaveBeenCalled();
  });

  it("saves advancing playback while the restart banner remains visible", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    act(() => result.current.handlePlaybackEvent({
      type: "timeUpdated", mediaId: media.id, positionMs: 13_000, durationMs: 60_000,
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], error: null,
    }));
    act(() => result.current.handlePlaybackEvent({
      type: "timeUpdated", mediaId: media.id, positionMs: 20_000, durationMs: 60_000,
      volume: 100, speed: 1, audioTracks: [], subtitleTracks: [], error: null,
    }));
    expect(result.current.resumeNotice?.positionMs).toBe(12_000);
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionMs: 20_000 }),
    );
  });

  it("starts over at zero when requested and does not restore the old resume point on save", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    await act(async () => { await result.current.startOver(); });
    expect(service.playbackSeek).toHaveBeenLastCalledWith(0);
    expect(result.current.resumeNotice).toBeNull();
    expect(result.current.positionMs).toBe(0);
    expect(result.current.isPlaying).toBe(true);
    await act(async () => { await result.current.close(); });
    expect(service.savePlaybackState).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionMs: 0, completed: false }),
    );
  });

  it("ignores resume data belonging to another video", async () => {
    const service = createService({
      mediaId: "previous-video", positionMs: 25_000, durationMs: 90_000, completed: true,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: 2, lastSubtitleTrack: 3,
    });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), 0);
    expect(result.current.resumeNotice).toBeNull();
    expect(result.current.lastAudioTrack).toBeNull();
  });

  it.each([[60_000, true], [60_000, false], [0, true], [0, false]] as const)("starts playing from zero after a seek-time pause event (duration=%s, autoplay=%s)", async (durationMs, autoPlay) => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    const selected = { ...media, durationMs };
    vi.mocked(service.playbackOpen).mockResolvedValue({
      mediaId: media.id, positionMs: 12_000, durationMs, status: "paused", volume: 100, speed: 1,
      audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null, error: null,
    });
    const { result } = renderHook(() => usePlaybackController({ media: selected, service, autoPlay }));
    await flushPlaybackEffects();
    expect(result.current.resumeNotice).not.toBeNull();
    vi.mocked(service.playbackSeek).mockImplementationOnce(async () => {
      result.current.handlePlaybackEvent({ type: "paused", mediaId: media.id, positionMs: 0,
        durationMs, volume: 100, speed: 1, error: null });
      return { mediaId: media.id, positionMs: 0, durationMs, status: "paused", volume: 100, speed: 1,
        audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null, error: null };
    });
    await act(async () => { await result.current.startOver(); });
    expect(service.playbackSeek).toHaveBeenLastCalledWith(0);
    expect(service.playbackPlay).toHaveBeenCalledTimes(autoPlay ? 2 : 1);
    expect(result.current.status).toBe("playing");
    expect(result.current.isPlaying).toBe(true);
    expect(result.current.positionMs).toBe(0);
    expect(result.current.resumeNotice).toBeNull();
  });

  it("rejects an open acknowledgement for a different video before playing or saving", async () => {
    const service = createService();
    const response = await service.playbackOpen(media);
    vi.mocked(service.playbackOpen).mockResolvedValue({ ...response, mediaId: "previous-video" });
    const { result } = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    expect(result.current.status).toBe("error");
    expect(service.playbackPlay).not.toHaveBeenCalled();
    expect(service.savePlaybackState).not.toHaveBeenCalled();
  });

  it("waits for a previous controller's close before opening on a new mount", async () => {
    const service = createService();
    let finishClose!: () => void;
    vi.mocked(service.playbackClose).mockImplementationOnce(() => new Promise((resolve) => {
      finishClose = () => resolve({} as Awaited<ReturnType<PlaybackService["playbackClose"]>>);
    }));
    const previous = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    previous.unmount();
    const next = { ...media, id: "next-video", canonicalPath: "C:\\Media\\next.mp4" };
    renderHook(() => usePlaybackController({ media: next, service }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledTimes(1);
    await act(async () => finishClose());
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: next.id }), 0);
  });

  it("ignores queued events from an earlier session when the same file is reopened", async () => {
    const service = createService();
    const listeners: Array<(event: PlaybackEvent) => void> = [];
    const subscribe: PlaybackEventSubscriber = (listener) => {
      listeners.push(listener); return () => undefined;
    };
    const { result, rerender } = renderHook(({ selected }) => usePlaybackController({
      media: selected, service, subscribeToPlaybackEvent: subscribe,
    }), { initialProps: { selected: media } });
    await flushPlaybackEffects();
    rerender({ selected: { ...media, id: "intermediate" } });
    await flushPlaybackEffects();
    rerender({ selected: media });
    await flushPlaybackEffects();
    act(() => listeners[0]({ type: "ended", mediaId: media.id, positionMs: 60_000,
      durationMs: 60_000, volume: 100, speed: 1, error: null }));
    expect(result.current.status).toBe("playing");
    expect(result.current.positionMs).toBe(0);
  });

  it("finishes an in-flight Start over before replacing the decoder and never plays from the disposed controller", async () => {
    const service = createService({
      mediaId: media.id, positionMs: 12_000, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    });
    let finishSeek!: () => void;
    vi.mocked(service.playbackSeek).mockImplementationOnce(() => new Promise((resolve) => {
      finishSeek = () => resolve({} as Awaited<ReturnType<PlaybackService["playbackSeek"]>>);
    }));
    const previous = renderHook(() => usePlaybackController({ media, service }));
    await flushPlaybackEffects();
    let restart!: Promise<void>;
    act(() => { restart = previous.result.current.startOver(); });
    previous.unmount();
    const next = { ...media, id: "next-after-restart", canonicalPath: "C:\\Media\\next.mp4" };
    renderHook(() => usePlaybackController({ media: next, service }));
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenCalledTimes(1);
    await act(async () => { finishSeek(); await restart; });
    await flushPlaybackEffects();
    expect(service.playbackOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: next.id }), 0);
    expect(service.playbackPlay).toHaveBeenCalledTimes(2);
    await act(async () => previous.result.current.play());
    expect(service.playbackPlay).toHaveBeenCalledTimes(2);
  });

  it("updates from an async playback stream and debounces position saves", async () => {
    const service = createService();
    let emitPlaybackEvent: ((event: PlaybackEvent) => void) | undefined;
    const subscribeToPlaybackEvent: PlaybackEventSubscriber = (listener) => {
      emitPlaybackEvent = listener;
      return Promise.resolve(() => {
        emitPlaybackEvent = undefined;
      });
    };

    const { result } = renderHook(() =>
      usePlaybackController({
        media,
        service,
        autoPlay: false,
        saveDebounceMs: 2_000,
        subscribeToPlaybackEvent,
      })
    );
    await flushPlaybackEffects();

    act(() => {
      emitPlaybackEvent?.({
        type: "playing",
        mediaId: media.id,
        positionMs: 0,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
      emitPlaybackEvent?.({
        type: "timeUpdated",
        mediaId: media.id,
        positionMs: 15_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
    });

    expect(result.current.positionMs).toBe(15_000);
    expect(service.savePlaybackState).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    await flushPlaybackEffects();

    expect(service.savePlaybackState).toHaveBeenCalledTimes(1);
    expect(service.savePlaybackState).toHaveBeenCalledWith(
      expect.objectContaining({ positionMs: 15_000, completed: false }),
    );
  });

  it("applies only the newest seek response", async () => {
    const service = createService();
    let resolveFirstSeek: ((snapshot: Awaited<ReturnType<PlaybackService["playbackSeek"]>>) => void) | undefined;
    const firstSeek = new Promise<Awaited<ReturnType<PlaybackService["playbackSeek"]>>>((resolve) => {
      resolveFirstSeek = resolve;
    });
    service.playbackSeek = vi.fn()
      .mockReturnValueOnce(firstSeek)
      .mockResolvedValueOnce({
        mediaId: media.id,
        positionMs: 40_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        audioTrack: null,
        subtitleTrack: null,
        status: "paused",
        error: null,
      });

    const { result } = renderHook(() =>
      usePlaybackController({ media, service, autoPlay: false })
    );
    await flushPlaybackEffects();

    let firstPromise: Promise<void> | undefined;
    await act(async () => {
      firstPromise = result.current.seek(10_000);
      await result.current.seek(40_000);
    });

    expect(result.current.positionMs).toBe(40_000);

    await act(async () => {
      resolveFirstSeek?.({
        mediaId: media.id,
        positionMs: 10_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        audioTrack: null,
        subtitleTrack: null,
        status: "paused",
        error: null,
      });
      await firstPromise!;
    });

    expect(result.current.positionMs).toBe(40_000);
  });

  it("does not let a stale time update undo a recent seek", async () => {
    const service = createService();
    let emitPlaybackEvent: ((event: PlaybackEvent) => void) | undefined;
    const subscribeToPlaybackEvent: PlaybackEventSubscriber = (listener) => {
      emitPlaybackEvent = listener;
      return Promise.resolve(() => undefined);
    };
    const { result } = renderHook(() =>
      usePlaybackController({
        media,
        service,
        autoPlay: false,
        subscribeToPlaybackEvent,
      })
    );
    await flushPlaybackEffects();

    await act(async () => {
      await result.current.seek(40_000);
    });

    act(() => {
      emitPlaybackEvent?.({
        type: "timeUpdated",
        mediaId: media.id,
        positionMs: 1_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
    });

    expect(result.current.positionMs).toBe(40_000);
  });

  it("maps loading, paused, buffering, ended, and error events", async () => {
    const service = createService();
    let emitPlaybackEvent: ((event: PlaybackEvent) => void) | undefined;
    const subscribeToPlaybackEvent: PlaybackEventSubscriber = (listener) => {
      emitPlaybackEvent = listener;
      return Promise.resolve(() => undefined);
    };
    const { result } = renderHook(() =>
      usePlaybackController({
        media,
        service,
        autoPlay: false,
        subscribeToPlaybackEvent,
      })
    );
    await flushPlaybackEffects();

    const event = (type: PlaybackEvent["type"]): PlaybackEvent => ({
      type,
      mediaId: media.id,
      positionMs: 30_000,
      durationMs: 60_000,
      volume: 80,
      speed: 1.25,
      audioTracks: [],
      subtitleTracks: [],
      error: type === "error"
        ? { code: "unsupported_media", message: "Unsupported test media." }
        : null,
    });

    act(() => emitPlaybackEvent?.(event("loaded")));
    expect(result.current.status).toBe("paused");
    act(() => emitPlaybackEvent?.(event("buffering")));
    expect(result.current.status).toBe("buffering");
    act(() => emitPlaybackEvent?.(event("paused")));
    expect(result.current.status).toBe("paused");
    act(() => emitPlaybackEvent?.(event("ended")));
    expect(result.current.status).toBe("ended");
    act(() => emitPlaybackEvent?.(event("error")));
    expect(result.current.status).toBe("error");
    expect(result.current.error?.code).toBe("unsupported_media");
  });

  it("recovers from a stale buffering event once playback time advances", async () => {
    const service = createService();
    let emitPlaybackEvent: ((event: PlaybackEvent) => void) | undefined;
    const subscribeToPlaybackEvent: PlaybackEventSubscriber = (listener) => {
      emitPlaybackEvent = listener;
      return Promise.resolve(() => undefined);
    };
    const { result } = renderHook(() =>
      usePlaybackController({
        media,
        service,
        autoPlay: false,
        subscribeToPlaybackEvent,
      })
    );
    await flushPlaybackEffects();

    act(() => {
      emitPlaybackEvent?.({
        type: "playing",
        mediaId: media.id,
        positionMs: 10_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
      emitPlaybackEvent?.({
        type: "buffering",
        mediaId: media.id,
        positionMs: 10_000,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
    });

    expect(result.current.status).toBe("buffering");

    act(() => {
      emitPlaybackEvent?.({
        type: "timeUpdated",
        mediaId: media.id,
        positionMs: 10_032,
        durationMs: 60_000,
        volume: 100,
        speed: 1,
        audioTracks: [],
        subtitleTracks: [],
        error: null,
      });
    });

    expect(result.current.status).toBe("playing");
  });
});

describe("player keyboard and queue boundaries", () => {
  it("does not hijack text fields but handles shortcuts on the player surface", () => {
    const onTogglePlayback = vi.fn();
    const onToggleMute = vi.fn();

    renderHook(() =>
      usePlayerKeyboardShortcuts({
        onTogglePlayback,
        onSeekBackward: vi.fn(),
        onSeekForward: vi.fn(),
        onVolumeUp: vi.fn(),
        onVolumeDown: vi.fn(),
        onToggleMute,
        onToggleFullscreen: vi.fn(),
        onPrevious: vi.fn(),
        onNext: vi.fn(),
        onEscape: vi.fn(),
      })
    );

    const input = document.createElement("input");
    document.body.append(input);
    fireEvent.keyDown(input, { key: " " });
    fireEvent.keyDown(input, { key: "m" });
    expect(onTogglePlayback).not.toHaveBeenCalled();
    expect(onToggleMute).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: " " });
    fireEvent.keyDown(document.body, { key: "m" });
    expect(onTogglePlayback).toHaveBeenCalledTimes(1);
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it("disables transport buttons at both queue boundaries", () => {
    const { getByRole } = render(
      <TransportControls
        isPlaying={false}
        hasPrevious={false}
        hasNext={false}
        onPrevious={vi.fn()}
        onSkipBackward={vi.fn()}
        onTogglePlayback={vi.fn()}
        onSkipForward={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(getByRole("button", { name: "Play previous video" })).toBeDisabled();
    expect(getByRole("button", { name: "Play next video" })).toBeDisabled();
  });
});
