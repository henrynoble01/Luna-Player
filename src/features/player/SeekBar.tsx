import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";

import {
  clampPosition,
  formatDuration,
} from "./playerFormatters";

export interface SeekBarProps {
  positionMs: number;
  durationMs: number;
  isPlaying?: boolean;
  playbackRate?: number;
  disabled?: boolean;
  onSeek: (positionMs: number) => void;
  renderControls?: (timestamp: ReactNode) => ReactNode;
}

const MAX_CLOCK_CORRECTION_MS = 2_500;
const CLOCK_NUDGE_FACTOR = 0.2;
const SEEK_STEP_MS = 100;

function nowMs(): number {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

export function SeekBar({
  positionMs,
  durationMs,
  isPlaying = false,
  playbackRate = 1,
  disabled = false,
  onSeek,
  renderControls,
}: SeekBarProps) {
  const safePosition = clampPosition(positionMs, durationMs);
  const safePlaybackRate = Number.isFinite(playbackRate) && playbackRate > 0
    ? playbackRate
    : 1;
  const [draftPositionMs, setDraftPositionMs] = useState<number | null>(null);
  const [visualPositionMs, setVisualPositionMs] = useState(safePosition);
  const visualPositionRef = useRef(safePosition);
  const draftPositionRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const playbackClockRef = useRef({
    positionMs: safePosition,
    timestampMs: nowMs(),
  });
  const animationFrameRef = useRef<number | null>(null);

  const updateVisualPosition = useCallback((nextPositionMs: number) => {
    const next = clampPosition(nextPositionMs, durationMs);
    if (Math.abs(next - visualPositionRef.current) < 1) {
      return;
    }
    visualPositionRef.current = next;
    setVisualPositionMs(next);
  }, [durationMs]);

  useEffect(() => {
    // While the pointer owns the slider, playback events must not overwrite
    // the draft value or move the clock underneath the user's finger.
    if (isDraggingRef.current || draftPositionMs !== null) {
      return;
    }

    const timestampMs = nowMs();
    const clock = playbackClockRef.current;
    const predictedPositionMs = clampPosition(
      clock.positionMs + (timestampMs - clock.timestampMs) * safePlaybackRate,
      durationMs,
    );
    const correctionMs = safePosition - predictedPositionMs;
    const isDiscontinuity = !isPlaying ||
      Math.abs(correctionMs) > MAX_CLOCK_CORRECTION_MS;

    if (isDiscontinuity) {
      playbackClockRef.current = {
        positionMs: safePosition,
        timestampMs,
      };
      visualPositionRef.current = safePosition;
      setVisualPositionMs(safePosition);
      return;
    }

    // Backend events are deliberately coarse. Nudge the local presentation
    // clock toward them instead of snapping the thumb on every event.
    playbackClockRef.current = {
      positionMs: predictedPositionMs + correctionMs * CLOCK_NUDGE_FACTOR,
      timestampMs,
    };
  }, [draftPositionMs, durationMs, isPlaying, safePlaybackRate, safePosition]);

  useEffect(() => {
    if (!isPlaying || durationMs <= 0 || draftPositionMs !== null) {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      return undefined;
    }

    const animate = () => {
      const timestampMs = nowMs();
      const clock = playbackClockRef.current;
      const nextPositionMs = clampPosition(
        clock.positionMs + (timestampMs - clock.timestampMs) * safePlaybackRate,
        durationMs,
      );
      updateVisualPosition(nextPositionMs);
      animationFrameRef.current = requestAnimationFrame(animate);
    };

    animationFrameRef.current = requestAnimationFrame(animate);
    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [draftPositionMs, durationMs, isPlaying, safePlaybackRate, updateVisualPosition]);

  useEffect(() => () => {
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
    }
  }, []);

  const displayedPosition = draftPositionMs === null
    ? isPlaying ? visualPositionMs : safePosition
    : clampPosition(draftPositionMs, durationMs);
  const max = Math.max(Number.isFinite(durationMs) ? durationMs : 0, 1);
  const sliderPosition = Math.min(
    Math.round(displayedPosition / SEEK_STEP_MS),
    Math.floor(max / SEEK_STEP_MS),
  ) * SEEK_STEP_MS;
  const progress = sliderPosition / max;
  // The thumb's center travels between the two edges minus half its width.
  const fillEnd = progress > 0 && progress < 1
    ? `calc(${progress * 100}% + ${0.5 - progress} * var(--player-seek-thumb-width))`
    : `${progress * 100}%`;
  const style = { "--player-progress": fillEnd } as CSSProperties;
  const currentTime = formatDuration(displayedPosition, "0:00");
  const totalTime = formatDuration(durationMs);

  const setDraft = useCallback((nextPositionMs: number | null) => {
    draftPositionRef.current = nextPositionMs;
    setDraftPositionMs(nextPositionMs);
  }, []);

  const commitSeek = useCallback(() => {
    const draft = draftPositionRef.current;
    if (draft === null) {
      return;
    }

    const nextPositionMs = clampPosition(draft, durationMs);
    isDraggingRef.current = false;
    setDraft(null);
    onSeek(nextPositionMs);
  }, [durationMs, onSeek, setDraft]);

  const cancelSeek = useCallback(() => {
    isDraggingRef.current = false;
    setDraft(null);
  }, [setDraft]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLInputElement>) => {
      isDraggingRef.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDraft(displayedPosition);
    },
    [displayedPosition, setDraft],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLInputElement>) => {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
      commitSeek();
    },
    [commitSeek],
  );

  const slider = (
      <div className="lp-player-seek-control">
        <input
          className="lp-player-seek-input"
          type="range"
          min={0}
          max={max}
          step={SEEK_STEP_MS}
          value={sliderPosition}
          disabled={disabled || durationMs <= 0}
          aria-label="Seek through video"
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={displayedPosition}
          aria-valuetext={`${currentTime} of ${totalTime}`}
          style={style}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={cancelSeek}
          onBlur={() => {
            if (isDraggingRef.current || draftPositionRef.current !== null) {
              commitSeek();
            }
          }}
          onChange={(event) => {
            const nextPositionMs = clampPosition(
              Number(event.currentTarget.value),
              durationMs,
            );
            if (isDraggingRef.current) {
              setDraft(nextPositionMs);
              return;
            }

            // Keyboard changes outside a pointer drag remain immediate.
            playbackClockRef.current = {
              positionMs: nextPositionMs,
              timestampMs: nowMs(),
            };
            visualPositionRef.current = nextPositionMs;
            setVisualPositionMs(nextPositionMs);
            onSeek(nextPositionMs);
          }}
        />
      </div>
  );

  if (renderControls) {
    return (
      <>
        {slider}
        {renderControls(
          <span className="lp-player-time lp-player-timestamp" aria-label={`Current time ${currentTime} of ${totalTime}`}>
            {currentTime} <span>/ {totalTime}</span>
          </span>,
        )}
      </>
    );
  }

  const remainingTime = formatDuration(Math.max(0, durationMs - displayedPosition), "0:00");
  return (
    <div className="lp-player-seek-row">
      <span className="lp-player-time" aria-label={`Current time ${currentTime}`}>{currentTime}</span>
      {slider}
      <span
        className="lp-player-time"
        aria-label={`Remaining time ${remainingTime}`}
        title={`Total duration ${totalTime}`}
      >
        −{remainingTime}
      </span>
    </div>
  );
}
