import { PlayerIcon } from "./PlayerIcon";
import { RectangleHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { SeekBar, type SeekBarProps } from "./SeekBar";
import { PlaybackToggleButton, TransportControls } from "./TransportControls";
import type { VideoSizingMode } from "../../types";

export const VIDEO_SIZING_LABELS = { fit: "Fit to screen", fill: "Fill / crop", stretch: "Stretch" } as const;
export const VIDEO_SIZING_MODES: VideoSizingMode[] = ["fit", "fill", "stretch"];

export interface PlayerControlsProps {
  clockRef?: SeekBarProps["clockRef"];
  clockRunning?: boolean;
  hidden?: boolean;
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
  volumeControl: ReactNode;
  playbackOptions: ReactNode;
}

export function PlayerControls({
  clockRef,
  clockRunning,
  hidden,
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
  volumeControl,
  playbackOptions,
}: PlayerControlsProps) {
  return (
    <div className="lp-player-controls" aria-label="Player controls">
      <SeekBar
        clockRef={clockRef}
        hidden={hidden}
        positionMs={positionMs}
        durationMs={durationMs}
        isPlaying={clockRunning ?? isPlaying}
        playbackRate={speed}
        disabled={disabled}
        onSeek={onSeek}
        renderControls={(timestamp) => (
          <div className="lp-player-control-row">
            <div className="lp-player-control-start lp-player-control-group" role="group" aria-label="Playback and volume">
              <PlaybackToggleButton isPlaying={isPlaying} disabled={disabled} onTogglePlayback={onTogglePlayback} />
              {volumeControl}
              {timestamp}
            </div>
            <TransportControls
              isPlaying={isPlaying}
              disabled={disabled}
              hasPrevious={hasPrevious}
              hasNext={hasNext}
              onPrevious={onPrevious}
              onSkipBackward={onSkipBackward}
              onSkipForward={onSkipForward}
              onNext={onNext}
            />
            <div className="lp-player-control-actions lp-player-control-group" role="group" aria-label="Playback options">
              {playbackOptions}
              <button type="button" className="lp-player-icon-button lp-player-sizing" disabled={disabled || sizingPending}
                onClick={onCycleSizing} aria-label={`Video size: ${VIDEO_SIZING_LABELS[sizingMode]}`}
                title={`${VIDEO_SIZING_LABELS[sizingMode]} · Click for ${VIDEO_SIZING_LABELS[VIDEO_SIZING_MODES[(VIDEO_SIZING_MODES.indexOf(sizingMode) + 1) % VIDEO_SIZING_MODES.length]]}`}>
                <RectangleHorizontal size={22} />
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
        )}
      />
    </div>
  );
}
