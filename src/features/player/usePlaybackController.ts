import { useCallback, useEffect, useRef, useState } from "react";

import {
  clampNumber,
  clampPosition,
  clampSpeed,
  clampVolume,
  isPlaybackComplete,
} from "./playerFormatters";
import { isCommandErrorCode } from "./playerTypes";
import type {
  PlaybackCommandError,
  PlaybackControllerState,
  PlaybackErrorEvent,
  PlaybackErrorSubscriber,
  PlaybackEvent,
  PlaybackEventSubscriber,
  PlaybackService,
  PlayerMedia,
  PlaybackSurfaceBounds,
  Unsubscribe,
} from "./playerTypes";
import { toPlaybackReference } from "./playerTypes";

const DEFAULT_SAVE_DEBOUNCE_MS = 3_000;
const DEFAULT_VOLUME = 100;
const DEFAULT_SPEED = 1;
const SEEK_EVENT_GUARD_MS = 4_000;
const SEEK_POSITION_TOLERANCE_MS = 2_000;
const TIME_UPDATE_BACKWARD_TOLERANCE_MS = 750;
const TIME_UPDATE_FORWARD_PROGRESS_MS = 50;

export interface UsePlaybackControllerOptions {
  media: PlayerMedia;
  service: PlaybackService;
  subscribeToPlaybackEvent?: PlaybackEventSubscriber;
  subscribeToPlaybackError?: PlaybackErrorSubscriber;
  autoPlay?: boolean;
  saveDebounceMs?: number;
}

export interface PlaybackController extends PlaybackControllerState {
  play: () => Promise<void>;
  pause: () => Promise<void>;
  togglePlayback: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  skip: (seconds: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  selectAudioTrack: (id: number | null) => Promise<void>;
  selectSubtitleTrack: (id: number | null) => Promise<void>;
  dismissResumeNotice: () => void;
  startOver: () => Promise<void>;
  handlePlaybackEvent: (event: PlaybackEvent) => void;
  handlePlaybackError: (event: PlaybackErrorEvent) => void;
  close: () => Promise<void>;
  resize: (bounds: PlaybackSurfaceBounds) => Promise<void>;
}

interface ControllerSnapshot extends PlaybackControllerState {
  /** Never persist placeholder positions before opening at saved progress. */
  progressReady: boolean;
}

function createInitialState(media: PlayerMedia): ControllerSnapshot {
  return {
    progressReady: false,
    mediaId: media.id,
    status: "idle",
    positionMs: 0,
    durationMs: media.durationMs ?? 0,
    seekRevision: 0,
    volume: DEFAULT_VOLUME,
    muted: false,
    speed: DEFAULT_SPEED,
    isPlaying: false,
    error: null,
    resumeNotice: null,
    lastAudioTrack: null,
    lastSubtitleTrack: null,
    audioTracks: [],
    subtitleTracks: [],
    mediaSource: null,
  };
}

function normalizeCommandError(
  value: unknown,
  fallbackCode: PlaybackCommandError["code"] = "playback",
): PlaybackCommandError {
  if (value instanceof Error) {
    return {
      code: fallbackCode,
      message: value.message || "Playback could not continue.",
    };
  }

  if (typeof value === "string" && value.trim()) {
    return { code: fallbackCode, message: value };
  }

  if (typeof value === "object" && value !== null) {
    const candidate = value as Record<string, unknown>;
    const message = typeof candidate.message === "string"
      ? candidate.message
      : "Playback could not continue.";
    const code = isCommandErrorCode(candidate.code)
      ? candidate.code
      : fallbackCode;
    const path = typeof candidate.path === "string"
      ? candidate.path
      : undefined;

    return { code, message, ...(path ? { path } : {}) };
  }

  return { code: fallbackCode, message: "Playback could not continue." };
}

function eventNumber(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function usePlaybackController({
  media,
  service,
  subscribeToPlaybackEvent,
  subscribeToPlaybackError,
  autoPlay = true,
  saveDebounceMs = DEFAULT_SAVE_DEBOUNCE_MS,
}: UsePlaybackControllerOptions): PlaybackController {
  const initialState = createInitialState(media);
  const [state, setState] = useState<ControllerSnapshot>(initialState);
  const stateRef = useRef<ControllerSnapshot>(initialState);
  const mediaRef = useRef<PlayerMedia>(media);
  const lifecycleRef = useRef(0);
  const closedLifecycleRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transitionRef = useRef<Promise<void>>(Promise.resolve());
  const openOperationRef = useRef<Promise<void>>(Promise.resolve());
  const completedPlaybackRef = useRef(false);
  const previousNonZeroVolumeRef = useRef(DEFAULT_VOLUME);
  const seekRequestRef = useRef(0);
  const seekGuardRef = useRef<{ targetMs: number; startedAt: number } | null>(null);

  const commitState = useCallback((nextState: ControllerSnapshot) => {
    stateRef.current = nextState;
    setState(nextState);
  }, []);

  const savePlaybackStateNow = useCallback(
    async (
      mediaSnapshot: PlayerMedia,
      stateSnapshot: ControllerSnapshot,
    ) => {
      // A cancelled load (including Strict Mode's setup/cleanup cycle) has
      // no playback progress yet. Never overwrite history with its initial zero.
      if (!stateSnapshot.progressReady) {
        return;
      }
      const durationMs = Math.max(0, Math.round(stateSnapshot.durationMs));
      const positionMs = clampPosition(
        stateSnapshot.positionMs,
        durationMs,
      );

      try {
        await service.savePlaybackState({
          media: mediaSnapshot,
          positionMs,
          durationMs,
          completed: completedPlaybackRef.current ||
            stateSnapshot.status === "ended" ||
            isPlaybackComplete(positionMs, durationMs),
          lifecycle: stateSnapshot.isPlaying
            ? "active"
            : stateSnapshot.status === "ended"
            ? "ended"
            : stateSnapshot.status === "error"
            ? "failed"
            : stateSnapshot.status === "paused"
            ? "paused"
            : "closed",
          lastAudioTrack: stateSnapshot.lastAudioTrack,
          lastSubtitleTrack: stateSnapshot.lastSubtitleTrack,
        });
      } catch {
        // A persistence failure must not stop or interrupt playback. The next
        // scheduled save gets another opportunity to persist the position.
      }
    },
    [service],
  );

  const clearSaveTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const scheduleSave = useCallback(
    (mediaSnapshot: PlayerMedia) => {
      // Keep one trailing timer alive while playing. Resetting this timer on
      // every timeUpdated event would postpone persistence forever on a busy
      // native event stream.
      if (debounceTimerRef.current !== null) {
        return;
      }

      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void savePlaybackStateNow(mediaSnapshot, stateRef.current);
      }, Math.max(2_000, Math.min(saveDebounceMs, 5_000)));
    },
    [saveDebounceMs, savePlaybackStateNow],
  );

