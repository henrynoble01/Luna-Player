import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import type { PlaybackClockSample } from "./playerTypes";

import {
  clampPosition,
  formatDuration,
} from "./playerFormatters";

export interface SeekBarProps {
  clockRef?: RefObject<PlaybackClockSample | null>;
  positionMs: number;
  durationMs: number;
  isPlaying?: boolean;
  playbackRate?: number;
  hidden?: boolean;
  disabled?: boolean;
  onSeek: (positionMs: number) => void;
  renderControls?: (timestamp: ReactNode) => ReactNode;
}

const SEEK_STEP_MS = 100;

export function SeekBar({
  clockRef,
  positionMs,
  durationMs,
  isPlaying = false,
  playbackRate = 1,
  hidden = false,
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
  useLayoutEffect(() => {
    if (hidden || !isPlaying || durationMs <= 0 || draftPositionMs !== null) return;
    const initial = { positionMs: safePosition, timestampMs: performance.now() };
    let frame: number;
    const animate = () => {
      const sample = clockRef?.current ?? initial;
      // Stop extrapolating if the native player or HTML video stalls without
      // reporting buffering. A new sample immediately resumes the clock.
      const elapsed = Math.min(500, Math.max(0, performance.now() - sample.timestampMs));
      const next = clampPosition(sample.positionMs + elapsed * safePlaybackRate, durationMs);
      const previous = visualPositionRef.current;
      // The range moves in 100 ms steps. Only render when the thumb or a
      // visible timestamp changes, including the standalone remaining time.
      if (Math.round(next / SEEK_STEP_MS) !== Math.round(previous / SEEK_STEP_MS) ||
        Math.floor(next / 1000) !== Math.floor(previous / 1000) ||
        (!renderControls && Math.floor((durationMs - next) / 1000) !== Math.floor((durationMs - previous) / 1000))) {
        visualPositionRef.current = next;
        setVisualPositionMs(next);
      }
      frame = requestAnimationFrame(animate);
    };
    animate();
    return () => cancelAnimationFrame(frame);
  }, [clockRef, draftPositionMs, durationMs, hidden, isPlaying, safePlaybackRate, safePosition, renderControls]);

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
  const controls = useMemo(() => renderControls?.(
    <span className="lp-player-time lp-player-timestamp" aria-label={`Current time ${currentTime} of ${totalTime}`}>
      {currentTime} <span>/ {totalTime}</span>
    </span>,
  ), [currentTime, totalTime, renderControls]);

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
        {controls}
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
