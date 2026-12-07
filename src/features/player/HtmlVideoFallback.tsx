import { useCallback, useEffect, useRef } from "react";
import { acquireFallbackAudio } from "./fallbackAudio";
import { clampVolume } from "./playerFormatters";

import type { PlaybackCommandError, PlaybackEvent } from "./playerTypes";

/**
 * WebView2 compatibility playback. Rust supplies an app-owned capability URI;
 * this component never constructs a file URL from the media path.
 *
 * The HTML media element is the clock in this mode. The Rust compatibility
 * backend only mirrors commands and lifecycle state; letting both sides tick
 * the position creates a feedback loop that makes seeking unstable.
 */
export interface HtmlVideoFallbackProps {
  source: string;
  mediaId: string;
  isPlaying: boolean;
  positionMs: number;
  /** Changes only when the controller has issued an explicit seek. */
  seekRevision?: number;
  volume: number;
  speed: number;
  onTogglePlayback?: () => void;
  onFullscreenVideoClick?: () => void;
  isFullscreen?: boolean;
  onPlaybackEvent?: (event: PlaybackEvent) => void;
}

const HAVE_METADATA = 1;
const SEEK_TOLERANCE_SECONDS = 0.35;
const BUFFERING_CONFIRMATION_DELAY_MS = 200;
const BUFFERING_PROGRESS_TOLERANCE_SECONDS = 0.05;

function createFallbackError(error: unknown): PlaybackCommandError {
  return {
    code: "browser_playback",
    message: error instanceof Error
      ? error.message
      : "The browser fallback could not start this media.",
  };
}

