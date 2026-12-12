import { getCurrentWindow } from "@tauri-apps/api/window";
import { useAtomValue } from "jotai";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { settingsAtom } from "../../app/state/appAtoms";
import { PlayerSidebarContext } from "../../components/layout/PlayerSidebarContext";
import { PlayerChromeContext } from "../../components/layout/PlayerChromeContext";
import type { VideoSizingMode } from "../../types";

import { PlaybackSurface } from "./PlaybackSurface";
import { PlayerControls, VIDEO_SIZING_MODES } from "./PlayerControls";
import { PlayerHeader } from "./PlayerHeader";
import { PlayerTrackMenu } from "./PlayerTrackMenu";
import { SubtitleMenu } from "./SubtitleMenu";
import { PlaybackSpeedMenu } from "./PlaybackSpeedMenu";
import { EqualizerControl } from "./EqualizerControl";
import { UpscaleControl } from "./UpscaleControl";
import { RepeatControl, type RepeatMode } from "./RepeatControl";
import { VolumeControl } from "./VolumeControl";
import { WheelVolumeControl } from "./WheelVolumeControl";
import { SKIP_SECONDS, VOLUME_STEP } from "./playerFormatters";
import { usePlayerControlsVisibility } from "./usePlayerControlsVisibility";
import { useNativePresentation } from "./useNativePresentation";
import { PlayerQueue } from "./PlayerQueue";
import {
  sortPlayerQueue,
  type QueueSortDirection,
  type QueueSortField,
} from "./queueSorting";
import { ResumeBanner } from "./ResumeBanner";
import {
  ensureCurrentMediaInQueue,
  getQueueIndex,
  type PlaybackClockSample,
  type PlaybackErrorSubscriber,
  type PlaybackEventSubscriber,
  type PlaybackService,
  type PlayerMedia,
} from "./playerTypes";
import { usePlaybackController } from "./usePlaybackController";
import { usePlayerKeyboardShortcuts } from "./usePlayerKeyboardShortcuts";
import { usePlayerVolumeWheel } from "./usePlayerVolumeWheel";
import "./player.css";

const SKIP_FEEDBACK_MS = 650;
const SIZING_FEEDBACK_MS = 900;

export interface PlayerViewProps {
  media: PlayerMedia;
  /** Ordered playable media. The current item is added if the parent omitted it. */
  queue: readonly PlayerMedia[];
  /** Adapter around Agent 01’s typed playback commands. */
  playbackService: PlaybackService;
  /** Typed listeners for the playback_event and playback_error Tauri events. */
  subscribeToPlaybackEvent?: PlaybackEventSubscriber;
  subscribeToPlaybackError?: PlaybackErrorSubscriber;
  /** Parent owns route state and decides where Back returns. */
  onClose: () => void | Promise<void>;
  /** Parent changes the current route/media when queue navigation is requested. */
  onSelectMedia: (media: PlayerMedia) => void;
  /** Notifies the composition layer when this media reaches the end. */
  onMediaCompleted?: (mediaId: string) => void;
  onSessionSaved?: () => void;
  /** Media IDs whose playback has reached completion. */
  completedMediaIds?: ReadonlySet<string>;
  /** Optional app-owned WebView2 compatibility source supplied by playback. */
  fallbackSource?: string;
  autoPlay?: boolean;
}

