import type { CSSProperties } from "react";

import { clampVolume } from "./playerFormatters";
import { PlayerIcon } from "./PlayerIcon";

export interface VolumeControlProps {
  volume: number;
  muted: boolean;
  disabled?: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}

export function VolumeControl({
  volume,
  muted,
  disabled = false,
  onVolumeChange,
  onToggleMute,
}: VolumeControlProps) {
  const safeVolume = clampVolume(volume);
  const style = { "--player-volume": `${safeVolume}%` } as CSSProperties;

  return (
    <div className="lp-player-volume-control">
      <button
        type="button"
        className="lp-player-icon-button"
        onClick={onToggleMute}
        disabled={disabled}
        aria-label={muted || safeVolume === 0 ? "Unmute video" : "Mute video"}
        title={muted || safeVolume === 0 ? "Unmute (M)" : "Mute (M)"}
      >
        <PlayerIcon name={muted || safeVolume === 0 ? "mute" : "volume"} />
      </button>
      <input
        className="lp-player-volume-input"
        type="range"
        min={0}
        max={100}
        step={1}
        value={safeVolume}
        disabled={disabled}
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={safeVolume}
        aria-valuetext={`${safeVolume}%`}
        style={style}
        onChange={(event) => onVolumeChange(Number(event.currentTarget.value))}
      />
    </div>
  );
}
