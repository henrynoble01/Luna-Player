import { useEffect, useId, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import {
  audioCleanupSaveStatusAtom,
  equalizerSaveStatusAtom,
  persistAudioCleanupAtom,
  persistEqualizerGainsAtom,
  settingsAtom,
} from "../../app/state/appAtoms";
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
  const settings = useAtomValue(settingsAtom);
  const gains = settings.equalizerGains;
  const noiseReduction = settings.audioNoiseReduction;
  const dialogueClarity = settings.audioDialogueClarity;
  const setGains = useSetAtom(persistEqualizerGainsAtom);
  const setAudioCleanup = useSetAtom(persistAudioCleanupAtom);
  const saveStatus = useAtomValue(equalizerSaveStatusAtom);
  const cleanupSaveStatus = useAtomValue(audioCleanupSaveStatusAtom);
  const [error, setError] = useState<string | null>(null);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyingCleanup, setApplyingCleanup] = useState(false);
  const [retry, setRetry] = useState(0);
  const [cleanupRetry, setCleanupRetry] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(onOpenChange);
  dismiss.current = onOpenChange;
  const popupId = useId();
  const appliedToMedia = useRef<string | null>(null);
  const cleanupAppliedToMedia = useRef<string | null>(null);
  const preset = Object.keys(PRESETS).find((name) => PRESETS[name].every((value, i) => value === gains[i])) ?? "Custom";
  const saveError = [
    saveStatus === "error" ? "Could not save equalizer settings. Try again." : null,
    cleanupSaveStatus === "error" ? "Could not save audio cleanup settings. Try again." : null,
  ].filter(Boolean).join(" ") || null;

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

  useEffect(() => {
    if (!ready || !available || !service.playbackSetAudioCleanup) return;
    if (!noiseReduction && !dialogueClarity && cleanupAppliedToMedia.current !== mediaId) {
      setApplyingCleanup(false);
      setCleanupError(null);
      return;
    }
    let cancelled = false;
    setApplyingCleanup(true);
    setCleanupError(null);
    cleanupAppliedToMedia.current = mediaId;
    void service.playbackSetAudioCleanup(noiseReduction, dialogueClarity)
      .catch(() => {
        if (!cancelled) setCleanupError("Could not apply audio cleanup. Try again.");
      })
      .finally(() => {
        if (!cancelled) setApplyingCleanup(false);
      });
    return () => { cancelled = true; };
  }, [available, cleanupRetry, dialogueClarity, mediaId, noiseReduction, ready, service]);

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
        <div className="lp-player-audio-cleanup" role="group" aria-label="Audio cleanup">
          <button
            type="button"
            role="switch"
            aria-checked={noiseReduction}
            onClick={() => void setAudioCleanup({ audioNoiseReduction: !noiseReduction })}
          >
            <span>
              <strong>Noise reduction</strong>
              <small>Reduces hiss and low rumble</small>
            </span>
            <span className="lp-player-switch-state" aria-hidden="true">
              {noiseReduction ? "On" : "Off"}
            </span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={dialogueClarity}
            onClick={() => void setAudioCleanup({ audioDialogueClarity: !dialogueClarity })}
          >
            <span>
              <strong>Dialogue clarity</strong>
              <small>Balances quiet speech and loud peaks</small>
            </span>
            <span className="lp-player-switch-state" aria-hidden="true">
              {dialogueClarity ? "On" : "Off"}
            </span>
          </button>
        </div>
      </fieldset>
      {error || cleanupError || saveError ? <div className="lp-player-equalizer-status" role="alert">{[error, cleanupError, saveError].filter(Boolean).join(" ")}
        <button type="button" onClick={() => {
          if (error) setRetry((value) => value + 1);
          if (cleanupError) setCleanupRetry((value) => value + 1);
          if (saveStatus === "error") {
            void setGains((current) => current);
          }
          if (cleanupSaveStatus === "error") {
            void setAudioCleanup({ audioNoiseReduction: noiseReduction, audioDialogueClarity: dialogueClarity });
          }
        }}>Retry</button>
      </div> : <p className="lp-player-equalizer-status" aria-live="polite">{available && ready ? (applying || applyingCleanup) ? "Applying…" : (saveStatus === "saving" || cleanupSaveStatus === "saving") ? "Saving…" : "Applied" : "−12 to +12 dB"}</p>}
    </div>}
  </div>;
}