export function PlayerView({
  media,
  queue,
  playbackService,
  subscribeToPlaybackEvent,
  subscribeToPlaybackError,
  onClose,
  onSelectMedia,
  onMediaCompleted,
  onSessionSaved,
  completedMediaIds,
  fallbackSource,
  autoPlay = true,
}: PlayerViewProps) {
  const { skipAnimation } = useAtomValue(settingsAtom);
  const sidebarTarget = useContext(PlayerSidebarContext);
  const shell = useContext(PlayerChromeContext);
  const playerRef = useRef<HTMLDivElement>(null);
  const upperRef = useRef<HTMLDivElement>(null);
  const fullscreenPending = useRef(false);
  const fullscreenRequest = useRef(0);
  const rootRef = shell?.rootRef ?? playerRef;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playerNotice, setPlayerNotice] = useState<string | null>(null);
  const setShellFullscreen = shell?.setFullscreen;
  const applyFullscreenLayout = useCallback((enabled: boolean) => {
    setIsFullscreen(enabled);
    setShellFullscreen?.(enabled);
  }, [setShellFullscreen]);
  const setWindowFullscreen = useCallback(async (enabled: boolean) => {
    if (fullscreenPending.current) return;
    fullscreenPending.current = true;
    const request = ++fullscreenRequest.current;
    try {
      await getCurrentWindow().setFullscreen(enabled);
      applyFullscreenLayout(enabled);
      void playbackService.playbackSetFullscreen?.(enabled).catch(() => {
        if (fullscreenRequest.current === request && playerRef.current) {
          setPlayerNotice("The native playback layout could not be updated.");
        }
      });
    } finally {
      fullscreenPending.current = false;
    }
  }, [applyFullscreenLayout, playbackService]);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [equalizerOpen, setEqualizerOpen] = useState(false);
  const [upscaleOpen, setUpscaleOpen] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const repeatRestartPending = useRef(false);
  const activeMediaId = useRef(media.id);
  activeMediaId.current = media.id;
  const [trackMenu, setTrackMenu] = useState<"audio" | "subtitle" | null>(null);
  const [sizingMode, setSizingMode] = useState<VideoSizingMode>("fit");
  const sizingModeRef = useRef(sizingMode);
  sizingModeRef.current = sizingMode;
  const [sizingPending, setSizingPending] = useState(false);
  const [sizingFeedback, setSizingFeedback] = useState<{ mediaId: string; mode: VideoSizingMode } | null>(null);
  const sizingBusy = useRef(false);
  const toggleFullscreen = useCallback(async () => {
    if (fullscreenPending.current) return;
    try {
      const appWindow = getCurrentWindow();
      const currentlyFullscreen = await appWindow.isFullscreen().catch(() => isFullscreen);
      setPlayerNotice(null);
      await setWindowFullscreen(!currentlyFullscreen);
    } catch {
      setPlayerNotice("Fullscreen is unavailable for this window.");
    }
  }, [isFullscreen, setWindowFullscreen]);
  const [skipFeedback, setSkipFeedback] = useState<{ mediaId: string; seconds: number; revision: number } | null>(null);
  const [queueSortField, setQueueSortField] = useState<QueueSortField>("playlist");
  const [queueSortDirection, setQueueSortDirection] = useState<QueueSortDirection>("asc");
  const reportedCompletedMediaIdRef = useRef<string | null>(null);
  const clockRef = useRef<PlaybackClockSample | null>(null);
  const controller = usePlaybackController({
    media,
    clockRef,
    service: playbackService,
    subscribeToPlaybackEvent,
    subscribeToPlaybackError,
    onSessionSaved,
    autoPlay,
  });
  const [volumeWheelActivity, setVolumeWheelActivity] = useState(0);
  usePlayerVolumeWheel(playerRef, media.id, (delta) => {
    setVolumeWheelActivity((revision) => revision + 1);
    void controller.adjustVolume(delta);
  });
  const paused = controller.status === "paused";
  const chrome = usePlayerControlsVisibility({ fullscreen: isFullscreen,
    pinned: paused || controller.subtitleBusy || volumeOpen || speedOpen || equalizerOpen || upscaleOpen || !!trackMenu || !!controller.error || !!controller.resumeNotice ||
      (isFullscreen && !!shell && !shell.sidebarCollapsed), rootRef, service: playbackService,
    onVideoPress: () => { if (controller.subtitlePicking) return; setVolumeOpen(false); setSpeedOpen(false); setTrackMenu(null); setEqualizerOpen(false); setUpscaleOpen(false); },
    onVideoDoublePress: toggleFullscreen });
  useEffect(() => {
    if (paused) chrome.show();
  }, [paused, chrome.show]);
  const fullscreenControlsHidden = isFullscreen && chrome.hidden;
  useNativePresentation(rootRef, playbackService, {
    fullscreen: isFullscreen, controlsHidden: chrome.hidden, cursorHidden: chrome.cursorHidden,
  }, setPlayerNotice);
  useLayoutEffect(() => { shell?.setControlsHidden(fullscreenControlsHidden); }, [fullscreenControlsHidden, shell?.setControlsHidden]);
  useEffect(() => () => { shell?.setFullscreen(false); shell?.setControlsHidden(false); }, [shell?.setFullscreen, shell?.setControlsHidden]);

  useLayoutEffect(() => {
    const player = playerRef.current;
    const upper = upperRef.current;
    if (!player || !upper) return;
    const measure = () => {
      const height = `${upper.getBoundingClientRect().height}px`;
      if (player.style.getPropertyValue("--player-upper-height") !== height) {
        player.style.setProperty("--player-upper-height", height);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(upper);
    return () => observer?.disconnect();
  }, []);

  const sizingReady = controller.mediaId === media.id && !["idle", "loading", "error", "closed"].includes(controller.status);
  const browserVideoSource = controller.mediaSource ?? fallbackSource;
  useEffect(() => {
    if (!sizingFeedback) return;
    const timer = window.setTimeout(() => setSizingFeedback(null), SIZING_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [sizingFeedback]);
  useEffect(() => {
    if (!skipFeedback) return;
    if (!skipAnimation || skipFeedback.mediaId !== media.id) {
      setSkipFeedback(null);
      return;
    }
    const timer = window.setTimeout(() => setSkipFeedback(null), SKIP_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [media.id, skipAnimation, skipFeedback]);

  const handleSkip = (seconds: number) => {
    const position = clockRef.current?.positionMs ?? controller.positionMs;
    const canMove = seconds < 0 ? position > 0 : position < controller.durationMs;
    const showFeedback = skipAnimation && sizingReady && canMove;
    if (showFeedback && browserVideoSource) {
      setSkipFeedback((previous) => ({ mediaId: media.id, seconds, revision: (previous?.revision ?? 0) + 1 }));
    }
    const nativeFeedback = showFeedback && !browserVideoSource
      ? { seconds, animate: !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches }
      : undefined;
    void controller.skip(seconds, nativeFeedback);
  };
  useEffect(() => {
    if (!sizingReady || !playbackService.playbackSetVideoSizing) return;
    let cancelled = false;
    void playbackService.playbackSetVideoSizing(sizingModeRef.current).catch(() => {
      if (!cancelled) setPlayerNotice("The video sizing mode could not be applied.");
    });
    return () => { cancelled = true; };
  // Reapply the selected presentation to each new file without reopening it.
  // Mode changes are applied by cycleSizing below.
  }, [media.id, sizingReady, playbackService]);

  const cycleSizing = useCallback(async () => {
    if (sizingBusy.current) return;
    const next = VIDEO_SIZING_MODES[(VIDEO_SIZING_MODES.indexOf(sizingMode) + 1) % VIDEO_SIZING_MODES.length];
    sizingBusy.current = true; setSizingPending(true);
    try {
      const animate = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      await playbackService.playbackSetVideoSizing?.(next, browserVideoSource ? undefined : animate);
      setSizingMode(next); setPlayerNotice(null);
      if (activeMediaId.current === media.id) setSizingFeedback({ mediaId: media.id, mode: next });
    } catch { setPlayerNotice("The video sizing mode could not be changed."); }
    finally { sizingBusy.current = false; setSizingPending(false); }
  }, [browserVideoSource, media.id, playbackService, sizingMode]);

  const queueItems = useMemo(
    () => sortPlayerQueue(
      ensureCurrentMediaInQueue(queue, media),
      queueSortField,
      queueSortDirection,
    ),
    [media, queue, queueSortDirection, queueSortField],
  );
  const currentQueueIndex = useMemo(() => getQueueIndex(queueItems, media.id), [queueItems, media.id]);
  const endedMediaId = controller.mediaId === media.id && controller.status === "ended" ? media.id : null;
  const completedQueueMediaIds = useMemo(() => {
    if (!endedMediaId || completedMediaIds?.has(endedMediaId)) return completedMediaIds;
    const next = new Set(completedMediaIds);
    next.add(endedMediaId);
    return next;
  }, [completedMediaIds, endedMediaId]);
  const hasPrevious = currentQueueIndex > 0;
  const hasNext = currentQueueIndex >= 0 &&
    currentQueueIndex < queueItems.length - 1;

  useEffect(() => {
    // A media change renders once with the previous controller snapshot.
    // Never interpret that previous item's end as the new item's completion.
    if (controller.mediaId !== media.id) return;
    if (controller.status !== "ended") {
      reportedCompletedMediaIdRef.current = null;
      return;
    }
    if (reportedCompletedMediaIdRef.current === media.id || repeatRestartPending.current) return;
    reportedCompletedMediaIdRef.current = media.id;
    onMediaCompleted?.(media.id);

    const playable = (item: PlayerMedia) => item.available && item.mediaType === "video";
    const next = queueItems.slice(currentQueueIndex + 1).find(playable) ??
      (repeatMode === "all" ? queueItems.find(playable) : undefined);
    if (autoPlay && (repeatMode === "one" || next?.id === media.id)) {
      repeatRestartPending.current = true;
      void controller.startOver().finally(() => { repeatRestartPending.current = false; });
      return;
    }
    if (autoPlay && currentQueueIndex >= 0 && next) {
      onSelectMedia(next);
    }
  }, [autoPlay, controller.mediaId, controller.status, currentQueueIndex,
    media.id, onMediaCompleted, onSelectMedia, queueItems, repeatMode, controller.startOver]);

  const selectMedia = useCallback((next: PlayerMedia) => {
    onSelectMedia(next);
  }, [onSelectMedia]);

  useEffect(() => {
    let cancelled = false;

    void getCurrentWindow()
      .isFullscreen()
      .then((fullscreen) => {
        if (!cancelled) {
          applyFullscreenLayout(fullscreen);
        }
      })
      .catch(() => {
        // The player also renders in a browser during the technical spike.
      });

    return () => {
      cancelled = true;
    };
  }, [applyFullscreenLayout]);

  const closePlayer = useCallback(async () => {
    if (fullscreenPending.current) return;
    if (isFullscreen) {
      await setWindowFullscreen(false);
    }
    await controller.close();
    await onClose();
  }, [controller, onClose, isFullscreen, setWindowFullscreen]);

  const leaveFullscreenOrClose = useCallback(async () => {
    if (fullscreenPending.current) return;
    if (volumeOpen) { setVolumeOpen(false); return; }
    if (speedOpen) { setSpeedOpen(false); return; }
    if (equalizerOpen) { setEqualizerOpen(false); return; }
    if (upscaleOpen) { setUpscaleOpen(false); return; }
    if (trackMenu) { setTrackMenu(null); return; }
    try {
      const appWindow = getCurrentWindow();
      const currentlyFullscreen = await appWindow.isFullscreen().catch(() =>
        isFullscreen
      );
      if (currentlyFullscreen || isFullscreen) {
        await setWindowFullscreen(false);
        return;
      }
    } catch {
      if (isFullscreen) {
        setPlayerNotice("Fullscreen could not be exited from this window.");
        return;
      }
    }

    await closePlayer();
  }, [closePlayer, isFullscreen, setWindowFullscreen, volumeOpen, speedOpen, equalizerOpen, upscaleOpen, trackMenu]);

  const goToQueueItem = useCallback(
    (offset: -1 | 1) => {
      const nextIndex = currentQueueIndex + offset;
      const nextItem = queueItems[nextIndex];
      if (nextItem) {
        selectMedia(nextItem);
      }
    },
    [currentQueueIndex, selectMedia, queueItems],
  );

  const handlePrevious = useCallback(() => {
    if (hasPrevious) {
      goToQueueItem(-1);
    }
  }, [goToQueueItem, hasPrevious]);

  const handleNext = useCallback(() => {
    if (hasNext) {
      goToQueueItem(1);
    }
  }, [goToQueueItem, hasNext]);

  const handleQueueSortFieldChange = useCallback((field: QueueSortField) => {
    setQueueSortField(field);
    if (field === "playlist") {
      setQueueSortDirection("asc");
    }
  }, []);

  const handleQueueSortDirectionChange = useCallback(() => {
    setQueueSortDirection((current) => current === "asc" ? "desc" : "asc");
  }, []);

  usePlayerKeyboardShortcuts({
    isFullscreen,
    onTogglePlayback: () => {
      void controller.togglePlayback();
    },
    onSeekBackward: () => handleSkip(-SKIP_SECONDS),
    onSeekForward: () => handleSkip(SKIP_SECONDS),
    onVolumeUp: () => {
      void controller.adjustVolume(VOLUME_STEP);
    },
    onVolumeDown: () => {
      void controller.adjustVolume(-VOLUME_STEP);
    },
    onToggleMute: () => {
      void controller.toggleMute();
    },
    onToggleFullscreen: () => {
      void toggleFullscreen();
    },
    onPrevious: handlePrevious,
    onNext: handleNext,
    onEscape: () => {
      void leaveFullscreenOrClose();
    },
  });

  // The command layer reports failures optimistically, so transport and
  // volume controls remain reachable while loading, buffering, or showing an
  // actionable playback error. The seek input still disables itself when no
  // duration is known.
  const controlsDisabled = false;
  const queueContent = (
    <PlayerQueue
      queue={queueItems}
      currentMediaId={media.id}
      onSelectMedia={selectMedia}
      completedMediaIds={completedQueueMediaIds}
      sortField={queueSortField}
      sortDirection={queueSortDirection}
      onSortFieldChange={handleQueueSortFieldChange}
      onSortDirectionChange={handleQueueSortDirectionChange}
    />
  );

  return (
    <div ref={playerRef} className={`lp-player${isFullscreen ? " lp-player-fullscreen" : ""}${chrome.hidden ? " lp-player-controls-hidden" : ""}${chrome.cursorHidden ? " lp-player-cursor-hidden" : ""}`} aria-label="Luna Player">
      <div className={`lp-player-main${sidebarTarget ? " lp-player-main-with-sidebar" : ""}`}>
        <section className="lp-player-stage" aria-label="Video player">
          <WheelVolumeControl key={`wheel-volume:${media.id}`} volume={controller.volume} activity={volumeWheelActivity}
            enabled={sizingReady && !volumeOpen} onVolumeChange={(volume) => void controller.setVolume(volume)} />
          <div ref={upperRef} className="lp-player-upper lp-player-chrome" inert={fullscreenControlsHidden} data-player-overlay>
            <PlayerHeader media={media} onClose={() => void closePlayer()} actions={<>
              <EqualizerControl mediaId={media.id} ready={sizingReady}
                available={!!playbackService.playbackSetEqualizer && !(controller.mediaSource ?? fallbackSource)}
                service={playbackService} open={equalizerOpen}
                onOpenChange={(open) => { setEqualizerOpen(open); setVolumeOpen(false); setSpeedOpen(false); setUpscaleOpen(false); setTrackMenu(null); }} />
              <UpscaleControl ready={sizingReady}
                available={!!playbackService.playbackSetUpscalePreset && !(controller.mediaSource ?? fallbackSource)}
                upscaleState={controller.upscaleState} open={upscaleOpen}
                onOpenChange={(open) => { setUpscaleOpen(open); setVolumeOpen(false); setSpeedOpen(false); setEqualizerOpen(false); setTrackMenu(null); }}
                onSelectPreset={controller.setUpscalePreset} />
              <PlayerTrackMenu kind="audio" tracks={controller.audioTracks} selected={controller.lastAudioTrack}
                open={trackMenu === "audio"} onOpenChange={(open) => { setTrackMenu(open ? "audio" : null); setVolumeOpen(false); setSpeedOpen(false); setEqualizerOpen(false); setUpscaleOpen(false); }}
                onChange={(id) => void controller.selectAudioTrack(id)} />
            </>} />
            {controller.resumeNotice && (
              <ResumeBanner
                key={media.id}
                positionMs={controller.resumeNotice.positionMs}
                onDismiss={controller.dismissResumeNotice}
                onStartOver={() => void controller.startOver()}
              />
            )}
          </div>
          <PlaybackSurface
            key={media.id}
            media={media}
            status={controller.status}
            positionMs={controller.positionMs}
            seekRevision={controller.seekRevision}
            volume={controller.volume}
            speed={controller.speed}
            isPlaying={controller.isPlaying}
            error={controller.error}
            skipFeedback={skipAnimation && skipFeedback?.mediaId === media.id ? skipFeedback : null}
            sizingMode={sizingMode}
            sizingFeedback={sizingFeedback?.mediaId === media.id ? sizingFeedback.mode : undefined}
            fallbackSource={browserVideoSource}
            isFullscreen={isFullscreen}
            onVideoPress={chrome.handleVideoPress}
            onVideoDoublePress={toggleFullscreen}
            onTogglePlayback={() => {
              if (!isFullscreen) chrome.show();
              setVolumeOpen(false); setSpeedOpen(false); setTrackMenu(null); setEqualizerOpen(false);
              void controller.togglePlayback();
            }}
            onPlaybackEvent={controller.handlePlaybackEvent}
            onResize={controller.resize}
            onRetryFromBeginning={controller.retryFromBeginning}
            onErrorAction={() => {
              void closePlayer();
            }}
          />

          <div className="lp-player-bottom lp-player-chrome" inert={chrome.hidden}>
          <PlayerControls
            clockRef={clockRef}
            clockRunning={controller.status === "playing"}
            hidden={chrome.hidden}
            positionMs={controller.positionMs}
            durationMs={controller.durationMs}
            isPlaying={controller.isPlaying}
            speed={controller.speed}
            disabled={controlsDisabled}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            isFullscreen={isFullscreen}
            volumeControl={
              <VolumeControl volume={controller.volume} muted={controller.muted}
                error={controller.volumeError} onRetry={() => void controller.retryVolumeSave()}
                open={volumeOpen} onOpenChange={(open) => { setVolumeOpen(open); setSpeedOpen(false); setTrackMenu(null); setEqualizerOpen(false); setUpscaleOpen(false); }}
                onVolumeChange={(volume) => void controller.setVolume(volume)} onToggleMute={() => void controller.toggleMute()} />
            }
            playbackOptions={<>
              <RepeatControl mode={repeatMode} onChange={setRepeatMode} />
              <SubtitleMenu key={controller.subtitleSessionId ?? media.id} tracks={controller.subtitleTracks} selected={controller.lastSubtitleTrack}
                mode={controller.subtitleMode} ready={sizingReady} available={!(controller.mediaSource ?? fallbackSource)}
                busy={controller.subtitleBusy} picking={controller.subtitlePicking} error={controller.subtitleError}
                open={trackMenu === "subtitle"} onOpenChange={(open) => { setTrackMenu(open ? "subtitle" : null); setVolumeOpen(false); setSpeedOpen(false); setEqualizerOpen(false); setUpscaleOpen(false); }}
                onSelect={(id) => void controller.selectSubtitleTrack(id)}
                onAutomatic={() => void controller.setSubtitleAutomatic()} onLoad={controller.loadSubtitleFile} />
              <PlaybackSpeedMenu speed={controller.speed} onSpeedChange={(speed) => void controller.setSpeed(speed)}
                open={speedOpen} onOpenChange={(open) => { setSpeedOpen(open); setVolumeOpen(false); setEqualizerOpen(false); setUpscaleOpen(false); setTrackMenu(null); }} />
            </>}
            sizingMode={sizingMode}
            sizingPending={sizingPending || !sizingReady}
            onCycleSizing={() => void cycleSizing()}
            onSeek={(positionMs) => {
              void controller.seek(positionMs);
            }}
            onPrevious={handlePrevious}
            onSkipBackward={() => handleSkip(-SKIP_SECONDS)}
            onTogglePlayback={() => {
              void controller.togglePlayback();
            }}
            onSkipForward={() => handleSkip(SKIP_SECONDS)}
            onNext={handleNext}
            onToggleFullscreen={() => {
              void toggleFullscreen();
            }}
          />
          </div>
        </section>

        {sidebarTarget
          ? createPortal(<div className="lp-player-sidebar">{queueContent}</div>, sidebarTarget)
          : queueContent}
      </div>

      {(playerNotice || controller.error) && (
        <div
          className="lp-player-live-message"
          data-player-overlay
          role="status"
          aria-live="polite"
        >
          {playerNotice || controller.error?.message}
        </div>
      )}
    </div>
  );
}