  const setPlaybackError = useCallback(
    (
      value: unknown,
      fallbackCode: PlaybackCommandError["code"] = "playback",
    ) => {
      const error = normalizeCommandError(value, fallbackCode);
      commitState({
        ...stateRef.current,
        status: "error",
        isPlaying: false,
        error,
      });
    },
    [commitState],
  );

  const handlePlaybackEvent = useCallback(
    (incomingEvent: PlaybackEvent) => {
      const currentMedia = mediaRef.current;
      if (
        incomingEvent.mediaId !== null &&
        incomingEvent.mediaId !== currentMedia.id
      ) {
        return;
      }

      const eventType = incomingEvent.type;
      const current = stateRef.current;
      const eventDurationMs = eventNumber(
        incomingEvent.durationMs,
        current.durationMs,
      );
      const durationMs = eventDurationMs > 0
        ? Math.round(eventDurationMs)
        : current.durationMs;
      const positionMs = clampPosition(
        eventNumber(incomingEvent.positionMs, current.positionMs),
        durationMs,
      );
      const seekGuard = seekGuardRef.current;
      const seekGuardActive = eventType !== "ended" && eventType !== "error" &&
        seekGuard !== null &&
        Date.now() - seekGuard.startedAt < SEEK_EVENT_GUARD_MS;
      let eventPositionMs = positionMs;

      const isStaleSeekUpdate = seekGuardActive &&
        Math.abs(positionMs - seekGuard!.targetMs) > SEEK_POSITION_TOLERANCE_MS;
      const isBackwardsUpdate = eventType === "timeUpdated" && seekGuard === null &&
          current.isPlaying &&
          positionMs + TIME_UPDATE_BACKWARD_TOLERANCE_MS < current.positionMs;

      if (isStaleSeekUpdate || isBackwardsUpdate) {
        eventPositionMs = current.positionMs;
      }

      if (eventType === "timeUpdated" && seekGuardActive && eventPositionMs === positionMs) {
        seekGuardRef.current = null;
      }
      const playbackAdvanced = eventType === "timeUpdated" &&
        current.isPlaying &&
        eventPositionMs > current.positionMs + TIME_UPDATE_FORWARD_PROGRESS_MS;
      const volume = Number.isFinite(incomingEvent.volume)
        ? clampVolume(incomingEvent.volume)
        : current.volume;
      const speed = Number.isFinite(incomingEvent.speed)
        ? clampSpeed(incomingEvent.speed)
        : current.speed;

      if (volume > 0) {
        previousNonZeroVolumeRef.current = volume;
      }

      let nextState: ControllerSnapshot = {
        ...current,
        mediaSource: incomingEvent.mediaSource ?? current.mediaSource,
        durationMs,
        positionMs: eventPositionMs,
        volume,
        muted: volume === 0,
        speed,
        audioTracks: incomingEvent.audioTracks ?? current.audioTracks,
        subtitleTracks: incomingEvent.subtitleTracks ?? current.subtitleTracks,
        error: eventType === "error" ? incomingEvent.error : null,
      };

      switch (eventType) {
        case "loaded":
          nextState = {
            ...nextState,
            status: current.isPlaying ? "playing" : "paused",
          };
          break;
        case "playing":
          completedPlaybackRef.current = false;
          nextState = { ...nextState, status: "playing", isPlaying: true };
          break;
        case "paused":
          nextState = { ...nextState, status: "paused", isPlaying: false };
          break;
        case "timeUpdated":
          nextState = {
            ...nextState,
            status: current.status === "idle" || current.status === "loading"
              ? "paused"
              : current.status === "buffering" && playbackAdvanced
              ? "playing"
              : current.status,
          };
          break;
        case "buffering":
          nextState = { ...nextState, status: "buffering" };
          break;
        case "ended":
          nextState = {
            ...nextState,
            status: "ended",
            isPlaying: false,
            resumeNotice: null,
            positionMs: durationMs > 0 ? durationMs : positionMs,
          };
          break;
        case "tracksChanged":
          nextState = {
            ...nextState,
            lastAudioTrack: incomingEvent.audioTrack ?? current.lastAudioTrack,
            lastSubtitleTrack: incomingEvent.subtitleTrack ??
              current.lastSubtitleTrack,
          };
          break;
        case "error":
          nextState = {
            ...nextState,
            status: "error",
            isPlaying: false,
            error: incomingEvent.error ?? {
              code: "playback",
              message: "Playback could not continue.",
            },
          };
          break;
      }

      // Native loading/seek events can arrive before their command promises.
      // Keep the saved position and loading UI until startup is fully applied.
      if (!current.progressReady && eventType !== "error") {
        nextState = { ...nextState, status: "loading", isPlaying: false,
          positionMs: current.positionMs };
      } else if (isStaleSeekUpdate && ["loaded", "playing", "paused"].includes(eventType)) {
        nextState = { ...nextState, status: current.status, isPlaying: current.isPlaying };
      }
      commitState(nextState);

      if (!current.progressReady) return;
      if (eventType === "ended") {
        clearSaveTimer();
        void savePlaybackStateNow(currentMedia, nextState);
      } else if (eventType === "playing" || eventType === "timeUpdated") {
        scheduleSave(currentMedia);
      }
    },
    [clearSaveTimer, commitState, savePlaybackStateNow, scheduleSave],
  );

