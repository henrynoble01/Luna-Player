import { Repeat, Repeat1 } from "lucide-react";

export type RepeatMode = "off" | "one" | "all";
const MODES: RepeatMode[] = ["off", "one", "all"];
const LABELS = { off: "Off", one: "One", all: "All" };

export function RepeatControl({ mode, onChange }: {
  mode: RepeatMode;
  onChange: (mode: RepeatMode) => void;
}) {
  const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  const Icon = mode === "one" ? Repeat1 : Repeat;
  return <button type="button" className="lp-player-icon-button lp-player-shortcut"
    aria-label={`Repeat: ${LABELS[mode]}`} aria-pressed={mode !== "off"}
    title={`Repeat ${LABELS[mode].toLowerCase()} · Click for ${LABELS[next].toLowerCase()}`}
    onClick={() => onChange(next)}>
    <Icon size={22} strokeWidth={1.8} />
  </button>;
}
