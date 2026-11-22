import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  Gauge,
  Grid2x2,
  History,
  Home,
  Languages,
  List,
  Maximize2,
  Minimize2,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Video,
  Volume2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEMO_AUDIO_TRACKS,
  DEMO_FOLDERS,
  DEMO_MEDIA,
  DEMO_SUBTITLE_TRACKS,
  formatBytes,
  formatDuration,
  type DemoMediaItem,
} from "../../data/demoCatalog";
import { useAppUi } from "../context/AppUiContext";
import { LunaMark } from "../icons/LunaLogo";

type AppScreen = "player" | "library" | "folders" | "history" | "settings";
type SizingMode = "fit" | "fill" | "stretch";
type RepeatMode = "off" | "all" | "one";
type DensityMode = "compact" | "comfortable" | "large";
type QueueSortField = "playlist" | "name" | "duration";

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.25, 1.5, 2, 4] as const;

function CinemaStageCanvas({
  media,
  isPlaying,
  speed,
  positionMs,
  sizingMode,
  subtitleText,
  subtitleFormat,
  controlsVisible,
  upscaleActive,
}: {
  media: DemoMediaItem;
  isPlaying: boolean;
  speed: number;
  positionMs: number;
  sizingMode: SizingMode;
  subtitleText: string | null;
  subtitleFormat: string | null;
  controlsVisible: boolean;
  upscaleActive: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      if (isPlaying) {
        phaseRef.current += dt * speed;
      }

      const t = phaseRef.current + positionMs / 6000;
      const w = canvas.width;
      const h = canvas.height;
      const [bg, mid, accent] = media.palette;

      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, bg);
      grad.addColorStop(0.55, mid);
      grad.addColorStop(1, "#04060c");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle atmospheric light sweep
      const orbX = w * (0.52 + 0.14 * Math.sin(t * 0.65));
      const orbY = h * (0.44 + 0.08 * Math.cos(t * 0.45));
      const radial = ctx.createRadialGradient(orbX, orbY, 12, orbX, orbY, w * 0.46);
      radial.addColorStop(0, `${accent}55`);
      radial.addColorStop(0.45, `${accent}18`);
      radial.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, w, h);

      // Motion stars / cinema particles
      for (let i = 0; i < 36; i++) {
        const px = ((i * 97 + t * (16 + (i % 5) * 7)) % (w + 40)) - 20;
        const py = ((i * 53 + Math.sin(t * 0.6 + i) * 14) % h + h) % h;
        const radius = (i % 3) + 0.8;
        ctx.fillStyle = i % 4 === 0 ? accent : "rgba(255,255,255,0.55)";
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Stylized horizon / waveform ribbon
      ctx.save();
      ctx.strokeStyle = `${accent}aa`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 16) {
        const y =
          h * 0.66 +
          Math.sin(x * 0.012 + t * 1.4) * 18 +
          Math.cos(x * 0.024 - t * 0.9) * 10;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Central cinematic focal geometry
      ctx.translate(orbX, orbY);
      ctx.rotate(t * 0.22);
      ctx.strokeStyle = `${accent}88`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, 0, 96, 32, 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 42, 0, Math.PI * 2);
      ctx.fillStyle = `${accent}24`;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Letterbox cinematic framing for "fit"
      if (sizingMode === "fit") {
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.fillRect(0, 0, w, 22);
        ctx.fillRect(0, h - 22, w, 22);
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, media.palette, positionMs, sizingMode, speed]);

  const canvasAspectClass =
    sizingMode === "fill"
      ? "scale-110 object-cover"
      : sizingMode === "stretch"
        ? "scale-x-115 scale-y-105 object-fill"
        : "object-contain";

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        width={960}
        height={540}
        className={`h-full w-full transition-transform duration-300 ${canvasAspectClass}`}
      />

      <div className="pointer-events-none absolute top-4 left-4 flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-white/15 bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
          {media.resolution} · {media.codec} · {media.fps} fps
        </span>
        {upscaleActive && (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dcff]/40 bg-[#a9dcff]/15 px-2.5 py-1 text-[11px] font-medium text-[#a9dcff] backdrop-blur-md">
            <Sparkles className="size-3" />
            Auto upscale
          </span>
        )}
      </div>

      {subtitleText && (
        <div
          className={`pointer-events-none absolute inset-x-6 flex justify-center transition-all duration-300 ${
            controlsVisible ? "bottom-24" : "bottom-7"
          }`}
        >
          <div
            className={
              subtitleFormat === "ASS"
                ? "rounded-lg border border-[#a9dcff]/35 bg-black/75 px-4 py-1.5 text-center text-sm font-semibold tracking-wide text-white shadow-lg backdrop-blur-sm sm:text-base"
                : "rounded bg-black/80 px-3.5 py-1 text-center text-sm font-medium text-white"
            }
          >
            {subtitleText}
          </div>
        </div>
      )}
    </div>
  );
}

