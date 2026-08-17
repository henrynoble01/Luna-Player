import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HtmlVideoFallback } from "../../src/features/player/HtmlVideoFallback";
import { PlayerQueue } from "../../src/features/player/PlayerQueue";
import { TransportControls } from "../../src/features/player/TransportControls";
import { usePlaybackController } from "../../src/features/player/usePlaybackController";
import { usePlayerKeyboardShortcuts } from "../../src/features/player/usePlayerKeyboardShortcuts";
import type {
  PlaybackEvent,
  PlaybackEventSubscriber,
  PlaybackService,
  PlayerMedia,
} from "../../src/features/player/playerTypes";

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
    playbackOpen: vi.fn().mockResolvedValue({
      mediaId: media.id,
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
    }),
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

  it("shows a resume prompt only for a resumable position", async () => {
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

    expect(result.current.resumePrompt).toEqual({
      positionMs: 12_000,
      durationMs: 60_000,
    });
    expect(result.current.positionMs).toBe(0);
    expect(service.playbackSeek).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.close();
    });
    expect(service.savePlaybackState).toHaveBeenCalledWith(
      expect.objectContaining({ positionMs: 12_000 }),
    );
  });

  it("seeks to the saved position when Resume is chosen", async () => {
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

    await act(async () => {
      await result.current.chooseResume();
    });

    expect(service.playbackSeek).toHaveBeenCalledWith(12_000);
    expect(service.playbackPlay).toHaveBeenCalledTimes(1);
    expect(result.current.resumePrompt).toBeNull();
    expect(result.current.positionMs).toBe(12_000);
    expect(result.current.isPlaying).toBe(true);
  });

  it("treats a near-end saved position as completed and starts at zero", async () => {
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

    expect(result.current.resumePrompt).toBeNull();
    expect(result.current.positionMs).toBe(0);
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
        positionMs: 10_500,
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
