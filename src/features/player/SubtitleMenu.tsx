import { useEffect, useId, useRef } from "react";
import { Captions, FolderOpen } from "lucide-react";
import type { PlaybackTrack } from "../../types";

export function subtitleTrackLabel(track: PlaybackTrack): string {
  let language = track.language;
  if (language) {
    try { language = new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? language; }
    catch { /* Keep unrecognized container language tags readable. */ }
  }
  const label = track.label === language ? null : track.label;
  return [language, label, track.external ? "External" : "Embedded"].filter(Boolean).join(" · ");
}

export function SubtitleMenu({ tracks, selected, mode, ready, available, busy, picking, error,
  open, onOpenChange, onSelect, onAutomatic, onLoad }: {
  tracks: PlaybackTrack[];
  selected: number | null;
  mode: "automatic" | "off" | "manual";
  ready: boolean;
  available: boolean;
  busy: boolean;
  picking: boolean;
  error: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (id: number | null) => void;
  onAutomatic: () => void;
  onLoad: () => Promise<void>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const loadButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open || picking) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open, picking, onOpenChange]);
  const disabled = !ready || !available || busy;
  const active = tracks.find((track) => track.id === selected);
  const status = !available ? "Subtitle loading is unavailable in compatibility mode."
    : busy && !picking ? "Loading subtitle…"
    : mode === "off" ? "Subtitles are off."
    : active ? `Using: ${subtitleTrackLabel(active)}`
    : tracks.length ? "Subtitles are off." : "No subtitle tracks found.";
  return <div className="lp-player-track-menu lp-player-subtitle-menu" ref={root}
    data-player-hold-open={open || busy || undefined}
    onKeyDown={(event) => {
      if (event.key === "Escape" && open && !picking) {
        event.preventDefault(); event.stopPropagation(); onOpenChange(false); trigger.current?.focus();
      }
    }}>
    <button type="button" ref={trigger} className="lp-player-icon-button" aria-label="Subtitles" title="Subtitles"
      aria-expanded={open} aria-controls={id} onClick={() => { if (!picking) onOpenChange(!open); }}><Captions size={21} /></button>
    {open && <div id={id} className="lp-player-track-popover lp-player-subtitle-popover" data-player-overlay
      role="group" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Subtitles</h3>
      <div className="lp-player-subtitle-field">
      <label htmlFor={`${id}-track`}>Track</label>
      <select id={`${id}-track`} aria-label="Subtitle track" disabled={disabled}
        aria-describedby={`${id}-status${mode === "automatic" && available ? ` ${id}-automatic` : ""}`}
        value={mode === "manual" ? String(selected ?? "off") : mode}
        onChange={(event) => {
          if (event.target.value === "automatic") onAutomatic();
          else onSelect(event.target.value === "off" ? null : Number(event.target.value));
        }}>
        <option value="automatic">Automatic</option>
        <option value="off">Off</option>
        {tracks.map((track) => <option key={track.id} value={track.id} title={subtitleTrackLabel(track)}>{subtitleTrackLabel(track)}</option>)}
      </select>
      {mode === "automatic" && available && <p id={`${id}-automatic`} className="lp-player-subtitle-help">
        Chooses an embedded track or a matching subtitle file beside the video.
      </p>}
      </div>
      <p id={`${id}-status`} className="lp-player-subtitle-status" role="status" aria-live="polite" title={status}>{status}</p>
      <div className="lp-player-subtitle-actions">
      <button type="button" className="lp-player-subtitle-load" ref={loadButton} disabled={disabled}
        onClick={async () => {
          const button = loadButton.current;
          await onLoad();
          // The controller clears pending state before resolving; focus after React commits it.
          requestAnimationFrame(() => { if (loadButton.current === button && button?.isConnected) button.focus(); });
        }}><FolderOpen size={16} aria-hidden="true" />
        <span>{busy && !picking ? "Loading subtitle…" : "Load subtitle file…"}</span>
      </button>
      <p className="lp-player-subtitle-formats">SRT, ASS, SSA or VTT</p>
      </div>
      {error && <p className="lp-player-subtitle-error" role="alert">{error}</p>}
    </div>}
  </div>;
}