  const handlePlaybackError = useCallback(
    (event: PlaybackErrorEvent) => {
      if (
        event.mediaId !== null &&
        event.mediaId !== mediaRef.current.id
      ) {
        return;
      }

      const current = stateRef.current;
      const durationMs = event.durationMs !== undefined &&
          Number.isFinite(event.durationMs) && event.durationMs > 0
        ? Math.round(event.durationMs)
        : current.durationMs;
      const positionMs = event.positionMs === undefined
        ? current.positionMs
        : clampPosition(event.positionMs, durationMs);

      commitState({
        ...current,
        status: "error",
        isPlaying: false,
        positionMs,
        durationMs,
        error: normalizeCommandError(event.error),
      });
    },
    [commitState],
  );

  useEffect(() => {
    const lifecycle = lifecycleRef.current + 1;
    lifecycleRef.current = lifecycle;
    closedLifecycleRef.current = null;
    mediaRef.current = media;
    completedPlaybackRef.current = false;
    previousNonZeroVolumeRef.current = DEFAULT_VOLUME;
    // Invalidate seek promises from the previous media lifecycle without
    // reusing their request IDs.
    seekRequestRef.current += 1;
    seekGuardRef.current = null;
    clearSaveTimer();

    let disposed = false;
    let opened = false;
    let unsubscribePlayback: Unsubscribe | undefined;
    let unsubscribePlaybackError: Unsubscribe | undefined;

    const isCurrentLifecycle = () =>
      !disposed && lifecycleRef.current === lifecycle;

    commitState({
      ...createInitialState(media),
      status: "loading",
    });

    if (subscribeToPlaybackEvent) {
      try {
        void Promise.resolve(subscribeToPlaybackEvent(handlePlaybackEvent))
          .then((unsubscribe) => {
            if (disposed) {
              unsubscribe();
            } else {
              unsubscribePlayback = unsubscribe;
            }
          })
          .catch((error: unknown) => {
            if (isCurrentLifecycle()) {
              setPlaybackError(error);
            }
          });
      } catch (error: unknown) {
        if (isCurrentLifecycle()) {
          setPlaybackError(error);
        }
      }
    }
    if (subscribeToPlaybackError) {
      try {
        void Promise.resolve(subscribeToPlaybackError(handlePlaybackError))
          .then((unsubscribe) => {
            if (disposed) {
              unsubscribe();
            } else {
              unsubscribePlaybackError = unsubscribe;
            }
          })
          .catch((error: unknown) => {
            if (isCurrentLifecycle()) {
              setPlaybackError(error);
            }
          });
      } catch (error: unknown) {
        if (isCurrentLifecycle()) {
          setPlaybackError(error);
        }
      }
    }

    const openPlayback = async () => {
      // React effect cleanup cannot be awaited. Serialize a media transition
      // so an old playback_close cannot race the next playback_open.
      await transitionRef.current.catch(() => undefined);

      if (!isCurrentLifecycle()) {
        return;
      }

      let resumeState = null;

      try {
        // Warm the native player while reading history, then pass the saved
        // position into loadfile instead of decoding zero and seeking again.
        opened = Boolean(service.playbackPrepare);
        [resumeState] = await Promise.all([
          service.getResumeState(media.id).catch(() => null),
          service.playbackPrepare?.().catch(() => undefined),
        ]);
      } catch (error) {
        if (isCurrentLifecycle()) setPlaybackError(error);
        return;
      }

      if (!isCurrentLifecycle()) {
        return;
      }

      const savedDurationMs = (resumeState?.durationMs ?? 0) > 0
        ? resumeState!.durationMs : media.durationMs ?? 0;
      const resumePositionMs = Math.max(0, eventNumber(resumeState?.positionMs ?? 0, 0));
      const savedPositionMs = savedDurationMs > 0
        ? clampPosition(resumePositionMs, savedDurationMs)
        : resumePositionMs;
      const completed = resumeState
        ? isPlaybackComplete(
          savedPositionMs,
          savedDurationMs,
          resumeState.completed,
        )
        : false;
      completedPlaybackRef.current = completed;
      const initialPositionMs = completed
        ? 0
        : savedPositionMs;

      commitState({
        ...stateRef.current,
        status: "loading",
        positionMs: initialPositionMs,
        durationMs: savedDurationMs,
        resumeNotice: null,
        lastAudioTrack: resumeState?.lastAudioTrack ?? null,
        lastSubtitleTrack: resumeState?.lastSubtitleTrack ?? null,
        error: null,
      });

      try {
        if (initialPositionMs > 0) {
          seekGuardRef.current = { targetMs: initialPositionMs, startedAt: Date.now() };
        }
        opened = true;
        const snapshot = await service.playbackOpen(toPlaybackReference(media), initialPositionMs);
        if (!isCurrentLifecycle()) return;
        const snapshotDurationValue = eventNumber(
          snapshot.durationMs,
          savedDurationMs,
        );
        const snapshotDurationMs = snapshotDurationValue > 0
          ? Math.round(snapshotDurationValue)
          : stateRef.current.durationMs || savedDurationMs;
        const snapshotPositionMs = clampPosition(
          eventNumber(snapshot.positionMs, 0),
          snapshotDurationMs,
        );
        const snapshotVolume = Number.isFinite(snapshot.volume)
          ? clampVolume(snapshot.volume)
          : stateRef.current.volume;
        const snapshotSpeed = Number.isFinite(snapshot.speed)
          ? clampSpeed(snapshot.speed)
          : stateRef.current.speed;
        if (snapshotVolume > 0) {
          previousNonZeroVolumeRef.current = snapshotVolume;
        }

        const openPositionMs = completed
          ? 0
          : initialPositionMs > 0
          ? snapshotDurationMs > 0
            ? clampPosition(initialPositionMs, snapshotDurationMs)
            : initialPositionMs
          : snapshotPositionMs;
        const snapshotError = snapshot.error;
        const snapshotStatus = snapshot.status === "idle" ||
            snapshot.status === "loading"
          ? "loading"
          : snapshot.status;
        if (snapshotStatus === "playing") {
          completedPlaybackRef.current = false;
        }

        commitState({
          ...stateRef.current,
          status: snapshotError ? "error" : "loading",
          positionMs: openPositionMs,
          durationMs: snapshotDurationMs,
          seekRevision: openPositionMs > 0
            ? stateRef.current.seekRevision + 1
            : stateRef.current.seekRevision,
          volume: snapshotVolume,
          muted: snapshotVolume === 0,
          speed: snapshotSpeed,
          isPlaying: false,
          error: snapshotError,
          lastAudioTrack: resumeState?.lastAudioTrack ?? snapshot.audioTrack,
          lastSubtitleTrack: resumeState?.lastSubtitleTrack ??
            snapshot.subtitleTrack,
          audioTracks: snapshotStatus === "loading" ? stateRef.current.audioTracks : snapshot.audioTracks,
          subtitleTracks: snapshotStatus === "loading" ? stateRef.current.subtitleTracks : snapshot.subtitleTracks,
          mediaSource: snapshot.mediaSource ?? stateRef.current.mediaSource,
        });

        if (snapshotError) {
          return;
        }

        if (!isCurrentLifecycle()) {
          return;
        }

        const resumeNotice = initialPositionMs > 0 && openPositionMs > 0
          ? { positionMs: openPositionMs, durationMs: snapshotDurationMs }
          : null;
        if (autoPlay) {
          completedPlaybackRef.current = false;
          await service.playbackPlay();
          if (isCurrentLifecycle()) {
            if (openPositionMs > 0) {
              seekGuardRef.current = { targetMs: openPositionMs, startedAt: Date.now() };
            }
            commitState({
              ...stateRef.current,
              status: "playing",
              isPlaying: true,
              progressReady: true,
              positionMs: openPositionMs,
              resumeNotice,
            });
            scheduleSave(media);
          }
        } else {
          // This queued command also waits for the native open to finish.
          // A loading acknowledgement alone is not safe to persist.
          await service.playbackPause();
          if (!isCurrentLifecycle()) return;
          if (openPositionMs > 0) {
            seekGuardRef.current = { targetMs: openPositionMs, startedAt: Date.now() };
          }
          commitState({
            ...stateRef.current,
            status: "paused",
            isPlaying: false,
            progressReady: true,
            positionMs: openPositionMs,
            resumeNotice,
          });
        }
      } catch (error) {
        if (isCurrentLifecycle()) {
          setPlaybackError(error);
        }
      }
    };

    const openOperation = openPlayback();
    openOperationRef.current = openOperation;
    void openOperation;

    return () => {
      disposed = true;
      unsubscribePlayback?.();
      unsubscribePlaybackError?.();
      clearSaveTimer();

      if (closedLifecycleRef.current !== lifecycle) {
        closedLifecycleRef.current = lifecycle;
        // The next media resets stateRef before this asynchronous close runs.
        // Preserve the completed item's history rather than saving that reset.
        const closingState = stateRef.current;
        transitionRef.current = openOperationRef.current
          .catch(() => undefined)
          .then(async () => {
            await savePlaybackStateNow(media, closingState);
            if (opened) await service.playbackClose().catch(() => undefined);
          });
      }
    };
  }, [
    autoPlay,
    clearSaveTimer,
    commitState,
    handlePlaybackError,
    handlePlaybackEvent,
    media,
    savePlaybackStateNow,
    scheduleSave,
    service,
    setPlaybackError,
    subscribeToPlaybackError,
    subscribeToPlaybackEvent,
  ]);

