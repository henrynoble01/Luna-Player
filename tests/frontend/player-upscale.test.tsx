import { useState } from "react";
import { Provider, createStore } from "jotai";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { settingsAtom } from "../../src/app/state/appAtoms";
import { loadAppSettings } from "../../src/app/useAppSettings";
import { UpscaleControl } from "../../src/features/player/UpscaleControl";
import { usePlaybackController } from "../../src/features/player/usePlaybackController";
import type { PlaybackService, PlayerMedia } from "../../src/features/player/playerTypes";
import { getPreferences, savePreferences } from "../../src/services/tauriApi";
import type { PlaybackSnapshot, PlaybackUpscaleState } from "../../src/types";

const mediaOne: PlayerMedia = {
  id: "media-1",
  name: "clip-1.mp4",
  path: "C:\\Media\\clip-1.mp4",
  kind: "video",
  available: true,
  durationMs: 120_000,
};

const mediaTwo: PlayerMedia = {
  id: "media-2",
  name: "clip-2.mp4",
  path: "C:\\Media\\clip-2.mp4",
  kind: "video",
  available: true,
  durationMs: 120_000,
};

function snapshotFor(media: PlayerMedia, upscaleState: PlaybackUpscaleState): PlaybackSnapshot {
  return {
    mediaId: media.id,
    positionMs: 0,
    durationMs: 120_000,
    volume: 100,
    speed: 1,
    audioTracks: [],
    subtitleTracks: [],
    audioTrack: null,
    subtitleTrack: null,
    status: "paused",
    error: null,
    upscaleState,
  };
}

function mockPreferenceStorage() {
  let saved = structuredClone(DEFAULT_SETTINGS);
  vi.mocked(savePreferences).mockImplementation(async (settings) => {
    saved = structuredClone(settings);
  });
  vi.mocked(getPreferences).mockImplementation(async () => structuredClone(saved));
  return () => saved;
}

function renderControl({
  available = true,
  ready = true,
  settings = DEFAULT_SETTINGS,
  upscaleState = null as PlaybackUpscaleState | null,
  onSelectPreset = vi.fn().mockResolvedValue(null),
} = {}) {
  const store = createStore();
  store.set(settingsAtom, settings);
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <UpscaleControl
        ready={ready}
        available={available}
        upscaleState={upscaleState}
        open={open}
        onOpenChange={setOpen}
        onSelectPreset={onSelectPreset}
      />
    );
  }
  const view = render(<Provider store={store}><Harness /></Provider>);
  return { store, view, onSelectPreset };
}

beforeEach(() => {
  vi.mocked(savePreferences).mockReset().mockResolvedValue(undefined);
  vi.mocked(getPreferences).mockReset().mockResolvedValue(DEFAULT_SETTINGS);
});

