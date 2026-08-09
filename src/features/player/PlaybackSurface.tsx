import { useEffect, useRef } from "react";

import { HtmlVideoFallback } from "./HtmlVideoFallback";
import type {
  PlaybackCommandError,
  PlaybackEvent,
  PlayerMedia,
  PlayerPlaybackStatus,
  PlaybackSurfaceBounds,
} from "./playerTypes";
import { formatDisplayPath, formatStatus } from "./playerFormatters";

export interface PlaybackSurfaceProps {
  /** Media identity/reference only; no arbitrary filesystem URL is required. */
  media: PlayerMedia;
  status: PlayerPlaybackStatus;
  positionMs: number;
  durationMs: number;
  seekRevision: number;
  volume: number;
  speed: number;
  isPlaying: boolean;
  error: PlaybackCommandError | null;
  /** App-owned compatibility source. Omit this when native playback owns the surface. */
  fallbackSource?: string;
  onTogglePlayback?: () => void;
  onPlaybackEvent?: (event: PlaybackEvent) => void;
  onResize?: (bounds: PlaybackSurfaceBounds) => void;
  onErrorAction?: () => void;
}

export function PlaybackSurface({
  media,
  status,
  positionMs,
  durationMs,
  seekRevision,
  volume,
  speed,
  isPlaying,
  error,
  fallbackSource,
  onTogglePlayback,
  onPlaybackEvent,
  onResize,
  onErrorAction,
}: PlaybackSurfaceProps) {
  const isBusy = status === "loading" || status === "buffering";
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !onResize) {
      return;
    }

    const measure = () => {
      const bounds = frame.getBoundingClientRect();
      onResize({
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
      });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(measure);
    observer?.observe(frame);
    window.addEventListener("resize", measure);
    // The native child window is positioned in OS coordinates, so keep it
    // aligned when the player is scrolled inside the app shell as well.
    window.addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [onResize]);

  return (
    <section
      className="lp-player-surface"
      aria-label={`${media.fileName} playback surface`}
      data-playback-status={status}
    >
      <div ref={frameRef} className="lp-player-surface-frame">
        {fallbackSource
          ? (
            <HtmlVideoFallback
              source={fallbackSource}
              mediaId={media.id}
              isPlaying={isPlaying}
              positionMs={positionMs}
              seekRevision={seekRevision}
              volume={volume}
              speed={speed}
              onTogglePlayback={onTogglePlayback}
              onPlaybackEvent={onPlaybackEvent}
            />
          )
          : <div className="lp-player-native-surface" aria-hidden="true" data-native-renderer="libmpv" />}

        {isBusy && (
          <div
            className="lp-player-surface-status"
            role="status"
            aria-live="polite"
          >
            <span className="lp-player-spinner" aria-hidden="true" />
            <span>{formatStatus(status)}…</span>
          </div>
        )}

        {error && (
          <div className="lp-player-surface-error" role="alert">
            <strong>Unable to play this file</strong>
            <p>{error.message}</p>
            {error.path && (
              <p className="lp-player-error-path">
                {formatDisplayPath(error.path)}
              </p>
            )}
            {onErrorAction && (
              <button
                type="button"
                className="lp-player-button lp-player-button-secondary"
                onClick={onErrorAction}
              >
                Back to library
              </button>
            )}
          </div>
        )}
      </div>

      <div className="lp-player-surface-meta" aria-live="polite">
        <span>{formatStatus(status)}</span>
        {durationMs > 0 && (
          <span>{Math.round((positionMs / durationMs) * 100)}%</span>
        )}
      </div>
    </section>
  );
}
