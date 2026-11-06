import { PlayerIcon } from "./PlayerIcon";

export interface TransportControlsProps {
  isPlaying: boolean;
  disabled?: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  skipSeconds?: number;
  onPrevious: () => void;
  onSkipBackward: () => void;
  onTogglePlayback: () => void;
  onSkipForward: () => void;
  onNext: () => void;
}

export function TransportControls({
  isPlaying,
  disabled = false,
  hasPrevious,
  hasNext,
  skipSeconds = 10,
  onPrevious,
  onSkipBackward,
  onTogglePlayback,
  onSkipForward,
  onNext,
}: TransportControlsProps) {
  return (
    <div
      className="lp-player-transport"
      aria-label="Playback transport controls"
    >
      <button
        type="button"
        className="lp-player-icon-button"
        onClick={onPrevious}
        disabled={disabled || !hasPrevious}
        aria-label="Play previous video"
        title="Previous video ([)"
      >
        <PlayerIcon name="previous" />
      </button>
      <button
        type="button"
        className="lp-player-icon-button lp-player-skip-button"
        onClick={onSkipBackward}
        disabled={disabled}
        aria-label={`Skip backward ${skipSeconds} seconds`}
        title={`Skip backward ${skipSeconds} seconds`}
      >
        <PlayerIcon name="skipBackward" size={24} />
        <span aria-hidden="true">{skipSeconds}</span>
      </button>
      <button
        type="button"
        className="lp-player-play-button"
        onClick={onTogglePlayback}
        disabled={disabled}
        aria-label={isPlaying ? "Pause video" : "Play video"}
        title={isPlaying ? "Pause (Space)" : "Play (Space)"}
      >
        <PlayerIcon name={isPlaying ? "pause" : "play"} size={24} />
      </button>
      <button
        type="button"
        className="lp-player-icon-button lp-player-skip-button"
        onClick={onSkipForward}
        disabled={disabled}
        aria-label={`Skip forward ${skipSeconds} seconds`}
        title={`Skip forward ${skipSeconds} seconds`}
      >
        <PlayerIcon name="skipForward" size={24} />
        <span aria-hidden="true">{skipSeconds}</span>
      </button>
      <button
        type="button"
        className="lp-player-icon-button"
        onClick={onNext}
        disabled={disabled || !hasNext}
        aria-label="Play next video"
        title="Next video (])"
      >
        <PlayerIcon name="next" />
      </button>
    </div>
  );
}
