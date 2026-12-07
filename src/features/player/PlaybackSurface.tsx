import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { HtmlVideoFallback } from "./HtmlVideoFallback";
import type {
  PlaybackCommandError,
  PlaybackEvent,
  PlayerMedia,
  PlayerPlaybackStatus,
  PlaybackSurfaceBounds,
} from "./playerTypes";
import { formatDisplayPath, formatDuration } from "./playerFormatters";
import type { VideoSizingMode } from "../../types";

const SIZING_FEEDBACK_LABELS: Record<VideoSizingMode, string> = { fit: "Fit", fill: "Fill", stretch: "Stretch" };
const DOUBLE_TAP_MS = 500;
const DOUBLE_TAP_DISTANCE_PX = 24;

export interface PlaybackSurfaceProps {
  /** Media identity/reference only; no arbitrary filesystem URL is required. */
  media: PlayerMedia;
  status: PlayerPlaybackStatus;
  positionMs: number;
  seekRevision: number;
  volume: number;
  speed: number;
  isPlaying: boolean;
  error: PlaybackCommandError | null;
  skipFeedback?: { seconds: number; revision: number } | null;
  /** App-owned compatibility source. Omit this when native playback owns the surface. */
  fallbackSource?: string;
  onTogglePlayback?: () => void;
  onVideoPress?: () => void;
  onVideoDoublePress?: () => void;
  isFullscreen?: boolean;
  onPlaybackEvent?: (event: PlaybackEvent) => void;
  onResize?: (bounds: PlaybackSurfaceBounds) => void | Promise<void>;
  onErrorAction?: () => void;
  onRetryFromBeginning?: () => void;
  sizingMode?: VideoSizingMode;
  sizingFeedback?: VideoSizingMode;
}

