import { PlayerIcon } from "./PlayerIcon";
import { RectangleHorizontal } from "lucide-react";
import { SeekBar } from "./SeekBar";
import { TransportControls } from "./TransportControls";
import type { VideoSizingMode } from "../../types";

export const VIDEO_SIZING_LABELS = { fit: "Fit to screen", fill: "Fill / crop", stretch: "Stretch" } as const;
export const VIDEO_SIZING_MODES: VideoSizingMode[] = ["fit", "fill", "stretch"];

export interface PlayerControlsProps {
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  speed: number;
  disabled?: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  isFullscreen: boolean;
  onSeek: (positionMs: number) => void;
  onPrevious: () => void;
  onSkipBackward: () => void;
  onTogglePlayback: () => void;
  onSkipForward: () => void;
  onNext: () => void;
  sizingMode: VideoSizingMode;
  sizingPending?: boolean;
  onCycleSizing: () => void;
  onToggleFullscreen: () => void;
}

export function PlayerControls({
  positionMs,
  durationMs,
  isPlaying,
  speed,
  disabled = false,
  hasPrevious,
  hasNext,
  isFullscreen,
  onSeek,
  onPrevious,
  onSkipBackward,
  onTogglePlayback,
  onSkipForward,
  onNext,
  sizingMode,
  sizingPending,
  onCycleSizing,
  onToggleFullscreen,
}: PlayerControlsProps) {
  return (
    <div className="lp-player-controls" aria-label="Player controls">
      <SeekBar
        positionMs={positionMs}
        durationMs={durationMs}
        isPlaying={isPlaying}
        playbackRate={speed}
        disabled={disabled}
        onSeek={onSeek}
      />
      <div className="lp-player-control-row">
        <TransportControls
          isPlaying={isPlaying}
          disabled={disabled}
          hasPrevious={hasPrevious}
          hasNext={hasNext}
          onPrevious={onPrevious}
          onSkipBackward={onSkipBackward}
          onTogglePlayback={onTogglePlayback}
          onSkipForward={onSkipForward}
          onNext={onNext}
        />
        <div className="lp-player-control-actions">
          <button type="button" className="lp-player-icon-button lp-player-sizing" disabled={disabled || sizingPending}
            onClick={onCycleSizing} aria-label={`Video size: ${VIDEO_SIZING_LABELS[sizingMode]}`}
            title={`${VIDEO_SIZING_LABELS[sizingMode]} · Click for ${VIDEO_SIZING_LABELS[VIDEO_SIZING_MODES[(VIDEO_SIZING_MODES.indexOf(sizingMode) + 1) % VIDEO_SIZING_MODES.length]]}`}>
            <RectangleHorizontal size={22} /><span>{sizingMode === "fit" ? "Fit" : sizingMode === "fill" ? "Fill" : "Stretch"}</span>
          </button>
          <button
            type="button"
            className="lp-player-icon-button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={isFullscreen ? "Exit fullscreen (Esc or F11)" : "Fullscreen (F or F11)"}
          >
            <PlayerIcon name={isFullscreen ? "fullscreenExit" : "fullscreen"} />
          </button>
        </div>
      </div>
    </div>
  );
}
