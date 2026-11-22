import { MoveHorizontal } from "lucide-react";
import { useState } from "react";

type Preset = "off" | "balanced" | "auto";
const STATES = {
  active: ["Active", "The preview shows the detailed frame."],
  checking: [
    "Checking playback…",
    "The player samples frame timing before enabling upscaling.",
  ],
  paused: [
    "Paused for smooth playback",
    "Auto budget guard stepped down shaders to keep motion fluid.",
  ],
  native: ["At native resolution", "The source already fits the display."],
} as const;
type Status = keyof typeof STATES;

export function UpscalerComparator() {
  const [split, setSplit] = useState(52);
  const [preset, setPreset] = useState<Preset>("auto");
  const [status, setStatus] = useState<Status>("active");
  const enhanced = preset !== "off" && status === "active";

  return (
    <div className="lab-section">
      <div className="lab-controls">
        <div>
          <h2 className="lab-title">Picture detail</h2>
          <p>
            Drag across the lunar surface to compare a softened source with the
            detailed frame. This browser demo simulates the desktop presets.
          </p>
        </div>
        <div
          className="choice-group"
          role="group"
          aria-label="Upscaling preset"
        >
          {(["off", "balanced", "auto"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={preset === item}
              onClick={() => {
                setPreset(item);
                setStatus("active");
              }}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="comparison-stage">
        <img
          src="/assets/earthrise.jpg"
          alt="Earth rising above the cratered lunar horizon"
          className="soft-frame"
          loading="lazy"
        />
        <img
          src="/assets/earthrise.jpg"
          alt=""
          loading="lazy"
          className={enhanced ? "" : "soft-frame"}
          style={{ clipPath: `inset(0 0 0 ${split}%)` }}
        />
        <span className="comparison-label">Source</span>
        <span className="comparison-label output-label">
          {enhanced
            ? `Luna Upscale (${preset.toUpperCase()})`
            : "Upscaling Paused / Off"}
        </span>
        <div className="split-line" style={{ left: `${split}%` }}>
          <MoveHorizontal size={27} />
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={split}
          aria-label="Upscaling comparison split slider"
          aria-valuetext={`${split}% source`}
          onChange={(event) => setSplit(Number(event.currentTarget.value))}
        />
      </div>
      <div className="guard-controls">
        <label>
          Simulated playback state
          <select
            aria-label="Simulated playback state"
            disabled={preset === "off"}
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value as Status)}
          >
            {(Object.keys(STATES) as Status[]).map((id) => (
              <option key={id} value={id}>
                {STATES[id][0]}
              </option>
            ))}
          </select>
        </label>
        <p role="status">
          {preset === "off" ? "Upscaling is off." : STATES[status][1]}
        </p>
      </div>
    </div>
  );
}