  const close = useCallback(async () => {
    const lifecycle = lifecycleRef.current;
    if (closedLifecycleRef.current === lifecycle) {
      return;
    }

    closedLifecycleRef.current = lifecycle;
    seekRequestRef.current += 1;
    seekGuardRef.current = null;
    clearSaveTimer();
    await openOperationRef.current.catch(() => undefined);
    await savePlaybackStateNow(mediaRef.current, stateRef.current);
    await service.playbackClose().catch(() => undefined);
  }, [clearSaveTimer, savePlaybackStateNow, service]);

  const resize = useCallback(async (bounds: PlaybackSurfaceBounds) => {
    if (!service.playbackResize || bounds.width <= 0 || bounds.height <= 0) {
      return;
    }
    await service.playbackResize(bounds).catch(() => undefined);
  }, [service]);

  const play = useCallback(async () => {
    const previous = stateRef.current;
    completedPlaybackRef.current = false;
    const optimisticState = {
      ...previous,
      status: "playing" as const,
      isPlaying: true,
      error: null,
    };
    commitState(optimisticState);

    try {
      await service.playbackPlay();
      scheduleSave(mediaRef.current);
    } catch (error) {
      commitState({
        ...stateRef.current,
        status: previous.status === "ended" ? "paused" : previous.status,
        isPlaying: false,
        error: normalizeCommandError(error),
      });
    }
  }, [commitState, scheduleSave, service]);

