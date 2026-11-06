import { formatDuration } from "./playerFormatters";
import { X } from "lucide-react";
import { useEffect, useState } from "react";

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

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), 1_000);
    return () => clearTimeout(fadeTimer);
  }, []);

  useEffect(() => {
    if (!fading) return;
    // Normally transitionend removes the banner. Allow the full fade even if
    // a delayed render starts it late, with a fallback for interrupted transitions.
    const dismissTimer = setTimeout(onDismiss, 2_200);
    return () => clearTimeout(dismissTimer);
  }, [fading, onDismiss]);

  return (
    <section className={`lp-player-resume-banner${fading ? " is-fading" : ""}`}
      aria-label="Resumed playback" inert={fading} data-player-overlay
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
