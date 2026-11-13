import { useEffect, useId, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import { equalizerSaveStatusAtom, persistEqualizerGainsAtom, settingsAtom } from "../../app/state/appAtoms";
import type { EqualizerGains } from "../../types";
import type { PlaybackService } from "./playerTypes";

const BANDS = ["100 Hz", "300 Hz", "1 kHz", "3 kHz", "10 kHz"];
const PRESETS: Record<string, EqualizerGains> = {
  Flat: [0, 0, 0, 0, 0],
  "Bass boost": [6, 3, 0, 0, 0],
  Voice: [-3, -1, 3, 4, 0],
};

export function EqualizerControl({ mediaId, ready, available, service, open, onOpenChange }: {
  mediaId: string;
  ready: boolean;
  available: boolean;
  service: PlaybackService;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const gains = useAtomValue(settingsAtom).equalizerGains;
  const setGains = useSetAtom(persistEqualizerGainsAtom);
  const saveStatus = useAtomValue(equalizerSaveStatusAtom);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [retry, setRetry] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(onOpenChange);
  dismiss.current = onOpenChange;
  const popupId = useId();
  const appliedToMedia = useRef<string | null>(null);
  const preset = Object.keys(PRESETS).find((name) => PRESETS[name].every((value, i) => value === gains[i])) ?? "Custom";
  const saveError = saveStatus === "error" ? "Could not save equalizer settings. Try again." : null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) dismiss.current(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!ready || !available || !service.playbackSetEqualizer) return;
    // A newly opened native player is already flat. Avoid rebuilding its
    // audio pipeline during startup unless the user has selected a curve.
    if (gains.every((gain) => gain === 0) && appliedToMedia.current !== mediaId) {
      setApplying(false); setError(null);
      return;
    }
    let cancelled = false;
    setApplying(true);
    setError(null);
    // Coalesce slider movement; the native playback worker serializes updates.
    const timer = setTimeout(() => {
      appliedToMedia.current = mediaId;
      void service.playbackSetEqualizer!(gains).catch(() => {
        if (!cancelled) setError("Could not apply the equalizer. Try again.");
      }).finally(() => { if (!cancelled) setApplying(false); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [available, gains, mediaId, ready, retry, service]);

  return <div ref={root} className="lp-player-equalizer-control" data-player-hold-open={open || undefined}
    onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); onOpenChange(false); trigger.current?.focus();
      }
    }}>
    <button ref={trigger} type="button" className="lp-player-icon-button lp-player-shortcut"
      aria-label="Equalizer" aria-expanded={open} aria-controls={popupId}
      title={`Equalizer: ${preset}`} onClick={() => onOpenChange(!open)}>
      <SlidersHorizontal size={22} strokeWidth={1.8} />
    </button>
    {open && <div id={popupId} className="lp-player-equalizer-popover" role="group" aria-label="Audio equalizer" data-player-overlay>
      <div className="lp-player-equalizer-heading"><strong>Equalizer</strong>
        <button type="button" onClick={() => void setGains([...PRESETS.Flat])} disabled={!available || !ready}>Reset</button>
      </div>
      {!available && <p>Equalizer is available with native playback.</p>}
      {available && !ready && <p>Equalizer will be available when the video opens.</p>}
      <fieldset disabled={!available || !ready}>
        <label className="lp-player-equalizer-preset">Preset
          <select aria-label="Equalizer preset" value={preset} onChange={(event) => void setGains([...PRESETS[event.target.value]])}>
            {Object.keys(PRESETS).map((name) => <option key={name}>{name}</option>)}
            {preset === "Custom" && <option disabled>Custom</option>}
          </select>
        </label>
        {BANDS.map((band, index) => <label key={band} className="lp-player-equalizer-band">
          <span>{band}</span>
          <input type="range" min={-12} max={12} step={1} value={gains[index]}
            aria-label={`${band} gain`} aria-valuetext={`${gains[index]} decibels`}
            onChange={(event) => {
              const gain = Number(event.currentTarget.value);
              void setGains((current) => current.map((value, i) => i === index ? gain : value) as EqualizerGains);
            }} />
          <output>{gains[index] > 0 ? "+" : ""}{gains[index]} dB</output>
        </label>)}
      </fieldset>
      {error || saveError ? <div className="lp-player-equalizer-status" role="alert">{[error, saveError].filter(Boolean).join(" ")}
        <button type="button" onClick={() => {
          if (error) setRetry((value) => value + 1);
          if (saveError) void setGains((current) => current);
        }}>Retry</button>
      </div> : <p className="lp-player-equalizer-status" aria-live="polite">{available && ready ? applying ? "Applying…" : saveStatus === "saving" ? "Saving…" : "Applied" : "−12 to +12 dB"}</p>}
    </div>}
  </div>;
}