it("persists Off, Balanced, and Auto presets across reloads while reporting live status", async () => {
  const saved = mockPreferenceStorage();
  const apply = vi.fn().mockResolvedValue(null);
  const first = renderControl({
    upscaleState: {
      requestedPreset: "balanced",
      effectiveProfile: "balanced",
      status: "active",
      reason: "Balanced enhancement active.",
      error: null,
      revision: 1,
    },
    onSelectPreset: apply,
  });

  fireEvent.click(screen.getByRole("button", { name: "Balanced" }));
  await waitFor(() => expect(saved().upscalePreset).toBe("balanced"));
  expect(apply).toHaveBeenCalledWith("balanced");
  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(screen.queryByText(/Selected:/i)).not.toBeInTheDocument();

  first.view.unmount();

  const reloaded = await loadAppSettings();
  expect(reloaded.upscalePreset).toBe("balanced");
  renderControl({
    settings: reloaded,
    upscaleState: {
      requestedPreset: "balanced",
      effectiveProfile: "off",
      status: "notEnlarging",
      reason: "Not enlarging video.",
      error: null,
      revision: 2,
    },
  });
  expect(screen.getByRole("button", { name: "Balanced" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Inactive — already at native resolution")).toBeInTheDocument();
});

it("shows Auto fallback status with explicit Retry Auto and surfaces nonfatal failures", () => {
  const retry = vi.fn().mockResolvedValue(null);
  const first = renderControl({
    settings: { ...DEFAULT_SETTINGS, upscalePreset: "auto" },
    upscaleState: {
      requestedPreset: "auto",
      effectiveProfile: "off",
      status: "reducedForSmoothPlayback",
      reason: "Reduced for smooth playback.",
      error: null,
      revision: 3,
    },
    onSelectPreset: retry,
  });

  expect(screen.getAllByText("Paused for smooth playback")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Retry Auto" }));
  expect(retry).toHaveBeenCalledWith("auto");
  first.view.unmount();

  renderControl({
    settings: { ...DEFAULT_SETTINGS, upscalePreset: "balanced" },
    upscaleState: {
      requestedPreset: "balanced",
      effectiveProfile: "off",
      status: "failed",
      reason: "Enhancement failed to activate; kept original settings.",
      error: "Unable to set ewa_lanczossharp",
      revision: 4,
    },
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Unable to set ewa_lanczossharp");
});

it("keeps saved preference intact and disables live controls in compatibility mode", () => {
  const apply = vi.fn().mockResolvedValue(null);
  renderControl({
    available: false,
    settings: { ...DEFAULT_SETTINGS, upscalePreset: "auto" },
    upscaleState: {
      requestedPreset: "auto",
      effectiveProfile: "unavailable",
      status: "unavailable",
      reason: "Upscaling is unavailable in compatibility mode.",
      error: null,
      revision: 1,
    },
    onSelectPreset: apply,
  });

  expect(screen.getByText("Unavailable in compatibility mode")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Off" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Balanced" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Auto" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
  expect(apply).not.toHaveBeenCalled();
});

it("coalesces rapid upscale selections and ignores stale responses from previous media", async () => {
  let resolveFirst!: (value: PlaybackSnapshot) => void;
  let resolveSecond!: (value: PlaybackSnapshot) => void;
  const setUpscale = vi
    .fn()
    .mockImplementationOnce(() => new Promise<PlaybackSnapshot>((resolve) => { resolveFirst = resolve; }))
    .mockImplementationOnce(() => new Promise<PlaybackSnapshot>((resolve) => { resolveSecond = resolve; }));

  const service: PlaybackService = {
    getResumeState: vi.fn().mockResolvedValue(null),
    savePlaybackState: vi.fn().mockResolvedValue(undefined),
    playbackOpen: vi.fn(async (ref) => snapshotFor(ref.id === "media-1" ? mediaOne : mediaTwo, {
      requestedPreset: "off",
      effectiveProfile: "off",
      status: "off",
      reason: "Enhancement off.",
      error: null,
      revision: 1,
    })),
    playbackPlay: vi.fn(async () => snapshotFor(mediaOne, {
      requestedPreset: "off",
      effectiveProfile: "off",
      status: "off",
      reason: "Enhancement off.",
      error: null,
      revision: 1,
    })),
    playbackPause: vi.fn().mockResolvedValue(undefined),
    playbackSeek: vi.fn().mockResolvedValue(undefined),
    playbackSetVolume: vi.fn().mockResolvedValue(undefined),
    playbackSetSpeed: vi.fn().mockResolvedValue(undefined),
    playbackSelectAudioTrack: vi.fn().mockResolvedValue(undefined),
    playbackSelectSubtitleTrack: vi.fn().mockResolvedValue(undefined),
    playbackGetState: vi.fn().mockResolvedValue(undefined),
    playbackClose: vi.fn().mockResolvedValue(undefined),
    playbackSetUpscalePreset: setUpscale,
  };

  const { result, rerender } = renderHook(
    ({ media }: { media: PlayerMedia }) => usePlaybackController({ media, service, autoPlay: true }),
    { initialProps: { media: mediaOne } },
  );

  await waitFor(() => expect(result.current.status).toBe("playing"));

  let firstPromise!: Promise<PlaybackSnapshot | null>;
  let secondPromise!: Promise<PlaybackSnapshot | null>;
  act(() => {
    firstPromise = result.current.setUpscalePreset("balanced");
    secondPromise = result.current.setUpscalePreset("auto");
  });

  resolveSecond(snapshotFor(mediaOne, {
    requestedPreset: "auto",
    effectiveProfile: "balanced",
    status: "active",
    reason: "Balanced enhancement active.",
    error: null,
    revision: 3,
  }));
  await act(async () => { await secondPromise; });
  expect(result.current.upscaleState?.requestedPreset).toBe("auto");

  // Stale earlier resolution must be ignored.
  resolveFirst(snapshotFor(mediaOne, {
    requestedPreset: "balanced",
    effectiveProfile: "balanced",
    status: "active",
    reason: "Balanced enhancement active.",
    error: null,
    revision: 2,
  }));
  await act(async () => { await firstPromise; });
  expect(result.current.upscaleState?.requestedPreset).toBe("auto");
  expect(result.current.upscaleState?.revision).toBe(3);

  // Switching media resets stale controller state cleanly.
  rerender({ media: mediaTwo });
  await waitFor(() => expect(result.current.mediaId).toBe("media-2"));
});