function safePositionMs(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export function HtmlVideoFallback({
  source,
  mediaId,
  isPlaying,
  positionMs,
  seekRevision = 0,
  volume,
  speed,
  onTogglePlayback,
  onFullscreenVideoClick,
  isFullscreen = false,
  onPlaybackEvent,
}: HtmlVideoFallbackProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<ReturnType<typeof acquireFallbackAudio> | null>(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const pendingPositionMsRef = useRef<number | null>(null);
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyPendingPosition = useCallback((video: HTMLVideoElement) => {
    const pendingPositionMs = pendingPositionMsRef.current;
    if (pendingPositionMs === null || video.readyState < HAVE_METADATA) {
      return;
    }

    const requestedSeconds = pendingPositionMs / 1000;
    const durationSeconds = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : null;
    const boundedSeconds = durationSeconds === null
      ? requestedSeconds
      : Math.min(requestedSeconds, durationSeconds);
    const currentSeconds = Number.isFinite(video.currentTime)
      ? video.currentTime
      : 0;

    if (Math.abs(currentSeconds - boundedSeconds) <= SEEK_TOLERANCE_SECONDS) {
      pendingPositionMsRef.current = null;
      return;
    }

    try {
      // Set currentTime once per explicit seek. Normal time updates never flow
      // back into this effect, so the browser is free to buffer and decode.
      video.currentTime = boundedSeconds;
      pendingPositionMsRef.current = null;
    } catch {
      // Metadata or a new source may still be loading. The loadedmetadata and
      // canplay handlers retry the pending target.
    }
  }, []);

  const emit = useCallback(
    (type: PlaybackEvent["type"], video: HTMLVideoElement) => {
      onPlaybackEvent?.({
        type,
        mediaId,
        mediaSource: source,
        positionMs: Number.isFinite(video.currentTime)
          ? Math.round(video.currentTime * 1000)
          : 0,
        durationMs: Number.isFinite(video.duration)
          ? Math.round(video.duration * 1000)
          : 0,
        volume: clampVolume(volumeRef.current),
        speed: video.playbackRate,
        error: null,
      });
    },
    [mediaId, onPlaybackEvent, source],
  );

  const clearBufferingTimer = useCallback(() => {
    if (bufferingTimerRef.current !== null) {
      clearTimeout(bufferingTimerRef.current);
      bufferingTimerRef.current = null;
    }
  }, []);

  const scheduleBuffering = useCallback((video: HTMLVideoElement) => {
    clearBufferingTimer();
    if (video.paused) {
      return;
    }

    const positionAtStall = Number.isFinite(video.currentTime)
      ? video.currentTime
      : 0;
    bufferingTimerRef.current = setTimeout(() => {
      bufferingTimerRef.current = null;
      const currentPosition = Number.isFinite(video.currentTime)
        ? video.currentTime
        : positionAtStall;
      if (
        !video.paused &&
        Math.abs(currentPosition - positionAtStall) <=
          BUFFERING_PROGRESS_TOLERANCE_SECONDS
      ) {
        emit("buffering", video);
      }
    }, BUFFERING_CONFIRMATION_DELAY_MS);
  }, [clearBufferingTimer, emit]);

  useEffect(() => clearBufferingTimer, [clearBufferingTimer]);

  const audioErrorRef = useRef<(error: unknown) => void>(() => undefined);
  audioErrorRef.current = (error) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    onPlaybackEvent?.({ type: "error", mediaId, mediaSource: source,
      positionMs: safePositionMs(video.currentTime * 1000),
      durationMs: safePositionMs(video.duration * 1000),
      volume: clampVolume(volumeRef.current), speed: video.playbackRate,
      error: createFallbackError(error) });
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let audio: ReturnType<typeof acquireFallbackAudio> | undefined;
    try {
      audio = acquireFallbackAudio(video);
      audioRef.current = audio;
      audio.setVolume(volumeRef.current);
    } catch (error) {
      video.muted = true;
      audioErrorRef.current(error);
    }
    return () => { audio?.release(); audioRef.current = null; };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    try { audioRef.current?.setVolume(volume); }
    catch (error) { audioErrorRef.current(error); }
    video.playbackRate = speed;
  }, [speed, volume]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    clearBufferingTimer();
    pendingPositionMsRef.current = safePositionMs(positionMs);
    applyPendingPosition(video);
    // positionMs is intentionally read only when the source changes. Normal
    // playback updates must not write currentTime back into the media element.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyPendingPosition, clearBufferingTimer, mediaId, source]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    pendingPositionMsRef.current = safePositionMs(positionMs);
    applyPendingPosition(video);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyPendingPosition, seekRevision]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    // Apply an explicit seek effect before starting playback. Without this
    // ordering, automatic resume can start the element at 0 and let its first
    // `playing` event race the currentTime update.
    if (isPlaying && video.paused) {
      let cancelled = false;
      const play = () => {
        if (cancelled) return Promise.resolve();
        return video.play();
      };
      const resumeAudio = audioRef.current?.resume();
      void (resumeAudio ? resumeAudio.then(play) : play()).catch((error: unknown) => {
        if (cancelled) return;
        onPlaybackEvent?.({
          type: "error",
          mediaId,
          mediaSource: source,
          positionMs: Number.isFinite(video.currentTime)
            ? Math.round(video.currentTime * 1000)
            : 0,
          durationMs: Number.isFinite(video.duration)
            ? Math.round(video.duration * 1000)
            : 0,
          volume: clampVolume(volumeRef.current),
          speed: video.playbackRate,
          error: createFallbackError(error),
        });
      });
      return () => { cancelled = true; };
    } else if (!isPlaying && !video.paused) {
      video.pause();
    }
  }, [isPlaying, mediaId, onPlaybackEvent, source]);

  return (
    <video
      ref={videoRef}
      className="lp-player-fallback-video"
      crossOrigin="anonymous"
      src={source}
      preload="auto"
      playsInline
      muted={volume === 0}
      data-player-video
      onClick={(event) => {
        if (!isFullscreen) onTogglePlayback?.();
        else if (event.detail === 1) onFullscreenVideoClick?.();
      }}
      onDoubleClick={isFullscreen ? onTogglePlayback : undefined}
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;
        applyPendingPosition(video);
        emit("loaded", video);
      }}
      onCanPlay={(event) => {
        const video = event.currentTarget;
        clearBufferingTimer();
        applyPendingPosition(video);
        if (!video.paused) {
          emit("playing", video);
        }
      }}
      onPlaying={(event) => {
        clearBufferingTimer();
        emit("playing", event.currentTarget);
      }}
      onPause={(event) => {
        clearBufferingTimer();
        emit("paused", event.currentTarget);
      }}
      onTimeUpdate={(event) => {
        clearBufferingTimer();
        emit("timeUpdated", event.currentTarget);
      }}
      onWaiting={(event) => scheduleBuffering(event.currentTarget)}
      onStalled={(event) => scheduleBuffering(event.currentTarget)}
      onSeeked={(event) => {
        clearBufferingTimer();
        applyPendingPosition(event.currentTarget);
        if (!event.currentTarget.paused) {
          emit("playing", event.currentTarget);
        }
      }}
      onEnded={(event) => {
        clearBufferingTimer();
        emit("ended", event.currentTarget);
      }}
      onError={(event) => {
        const video = event.currentTarget;
        clearBufferingTimer();
        onPlaybackEvent?.({
          type: "error",
          mediaId,
          mediaSource: source,
          positionMs: Number.isFinite(video.currentTime)
            ? Math.round(video.currentTime * 1000)
            : 0,
          durationMs: Number.isFinite(video.duration)
            ? Math.round(video.duration * 1000)
            : 0,
          volume: clampVolume(volumeRef.current),
          speed: video.playbackRate,
          error: {
            code: "browser_playback",
            message: "The browser fallback could not read this media.",
          },
        });
      }}
    />
  );
}