export function InteractiveAppShowcase({ initialScreen = "player" }: { initialScreen?: AppScreen }) {
  const { theme, setTheme } = useAppUi();
  const [screen, setScreen] = useState<AppScreen>(initialScreen);
  const [selectedMediaId, setSelectedMediaId] = useState(DEMO_MEDIA[0].id);
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(DEMO_MEDIA[0].resumePositionMs ?? 120_000);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(125);
  const [sizingMode, setSizingMode] = useState<SizingMode>("fit");
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [queueOpen, setQueueOpen] = useState(true);
  const [queueSortField, setQueueSortField] = useState<QueueSortField>("playlist");
  const [queueSortAsc, setQueueSortAsc] = useState(true);
  const [activePopover, setActivePopover] = useState<
    "speed" | "audio" | "subtitle" | "upscale" | null
  >(null);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<number>(1);
  const [selectedSubtitleTrackId, setSelectedSubtitleTrackId] = useState<number | null>(null);
  const [upscaleEnabled, setUpscaleEnabled] = useState(true);
  const [showResumeBanner, setShowResumeBanner] = useState(false);
  
  const [isExpandedWindow, setIsExpandedWindow] = useState(false);

  // Library state
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryViewMode, setLibraryViewMode] = useState<"grid" | "list">("grid");
  const [density, setDensity] = useState<DensityMode>("comfortable");
  const [activeFolderFilter, setActiveFolderFilter] = useState<string>("all");
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [dialogueClarity, setDialogueClarity] = useState(true);

  const currentMedia = useMemo(
    () => DEMO_MEDIA.find((item) => item.id === selectedMediaId) ?? DEMO_MEDIA[0],
    [selectedMediaId],
  );

  useEffect(() => {
    if (!isPlaying || screen !== "player") return;
    const interval = setInterval(() => {
      setPositionMs((prev) => {
        const next = prev + 250 * speed;
        if (next >= currentMedia.durationMs) {
          if (repeatMode === "one") return 0;
          const idx = DEMO_MEDIA.findIndex((m) => m.id === currentMedia.id);
          const nextItem = DEMO_MEDIA[(idx + 1) % DEMO_MEDIA.length];
          if (repeatMode === "all" || idx < DEMO_MEDIA.length - 1) {
            setSelectedMediaId(nextItem.id);
            return 0;
          }
          setIsPlaying(false);
          return currentMedia.durationMs;
        }
        return next;
      });
    }, 250);
    return () => clearInterval(interval);
  }, [currentMedia.durationMs, currentMedia.id, isPlaying, repeatMode, screen, speed]);

  const sortedQueue = useMemo(() => {
    const copy = [...DEMO_MEDIA];
    if (queueSortField === "name") {
      copy.sort((a, b) => a.fileName.localeCompare(b.fileName));
    } else if (queueSortField === "duration") {
      copy.sort((a, b) => a.durationMs - b.durationMs);
    }
    if (queueSortField !== "playlist" && !queueSortAsc) {
      copy.reverse();
    }
    return copy;
  }, [queueSortAsc, queueSortField]);

  const filteredLibraryMedia = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return DEMO_MEDIA.filter((item) => {
      const folderOk =
        activeFolderFilter === "all" || item.folderPath === activeFolderFilter;
      const queryOk =
        !q ||
        item.fileName.toLowerCase().includes(q) ||
        item.codec.toLowerCase().includes(q) ||
        item.folderName.toLowerCase().includes(q);
      return folderOk && queryOk;
    });
  }, [activeFolderFilter, libraryQuery]);

  const selectAndPlayMedia = (media: DemoMediaItem) => {
    setSelectedMediaId(media.id);
    setPositionMs(media.resumePositionMs ?? 0);
    setShowResumeBanner(Boolean(media.resumePositionMs));
    setIsPlaying(true);
    setScreen("player");
    setActivePopover(null);
  };

  const activeSubtitle = useMemo(
    () => DEMO_SUBTITLE_TRACKS.find((t) => t.id === selectedSubtitleTrackId) ?? null,
    [selectedSubtitleTrackId],
  );

  const cycleSizing = () => {
    const order: SizingMode[] = ["fit", "fill", "stretch"];
    const next = order[(order.indexOf(sizingMode) + 1) % order.length];
    setSizingMode(next);
  };

  const cycleRepeat = () => {
    const order: RepeatMode[] = ["off", "all", "one"];
    setRepeatMode(order[(order.indexOf(repeatMode) + 1) % order.length]);
  };

  const gridColumnsClass =
    density === "compact"
      ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
      : density === "large"
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  const sidebarItems: { id: AppScreen; label: string; icon: typeof Home }[] = [
    { id: "player", label: "Now Playing", icon: Video },
    { id: "library", label: "Library", icon: Home },
    { id: "folders", label: "Folders", icon: Folder },
    { id: "history", label: "History", icon: History },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const currentIdx = sortedQueue.findIndex((m) => m.id === currentMedia.id);

  return (
    <div
      className={`relative overflow-hidden rounded-lg border border-luna-border-strong bg-luna-surface shadow-[var(--luna-shadow)] transition-all duration-300 ${
        isExpandedWindow ? "ring-2 ring-luna-accent/40" : ""
      }`}
    >
      {/* Window Titlebar + Interactive Mode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-luna-border bg-luna-surface-raised px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-luna-text">
            <LunaMark className="size-3.5 text-luna-accent" />
            <span>Player preview</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Showcase preview modes">
          {sidebarItems.map((tab) => {
            const Icon = tab.icon;
            const active = screen === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setScreen(tab.id);
                  setActivePopover(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium transition ${
                  active
                    ? "border border-luna-accent bg-luna-accent text-black"
                    : "border border-luna-border bg-luna-surface text-luna-muted hover:text-luna-text"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsExpandedWindow((v) => !v)}
            aria-label={isExpandedWindow ? "Restore compact frame" : "Expand preview frame"}
            className="ml-1 hidden rounded-lg border border-luna-border bg-luna-surface p-1.5 text-luna-muted transition hover:text-luna-text sm:inline-flex"
          >
            {isExpandedWindow ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
        </div>
      </div>

      {/* App Shell Body */}
      <div
        className={`flex flex-col overflow-hidden md:flex-row ${
          isExpandedWindow ? "min-h-[560px]" : "min-h-[470px]"
        }`}
      >
        {/* Left Sidebar (Queue in Player Mode, Nav Rail) */}
        {screen === "player" && <aside className="order-2 md:order-none flex shrink-0 flex-col border-b border-luna-border bg-luna-surface md:w-64 md:border-r md:border-b-0">
          {screen === "player" && (
            <div className="flex items-center justify-between border-b border-luna-border px-3 py-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-luna-text">
                <span>Play queue</span>
                <span className="rounded bg-luna-surface-raised px-1.5 py-0.5 text-[11px] text-luna-muted">
                  {sortedQueue.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQueueOpen((v) => !v)}
                aria-label={queueOpen ? "Collapse queue" : "Expand queue"}
                className="rounded p-1 text-luna-muted transition hover:bg-luna-surface-hover hover:text-luna-text"
              >
                {queueOpen ? (
                  <PanelLeftClose className="size-4" />
                ) : (
                  <PanelLeftOpen className="size-4" />
                )}
              </button>
            </div>
          )}

          {queueOpen && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-luna-border px-3 py-2">
                <label className="flex items-center gap-1.5 text-[11px] text-luna-muted">
                  <span>Sort</span>
                  <select
                    aria-label="Sort queue by"
                    value={queueSortField}
                    onChange={(e) => setQueueSortField(e.target.value as QueueSortField)}
                    className="rounded border border-luna-border bg-luna-surface-raised px-1.5 py-0.5 text-[11px] text-luna-text"
                  >
                    <option value="playlist">Playlist order</option>
                    <option value="name">Name</option>
                    <option value="duration">Duration</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={queueSortField === "playlist"}
                  onClick={() => setQueueSortAsc((v) => !v)}
                  aria-label="Toggle queue sort direction"
                  className="rounded border border-luna-border px-2 py-0.5 text-[11px] text-luna-muted disabled:opacity-40"
                >
                  {queueSortAsc ? "↑" : "↓"}
                </button>
              </div>
              <ol className="max-h-56 flex-1 space-y-1 overflow-y-auto p-2 md:max-h-none">
                {sortedQueue.map((item, idx) => {
                  const active = item.id === currentMedia.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => selectAndPlayMedia(item)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? "border border-luna-accent/40 bg-luna-accent-soft text-luna-text"
                            : "border border-transparent text-luna-muted hover:bg-luna-surface-hover hover:text-luna-text"
                        }`}
                      >
                        <span className="w-4 text-center font-mono text-[11px] text-luna-dim">
                          {idx + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {item.fileName}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-luna-dim">
                          {formatDuration(item.durationMs)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </aside>}

        {/* Main Interactive Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col bg-luna-canvas">
          {screen === "player" && (
            <div
              className="relative flex flex-1 flex-col justify-between bg-black text-white"
              onKeyDown={(event) => { if (event.key === "Escape") setActivePopover(null); }}
            >
              {/* Player Header Bar */}
              <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#090909]/95 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setScreen("library")}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-white/90 transition hover:bg-white/10"
                  >
                    <ChevronLeft className="size-3.5" />
                    <span>Library</span>
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {currentMedia.fileName}
                    </p>
                    <p className="truncate text-[11px] text-[#b0b0b0]">
                      {currentMedia.folderPath} · {currentMedia.sceneTag}
                    </p>
                  </div>
                </div>


              </div>

              {/* Cinema Viewport */}
              <div className="relative min-h-[250px] flex-1">
                <CinemaStageCanvas
                  media={currentMedia}
                  isPlaying={isPlaying}
                  speed={speed}
                  positionMs={positionMs}
                  sizingMode={sizingMode}
                  subtitleText={
                    activeSubtitle
                      ? activeSubtitle.format === "ASS"
                        ? "The horizon drifts into view."
                        : `[${activeSubtitle.format}] The horizon drifts into view.`
                      : null
                  }
                  subtitleFormat={activeSubtitle?.format ?? null}
                  controlsVisible
                  upscaleActive={upscaleEnabled}
                />

                {/* Resume Banner */}
                {showResumeBanner && currentMedia.resumePositionMs && (
                  <div className="absolute top-4 right-4 z-10 flex items-center gap-2.5 rounded-xl border border-white/15 bg-[#0b0b0b]/90 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
                    <span className="text-white/90">
                      Resumed at{" "}
                      <strong className="text-[#a9dcff]">
                        {formatDuration(currentMedia.resumePositionMs)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPositionMs(0);
                        setShowResumeBanner(false);
                      }}
                      className="rounded border border-white/20 px-2 py-0.5 text-[11px] text-white/85 transition hover:bg-white/10"
                    >
                      Start over
                    </button>
                  </div>
                )}

                {/* Popover Panels */}
                {activePopover === "speed" && (
                  <div className="absolute right-4 bottom-4 z-20 w-52 rounded-xl border border-white/15 bg-[#0e0e0e]/95 p-3 shadow-2xl backdrop-blur-xl">
                    <p className="text-xs font-semibold text-white">Playback speed</p>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {SPEED_OPTIONS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => {
                            setSpeed(rate);
                            setActivePopover(null);
                          }}
                          className={`rounded-md py-1 text-xs font-medium transition ${
                            speed === rate
                              ? "bg-[#a9dcff] text-black"
                              : "bg-white/10 text-white hover:bg-white/20"
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activePopover === "audio" && (
                  <div className="absolute right-4 bottom-4 z-20 w-72 rounded-xl border border-white/15 bg-[#0e0e0e]/95 p-3 shadow-2xl backdrop-blur-xl">
                    <p className="text-xs font-semibold text-white">Audio tracks</p>
                    <div className="mt-2 space-y-1">
                      {DEMO_AUDIO_TRACKS.map((track) => (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => {
                            setSelectedAudioTrackId(track.id);
                            setActivePopover(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                            selectedAudioTrackId === track.id
                              ? "bg-[#a9dcff]/20 text-[#a9dcff]"
                              : "text-white/85 hover:bg-white/10"
                          }`}
                        >
                          <span className="truncate">{track.label}</span>
                          {selectedAudioTrackId === track.id && <Check className="size-3.5" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activePopover === "subtitle" && (
                  <div className="absolute right-4 bottom-4 z-20 w-72 rounded-xl border border-white/15 bg-[#0e0e0e]/95 p-3 shadow-2xl backdrop-blur-xl">
                    <p className="text-xs font-semibold text-white">Subtitle tracks</p>
                    <div className="mt-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSubtitleTrackId(null);
                          setActivePopover(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          selectedSubtitleTrackId === null
                            ? "bg-[#a9dcff]/20 text-[#a9dcff]"
                            : "text-white/85 hover:bg-white/10"
                        }`}
                      >
                        <span>Off</span>
                        {selectedSubtitleTrackId === null && <Check className="size-3.5" />}
                      </button>
                      {DEMO_SUBTITLE_TRACKS.map((track) => (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => {
                            setSelectedSubtitleTrackId(track.id);
                            setActivePopover(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                            selectedSubtitleTrackId === track.id
                              ? "bg-[#a9dcff]/20 text-[#a9dcff]"
                              : "text-white/85 hover:bg-white/10"
                          }`}
                        >
                          <span className="truncate">{track.label}</span>
                          {selectedSubtitleTrackId === track.id && <Check className="size-3.5" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Player Controls Footer */}
              <div className="border-t border-white/10 bg-[#090909]/95 px-4 py-3">
                {/* Seek Bar */}
                <div className="flex items-center gap-3">
                  <span className="w-12 font-mono text-[11px] text-[#b0b0b0]">
                    {formatDuration(positionMs)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={currentMedia.durationMs}
                    value={Math.min(positionMs, currentMedia.durationMs)}
                    aria-label="Seek timeline"
                    onChange={(e) => setPositionMs(Number(e.currentTarget.value))}
                    className="h-1.5 flex-1 cursor-pointer accent-[#a9dcff]"
                  />
                  <span className="w-12 text-right font-mono text-[11px] text-[#b0b0b0]">
                    {formatDuration(currentMedia.durationMs)}
                  </span>
                </div>

                {/* Transport & Feature Row */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous video"
                      onClick={() => {
                        const prev =
                          sortedQueue[
                            (currentIdx - 1 + sortedQueue.length) % sortedQueue.length
                          ];
                        selectAndPlayMedia(prev);
                      }}
                      className="rounded-lg p-1.5 text-white/80 transition hover:bg-white/10 hover:text-white"
                    >
                      <SkipBack className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Skip back 10 seconds"
                      onClick={() => setPositionMs((p) => Math.max(0, p - 10_000))}
                      className="rounded-lg p-1.5 text-white/80 transition hover:bg-white/10 hover:text-white"
                    >
                      <RotateCcw className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={isPlaying ? "Pause preview" : "Play preview"}
                      onClick={() => setIsPlaying((p) => !p)}
                      className="mx-1 grid size-9 place-items-center rounded-full bg-[#a9dcff] text-black transition hover:bg-[#7fc4ee]"
                    >
                      {isPlaying ? <Pause className="size-4" /> : <Play className="size-4 ml-0.5" />}
                    </button>
                    <button
                      type="button"
                      aria-label="Skip forward 10 seconds"
                      onClick={() =>
                        setPositionMs((p) => Math.min(currentMedia.durationMs, p + 10_000))
                      }
                      className="rounded-lg p-1.5 text-white/80 transition hover:bg-white/10 hover:text-white"
                    >
                      <RotateCw className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next video"
                      onClick={() => {
                        const next = sortedQueue[(currentIdx + 1) % sortedQueue.length];
                        selectAndPlayMedia(next);
                      }}
                      className="rounded-lg p-1.5 text-white/80 transition hover:bg-white/10 hover:text-white"
                    >
                      <SkipForward className="size-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setVolume((v) => (v >= 200 ? 100 : v + 25))}
                      title="Volume boost up to 200%"
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                        volume > 100
                          ? "border-[#a9dcff]/45 bg-[#a9dcff]/15 text-[#a9dcff]"
                          : "border-white/15 bg-white/5 text-white/85"
                      }`}
                    >
                      <Volume2 className="size-3.5" />
                      <span>{volume}%</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivePopover((p) => (p === "speed" ? null : "speed"))}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium text-white/90 hover:bg-white/10"
                    >
                      <Gauge className="size-3.5" />
                      <span>{speed}x</span>
                    </button>

                    <button
                      type="button"
                      onClick={cycleRepeat}
                      aria-label={`Repeat mode: ${repeatMode}`}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        repeatMode !== "off"
                          ? "border-[#a9dcff]/45 bg-[#a9dcff]/15 text-[#a9dcff]"
                          : "border-white/15 bg-white/5 text-white/85"
                      }`}
                    >
                      {repeatMode === "one" ? (
                        <Repeat1 className="size-3.5" />
                      ) : (
                        <Repeat className="size-3.5" />
                      )}
                      <span className="capitalize">{repeatMode}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivePopover((p) => (p === "audio" ? null : "audio"))}
                      aria-label="Audio tracks"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium text-white/90 hover:bg-white/10"
                    >
                      <Music2 className="size-3.5" />
                      <span className="hidden sm:inline">Audio</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActivePopover((p) => (p === "subtitle" ? null : "subtitle"))
                      }
                      aria-label="Subtitles"
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        activeSubtitle
                          ? "border-[#a9dcff]/45 bg-[#a9dcff]/15 text-[#a9dcff]"
                          : "border-white/15 bg-white/5 text-white/85"
                      }`}
                    >
                      <Subtitles className="size-3.5" />
                      <span className="hidden sm:inline">
                        {activeSubtitle ? activeSubtitle.format : "Subs"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setUpscaleEnabled((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        upscaleEnabled
                          ? "border-[#a9dcff]/45 bg-[#a9dcff]/15 text-[#a9dcff]"
                          : "border-white/15 bg-white/5 text-white/85"
                      }`}
                    >
                      <Sparkles className="size-3.5" />
                      <span>{upscaleEnabled ? "Upscale Auto" : "Upscale Off"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={cycleSizing}
                      className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium capitalize text-white/90 hover:bg-white/10"
                    >
                      {sizingMode}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {(screen === "library" || screen === "folders") && (
            <div className="flex flex-1 flex-col p-4 sm:p-5">
              {/* Library Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-luna-border pb-4">
                <div>
                  <h3 className="text-base font-semibold text-luna-text">
                    {screen === "folders" ? "Folders" : "All Videos"}
                  </h3>
                  <p className="text-xs text-luna-muted">
                    Instant virtualized catalog · Click any item to open in Player Mode
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-luna-dim" />
                    <input
                      type="search"
                      value={libraryQuery}
                      onChange={(e) => setLibraryQuery(e.currentTarget.value)}
                      placeholder="Filter titles or codecs..."
                      aria-label="Filter library items"
                      className="w-44 rounded-lg border border-luna-border bg-luna-surface-raised py-1.5 pr-2.5 pl-8 text-xs text-luna-text placeholder:text-luna-dim sm:w-52"
                    />
                  </div>

                  <div className="flex items-center gap-2 rounded-lg border border-luna-border bg-luna-surface-raised px-2.5 py-1 text-xs">
                    <span className="text-luna-muted">Density</span>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={1}
                      aria-label="Library grid density"
                      value={density === "compact" ? 0 : density === "comfortable" ? 1 : 2}
                      onChange={(e) => {
                        const val = Number(e.currentTarget.value);
                        setDensity(val === 0 ? "compact" : val === 1 ? "comfortable" : "large");
                      }}
                      className="w-16 cursor-pointer accent-luna-accent"
                    />
                    <span className="w-20 text-[11px] font-medium capitalize text-luna-accent">
                      {density}
                    </span>
                  </div>

                  <div className="inline-flex rounded-lg border border-luna-border bg-luna-surface-raised p-0.5">
                    <button
                      type="button"
                      onClick={() => setLibraryViewMode("grid")}
                      aria-label="Grid view"
                      className={`rounded-md p-1.5 ${
                        libraryViewMode === "grid"
                          ? "bg-luna-accent text-black"
                          : "text-luna-muted hover:text-luna-text"
                      }`}
                    >
                      <Grid2x2 className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryViewMode("list")}
                      aria-label="List view"
                      className={`rounded-md p-1.5 ${
                        libraryViewMode === "list"
                          ? "bg-luna-accent text-black"
                          : "text-luna-muted hover:text-luna-text"
                      }`}
                    >
                      <List className="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Folder Chips */}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setActiveFolderFilter("all")}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    activeFolderFilter === "all"
                      ? "border-luna-accent bg-luna-accent-soft text-luna-accent"
                      : "border-luna-border bg-luna-surface-raised text-luna-muted hover:text-luna-text"
                  }`}
                >
                  <FolderOpen className="size-3.5" />
                  <span>All Folders ({DEMO_MEDIA.length})</span>
                </button>
                {DEMO_FOLDERS.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => setActiveFolderFilter(folder.path)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      activeFolderFilter === folder.path
                        ? "border-luna-accent bg-luna-accent-soft text-luna-accent"
                        : "border-luna-border bg-luna-surface-raised text-luna-muted hover:text-luna-text"
                    }`}
                  >
                    <Folder className="size-3.5" />
                    <span>{folder.name}</span>
                  </button>
                ))}
              </div>

              {/* Media Grid / List */}
              {filteredLibraryMedia.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                  <p className="text-sm font-medium text-luna-text">No matching videos</p>
                  <p className="mt-1 text-xs text-luna-muted">
                    Try clearing your filter query or switching folders.
                  </p>
                </div>
              ) : libraryViewMode === "grid" ? (
                <div className={`mt-4 grid gap-3 ${gridColumnsClass}`}>
                  {filteredLibraryMedia.map((item) => {
                    const progress = item.resumePositionMs
                      ? Math.round((item.resumePositionMs / item.durationMs) * 100)
                      : item.completed
                        ? 100
                        : 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectAndPlayMedia(item)}
                        className="group overflow-hidden rounded-xl border border-luna-border bg-luna-surface text-left transition hover:border-luna-accent/60 hover:bg-luna-surface-raised"
                      >
                        <div
                          className="relative aspect-video w-full overflow-hidden p-3"
                          style={{
                            background: `linear-gradient(135deg, ${item.palette[0]}, ${item.palette[1]})`,
                          }}
                        >
                          <div
                            className="absolute inset-0 opacity-45 transition-transform duration-300 group-hover:scale-105"
                            style={{
                              background: `radial-gradient(circle at 70% 30%, ${item.palette[2]}66, transparent 60%)`,
                            }}
                          />
                          <div className="relative flex items-center justify-between">
                            <span className="rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white uppercase">
                              {item.extension}
                            </span>
                            {item.completed && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-luna-success/20 px-2 py-0.5 text-[10px] font-semibold text-luna-success">
                                <Check className="size-3" />
                                Watched
                              </span>
                            )}
                          </div>
                          <span className="absolute right-2.5 bottom-2.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
                            {formatDuration(item.durationMs)}
                          </span>
                          {progress > 0 && (
                            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                              <div
                                className="h-full bg-luna-accent"
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <div className="p-3">
                          <p className="truncate text-xs font-semibold text-luna-text">
                            {item.fileName}
                          </p>
                          <p className="mt-1 flex items-center justify-between text-[11px] text-luna-muted">
                            <span>{item.resolution} · {item.codec}</span>
                            <span>{formatBytes(item.sizeBytes)}</span>
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {filteredLibraryMedia.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectAndPlayMedia(item)}
                      className="flex w-full items-center justify-between gap-4 rounded-xl border border-luna-border bg-luna-surface px-3.5 py-2.5 text-left transition hover:border-luna-accent/50 hover:bg-luna-surface-raised"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className="grid h-11 w-20 shrink-0 place-items-center rounded-lg text-[10px] font-semibold text-white uppercase"
                          style={{
                            background: `linear-gradient(135deg, ${item.palette[0]}, ${item.palette[1]})`,
                          }}
                        >
                          {item.extension}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-luna-text">
                            {item.fileName}
                          </p>
                          <p className="truncate text-[11px] text-luna-muted">
                            {item.folderName} · {item.resolution} · {item.codec}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-4 text-xs text-luna-muted">
                        <span className="hidden sm:inline">{formatBytes(item.sizeBytes)}</span>
                        <span className="font-mono text-luna-text">
                          {formatDuration(item.durationMs)}
                        </span>
                        <ChevronRight className="size-4 text-luna-dim" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {screen === "history" && (
            <div className="flex flex-1 flex-col p-4 sm:p-5">
              <div className="border-b border-luna-border pb-4">
                <h3 className="text-base font-semibold text-luna-text">
                  Continue Watching &amp; Playback Memory
                </h3>
                <p className="text-xs text-luna-muted">
                  Exact timestamps, audio track choices, and subtitle selections persist across sessions.
                </p>
              </div>
              <div className="mt-4 space-y-3">
                {DEMO_MEDIA.filter((m) => m.resumePositionMs || m.completed).map((item) => {
                  const pct = item.completed
                    ? 100
                    : Math.round(((item.resumePositionMs ?? 0) / item.durationMs) * 100);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-luna-border bg-luna-surface p-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3.5">
                        <div
                          className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg"
                          style={{
                            background: `linear-gradient(135deg, ${item.palette[0]}, ${item.palette[1]})`,
                          }}
                        >
                          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                            <div
                              className="h-full bg-luna-accent"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-luna-text">
                            {item.fileName}
                          </p>
                          <p className="mt-0.5 flex items-center gap-2 text-xs text-luna-muted">
                            <Clock className="size-3.5 text-luna-accent" />
                            <span>
                              {item.completed
                                ? "Completed"
                                : `Resume at ${formatDuration(item.resumePositionMs ?? 0)} of ${formatDuration(item.durationMs)}`}
                            </span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectAndPlayMedia(item)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-luna-accent px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-luna-accent-strong"
                      >
                        <Play className="size-3.5" />
                        <span>{item.completed ? "Replay" : "Resume"}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {screen === "settings" && (
            <div className="flex flex-1 flex-col p-4 sm:p-5">
              <div className="border-b border-luna-border pb-4">
                <h3 className="text-base font-semibold text-luna-text">
                  Appearance &amp; Engine Preferences
                </h3>
                <p className="text-xs text-luna-muted">
                  Choose a theme for the preview and website.
                </p>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-luna-border bg-luna-surface p-4">
                  <p className="text-xs font-semibold text-luna-text">Interface Theme</p>
                  <p className="mt-1 text-xs text-luna-muted">
                    Use a dark or light background.
                  </p>
                  <div className="mt-3 flex gap-2">
                    {(["dark", "light"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setTheme(mode)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium capitalize transition ${
                          theme === mode
                            ? "border-luna-accent bg-luna-accent text-black"
                            : "border-luna-border bg-luna-surface-raised text-luna-muted hover:text-luna-text"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-luna-border bg-luna-surface p-4">
                  <p className="text-xs font-semibold text-luna-text">Audio Enhancement</p>
                  <p className="mt-1 text-xs text-luna-muted">
                    Live dialogue clarity &amp; rumble filtering across every video.
                  </p>
                  <div className="mt-3 space-y-2 text-xs">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={noiseReduction}
                      onClick={() => setNoiseReduction((v) => !v)}
                      className="flex w-full items-center justify-between rounded-lg border border-luna-border bg-luna-surface-raised px-3 py-2"
                    >
                      <span className="flex items-center gap-2 text-luna-text">
                        <SlidersHorizontal className="size-3.5 text-luna-accent" />
                        Noise reduction
                      </span>
                      <span className={noiseReduction ? "text-luna-success" : "text-luna-dim"}>
                        {noiseReduction ? "On" : "Off"}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={dialogueClarity}
                      onClick={() => setDialogueClarity((v) => !v)}
                      className="flex w-full items-center justify-between rounded-lg border border-luna-border bg-luna-surface-raised px-3 py-2"
                    >
                      <span className="flex items-center gap-2 text-luna-text">
                        <Languages className="size-3.5 text-luna-accent" />
                        Dialogue clarity
                      </span>
                      <span className={dialogueClarity ? "text-luna-success" : "text-luna-dim"}>
                        {dialogueClarity ? "On" : "Off"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
