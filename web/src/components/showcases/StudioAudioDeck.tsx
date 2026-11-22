import { AudioLines, Languages, Play, RotateCcw, Square, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const BANDS = ["100 Hz", "300 Hz", "1 kHz", "3 kHz", "10 kHz"] as const;
const BAND_FREQUENCIES = [100, 300, 1000, 3000, 10000] as const;
type EqualizerGains = [number, number, number, number, number];

const PRESETS: Record<string, EqualizerGains> = {
  Flat: [0, 0, 0, 0, 0],
  "Bass boost": [6, 3, 0, 0, 0],
  Voice: [-3, -1, 3, 4, 0],
};

function bandGain(gain: number, index: number, noiseReduction: boolean, dialogueClarity: boolean) {
  if (index === 0 && noiseReduction) return gain - 3;
  if ((index === 2 || index === 3) && dialogueClarity) return gain + 2.5;
  return gain;
}

export function StudioAudioDeck() {
  const [gains, setGains] = useState<EqualizerGains>([4, 2, 1, 3, 1]);
  const [volume, setVolume] = useState(145);
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [dialogueClarity, setDialogueClarity] = useState(true);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioError, setAudioError] = useState("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const masterGainRef = useRef<GainNode | null>(null);

  const activePreset = useMemo(() => {
    return (
      Object.keys(PRESETS).find((name) =>
        PRESETS[name].every((val, idx) => val === gains[idx]),
      ) ?? "Custom"
    );
  }, [gains]);

  // Update live Web Audio nodes whenever sliders change
  useEffect(() => {
    filtersRef.current.forEach((filter, idx) => {
      if (filter) {
        filter.gain.value = bandGain(gains[idx], idx, noiseReduction, dialogueClarity);
      }
    });
    if (masterGainRef.current) {
      masterGainRef.current.gain.value = Math.min(2, volume / 100) * 0.08;
    }
  }, [dialogueClarity, gains, noiseReduction, volume]);

  // Cleanup Web Audio on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, []);

  const toggleLiveAudio = () => {
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
      filtersRef.current = [];
      masterGainRef.current = null;
      setAudioPlaying(false);
      return;
    }

    const AudioCtx =
      typeof window !== "undefined"
        ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    setAudioError("");
    if (!AudioCtx) {
      setAudioError("Audio preview is unavailable in this browser.");
      return;
    }

    try {
      const ctx = new AudioCtx();
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "triangle";
      osc2.type = "sine";
      osc1.frequency.value = 110;
      osc2.frequency.value = 220;

      const filterChain = BAND_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type = "peaking";
        filter.frequency.value = freq;
        filter.Q.value = 1.1;
        filter.gain.value = bandGain(gains[idx], idx, noiseReduction, dialogueClarity);
        return filter;
      });

      const masterGain = ctx.createGain();
      masterGain.gain.value = Math.min(2, volume / 100) * 0.08;

      osc1.connect(filterChain[0]);
      osc2.connect(filterChain[0]);
      for (let i = 0; i < filterChain.length - 1; i++) {
        filterChain[i].connect(filterChain[i + 1]);
      }
      filterChain[filterChain.length - 1].connect(masterGain);
      masterGain.connect(ctx.destination);

      osc1.start();
      osc2.start();

      audioCtxRef.current = ctx;
      filtersRef.current = filterChain;
      masterGainRef.current = masterGain;
      setAudioPlaying(true);
    } catch {
      setAudioError("The test tone couldn’t start. Try again.");
    }
  };

  // Animated frequency curve visualizer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const render = () => {
      tick += audioPlaying ? 0.14 : 0.04;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Baseline grid
      ctx.strokeStyle = "rgba(169, 220, 255, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      const barCount = 32;
      const gap = 4;
      const barWidth = (w - gap * (barCount - 1)) / barCount;
      const scale = Math.max(0.2, volume / 140);

      for (let i = 0; i < barCount; i++) {
        const bandIndex = Math.min(4, Math.floor((i / barCount) * 5));
        const gainBoost = (gains[bandIndex] + 12) / 24;
        const clarityLift = dialogueClarity && (bandIndex === 2 || bandIndex === 3) ? 0.16 : 0;
        const noiseSmooth = noiseReduction && bandIndex === 0 ? -0.12 : 0;
        const motion = audioPlaying
          ? 0.25 * Math.sin(tick * 1.9 + i * 0.45) + 0.12 * Math.cos(tick * 2.7 - i * 0.3)
          : 0.08 * Math.sin(tick + i * 0.4);
        const normalized = Math.max(
          0.1,
          Math.min(0.95, (0.28 + gainBoost * 0.52 + clarityLift + noiseSmooth + motion) * scale),
        );
        const barH = normalized * (h - 16);
        const x = i * (barWidth + gap);
        const y = h - barH;

        ctx.fillStyle = volume > 100 && normalized > 0.72 ? "#6cdaa7" : "#a9dcff";
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 3);
        ctx.fill();
      }

      if (audioPlaying && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [audioPlaying, dialogueClarity, gains, noiseReduction, volume]);

  return (
    <div className="lab-section">
      <div className="lab-controls">
        <div>
          <h2 className="lab-title">Sound and dialogue</h2>
          <p>Play the test tone and adjust the five frequency bands. Try the Voice preset to bring the middle frequencies forward.</p>
          {audioError && <p role="status">{audioError}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLiveAudio}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
              audioPlaying
                ? "border-luna-success/50 bg-luna-success/15 text-luna-success"
                : "border-luna-border-strong bg-luna-surface-raised text-luna-text hover:bg-luna-surface-hover"
            }`}
          >
            {audioPlaying ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
            <span>{audioPlaying ? "Stop test tone" : "Play test tone"}</span>
          </button>

          <button
            type="button"
            onClick={() => setGains([...PRESETS.Flat])}
            aria-label="Reset equalizer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-luna-border bg-luna-surface-raised px-3 py-2 text-xs font-medium text-luna-muted transition hover:text-luna-text"
          >
            <RotateCcw className="size-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Spectrum Canvas */}
      <div className="mt-5 rounded-xl border border-luna-border bg-[#05070a] p-4">
        <div className="mb-2 flex items-center justify-between text-xs text-[#b0b0b0]">
          <span className="inline-flex items-center gap-1.5 font-medium text-white">
            <AudioLines className="size-3.5 text-[#a9dcff]" />
            Equalizer preview ({activePreset})
          </span>
          <span className="font-mono text-[#a9dcff]">
            Output Gain: {volume}% {volume > 100 ? "(Overdrive Active)" : ""}
          </span>
        </div>
        <canvas ref={canvasRef} width={720} height={110} className="h-28 w-full" />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-12">
        {/* Left: 5-Band EQ */}
        <div className="rounded-xl border border-luna-border bg-luna-surface-raised p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-luna-text">Equalizer Curve</span>
            <label className="flex items-center gap-2 text-xs text-luna-muted">
              <span>Preset</span>
              <select
                aria-label="Studio equalizer preset"
                value={activePreset}
                onChange={(e) => {
                  const selected = PRESETS[e.currentTarget.value];
                  if (selected) setGains([...selected]);
                }}
                className="rounded-lg border border-luna-border bg-luna-surface px-2.5 py-1 text-xs font-medium text-luna-text"
              >
                {Object.keys(PRESETS).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                {activePreset === "Custom" && (
                  <option value="Custom" disabled>
                    Custom
                  </option>
                )}
              </select>
            </label>
          </div>

          <div className="mt-4 space-y-3">
            {BANDS.map((band, idx) => (
              <label key={band} className="grid grid-cols-[64px_1fr_54px] items-center gap-3 text-xs">
                <span className="font-medium text-luna-muted">{band}</span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={gains[idx]}
                  aria-label={`${band} gain slider`}
                  onChange={(e) => {
                    const nextVal = Number(e.currentTarget.value);
                    setGains((prev) =>
                      prev.map((v, i) => (i === idx ? nextVal : v)) as EqualizerGains,
                    );
                  }}
                  className="h-1.5 w-full cursor-pointer accent-luna-accent"
                />
                <output className="text-right font-mono text-luna-text">
                  {gains[idx] > 0 ? "+" : ""}
                  {gains[idx]} dB
                </output>
              </label>
            ))}
          </div>
        </div>

        {/* Right: Audio Cleanup & 200% Wheel Boost */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <div
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 5 : -5;
              setVolume((v) => Math.max(0, Math.min(200, v + delta)));
            }}
            className="rounded-xl border border-luna-border bg-luna-surface-raised p-4"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-luna-text">
                <Volume2 className="size-4 text-luna-accent" />
                200% Software Volume Wheel
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-xs font-semibold ${
                  volume > 100
                    ? "bg-luna-accent-soft text-luna-accent"
                    : "bg-luna-surface text-luna-muted"
                }`}
              >
                {volume}%
              </span>
            </div>
            <p className="mt-1 text-xs text-luna-muted">
              Scroll inside this card or drag the slider to amplify quiet dialogue past 100%.
            </p>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              value={volume}
              aria-label="Volume boost level"
              onChange={(e) => setVolume(Number(e.currentTarget.value))}
              className="mt-3 h-1.5 w-full cursor-pointer accent-luna-accent"
            />
            <div className="mt-1.5 flex justify-between text-[10px] font-mono text-luna-dim">
              <span>0%</span>
              <span>100% Native</span>
              <span className="text-luna-accent">200% Boost</span>
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-luna-border bg-luna-surface-raised p-4">
            <p className="text-xs font-semibold text-luna-text">Audio Cleanup Filters</p>
            <button
              type="button"
              role="switch"
              aria-checked={noiseReduction}
              onClick={() => setNoiseReduction((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-luna-border bg-luna-surface px-3 py-2 text-left transition hover:border-luna-border-strong"
            >
              <div>
                <p className="text-xs font-semibold text-luna-text">Noise reduction</p>
                <p className="text-[11px] text-luna-muted">Reduces hiss and low-frequency rumble</p>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  noiseReduction
                    ? "bg-luna-success/15 text-luna-success"
                    : "bg-luna-surface-raised text-luna-dim"
                }`}
              >
                {noiseReduction ? "Active" : "Off"}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={dialogueClarity}
              onClick={() => setDialogueClarity((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-luna-border bg-luna-surface px-3 py-2 text-left transition hover:border-luna-border-strong"
            >
              <div className="flex items-start gap-2">
                <Languages className="mt-0.5 size-3.5 text-luna-accent" />
                <div>
                  <p className="text-xs font-semibold text-luna-text">Dialogue clarity</p>
                  <p className="text-[11px] text-luna-muted">Lifts spoken vocals in dense mixes</p>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  dialogueClarity
                    ? "bg-luna-success/15 text-luna-success"
                    : "bg-luna-surface-raised text-luna-dim"
                }`}
              >
                {dialogueClarity ? "Active" : "Off"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