  const pause = useCallback(async () => {
    const previous = stateRef.current;
    const optimisticState = {
      ...previous,
      status: "paused" as const,
      isPlaying: false,
    };
    commitState(optimisticState);
    clearSaveTimer();
    void savePlaybackStateNow(mediaRef.current, optimisticState);

    try {
      await service.playbackPause();
    } catch (error) {
      commitState({
        ...stateRef.current,
        status: "error",
        isPlaying: false,
        error: normalizeCommandError(error),
      });
    }
  }, [clearSaveTimer, commitState, savePlaybackStateNow, service]);

  const togglePlayback = useCallback(async () => {
    if (stateRef.current.isPlaying) {
      await pause();
    } else {
      await play();
    }
  }, [pause, play]);

  const seek = useCallback(
    async (requestedPositionMs: number) => {
      const requestId = seekRequestRef.current + 1;
      seekRequestRef.current = requestId;
      completedPlaybackRef.current = false;
      const current = stateRef.current;
      const positionMs = clampPosition(requestedPositionMs, current.durationMs);
      seekGuardRef.current = { targetMs: positionMs, startedAt: Date.now() };
      const optimisticState = {
        ...current,
        positionMs,
        seekRevision: current.seekRevision + 1,
        status: current.isPlaying ? ("playing" as const) : ("paused" as const),
        error: null,
      };

      commitState(optimisticState);
      clearSaveTimer();
      void savePlaybackStateNow(mediaRef.current, optimisticState);

      try {
        const snapshot = await service.playbackSeek(positionMs);
        if (requestId !== seekRequestRef.current) return;

        const snapshotDurationValue = eventNumber(
          snapshot.durationMs,
          stateRef.current.durationMs,
        );
        const snapshotDurationMs = snapshotDurationValue > 0
          ? Math.round(snapshotDurationValue)
          : stateRef.current.durationMs;
        const snapshotPositionMs = clampPosition(
          eventNumber(snapshot.positionMs, positionMs),
          snapshotDurationMs,
        );

        commitState({
          ...stateRef.current,
          positionMs: snapshotPositionMs,
          durationMs: snapshotDurationMs,
          error: snapshot.error ?? null,
        });
      } catch (error) {
        if (requestId !== seekRequestRef.current) return;
        setPlaybackError(error);
      }
    },
    [
      clearSaveTimer,
      commitState,
      savePlaybackStateNow,
      service,
      setPlaybackError,
    ],
  );

