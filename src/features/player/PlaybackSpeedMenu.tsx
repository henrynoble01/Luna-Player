export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export interface PlaybackSpeedMenuProps {
  speed: number;
  disabled?: boolean;
  onSpeedChange: (speed: number) => void;
}

export function PlaybackSpeedMenu({
  speed,
  disabled = false,
  onSpeedChange,
}: PlaybackSpeedMenuProps) {
  return (
    <label className="lp-player-speed-control">
      <span>Speed</span>
      <select
        value={speed}
        disabled={disabled}
        aria-label="Playback speed"
        onChange={(event) => onSpeedChange(Number(event.currentTarget.value))}
      >
        {PLAYBACK_SPEEDS.map((value) => (
          <option key={value} value={value}>
            {value}×
          </option>
        ))}
      </select>
    </label>
  );
}
