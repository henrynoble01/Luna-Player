import { beforeEach, describe, expect, it, vi } from "vitest";

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const {
  playbackOpen,
  playbackPrepare,
  playbackClose,
  playbackGetState,
  playbackPause,
  playbackPlay,
  playbackSeek,
  playbackSelectAudioTrack,
  playbackSelectSubtitleTrack,
  playbackLoadSubtitle,
  playbackSetSubtitleAutomatic,
  chooseSubtitleFile,
  playbackSetSpeed,
  playbackSetVolume,
  playbackSetUpscalePreset,
  playbackGetUpscaleState,
  playbackSetAudioCleanup,
  playbackResize,
  playbackSetFullscreen,
  readyExternalFileOpen,
  ackExternalFileOpen,
  getDefaultMediaFolder,
  getThumbnail,
} = await vi.importActual<typeof import("../src/services/tauriApi")>(
  "../src/services/tauriApi",
);

const invokeMock = vi.mocked(invoke);
const snapshot = {
  mediaId: null,
  positionMs: 0,
  durationMs: 0,
  volume: 100,
  speed: 1,
  audioTracks: [],
  subtitleTracks: [],
  audioTrack: null,
  subtitleTrack: null,
  status: "idle" as const,
  error: null,
};

describe("Tauri playback command boundary", () => {
  beforeEach(() => {
    invokeMock.mockResolvedValue(snapshot);
  });

  it("guards all subtitle commands with the video opening identity", async () => {
    await playbackLoadSubtitle("C:\\字幕\\Movie.SRT", "17");
    expect(invokeMock).toHaveBeenLastCalledWith("playback_load_subtitle", { path: "C:\\字幕\\Movie.SRT", subtitleSessionId: "17" });
    await playbackSetSubtitleAutomatic("17");
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_subtitle_automatic", { subtitleSessionId: "17" });
    await playbackSelectSubtitleTrack(null, "17");
    expect(invokeMock).toHaveBeenLastCalledWith("playback_select_subtitle_track", { id: null, subtitleSessionId: "17" });
  });

  it("opens a single-file subtitle picker and handles cancellation", async () => {
    vi.mocked(open).mockResolvedValueOnce("C:\\Media\\Movie.SRT").mockResolvedValueOnce(null);
    await expect(chooseSubtitleFile()).resolves.toBe("C:\\Media\\Movie.SRT");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({
      title: "Load subtitles", directory: false, multiple: false,
      filters: [{ name: "Subtitle files", extensions: ["srt", "ass", "ssa", "vtt", "SRT", "ASS", "SSA", "VTT"] }],
    }));
    await expect(chooseSubtitleFile()).resolves.toBeNull();
  });

  it("uses the frozen command names and argument keys", async () => {
    await playbackSetVolume(100);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_volume", { value: 100 });

    await playbackSetSpeed(0.25);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_speed", { value: 0.25 });

    await playbackSelectAudioTrack(null);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_select_audio_track", { id: null });

    await playbackSelectSubtitleTrack(7, "17");
    expect(invokeMock).toHaveBeenLastCalledWith("playback_select_subtitle_track", { id: 7, subtitleSessionId: "17" });

    await playbackResize({ x: 12, y: 24, width: 640, height: 360 });
    expect(invokeMock).toHaveBeenLastCalledWith("playback_resize", {
      x: 12,
      y: 24,
      width: 640,
      height: 360,
    });

    await playbackSetFullscreen(true);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_fullscreen", { enabled: true });

    await playbackSetUpscalePreset("balanced");
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_upscale_preset", { preset: "balanced" });

    await playbackGetUpscaleState();
    expect(invokeMock).toHaveBeenLastCalledWith("playback_get_upscale_state", undefined);
  });

  it("passes the initial resume position with the open request and resets fresh opens", async () => {
    const mediaReference = {
      id: "media", canonicalPath: "C:\\Media\\clip.mp4", sizeBytes: 1,
      modifiedAt: "2026-11-06T00:00:00Z",
    };
    await playbackPrepare();
    expect(invokeMock).toHaveBeenLastCalledWith("playback_prepare", undefined);
    await playbackOpen(mediaReference, 12_000);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_open", { mediaReference, initialPositionMs: 12_000 });
    await playbackOpen(mediaReference);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_open", { mediaReference, initialPositionMs: 0 });
  });

  it("types snapshot-returning commands as snapshots, including idle state", async () => {
    await expect(playbackPlay()).resolves.toEqual(snapshot);
    await expect(playbackPause()).resolves.toEqual(snapshot);
    await expect(playbackSeek(1_000)).resolves.toEqual(snapshot);
    await expect(playbackGetState()).resolves.toEqual(snapshot);
    await expect(playbackClose()).resolves.toEqual(snapshot);

    expect(invokeMock).toHaveBeenLastCalledWith("playback_close", undefined);
  });

  it("uses the external-open ready/drain/ack contract and lazy thumbnail flag", async () => {
    await readyExternalFileOpen();
    expect(invokeMock).toHaveBeenLastCalledWith("ready_external_file_open", undefined);

    await ackExternalFileOpen(42);
    expect(invokeMock).toHaveBeenLastCalledWith("ack_external_file_open", { id: 42 });

    await getThumbnail(
      {
        id: "media",
        canonicalPath: "C:\\Media\\clip.mp4",
        sizeBytes: 1,
        modifiedAt: "2026-08-08T00:00:00Z",
      },
      220,
      true,
    );
    expect(invokeMock).toHaveBeenLastCalledWith("get_thumbnail", {
      mediaReference: {
        id: "media",
        canonicalPath: "C:\\Media\\clip.mp4",
        sizeBytes: 1,
        modifiedAt: "2026-08-08T00:00:00Z",
      },
      size: 220,
      lazy: true,
    });
  });

  it("requests the platform default media folder without frontend path construction", async () => {
    invokeMock.mockResolvedValue("C:\\Users\\Test\\Videos");

    await expect(getDefaultMediaFolder()).resolves.toBe("C:\\Users\\Test\\Videos");
    expect(invokeMock).toHaveBeenLastCalledWith("get_default_media_folder", undefined);
  });

  it("sends audio cleanup toggles to the playback engine", async () => {
    invokeMock.mockResolvedValue({});

    await playbackSetAudioCleanup(true, false);
    expect(invokeMock).toHaveBeenLastCalledWith("playback_set_audio_cleanup", {
      noiseReduction: true,
      dialogueClarity: false,
    });
  });
});