  const skip = useCallback(
    async (seconds: number) => {
      const safeSeconds = clampNumber(seconds, -600, 600);
      await seek(stateRef.current.positionMs + safeSeconds * 1000);
    },
    [seek],
  );

  const setVolume = useCallback(
    async (requestedVolume: number) => {
      const volume = clampVolume(requestedVolume);
      const current = stateRef.current;
      if (volume > 0) {
        previousNonZeroVolumeRef.current = volume;
      }
      const optimisticState = {
        ...current,
        volume,
        muted: volume === 0,
        error: null,
      };
      commitState(optimisticState);

      try {
        await service.playbackSetVolume(volume);
      } catch (error) {
        setPlaybackError(error);
      }
    },
    [commitState, service, setPlaybackError],
  );

  const toggleMute = useCallback(async () => {
    const current = stateRef.current;
    const nextVolume = current.muted || current.volume === 0
      ? Math.max(1, previousNonZeroVolumeRef.current)
      : 0;
    await setVolume(nextVolume);
  }, [setVolume]);

  const setSpeed = useCallback(
    async (requestedSpeed: number) => {
      const speed = clampSpeed(requestedSpeed);
      const optimisticState = {
        ...stateRef.current,
        speed,
        error: null,
      };
      commitState(optimisticState);

      try {
        await service.playbackSetSpeed(speed);
      } catch (error) {
        setPlaybackError(error);
      }
    },
    [commitState, service, setPlaybackError],
  );

