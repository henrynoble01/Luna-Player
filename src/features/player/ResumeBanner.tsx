import { formatDuration } from "./playerFormatters";
import { X } from "lucide-react";
import { useEffect, useState } from "react";

const DISPLAY_MS = 8_000;
const FADE_FALLBACK_MS = 500;

export interface ResumeBannerProps {
  positionMs: number;
  onDismiss: () => void;
  onStartOver: () => void;
}

export function ResumeBanner({
  positionMs,
  onDismiss,
  onStartOver,
}: ResumeBannerProps) {
  const [fading, setFading] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const interacting = hovered || focused;

  useEffect(() => {
    setFading(false);
    if (interacting) return;
    const fadeTimer = setTimeout(() => setFading(true), DISPLAY_MS);
    return () => clearTimeout(fadeTimer);
  }, [interacting]);

  useEffect(() => {
    if (!fading) return;
    // Normally transitionend removes the banner. Allow the full fade even if
    // a delayed render starts it late, with a fallback for interrupted transitions.
    const dismissTimer = setTimeout(onDismiss, FADE_FALLBACK_MS);
    return () => clearTimeout(dismissTimer);
  }, [fading, onDismiss]);

  return (
    <section className={`lp-player-resume-banner${fading ? " is-fading" : ""}`}
      aria-label="Resumed playback" data-player-overlay
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      onTransitionEnd={(event) => {
        if (fading && event.target === event.currentTarget && event.propertyName === "opacity") {
          onDismiss();
        }
      }}>
      <p role="status">
        Resumed at {formatDuration(positionMs, "0:00")}. <span>Start from the beginning?</span>
      </p>
      <button type="button" className="lp-player-resume-restart" onClick={onStartOver}>
        Start over
      </button>
      <button type="button" className="lp-player-icon-button lp-player-resume-dismiss"
        aria-label="Dismiss resume banner" title="Dismiss" onClick={onDismiss}>
        <X size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
