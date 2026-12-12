import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { usePlaybackAudio } from "./playbackAudioStore";
import { chooseSubtitleFile } from "../../services/tauriApi";

import {
  clampNumber,
  clampPosition,
  clampSpeed,
  clampVolume,
  isPlaybackComplete,
} from "./playerFormatters";
import { isCommandErrorCode } from "./playerTypes";
import type { PlaybackSkipFeedback, PlaybackUpscaleState, VideoUpscalePreset } from "../../types";
import type {
  PlaybackCommandError,
  PlaybackClockSample,
  PlaybackControllerState,
  PlaybackErrorEvent,
  PlaybackErrorSubscriber,
  PlaybackEvent,
  PlaybackEventSubscriber,
  PlaybackService,
  PlaybackSnapshot,
  PlayerMedia,
  PlaybackSurfaceBounds,
  SavePlaybackStateInput,
  Unsubscribe,
} from "./playerTypes";
import { toPlaybackReference } from "./playerTypes";

const DEFAULT_SAVE_DEBOUNCE_MS = 3_000;
const DEFAULT_VOLUME = 100;
const DEFAULT_SPEED = 1;
const SEEK_EVENT_GUARD_MS = 4_000;
const SEEK_POSITION_TOLERANCE_MS = 2_000;
const TIME_UPDATE_BACKWARD_TOLERANCE_MS = 750;
const END_OF_FILE_TOLERANCE_MS = 100;

// Routes can unmount and mount distinct controllers for the same native player.
// Keep teardown ordering at the service boundary rather than per component.
const playbackTransitions = new WeakMap<PlaybackService, Promise<void>>();

export interface UsePlaybackControllerOptions {
  media: PlayerMedia;
  service: PlaybackService;
  subscribeToPlaybackEvent?: PlaybackEventSubscriber;
  subscribeToPlaybackError?: PlaybackErrorSubscriber;
  autoPlay?: boolean;
  saveDebounceMs?: number;
  onSessionSaved?: () => void;
  /** When provided, the seek bar reads playing progress directly without rendering the whole player. */
  clockRef?: RefObject<PlaybackClockSample | null>;
}

export interface PlaybackController extends PlaybackControllerState {
  volumeError: string | null;
  retryVolumeSave: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  togglePlayback: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  skip: (seconds: number, feedback?: PlaybackSkipFeedback) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  adjustVolume: (delta: number) => Promise<void>;
  toggleMute: () => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  selectAudioTrack: (id: number | null) => Promise<void>;
  selectSubtitleTrack: (id: number | null) => Promise<void>;
  setSubtitleAutomatic: () => Promise<void>;
  loadSubtitleFile: () => Promise<void>;
  setUpscalePreset: (preset: VideoUpscalePreset) => Promise<PlaybackSnapshot | null>;
  dismissResumeNotice: () => void;
  startOver: () => Promise<void>;
  retryFromBeginning?: () => void;
  handlePlaybackEvent: (event: PlaybackEvent) => void;
  handlePlaybackError: (event: PlaybackErrorEvent) => void;
  close: () => Promise<void>;
  resize: (bounds: PlaybackSurfaceBounds) => Promise<void>;
}

interface ControllerSnapshot extends PlaybackControllerState {
  /** Watched status is independent of the current resume position. */
  completed: boolean;
  /** Never persist placeholder positions before opening at saved progress. */
  progressReady: boolean;
  attemptedResume: boolean;
}

