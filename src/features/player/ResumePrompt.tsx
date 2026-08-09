import { formatDuration } from "./playerFormatters";

export interface ResumePromptProps {
  positionMs: number;
  durationMs: number;
  onResume: () => void;
  onStartOver: () => void;
}

export function ResumePrompt({
  positionMs,
  durationMs,
  onResume,
  onStartOver,
}: ResumePromptProps) {
  return (
    <div className="lp-player-prompt-backdrop">
      <section
        className="lp-player-resume-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lp-player-resume-title"
      >
        <p className="lp-player-eyebrow">Continue watching</p>
        <h2 id="lp-player-resume-title">Pick up where you left off?</h2>
        <p>
          You stopped at {formatDuration(positionMs, "0:00")} of{" "}
          {formatDuration(durationMs)}.
        </p>
        <div className="lp-player-prompt-actions">
          <button
            type="button"
            className="lp-player-button lp-player-button-primary"
            autoFocus
            onClick={onResume}
          >
            Resume
          </button>
          <button
            type="button"
            className="lp-player-button lp-player-button-secondary"
            onClick={onStartOver}
          >
            Start Over
          </button>
        </div>
      </section>
    </div>
  );
}
