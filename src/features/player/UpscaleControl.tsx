import { useEffect, useId, useRef } from "react";
import { Sparkles } from "lucide-react";
import { useAtomValue, useSetAtom } from "jotai";
import {
  persistUpscalePresetAtom,
  settingsAtom,
  upscaleSaveStatusAtom,
} from "../../app/state/appAtoms";
import type { PlaybackUpscaleState, VideoUpscalePreset } from "../../types";
import type { PlaybackSnapshot } from "./playerTypes";

const PRESETS: readonly { value: VideoUpscalePreset; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "balanced", label: "Balanced" },
  { value: "auto", label: "Auto" },
];

function presetLabel(preset: VideoUpscalePreset): string {
  switch (preset) {
    case "off":
      return "Off";
    case "balanced":
      return "Balanced";
    case "auto":
      return "Auto";
  }
}

function statusSummary(
  available: boolean,
  ready: boolean,
  state: PlaybackUpscaleState | null,
): string {
  if (!available || state?.effectiveProfile === "unavailable") {
    return "Unavailable in compatibility mode";
  }
  if (!ready || !state) {
    return "Ready when video plays";
  }
  switch (state.status) {
    case "active":
      return "Active";
    case "checkingPerformance":
      return "Checking playback…";
    case "notEnlarging":
      return "Inactive — already at native resolution";
    case "ineligibleDecoder":
      return "Inactive — requires hardware decoding";
    case "reducedForSmoothPlayback":
      return "Paused for smooth playback";
    case "failed":
      return "Could not enable upscaling";
    case "unavailable":
      return "Unavailable in compatibility mode";
    case "off":
      return "Off";
  }
}

export function UpscaleControl({
  ready,
  available,
  upscaleState,
  open,
  onOpenChange,
  onSelectPreset,
}: {
  ready: boolean;
  available: boolean;
  upscaleState: PlaybackUpscaleState | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPreset: (preset: VideoUpscalePreset) => Promise<PlaybackSnapshot | null>;
}) {
  const savedPreset = useAtomValue(settingsAtom).upscalePreset;
  const persistPreset = useSetAtom(persistUpscalePresetAtom);
  const saveStatus = useAtomValue(upscaleSaveStatusAtom);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(onOpenChange);
  dismiss.current = onOpenChange;
  const popupId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        dismiss.current(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const summary = statusSummary(available, ready, upscaleState);
  const applyError = available && upscaleState?.status === "failed"
    ? upscaleState.error ?? "Could not enable upscaling."
    : null;
  const saveError = saveStatus === "error"
    ? "Could not save upscaling preference."
    : null;
  const canRetryAuto = available && ready && savedPreset === "auto" &&
    upscaleState?.status === "reducedForSmoothPlayback";

  const handleSelect = (nextPreset: VideoUpscalePreset) => {
    void persistPreset(nextPreset);
    if (available) {
      void onSelectPreset(nextPreset);
    }
  };

  return (
    <div
      ref={root}
      className="lp-player-upscale-control"
      data-player-hold-open={open || undefined}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onOpenChange(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="lp-player-icon-button lp-player-shortcut"
        aria-label="Video upscaling"
        aria-expanded={open}
        aria-controls={popupId}
        title={`Video upscaling: ${presetLabel(savedPreset)} (${summary})`}
        onClick={() => onOpenChange(!open)}
      >
        <Sparkles size={22} strokeWidth={1.8} />
      </button>
      {open && (
        <div
          id={popupId}
          className="lp-player-upscale-popover"
          role="group"
          aria-label="Video upscaling"
          data-player-overlay
        >
          <div className="lp-player-upscale-heading">
            <strong>Upscaling</strong>
            {canRetryAuto && (
              <button
                type="button"
                onClick={() => void onSelectPreset("auto")}
              >
                Retry Auto
              </button>
            )}
          </div>
          <fieldset disabled={!available}>
            <div className="lp-player-upscale-options" role="group" aria-label="Upscaling preset">
              {PRESETS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={savedPreset === option.value}
                  onClick={() => handleSelect(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
          {applyError || saveError ? (
            <div className="lp-player-upscale-status lp-player-upscale-warning" role="alert">
              <span>{[applyError, saveError].filter(Boolean).join(" ")}</span>
              <button
                type="button"
                onClick={() => {
                  if (applyError && available) void onSelectPreset(savedPreset);
                  if (saveError) void persistPreset(savedPreset);
                }}
              >
                Retry
              </button>
            </div>
          ) : (
            <p className="lp-player-upscale-status" aria-live="polite">
              {saveStatus === "saving" ? "Saving…" : summary}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
