import { clampVolume, NORMAL_VOLUME } from "./playerFormatters";

// Match libmpv's cubic software-volume curve. 100% is unity; 200% is
// amplitude gain 8 (not a statement about perceived loudness).
export const volumeToGain = (volume: number) => (clampVolume(volume) / NORMAL_VOLUME) ** 3;

interface AudioGraph {
  context: AudioContext;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  users: number;
}
const graphs = new WeakMap<HTMLVideoElement, AudioGraph>();

/** Retain one source node per element across source changes and Strict Mode. */
export function acquireFallbackAudio(video: HTMLVideoElement) {
  let graph = graphs.get(video);
  if (!graph && typeof AudioContext !== "undefined") {
    const context = new AudioContext();
    try {
      const gain = context.createGain();
      gain.gain.value = 0; // No default-volume burst before initial settings.
      const source = context.createMediaElementSource(video);
      source.connect(gain);
      gain.connect(context.destination);
      graph = { context, source, gain, users: 0 };
      graphs.set(video, graph);
    } catch (error) {
      void context.close().catch(() => undefined);
      throw error;
    }
  }
  if (graph) graph.users++;
  let released = false;
  return {
    setVolume(volume: number) {
      if (!graph) {
        if (volume > NORMAL_VOLUME) {
          video.muted = true;
          throw new Error("Software volume boost is unavailable in compatibility playback.");
        }
        video.volume = volumeToGain(volume);
      } else {
        video.volume = 1;
        graph.gain.gain.setValueAtTime(volumeToGain(volume), graph.context.currentTime);
      }
      video.muted = volume === 0;
    },
    resume(): Promise<void> | undefined {
      if (!graph || graph.context.state === "running") return;
      const context = graph.context;
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Click Play to enable compatibility audio.")), 1500);
        void context.resume().then(() => {
          clearTimeout(timer);
          if (context.state === "running") resolve();
          else reject(new Error("Click Play to enable compatibility audio."));
        }, (error) => { clearTimeout(timer); reject(error); });
      });
    },
    release() {
      if (released || !graph) return;
      released = true;
      const retained = graph;
      retained.users--;
      // React's Strict Mode immediately reacquires the same element. Actual
      // unmount removes it before this microtask, allowing complete disposal.
      queueMicrotask(() => {
        if (retained.users || video.isConnected) return;
        retained.source.disconnect();
        retained.gain.disconnect();
        void retained.context.close().catch(() => undefined);
        graphs.delete(video);
      });
    },
  };
}
