import { useSyncExternalStore } from "react";
import type { PlaybackAudioState } from "../../types";
import { clampVolume, NORMAL_VOLUME } from "./playerFormatters";
import type { PlaybackService, PlaybackSnapshot, Unsubscribe } from "./playerTypes";

type Operation = { kind: "set" | "adjust"; value: number } | { kind: "mute" | "retry" };
type Pending = { operation: Operation; resolve: (() => void)[] };
interface AudioView extends PlaybackAudioState { ready: boolean; error: string | null }
const initialAudio: AudioView = {
  volume: NORMAL_VOLUME, lastNonZeroVolume: NORMAL_VOLUME, revision: -1,
  saveError: null, ready: false, error: null,
};

/** One queue per playback service. It outlives player routes and file opens. */
export class PlaybackAudioStore {
  private confirmed: PlaybackAudioState = initialAudio;
  private view: AudioView = initialAudio;
  private listeners = new Set<() => void>();
  private queue: Pending[] = [];
  private running: Promise<void> | null = null;
  private initialization: Promise<void> | null = null;
  private unsubscribe?: Unsubscribe;
  private unsubscribeFlush?: Unsubscribe;
  private disposed = false;
  private exiting = false;

  constructor(private service: PlaybackService) {}

  getSnapshot = () => this.view;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    void this.ready();
    return () => { this.listeners.delete(listener); };
  };
  private publish(next: AudioView) {
    this.view = next;
    this.listeners.forEach((listener) => listener());
  }
  private accept = (audio: PlaybackAudioState) => {
    if (audio.revision < this.confirmed.revision) return;
    this.confirmed = audio;
    if (!this.running && !this.queue.length) {
      this.publish({ ...audio, ready: true, error: null });
    }
  };

  ready = (): Promise<void> => {
    if (!this.initialization) {
      this.initialization = (async () => {
        try {
          const unsubscribeFlush = await this.service.subscribeToAudioFlush?.(() => {
            this.exiting = true;
            void this.flush().then(() => this.service.playbackAudioFlushComplete?.()).catch(() => undefined);
          });
          if (this.disposed) unsubscribeFlush?.();
          else this.unsubscribeFlush = unsubscribeFlush;
          const unsubscribe = await this.service.subscribeToAudioState?.(this.accept);
          if (this.disposed) unsubscribe?.();
          else this.unsubscribe = unsubscribe;
          this.accept(await this.service.playbackGetAudioState!());
        } catch (error) {
          this.publish({ ...this.view, ready: true, error: errorMessage(error) });
        }
      })();
    }
    return this.initialization;
  };

  private enqueue(operation: Operation): Promise<void> {
    if (this.exiting) return this.flush();
    let volume = this.view.volume;
    if (operation.kind === "set") volume = clampVolume(operation.value);
    if (operation.kind === "adjust") volume = clampVolume(volume + operation.value);
    if (operation.kind === "mute") volume = volume === 0 ? this.view.lastNonZeroVolume : 0;
    this.publish({ ...this.view, volume, lastNonZeroVolume: volume || this.view.lastNonZeroVolume, error: null });
    const result = new Promise<void>((resolve) => {
      const tail = this.queue[this.queue.length - 1];
      // Collapse only adjacent slider positions; preserve order around mute
      // and relative adjustments, which the backend calculates atomically.
      if (operation.kind === "set" && tail?.operation.kind === "set") {
        tail.operation = operation;
        tail.resolve.push(resolve);
      } else this.queue.push({ operation, resolve: [resolve] });
    });
    this.startDrain();
    return result;
  }

  private startDrain() {
    if (!this.running) this.running = this.drain().finally(() => {
      this.running = null;
      if (this.queue.length) this.startDrain();
    });
  }

  private async drain() {
    await this.ready();
    let commandError: string | null = null;
    while (this.queue.length) {
      const pending = this.queue.shift()!;
      try {
        const op = pending.operation;
        let snapshot: PlaybackSnapshot;
        if (op.kind === "set") snapshot = await this.service.playbackSetVolume(clampVolume(op.value));
        else if (op.kind === "adjust") snapshot = await this.service.playbackAdjustVolume!(op.value);
        else if (op.kind === "mute") snapshot = await this.service.playbackToggleMute!();
        else snapshot = await this.service.playbackRetryAudioSave!();
        if (snapshot.audioState) this.accept(snapshot.audioState);
        commandError = null;
      } catch (error) {
        commandError = errorMessage(error);
        try { this.accept(await this.service.playbackGetAudioState!()); } catch { /* Keep last confirmed state. */ }
      }
      pending.resolve.forEach((resolve) => resolve());
    }
    this.publish({ ...this.confirmed, ready: true, error: commandError });
  }

  setVolume = (value: number) => this.enqueue({ kind: "set", value });
  adjustVolume = (value: number) => this.enqueue({ kind: "adjust", value });
  toggleMute = () => this.enqueue({ kind: "mute" });
  retrySave = () => this.enqueue({ kind: "retry" });
  flush = async () => { while (this.running) await this.running; };
  dispose = () => { this.disposed = true; this.unsubscribe?.(); this.unsubscribeFlush?.(); this.listeners.clear(); };
}

function errorMessage(error: unknown): string {
  return error && typeof error === "object" && "message" in error
    ? String(error.message) : "Volume could not be updated. Please retry.";
}

const stores = new WeakMap<PlaybackService, PlaybackAudioStore>();
export function getPlaybackAudioStore(service: PlaybackService): PlaybackAudioStore | null {
  if (!service.playbackGetAudioState) return null;
  let store = stores.get(service);
  if (!store) { store = new PlaybackAudioStore(service); stores.set(service, store); }
  return store;
}
const noSubscribe = () => () => undefined;
const getInitial = () => initialAudio;
export function usePlaybackAudio(service: PlaybackService) {
  const store = getPlaybackAudioStore(service);
  const audio = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? getInitial);
  return { store, audio };
}
