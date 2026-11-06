import { useEffect, useId, useRef } from "react";
import { Captions, Music2 } from "lucide-react";
import type { PlaybackTrack } from "../../types";

export function PlayerTrackMenu({ kind, tracks, selected, open, onOpenChange, onChange }: {
  kind: "audio" | "subtitle";
  tracks: PlaybackTrack[];
  selected: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (id: number | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open, onOpenChange]);
  const label = kind === "audio" ? "Audio tracks" : "Subtitles";
  const Icon = kind === "audio" ? Music2 : Captions;
  return <div className="lp-player-track-menu" ref={root} data-player-hold-open={open || undefined}
    onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault(); event.stopPropagation(); onOpenChange(false); trigger.current?.focus();
      }
    }}>
    <button type="button" ref={trigger} className="lp-player-icon-button" aria-label={label} title={label}
      aria-expanded={open} aria-controls={id} onClick={() => onOpenChange(!open)}><Icon size={21} /></button>
    {open && <div id={id} className="lp-player-track-popover" data-player-overlay>
      <label>{label}<select value={selected ?? ""} aria-label={kind === "audio" ? "Audio track" : "Subtitle track"}
        onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
        <option value="">{kind === "audio" ? "Default" : "Off"}</option>
        {tracks.map((track) => <option key={track.id} value={track.id}>{track.label}</option>)}
      </select></label>
      {!tracks.length && <p>No {kind === "audio" ? "additional audio" : "subtitle"} tracks available.</p>}
    </div>}
  </div>;
}
