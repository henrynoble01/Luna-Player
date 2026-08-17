import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PlaybackSurface } from "./PlaybackSurface";
import { PlayerControls } from "./PlayerControls";
import { PlayerQueue } from "./PlayerQueue";
import {
  sortPlayerQueue,
  type QueueSortDirection,
  type QueueSortField,
} from "./queueSorting";
import { ResumePrompt } from "./ResumePrompt";
import {
  ensureCurrentMediaInQueue,
  getQueueIndex,
  type PlaybackErrorSubscriber,
  type PlaybackEventSubscriber,
  type PlaybackService,
  type PlayerMedia,
  type PlaybackSurfaceBounds,
} from "./playerTypes";
import { usePlaybackController } from "./usePlaybackController";
import { usePlayerKeyboardShortcuts } from "./usePlayerKeyboardShortcuts";
import "./player.css";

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
  completedMediaIds,
  fallbackSource,
  autoPlay = true,
}: PlayerViewProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playerNotice, setPlayerNotice] = useState<string | null>(null);
  const [queueSortField, setQueueSortField] = useState<QueueSortField>("playlist");
  const [queueSortDirection, setQueueSortDirection] = useState<QueueSortDirection>("asc");
  const reportedCompletedMediaIdRef = useRef<string | null>(null);
  const controller = usePlaybackController({
    media,
    service: playbackService,
    subscribeToPlaybackEvent,
    subscribeToPlaybackError,
    autoPlay,
  });

  useEffect(() => {
    if (controller.status !== "ended") {
      reportedCompletedMediaIdRef.current = null;
      return;
    }

    if (reportedCompletedMediaIdRef.current === media.id) return;
    reportedCompletedMediaIdRef.current = media.id;
    onMediaCompleted?.(media.id);
  }, [controller.status, media.id, onMediaCompleted]);

  const queueItems = useMemo(
    () => sortPlayerQueue(
      ensureCurrentMediaInQueue(queue, media),
      queueSortField,
      queueSortDirection,
    ),
    [media, queue, queueSortDirection, queueSortField],
  );
  const currentQueueIndex = getQueueIndex(queueItems, media.id);
  const completedQueueMediaIds = useMemo(() => {
    const next = new Set(completedMediaIds ?? []);
    if (controller.status === "ended") {
      next.add(media.id);
    }
    return next;
  }, [completedMediaIds, controller.status, media.id]);
  const hasPrevious = currentQueueIndex > 0;
  const hasNext = currentQueueIndex >= 0 &&
    currentQueueIndex < queueItems.length - 1;

  useEffect(() => {
    let cancelled = false;

    void getCurrentWindow()
      .isFullscreen()
      .then((fullscreen) => {
        if (!cancelled) {
          setIsFullscreen(fullscreen);
        }
      })
      .catch(() => {
        // The player also renders in a browser during the technical spike.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const closePlayer = useCallback(async () => {
    await controller.close();
    await onClose();
  }, [controller, onClose]);

  const toggleFullscreen = useCallback(async () => {
    try {
      const appWindow = getCurrentWindow();
      const currentlyFullscreen = await appWindow.isFullscreen().catch(() =>
        isFullscreen
      );
      const nextFullscreen = !currentlyFullscreen;

      await appWindow.setFullscreen(nextFullscreen);
      await playbackService.playbackSetFullscreen?.(nextFullscreen);
      const actualFullscreen = await appWindow.isFullscreen().catch(() =>
        nextFullscreen
      );
      setIsFullscreen(actualFullscreen);
      setPlayerNotice(null);
    } catch {
      setPlayerNotice("Fullscreen is unavailable for this window.");
    }
  }, [isFullscreen, playbackService]);

  const leaveFullscreenOrClose = useCallback(async () => {
    try {
      const appWindow = getCurrentWindow();
      const currentlyFullscreen = await appWindow.isFullscreen().catch(() =>
        isFullscreen
      );
      if (currentlyFullscreen || isFullscreen) {
        await appWindow.setFullscreen(false);
        await playbackService.playbackSetFullscreen?.(false);
        setIsFullscreen(false);
        return;
      }
    } catch {
      if (isFullscreen) {
        setPlayerNotice("Fullscreen could not be exited from this window.");
        return;
      }
    }

    await closePlayer();
  }, [closePlayer, isFullscreen, playbackService]);

  const handleSurfaceResize = useCallback((bounds: PlaybackSurfaceBounds) => {
    void controller.resize(bounds);
  }, [controller.resize]);

  const goToQueueItem = useCallback(
    (offset: -1 | 1) => {
      const nextIndex = currentQueueIndex + offset;
      const nextItem = queueItems[nextIndex];
      if (nextItem) {
        onSelectMedia(nextItem);
      }
    },
    [currentQueueIndex, onSelectMedia, queueItems],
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
    onTogglePlayback: () => {
      void controller.togglePlayback();
    },
    onSeekBackward: () => {
      void controller.skip(-10);
    },
    onSeekForward: () => {
      void controller.skip(10);
    },
    onVolumeUp: () => {
      void controller.setVolume(controller.volume + 5);
    },
    onVolumeDown: () => {
      void controller.setVolume(controller.volume - 5);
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

  return (
    <main className="lp-player" aria-label="Luna Player">
      <div className="lp-player-main">
        <section className="lp-player-stage" aria-label="Video player">
          <PlaybackSurface
            media={media}
            status={controller.status}
            positionMs={controller.positionMs}
            durationMs={controller.durationMs}
            seekRevision={controller.seekRevision}
            volume={controller.volume}
            speed={controller.speed}
            isPlaying={controller.isPlaying}
            error={controller.error}
            fallbackSource={controller.mediaSource ?? fallbackSource}
            onTogglePlayback={() => {
              void controller.togglePlayback();
            }}
            onPlaybackEvent={controller.handlePlaybackEvent}
            onResize={handleSurfaceResize}
            onErrorAction={() => {
              void closePlayer();
            }}
          />

          {controller.resumePrompt && (
            <ResumePrompt
              positionMs={controller.resumePrompt.positionMs}
              durationMs={controller.resumePrompt.durationMs}
              onResume={() => {
                void controller.chooseResume();
              }}
              onStartOver={() => {
                void controller.startOver();
              }}
            />
          )}

          <PlayerControls
            positionMs={controller.positionMs}
            durationMs={controller.durationMs}
            isPlaying={controller.isPlaying}
            volume={controller.volume}
            muted={controller.muted}
            speed={controller.speed}
            disabled={controlsDisabled}
            hasPrevious={hasPrevious}
            hasNext={hasNext}
            isFullscreen={isFullscreen}
            onSeek={(positionMs) => {
              void controller.seek(positionMs);
            }}
            onPrevious={handlePrevious}
            onSkipBackward={() => {
              void controller.skip(-10);
            }}
            onTogglePlayback={() => {
              void controller.togglePlayback();
            }}
            onSkipForward={() => {
              void controller.skip(10);
            }}
            onNext={handleNext}
            onVolumeChange={(volume) => {
              void controller.setVolume(volume);
            }}
            onToggleMute={() => {
              void controller.toggleMute();
            }}
            onSpeedChange={(speed) => {
              void controller.setSpeed(speed);
            }}
            audioTracks={controller.audioTracks}
            subtitleTracks={controller.subtitleTracks}
            selectedAudioTrack={controller.lastAudioTrack}
            selectedSubtitleTrack={controller.lastSubtitleTrack}
            onAudioTrackChange={(id) => {
              void controller.selectAudioTrack(id);
            }}
            onSubtitleTrackChange={(id) => {
              void controller.selectSubtitleTrack(id);
            }}
            onToggleFullscreen={() => {
              void toggleFullscreen();
            }}
          />
        </section>

        <PlayerQueue
          queue={queueItems}
          currentMediaId={media.id}
          onSelectMedia={onSelectMedia}
          completedMediaIds={completedQueueMediaIds}
          sortField={queueSortField}
          sortDirection={queueSortDirection}
          onSortFieldChange={handleQueueSortFieldChange}
          onSortDirectionChange={handleQueueSortDirectionChange}
        />
      </div>

      {(playerNotice || controller.error) && (
        <div
          className="lp-player-live-message"
          role="status"
          aria-live="polite"
        >
          {playerNotice || controller.error?.message}
        </div>
      )}
    </main>
  );
}
