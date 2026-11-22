import { Camera, Eye, EyeOff } from "lucide-react";
import { useState } from "react";

type SubtitleFormat = "ASS" | "SRT" | "VTT" | "SSA";

const FORMAT_SAMPLES: Record<
  SubtitleFormat,
  { line: string; badge: string; capturePath: string; note: string }
> = {
  ASS: {
    line: "Earth rises over the lunar horizon.",
    badge: "libass Vector Typography",
    capturePath: "/assets/captures/above-controls-ass.png",
    note: "Full ASS styling, kerning, and border effects preserved natively.",
  },
  SRT: {
    line: "The horizon slips beneath us.",
    badge: "SubRip (.srt)",
    capturePath: "/assets/captures/above-controls-SRT.png",
    note: "Crisp outline rendering optimized for bright and dark scenes.",
  },
  VTT: {
    line: "The camera follows Earth above the Moon.",
    badge: "WebVTT (.vtt)",
    capturePath: "/assets/captures/above-controls-vtt.png",
    note: "Seamless support for web-authored tracks and chapter cues.",
  },
  SSA: {
    line: "Look just above the horizon.",
    badge: "SubStation Alpha (.ssa)",
    capturePath: "/assets/captures/above-controls-ssa.png",
    note: "Restores smooth bottom baseline position when controls fade.",
  },
};

export function SubtitleChoreography() {
  const [format, setFormat] = useState<SubtitleFormat>("ASS");
  const [controlsActive, setControlsActive] = useState(true);
  const [showEngineCapture, setShowEngineCapture] = useState(false);

  const sample = FORMAT_SAMPLES[format];

  return (
    <div className="lab-section">
      <div className="lab-controls">
        <div>
          <h2 className="lab-title">Subtitle placement</h2>
          <p>Show or hide the controls to see the subtitle change position. Choose a format to inspect its rendering.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={controlsActive}
            disabled={showEngineCapture}
            onClick={() => setControlsActive((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-luna-border-strong bg-luna-surface-raised px-3 py-1.5 text-xs font-semibold text-luna-text transition hover:bg-luna-surface-hover"
          >
            {controlsActive ? <Eye className="size-3.5 text-luna-accent" /> : <EyeOff className="size-3.5" />}
            <span>{controlsActive ? "Controls Visible" : "Controls Auto-Hidden"}</span>
          </button>

          <button
            type="button"
            aria-pressed={showEngineCapture}
            onClick={() => setShowEngineCapture((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              showEngineCapture
                ? "border-luna-accent bg-luna-accent text-black"
                : "border-luna-border bg-luna-surface-raised text-luna-muted hover:text-luna-text"
            }`}
          >
            <Camera className="size-3.5" />
            <span>{showEngineCapture ? "Live Demo View" : "Real Engine Capture"}</span>
          </button>
        </div>
      </div>

      {/* Format Tabs */}
      <div className="mt-5 flex flex-wrap gap-2">
        {(["ASS", "SRT", "VTT", "SSA"] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={format === item}
            onClick={() => setFormat(item)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              format === item
                ? "border-luna-accent bg-luna-accent-soft text-luna-accent"
                : "border-luna-border bg-luna-surface-raised text-luna-muted hover:text-luna-text"
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      {/* Interactive Subtitle Stage */}
      <div className="relative mt-4 min-h-64 aspect-video max-h-[340px] w-full overflow-hidden rounded-xl border border-luna-border-strong bg-[#07090e]">
        {showEngineCapture ? (
          <img
            src={sample.capturePath}
            alt={`Luna Player ${format} subtitle engine capture`}
            className="h-full w-full object-contain bg-[#111]"
          />
        ) : (
          <div className="relative h-full w-full bg-[url(/assets/earthrise.jpg)] bg-cover bg-center">
            <div className="absolute top-3 left-3 rounded-md border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] font-medium text-[#a9dcff]">
              {sample.badge}
            </div>
            <div className="absolute top-3 right-3 rounded-md border border-white/15 bg-black/70 px-2.5 py-1 font-mono text-[11px] text-white/80">
              subtitleBottomInset: {controlsActive ? "0.18" : "0.00"}
            </div>

            {/* Dynamic Subtitle Cue */}
            <div
              className={`absolute inset-x-6 flex justify-center transition-all duration-300 ${
                controlsActive ? "bottom-20" : "bottom-6"
              }`}
            >
              <span
                className={
                  format === "ASS"
                    ? "rounded-lg border border-[#a9dcff]/40 bg-black/80 px-4 py-2 text-center text-sm font-bold tracking-wide text-white shadow-xl sm:text-base"
                    : "rounded bg-black/85 px-3.5 py-1.5 text-center text-sm font-medium text-white sm:text-base"
                }
              >
                {sample.line}
              </span>
            </div>

            {/* Simulated Control Overlay */}
            <div
              className={`absolute inset-x-0 bottom-0 border-t border-white/10 bg-black/85 px-4 py-3 backdrop-blur-md transition-all duration-300 ${
                controlsActive
                  ? "translate-y-0 opacity-100"
                  : "pointer-events-none translate-y-4 opacity-0"
              }`}
            >
              <div className="h-1.5 w-full rounded-full bg-white/15">
                <div className="h-full w-2/5 rounded-full bg-[#a9dcff]" />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-white/75">
                <span>0:10 / 0:24</span>
                
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="mt-3 text-xs text-luna-muted">
        <strong className="text-luna-text">{format} Engine Note:</strong> {sample.note}
      </p>
    </div>
  );
}