  const selectAudioTrack = useCallback(async (id: number | null) => {
    try {
      const snapshot = await service.playbackSelectAudioTrack(id);
      commitState({
        ...stateRef.current,
        lastAudioTrack: snapshot.audioTrack ?? id,
        audioTracks: snapshot.audioTracks,
        error: snapshot.error,
      });
    } catch (error) {
      setPlaybackError(error);
    }
  }, [commitState, service, setPlaybackError]);

  const selectSubtitleTrack = useCallback(async (id: number | null) => {
    try {
      const snapshot = await service.playbackSelectSubtitleTrack(id);
      commitState({
        ...stateRef.current,
        lastSubtitleTrack: snapshot.subtitleTrack ?? id,
        subtitleTracks: snapshot.subtitleTracks,
        error: snapshot.error,
      });
    } catch (error) {
      setPlaybackError(error);
    }
  }, [commitState, service, setPlaybackError]);

  const dismissResumeNotice = useCallback(() => {
    commitState({ ...stateRef.current, resumeNotice: null });
  }, [commitState]);

  const startOver = useCallback(async () => {
    if (!stateRef.current.resumeNotice) {
      return;
    }

    const requestId = seekRequestRef.current + 1;
    seekRequestRef.current = requestId;
    seekGuardRef.current = { targetMs: 0, startedAt: Date.now() };
    completedPlaybackRef.current = false;
    const optimisticState = {
      ...stateRef.current,
      positionMs: 0,
      seekRevision: stateRef.current.seekRevision + 1,
      resumeNotice: null,
      status: "playing" as const,
      isPlaying: true,
      error: null,
    };
    commitState(optimisticState);

    try {
      await service.playbackSeek(0);
      if (requestId !== seekRequestRef.current) return;
      await service.playbackPlay();
      if (requestId !== seekRequestRef.current) return;
      scheduleSave(mediaRef.current);
    } catch (error) {
      setPlaybackError(error);
    }
  }, [commitState, scheduleSave, service, setPlaybackError]);

  return {
    ...state,
    play,
    pause,
    togglePlayback,
    seek,
    skip,
    setVolume,
    toggleMute,
    setSpeed,
    selectAudioTrack,
    selectSubtitleTrack,
    dismissResumeNotice,
    startOver,
    handlePlaybackEvent,
    handlePlaybackError,
    close,
    resize,
  };
}
