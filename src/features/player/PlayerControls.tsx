import { PlayerIcon } from "./PlayerIcon";
import { PlaybackSpeedMenu } from "./PlaybackSpeedMenu";
import { SeekBar } from "./SeekBar";
import { TransportControls } from "./TransportControls";
import { VolumeControl } from "./VolumeControl";
import type { PlaybackTrack } from "../../types";

export interface PlayerControlsProps {
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  volume: number;
  muted: boolean;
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
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onSpeedChange: (speed: number) => void;
  audioTracks: PlaybackTrack[];
  subtitleTracks: PlaybackTrack[];
  selectedAudioTrack: number | null;
  selectedSubtitleTrack: number | null;
  onAudioTrackChange: (id: number | null) => void;
  onSubtitleTrackChange: (id: number | null) => void;
  onToggleFullscreen: () => void;
}

export function PlayerControls({
  positionMs,
  durationMs,
  isPlaying,
  volume,
  muted,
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
  onVolumeChange,
  onToggleMute,
  onSpeedChange,
  audioTracks,
  subtitleTracks,
  selectedAudioTrack,
  selectedSubtitleTrack,
  onAudioTrackChange,
  onSubtitleTrackChange,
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
          <VolumeControl
            volume={volume}
            muted={muted}
            disabled={disabled}
            onVolumeChange={onVolumeChange}
            onToggleMute={onToggleMute}
          />
          <PlaybackSpeedMenu
            speed={speed}
            disabled={disabled}
            onSpeedChange={onSpeedChange}
          />
          {(audioTracks.length > 0 || subtitleTracks.length > 0) && (
            <div className="lp-player-track-selects" aria-label="Track selection">
              {audioTracks.length > 0 && (
                <label>
                  Audio
                  <select
                    value={selectedAudioTrack ?? ""}
                    onChange={(event) => onAudioTrackChange(
                      event.target.value ? Number(event.target.value) : null,
                    )}
                    aria-label="Audio track"
                  >
                    <option value="">Default</option>
                    {audioTracks.map((track) => (
                      <option key={track.id} value={track.id}>{track.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {subtitleTracks.length > 0 && (
                <label>
                  Subtitles
                  <select
                    value={selectedSubtitleTrack ?? ""}
                    onChange={(event) => onSubtitleTrackChange(
                      event.target.value ? Number(event.target.value) : null,
                    )}
                    aria-label="Subtitle track"
                  >
                    <option value="">Off</option>
                    {subtitleTracks.map((track) => (
                      <option key={track.id} value={track.id}>{track.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          <button
            type="button"
            className="lp-player-icon-button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
          >
            <PlayerIcon name={isFullscreen ? "fullscreenExit" : "fullscreen"} />
          </button>
        </div>
      </div>
    </div>
  );
}
