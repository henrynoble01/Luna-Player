import { useEffect, useId, useRef, useState, type CSSProperties } from "react";

import { clampVolume } from "./playerFormatters";
import { PlayerIcon } from "./PlayerIcon";

export interface VolumeControlProps {
  volume: number;
  muted: boolean;
  disabled?: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function VolumeControl({
  volume,
  muted,
  disabled = false,
  onVolumeChange,
  onToggleMute,
  open: controlledOpen,
  onOpenChange,
}: VolumeControlProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupId = useId();
  const setOpen = (value: boolean) => { setInternalOpen(value); onOpenChange?.(value); };
  const dismissRef = useRef(() => setOpen(false));
  dismissRef.current = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) dismissRef.current();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  const safeVolume = clampVolume(volume);
  const isMuted = muted || safeVolume === 0;
  const displayedVolume = isMuted ? 0 : safeVolume;
  const style = { "--player-volume": `${displayedVolume}%` } as CSSProperties;

  return (
    <div ref={rootRef} className="lp-player-volume-control" data-player-hold-open={open || undefined}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus();
        }
      }}>
      <button
        ref={triggerRef}
        type="button"
        className="lp-player-icon-button lp-player-shortcut"
        onClick={() => setOpen(!open)}
        disabled={disabled}
        aria-label="Volume controls"
        aria-expanded={open}
        aria-controls={popupId}
        title={`Volume: ${displayedVolume}%`}
      >
        <PlayerIcon name={isMuted ? "mute" : "volume"} />
      </button>
      {open && <div id={popupId} className="lp-player-volume-popover" role="group" aria-label="Volume adjustment" data-player-overlay>
        <button type="button" className="lp-player-icon-button" onClick={onToggleMute} disabled={disabled}
          aria-label={isMuted ? "Unmute audio" : "Mute audio"} aria-pressed={isMuted} title={isMuted ? "Unmute" : "Mute"}>
          <PlayerIcon name={isMuted ? "mute" : "volume"} />
        </button>
      <input
        className="lp-player-volume-input"
        type="range"
        min={0}
        max={100}
        step={1}
        value={displayedVolume}
        disabled={disabled}
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={displayedVolume}
        aria-valuetext={`${displayedVolume}%`}
        style={style}
        onChange={(event) => onVolumeChange(Number(event.currentTarget.value))}
      />
        <output className="lp-player-volume-percent">{displayedVolume}%</output>
      </div>}
    </div>
  );
}