export function PlaybackSurface({
  media,
  status,
  positionMs,
  seekRevision,
  volume,
  speed,
  isPlaying,
  error,
  skipFeedback,
  fallbackSource,
  onTogglePlayback,
  onVideoPress,
  onVideoDoublePress,
  isFullscreen,
  onPlaybackEvent,
  onResize,
  onErrorAction,
  onRetryFromBeginning,
  sizingMode = "fit",
  sizingFeedback,
}: PlaybackSurfaceProps) {
  const isBusy = status === "loading" || status === "buffering";
  const frameRef = useRef<HTMLDivElement>(null);
  const [showLoading, setShowLoading] = useState(false);
  const pendingTap = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);

  useEffect(() => () => {
    if (pendingTap.current) clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
  }, [media.id, fallbackSource, isFullscreen]);

  const handleVideoClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || !event.target.matches("[data-player-video]")) return;
    if (event.detail === 0) {
      // Keyboard and assistive activation of the video button still plays or pauses.
      onTogglePlayback?.();
      return;
    }

    const first = pendingTap.current;
    if (first) {
      clearTimeout(first.timer);
      pendingTap.current = null;
      // Touch-generated clicks can report detail=1 for both taps.
      if (event.detail === 2 || Math.hypot(event.clientX - first.x, event.clientY - first.y) <= DOUBLE_TAP_DISTANCE_PX) {
        onVideoDoublePress?.();
        return;
      }
      onVideoPress?.();
    }
    const timer = setTimeout(() => {
      pendingTap.current = null;
      onVideoPress?.();
    }, DOUBLE_TAP_MS);
    pendingTap.current = { timer, x: event.clientX, y: event.clientY };
  };

  useEffect(() => {
    setShowLoading(false);
    if (!isBusy) return;
    // Short opens and brief buffer events should not flash a loading badge.
    const timer = setTimeout(() => setShowLoading(true), 350);
    return () => clearTimeout(timer);
  }, [isBusy, media.id]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !onResize) {
      return;
    }

    let previousKey = "";
    let frameRequest = 0;
    let running = false;
    let pending: PlaybackSurfaceBounds | null = null;
    let stopped = false;
    const flush = async () => {
      if (running || stopped) return;
      running = true;
      while (pending && !stopped) {
        const next = pending;
        pending = null;
        try { await onResize(next); }
        catch { /* Keep sending newer bounds if one resize fails. */ }
      }
      running = false;
    };
    const measure = () => {
      frameRequest = 0;
      const bounds = frame.getBoundingClientRect();
      const next = {
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
      };
      const key = `${next.x},${next.y},${next.width},${next.height}`;
      if (key === previousKey) return;
      previousKey = key;
      pending = next;
      void flush();
    };
    const schedule = () => { if (!frameRequest && !stopped) frameRequest = requestAnimationFrame(measure); };
    measure();
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(schedule);
    observer?.observe(frame);
    const sidebar = frame.closest(".lp-player-shell")?.querySelector(".lp-shell-sidebar");
    if (sidebar) {
      observer?.observe(sidebar);
    }
    window.addEventListener("resize", schedule);
    // The native child window is positioned in OS coordinates, so keep it
    // aligned when the player is scrolled inside the app shell as well.
    window.addEventListener("scroll", schedule, true);
    return () => {
      stopped = true;
      cancelAnimationFrame(frameRequest);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [onResize]);

  return (
    <section
      className="lp-player-surface"
      aria-label={`${media.fileName} playback surface`}
      data-playback-status={status}
      data-sizing-mode={sizingMode}
      data-player-volume-wheel
    >
      <div ref={frameRef} className="lp-player-surface-frame" onClick={handleVideoClick}>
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
              onPlaybackEvent={onPlaybackEvent}
            />
          )
          : (
            <button
              type="button"
              className="lp-player-native-surface"
              aria-label={isPlaying ? "Pause video" : "Play video"}
              data-player-video
              data-native-renderer="libmpv"
            />
          )}

        {fallbackSource && skipFeedback && (
          <div
            className="lp-player-skip-feedback"
            data-direction={skipFeedback.seconds < 0 ? "backward" : "forward"}
            aria-hidden="true"
          >
            <span key={skipFeedback.revision} className="lp-player-skip-feedback-content">
              {skipFeedback.seconds < 0 && <ChevronLeft size={22} />}
              <span>{skipFeedback.seconds < 0 ? "−" : "+"}{Math.abs(skipFeedback.seconds)}</span>
              {skipFeedback.seconds > 0 && <ChevronRight size={22} />}
            </span>
          </div>
        )}

        <div aria-live="polite" aria-atomic="true" className={fallbackSource && sizingFeedback ? "lp-player-sizing-feedback" : "sr-only"}>
          {sizingFeedback && <span key={sizingFeedback}>{SIZING_FEEDBACK_LABELS[sizingFeedback]}</span>}
        </div>

        {isBusy && showLoading && !error && (
          <div
            className="lp-player-surface-status"
            role="status"
            aria-live="polite"
            data-player-overlay
          >
            <span className="lp-player-spinner" aria-hidden="true" />
            <span>{status === "buffering" ? "Buffering…"
              : positionMs > 0 ? `Resuming at ${formatDuration(positionMs)}…`
              : "Opening video…"}</span>
          </div>
        )}

        {error && (
          <div className="lp-player-surface-error" role="alert" data-player-overlay>
            <strong>Unable to play this file</strong>
            <p>{error.message}</p>
            {error.path && (
              <p className="lp-player-error-path">
                {formatDisplayPath(error.path)}
              </p>
            )}
            {(onRetryFromBeginning || onErrorAction) && (
              <div className="lp-player-error-actions">
                {onRetryFromBeginning && (
                  <button type="button" className="lp-player-button lp-player-button-primary" onClick={onRetryFromBeginning}>
                    Start from beginning
                  </button>
                )}
                {onErrorAction && (
                  <button type="button" className="lp-player-button lp-player-button-secondary" onClick={onErrorAction}>
                    Back to library
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

    </section>
  );
}