function createInitialState(media: PlayerMedia): ControllerSnapshot {
  return {
    completed: false,
    progressReady: false,
    attemptedResume: false,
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
    subtitleSessionId: null,
    subtitleMode: "automatic",
    subtitleBusy: false,
    subtitlePicking: false,
    subtitleError: null,
    audioTracks: [],
    subtitleTracks: [],
    mediaSource: null,
    upscaleState: null,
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

function isClockOnlyUpdate(previous: ControllerSnapshot, next: ControllerSnapshot) {
  // Progress and the history completion flag live in stateRef. Render changes
  // to any other field, including metadata arriving late from the decoder.
  if (previous.status !== "playing" || next.status !== "playing") return false;
  for (const field of Object.keys(next) as (keyof ControllerSnapshot)[]) {
    if (field !== "positionMs" && field !== "completed" && previous[field] !== next[field]) return false;
  }
  return true;
}

export function usePlaybackController({
  media,
  service,
  subscribeToPlaybackEvent,
  subscribeToPlaybackError,
  autoPlay = true,
  saveDebounceMs = DEFAULT_SAVE_DEBOUNCE_MS,
  onSessionSaved,
  clockRef,
}: UsePlaybackControllerOptions): PlaybackController {
  const { store: audioStore, audio } = usePlaybackAudio(service);
  const initialState = createInitialState(media);
  const [state, setState] = useState<ControllerSnapshot>(initialState);
  const [restartRequest, setRestartRequest] = useState<{ mediaId: string; lifecycle: number } | null>(null);
  const stateRef = useRef<ControllerSnapshot>(initialState);
  const mediaRef = useRef<PlayerMedia>(media);
  const lifecycleRef = useRef(0);
  const closedLifecycleRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef(Promise.resolve());
  const openOperationRef = useRef<Promise<void>>(Promise.resolve());
  const previousNonZeroVolumeRef = useRef(DEFAULT_VOLUME);
  const seekRequestRef = useRef(0);
  const upscaleRequestRef = useRef(0);
  const seekGuardRef = useRef<{ targetMs: number; startedAt: number } | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);
  const volumeWriteRef = useRef<Promise<void> | null>(null);
  const pendingCommandsRef = useRef(new Set<Promise<unknown>>());
  const runPlaybackCommand = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    const command = operation();
    pendingCommandsRef.current.add(command);
    try { return await command; }
    finally { pendingCommandsRef.current.delete(command); }
  }, []);

  const commitState = useCallback((nextState: ControllerSnapshot, event?: PlaybackEvent) => {
    const previous = stateRef.current;
    const snapshot = {
      ...nextState,
      completed: nextState.completed || (nextState.progressReady && (
        nextState.status === "ended" ||
        isPlaybackComplete(nextState.positionMs, nextState.durationMs)
      )),
    };
    stateRef.current = snapshot;
    if (clockRef) {
      if (!clockRef.current || previous.positionMs !== snapshot.positionMs ||
        previous.status !== snapshot.status || previous.speed !== snapshot.speed ||
        previous.seekRevision !== snapshot.seekRevision || previous.mediaId !== snapshot.mediaId) {
        // Correct only the display for time spent in IPC. Never save an
        // extrapolated position or feed it back to a seek or the decoder.
        const delay = event?.sampledAtMs != null && Number.isFinite(event.sampledAtMs)
          ? clampNumber(Date.now() - event.sampledAtMs, 0, 250) : 0;
        clockRef.current = { positionMs: snapshot.positionMs, timestampMs: performance.now() - delay };
      }
      if (event?.type === "timeUpdated" && isClockOnlyUpdate(previous, snapshot)) return;
    }
    setState(snapshot);
  }, [clockRef]);

  const savePlaybackStateNow = useCallback(
    async (
      mediaSnapshot: PlayerMedia,
      stateSnapshot: ControllerSnapshot,
      afterSave?: () => void,
    ) => {
      // A cancelled load (including Strict Mode's setup/cleanup cycle) has
      // no playback progress yet. Never overwrite history with its initial zero.
      if (!stateSnapshot.progressReady) {
        return;
      }
      if (stateSnapshot.mediaId !== mediaSnapshot.id) return;
      const durationMs = Math.max(0, Math.round(stateSnapshot.durationMs));
      const positionMs = clampPosition(
        stateSnapshot.positionMs,
        durationMs,
      );

      try {
        const input: SavePlaybackStateInput = {
          media: mediaSnapshot,
          positionMs,
          durationMs,
          completed: stateSnapshot.completed ||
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
        };
        // Background database commands can finish out of order. Never let an
        // earlier periodic write overwrite a newer pause, seek or final save.
        const write = saveQueueRef.current.then(() => service.savePlaybackState(input));
        saveQueueRef.current = write.catch(() => undefined);
        await runPlaybackCommand(() => write);
        afterSave?.();
      } catch {
        // A persistence failure must not stop or interrupt playback. The next
        // scheduled save gets another opportunity to persist the position.
      }
    },
    [runPlaybackCommand, service],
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

      const lifecycle = lifecycleRef.current;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (lifecycle !== lifecycleRef.current || closedLifecycleRef.current === lifecycle) return;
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
      if (incomingEvent.subtitleSessionId && current.subtitleSessionId &&
        incomingEvent.subtitleSessionId !== current.subtitleSessionId) return;
      // The open command has already failed. Late decoder events must not
      // replace its recovery action with a loading screen.
      if (!current.progressReady && current.status === "error" && eventType !== "error") return;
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
      // A single native clock step can be shorter than 50 ms, particularly
      // at half speed. Any confirmed forward step clears stale buffering.
      const playbackAdvanced = eventType === "timeUpdated" &&
        current.isPlaying && eventPositionMs > current.positionMs;
      const volume = !volumeWriteRef.current && Number.isFinite(incomingEvent.volume)
        ? clampVolume(incomingEvent.volume)
        : current.volume;
      const speed = Number.isFinite(incomingEvent.speed)
        ? clampSpeed(incomingEvent.speed)
        : current.speed;

      if (volume > 0) {
        previousNonZeroVolumeRef.current = volume;
      }

      const mergeUpscaleState = (incoming?: PlaybackUpscaleState | null) => {
        if (!incoming) return current.upscaleState;
        if (!current.upscaleState || incoming.revision >= current.upscaleState.revision) {
          return incoming;
        }
        return current.upscaleState;
      };

      let nextState: ControllerSnapshot = {
        ...current,
        mediaSource: incomingEvent.mediaSource ?? current.mediaSource,
        upscaleState: mergeUpscaleState(incomingEvent.upscaleState),
        durationMs,
        positionMs: eventPositionMs,
        volume,
        muted: volume === 0,
        speed,
        audioTracks: incomingEvent.audioTracks ?? current.audioTracks,
        subtitleTracks: incomingEvent.subtitleTracks ?? current.subtitleTracks,
        lastSubtitleTrack: incomingEvent.subtitleTrack === undefined
          ? current.lastSubtitleTrack : incomingEvent.subtitleTrack,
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
      commitState(nextState, incomingEvent);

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
    const restartFromBeginning = restartRequest?.mediaId === media.id &&
      restartRequest.lifecycle === lifecycle - 1;
    lifecycleRef.current = lifecycle;
    closedLifecycleRef.current = null;
    mediaRef.current = media;
    previousNonZeroVolumeRef.current = DEFAULT_VOLUME;
    pendingVolumeRef.current = null;
    volumeWriteRef.current = null;
    // Invalidate seek and upscale promises from the previous media lifecycle without
    // reusing their request IDs.
    seekRequestRef.current += 1;
    upscaleRequestRef.current += 1;
    seekGuardRef.current = null;
    clearSaveTimer();

    let disposed = false;
    let opened = false;
    let unsubscribePlayback: Unsubscribe | undefined;
    let unsubscribePlaybackError: Unsubscribe | undefined;
    let unsubscribeUpscaleState: Unsubscribe | undefined;

    const isCurrentLifecycle = () =>
      !disposed && lifecycleRef.current === lifecycle && closedLifecycleRef.current !== lifecycle;

    const applyUpscaleState = (incoming: PlaybackUpscaleState | null | undefined) => {
      if (!incoming || !isCurrentLifecycle()) return;
      const current = stateRef.current;
      if (current.upscaleState && incoming.revision < current.upscaleState.revision) {
        return;
      }
      commitState({ ...current, upscaleState: incoming });
    };

    commitState({
      ...createInitialState(media),
      status: "loading",
    });

    if (service.subscribeToUpscaleState) {
      try {
        void Promise.resolve(service.subscribeToUpscaleState((nextState) => {
          applyUpscaleState(nextState);
        }))
          .then((unsubscribe) => {
            if (disposed) {
              unsubscribe();
            } else {
              unsubscribeUpscaleState = unsubscribe;
            }
          })
          .catch(() => undefined);
      } catch {
        // Upscale events are additive; keep playback functional without them.
      }
    }

    if (service.playbackGetUpscaleState) {
      void service.playbackGetUpscaleState()
        .then((initialUpscale) => {
          applyUpscaleState(initialUpscale);
        })
        .catch(() => undefined);
    }

    if (subscribeToPlaybackEvent) {
      try {
        void Promise.resolve(subscribeToPlaybackEvent((event) => {
          if (isCurrentLifecycle()) handlePlaybackEvent(event);
        }))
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
        void Promise.resolve(subscribeToPlaybackError((event) => {
          if (isCurrentLifecycle()) handlePlaybackError(event);
        }))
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
      await playbackTransitions.get(service)?.catch(() => undefined);
      await audioStore?.ready();
      await audioStore?.flush();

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

      // History belongs to a file identity, never to the last active player.
      if (resumeState?.mediaId !== media.id) resumeState = null;
      const mediaDurationMs = eventNumber(media.durationMs ?? 0, 0);
      const savedDurationMs = Math.max(0, eventNumber(resumeState?.durationMs ?? 0, 0));
      const durationMs = mediaDurationMs > 0 ? mediaDurationMs : savedDurationMs;
      const resumePositionMs = Math.max(0, eventNumber(resumeState?.positionMs ?? 0, 0));
      const completed = resumeState
        ? isPlaybackComplete(
          resumePositionMs,
          savedDurationMs || durationMs,
          resumeState.completed,
        )
        : false;
      // A finished item can store the last decoded frame just before the
      // reported duration. Keep its watched marker when replaying from zero.
      const endToleranceMs = completed ? END_OF_FILE_TOLERANCE_MS : 0;
      const atEnd = durationMs > 0 && durationMs - resumePositionMs <= endToleranceMs;
      const initialPositionMs = restartFromBeginning || atEnd ? 0 : resumePositionMs;

      commitState({
        ...stateRef.current,
        attemptedResume: initialPositionMs > 0,
        completed,
        status: "loading",
        positionMs: initialPositionMs,
        durationMs,
        resumeNotice: null,
        lastAudioTrack: resumeState?.lastAudioTrack ?? null,
        lastSubtitleTrack: null,
        error: null,
      });

      try {
        if (initialPositionMs > 0) {
          seekGuardRef.current = { targetMs: initialPositionMs, startedAt: Date.now() };
        }
        opened = true;
        const snapshot = await service.playbackOpen(toPlaybackReference(media), initialPositionMs);
        if (!isCurrentLifecycle()) return;
        if (snapshot.mediaId !== media.id) {
          throw new Error("The player opened a different video. Select the file again.");
        }
        const snapshotDurationValue = eventNumber(
          snapshot.durationMs,
          durationMs,
        );
        const snapshotDurationMs = snapshotDurationValue > 0
          ? Math.round(snapshotDurationValue)
          : stateRef.current.durationMs || durationMs;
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

        const openPositionMs = initialPositionMs > 0
          ? snapshotDurationMs > 0
            ? clampPosition(initialPositionMs, snapshotDurationMs)
            : initialPositionMs
          : snapshotPositionMs;
        const snapshotError = snapshot.error;
        const snapshotStatus = snapshot.status === "idle" ||
            snapshot.status === "loading"
          ? "loading"
          : snapshot.status;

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
          lastSubtitleTrack: snapshotStatus === "loading" ? stateRef.current.lastSubtitleTrack : snapshot.subtitleTrack,
          subtitleSessionId: snapshot.subtitleSessionId ?? stateRef.current.subtitleSessionId,
          audioTracks: snapshotStatus === "loading" ? stateRef.current.audioTracks : snapshot.audioTracks,
          subtitleTracks: snapshotStatus === "loading" ? stateRef.current.subtitleTracks : snapshot.subtitleTracks,
          mediaSource: snapshot.mediaSource ?? stateRef.current.mediaSource,
          upscaleState: snapshot.upscaleState &&
            (!stateRef.current.upscaleState ||
              snapshot.upscaleState.revision >= stateRef.current.upscaleState.revision)
            ? snapshot.upscaleState
            : stateRef.current.upscaleState,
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
      seekRequestRef.current += 1;
      upscaleRequestRef.current += 1;
      pendingVolumeRef.current = null;
      unsubscribePlayback?.();
      unsubscribePlaybackError?.();
      unsubscribeUpscaleState?.();
      clearSaveTimer();

      if (closedLifecycleRef.current !== lifecycle) {
        closedLifecycleRef.current = lifecycle;
        // The next media resets stateRef before this asynchronous close runs.
        // Preserve the completed item's history rather than saving that reset.
        const closingState = stateRef.current;
        const transition = Promise.allSettled([openOperationRef.current, volumeWriteRef.current, audioStore?.flush(), ...pendingCommandsRef.current])
          .catch(() => undefined)
          .then(async () => {
            await savePlaybackStateNow(media, closingState, onSessionSaved);
            if (opened) await service.playbackClose().catch(() => undefined);
          });
        playbackTransitions.set(service, transition);
      }
    };
  }, [
    audioStore,
    autoPlay,
    clearSaveTimer,
    commitState,
    handlePlaybackError,
    handlePlaybackEvent,
    media,
    onSessionSaved,
    restartRequest,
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
    const closingMedia = mediaRef.current;
    const closingState = stateRef.current;
    pendingVolumeRef.current = null;
    const transition = Promise.allSettled([openOperationRef.current, volumeWriteRef.current, audioStore?.flush(), ...pendingCommandsRef.current]).then(async () => {
      await savePlaybackStateNow(closingMedia, closingState, onSessionSaved);
      await service.playbackClose().catch(() => undefined);
    });
    playbackTransitions.set(service, transition);
    await transition;
  }, [audioStore, clearSaveTimer, onSessionSaved, savePlaybackStateNow, service]);

  const retryFromBeginning = useCallback(() => {
    const lifecycle = lifecycleRef.current;
    if (closedLifecycleRef.current === lifecycle) return;
    setRestartRequest({ mediaId: media.id, lifecycle });
  }, [media.id]);

  const resize = useCallback(async (bounds: PlaybackSurfaceBounds) => {
    if (!service.playbackResize || bounds.width <= 0 || bounds.height <= 0) {
      return;
    }
    await service.playbackResize(bounds).catch(() => undefined);
  }, [service]);

  const startOver = useCallback(async () => {
    const lifecycle = lifecycleRef.current;
    const restartingMedia = mediaRef.current;
    if ((!stateRef.current.resumeNotice && stateRef.current.status !== "ended") ||
      stateRef.current.mediaId !== restartingMedia.id ||
      !stateRef.current.progressReady || closedLifecycleRef.current === lifecycle) {
      return;
    }

    const requestId = seekRequestRef.current + 1;
    seekRequestRef.current = requestId;
    seekGuardRef.current = { targetMs: 0, startedAt: Date.now() };
    clearSaveTimer();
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
      const snapshot = await runPlaybackCommand(() => service.playbackSeek(0));
      if (requestId !== seekRequestRef.current) return;
      if (snapshot.mediaId != null && snapshot.mediaId !== restartingMedia.id) {
        throw new Error("The active video changed before it could restart.");
      }
      if (snapshot.error) throw snapshot.error;
      const playingSnapshot = await runPlaybackCommand(() => service.playbackPlay());
      if (requestId !== seekRequestRef.current) return;
      if (playingSnapshot.mediaId != null && playingSnapshot.mediaId !== restartingMedia.id) {
        throw new Error("The active video changed before it could restart.");
      }
      if (playingSnapshot.error) throw playingSnapshot.error;
      // Seeking may emit a transient pause. Restore the confirmed play intent
      // even when the backend does not emit another playing event afterward.
      seekGuardRef.current = { targetMs: 0, startedAt: Date.now() };
      commitState({ ...stateRef.current, positionMs: 0, status: "playing", isPlaying: true, error: null });
      scheduleSave(restartingMedia);
    } catch (error) {
      if (requestId === seekRequestRef.current && lifecycle === lifecycleRef.current &&
        closedLifecycleRef.current !== lifecycle) setPlaybackError(error);
    }
  }, [clearSaveTimer, commitState, runPlaybackCommand, scheduleSave, service, setPlaybackError]);

  const play = useCallback(async () => {
    const lifecycle = lifecycleRef.current;
    if (!stateRef.current.progressReady || closedLifecycleRef.current === lifecycle) return;
    // With keep-open enabled, unpausing alone leaves mpv on the last frame.
    if (stateRef.current.status === "ended") return startOver();
    const playingMedia = mediaRef.current;
    const previous = stateRef.current;
    const optimisticState = {
      ...previous,
      status: "playing" as const,
      isPlaying: true,
      error: null,
    };
    commitState(optimisticState);

    try {
      await runPlaybackCommand(() => service.playbackPlay());
      if (lifecycle !== lifecycleRef.current || closedLifecycleRef.current === lifecycle) return;
      scheduleSave(playingMedia);
    } catch (error) {
      if (lifecycle !== lifecycleRef.current || closedLifecycleRef.current === lifecycle) return;
      commitState({
        ...stateRef.current,
        status: previous.status,
        isPlaying: false,
        error: normalizeCommandError(error),
      });
    }
  }, [commitState, runPlaybackCommand, scheduleSave, service, startOver]);

  const pause = useCallback(async () => {
    const lifecycle = lifecycleRef.current;
    if (!stateRef.current.progressReady || closedLifecycleRef.current === lifecycle) return;
    const previous = stateRef.current;
    const optimisticState = {
      ...previous,
      status: "paused" as const,
      isPlaying: false,
    };
    commitState(optimisticState);
    clearSaveTimer();

    try {
      const paused = await runPlaybackCommand(() => service.playbackPause());
      const current = stateRef.current;
      if (lifecycle !== lifecycleRef.current || closedLifecycleRef.current === lifecycle ||
        current.status !== "paused" || current.seekRevision !== previous.seekRevision) return;
      // In compatibility mode the HTML video owns the position.
      const positionMs = !current.mediaSource && paused.mediaId === current.mediaId
        ? clampPosition(eventNumber(paused.positionMs, current.positionMs), current.durationMs)
        : current.positionMs;
      if (positionMs !== current.positionMs) commitState({ ...current, positionMs });
      void savePlaybackStateNow(mediaRef.current, stateRef.current);
    } catch (error) {
      if (lifecycle !== lifecycleRef.current || closedLifecycleRef.current === lifecycle) return;
      commitState({
        ...stateRef.current,
        status: "error",
        isPlaying: false,
        error: normalizeCommandError(error),
      });
    }
  }, [clearSaveTimer, commitState, runPlaybackCommand, savePlaybackStateNow, service]);

  const togglePlayback = useCallback(async () => {
    if (stateRef.current.isPlaying) {
      await pause();
    } else {
      await play();
    }
  }, [pause, play]);

  const seek = useCallback(
    async (requestedPositionMs: number, skipFeedback?: PlaybackSkipFeedback) => {
      if (!stateRef.current.progressReady || closedLifecycleRef.current === lifecycleRef.current) return;
      const requestId = seekRequestRef.current + 1;
      seekRequestRef.current = requestId;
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

      try {
        const snapshot = await runPlaybackCommand(() => skipFeedback
          ? service.playbackSeek(positionMs, skipFeedback)
          : service.playbackSeek(positionMs));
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
        void savePlaybackStateNow(mediaRef.current, stateRef.current);
      } catch (error) {
        if (requestId !== seekRequestRef.current) return;
        setPlaybackError(error);
      }
    },
    [
      clearSaveTimer,
      commitState,
      runPlaybackCommand,
      savePlaybackStateNow,
      service,
      setPlaybackError,
    ],
  );

  const skip = useCallback(
    async (seconds: number, feedback?: PlaybackSkipFeedback) => {
      const safeSeconds = clampNumber(seconds, -600, 600);
      await seek(stateRef.current.positionMs + safeSeconds * 1000, feedback);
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

      pendingVolumeRef.current = volume;
      if (!volumeWriteRef.current) {
        const lifecycle = lifecycleRef.current;
        const write = (async () => {
          await openOperationRef.current.catch(() => undefined);
          while (pendingVolumeRef.current !== null && lifecycle === lifecycleRef.current &&
            closedLifecycleRef.current !== lifecycle) {
            const value = pendingVolumeRef.current;
            pendingVolumeRef.current = null;
            commitState({ ...stateRef.current, volume: value, muted: value === 0 });
            try { await service.playbackSetVolume(value); }
            catch (error) {
              if (lifecycle === lifecycleRef.current && closedLifecycleRef.current !== lifecycle) setPlaybackError(error);
            }
          }
        })().finally(() => { if (volumeWriteRef.current === write) volumeWriteRef.current = null; });
        volumeWriteRef.current = write;
      }
      await volumeWriteRef.current;
    },
    [commitState, service, setPlaybackError],
  );

  const adjustVolume = useCallback((delta: number) => setVolume(stateRef.current.volume + delta), [setVolume]);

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

  const subtitleAction = useCallback(async (action: "load" | "automatic" | "select", id: number | null = null) => {
    const lifecycle = lifecycleRef.current;
    const current = stateRef.current;
    if (!current.progressReady || current.subtitleBusy || current.mediaSource ||
      closedLifecycleRef.current === lifecycle) return;
    const session = current.subtitleSessionId;
    const isCurrent = () => lifecycleRef.current === lifecycle &&
      closedLifecycleRef.current !== lifecycle && stateRef.current.subtitleSessionId === session;
    commitState({ ...current, subtitleBusy: true, subtitlePicking: action === "load", subtitleError: null });
    try {
      let path: string | null = null;
      if (action === "load") {
        path = await chooseSubtitleFile();
        if (!isCurrent() || !path) return;
        commitState({ ...stateRef.current, subtitlePicking: false });
      }
      if (!isCurrent()) return;
      const snapshot = await runPlaybackCommand(() => {
        if (action === "load" && path && session && service.playbackLoadSubtitle) {
          return service.playbackLoadSubtitle(path, session);
        }
        if (action === "automatic" && session && service.playbackSetSubtitleAutomatic) {
          return service.playbackSetSubtitleAutomatic(session);
        }
        if (action === "select" && session) return service.playbackSelectSubtitleTrack(id, session);
        throw new Error("Subtitle loading is unavailable.");
      });
      if (!isCurrent()) return;
      if (snapshot.error || (snapshot.mediaId != null && snapshot.mediaId !== mediaRef.current.id) ||
        (snapshot.subtitleSessionId && snapshot.subtitleSessionId !== session)) throw snapshot.error ?? new Error("The active video changed.");
      commitState({
        ...stateRef.current,
        subtitleMode: action === "automatic" ? "automatic" : action === "select" && id === null ? "off" : "manual",
        lastSubtitleTrack: snapshot.subtitleTrack === undefined ? stateRef.current.lastSubtitleTrack : snapshot.subtitleTrack,
        subtitleTracks: snapshot.subtitleTracks ?? stateRef.current.subtitleTracks,
      });
    } catch {
      if (isCurrent()) commitState({ ...stateRef.current, subtitleError: action === "load"
        ? "The subtitle file could not be loaded. Choose another file."
        : "The subtitle track could not be selected. Try again." });
    } finally {
      if (isCurrent()) commitState({ ...stateRef.current, subtitleBusy: false, subtitlePicking: false });
    }
  }, [commitState, runPlaybackCommand, service]);
  const selectSubtitleTrack = useCallback((id: number | null) => subtitleAction("select", id), [subtitleAction]);
  const setSubtitleAutomatic = useCallback(() => subtitleAction("automatic"), [subtitleAction]);
  const loadSubtitleFile = useCallback(() => subtitleAction("load"), [subtitleAction]);

  const setUpscalePreset = useCallback(async (preset: VideoUpscalePreset) => {
    const lifecycle = lifecycleRef.current;
    if (closedLifecycleRef.current === lifecycle || !service.playbackSetUpscalePreset) {
      return null;
    }
    const requestId = upscaleRequestRef.current + 1;
    upscaleRequestRef.current = requestId;
    try {
      const snapshot = await runPlaybackCommand(() => service.playbackSetUpscalePreset!(preset));
      if (
        requestId !== upscaleRequestRef.current ||
        lifecycleRef.current !== lifecycle ||
        closedLifecycleRef.current === lifecycle
      ) {
        return null;
      }
      if (snapshot.upscaleState) {
        const current = stateRef.current;
        if (
          !current.upscaleState ||
          snapshot.upscaleState.revision >= current.upscaleState.revision
        ) {
          commitState({ ...current, upscaleState: snapshot.upscaleState });
        }
      }
      return snapshot;
    } catch (error) {
      if (
        requestId === upscaleRequestRef.current &&
        lifecycleRef.current === lifecycle &&
        closedLifecycleRef.current !== lifecycle
      ) {
        const current = stateRef.current;
        const message = normalizeCommandError(error).message;
        commitState({
          ...current,
          upscaleState: {
            requestedPreset: preset,
            effectiveProfile: current.mediaSource ? "unavailable" : "off",
            status: current.mediaSource ? "unavailable" : "failed",
            reason: current.mediaSource
              ? "Upscaling is unavailable in compatibility mode."
              : "Enhancement failed to activate; kept original settings.",
            error: current.mediaSource ? null : message,
            revision: (current.upscaleState?.revision ?? 0) + 1,
          },
        });
      }
      return null;
    }
  }, [commitState, runPlaybackCommand, service]);

  const dismissResumeNotice = useCallback(() => {
    commitState({ ...stateRef.current, resumeNotice: null });
  }, [commitState]);

  return {
    ...state,
    play,
    pause,
    togglePlayback,
    seek,
    skip,
    volume: audioStore ? audio.volume : state.volume,
    muted: audioStore ? audio.volume === 0 : state.muted,
    volumeError: audioStore ? audio.error ?? audio.saveError : null,
    retryVolumeSave: audioStore?.retrySave ?? (async () => undefined),
    setVolume: audioStore?.setVolume ?? setVolume,
    adjustVolume: audioStore?.adjustVolume ?? adjustVolume,
    toggleMute: audioStore?.toggleMute ?? toggleMute,
    setSpeed,
    selectAudioTrack,
    selectSubtitleTrack,
    setSubtitleAutomatic,
    loadSubtitleFile,
    setUpscalePreset,
    dismissResumeNotice,
    startOver,
    retryFromBeginning: state.mediaId === media.id && state.status === "error" &&
      state.error?.code === "playback" && state.attemptedResume && !state.progressReady
      ? retryFromBeginning : undefined,
    handlePlaybackEvent,
    handlePlaybackError,
    close,
    resize,
  };
}
