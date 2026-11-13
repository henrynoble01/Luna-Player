import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { chooseSubtitleFile } from "../../src/services/tauriApi";
import { usePlaybackController } from "../../src/features/player/usePlaybackController";
import { PlayerView } from "../../src/features/player/PlayerView";
import type { PlaybackEvent, PlaybackService, PlaybackSnapshot, PlayerMedia } from "../../src/features/player/playerTypes";

const appWindow = vi.hoisted(() => ({ isFullscreen: vi.fn(async () => false), setFullscreen: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => appWindow }));

const media: PlayerMedia = { id: "movie", canonicalPath: "C:\\Media\\Movie.mkv", fileName: "Movie.mkv",
  extension: "mkv", mediaType: "video", sizeBytes: 100, modifiedAt: "2026-11-13T00:00:00Z", durationMs: 60_000,
  width: null, height: null, thumbnailKey: null, available: true, updatedAt: "2026-11-13T00:00:00Z" };
const tracks = [1, 2].map((id) => ({ id, kind: "subtitle" as const, label: `Track ${id}`, language: "en",
  codec: "srt", selected: id === 1, external: false }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  let generation = 0;
  let current: PlaybackSnapshot;
  const snapshot = () => ({ ...current });
  const select = async (id: number | null) => {
    current = { ...current, subtitleTrack: id }; return snapshot();
  };
  const service: PlaybackService = {
    getResumeState: vi.fn(async () => null), savePlaybackState: vi.fn(async () => undefined),
    playbackOpen: vi.fn(async (reference) => {
      current = { mediaId: reference.id, subtitleSessionId: String(++generation), status: "paused", positionMs: 12_000,
        durationMs: 60_000, volume: 80, speed: 1.5, audioTracks: [], subtitleTracks: tracks,
        audioTrack: null, subtitleTrack: 1, error: null };
      return snapshot();
    }),
    playbackPlay: vi.fn(async () => snapshot()), playbackPause: vi.fn(async () => snapshot()),
    playbackSeek: vi.fn(async () => snapshot()), playbackSetVolume: vi.fn(async () => snapshot()),
    playbackSetSpeed: vi.fn(async () => snapshot()), playbackSelectAudioTrack: vi.fn(async () => snapshot()),
    playbackSelectSubtitleTrack: vi.fn(select), playbackSetSubtitleAutomatic: vi.fn(async () => select(1)),
    playbackLoadSubtitle: vi.fn(async () => {
      current = { ...current, subtitleTrack: 3, subtitleTracks: [...tracks,
        { ...tracks[0]!, id: 3, label: "Movie.en.srt", external: true }] };
      return snapshot();
    }),
    playbackGetState: vi.fn(async () => snapshot()), playbackClose: vi.fn(async () => snapshot()),
  };
  return { service, snapshot };
}

describe("subtitle playback wiring", () => {
  it.each([false, true])("loads through the actual player popup and restores focus (fullscreen=%s)", async (fullscreen) => {
    const { service } = fixture();
    appWindow.isFullscreen.mockResolvedValue(fullscreen);
    vi.mocked(chooseSubtitleFile).mockResolvedValue("C:\\Media\\Movie.en.srt");
    const onClose = vi.fn();
    render(<PlayerView media={media} queue={[media]} playbackService={service}
      autoPlay={false} onClose={onClose} onSelectMedia={vi.fn()} />);
    await waitFor(() => expect(service.playbackPause).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Subtitles" }));
    const dropdown = screen.getByRole("combobox", { name: "Subtitle track" });
    await waitFor(() => expect(dropdown).toBeEnabled());
    expect(dropdown.closest("[data-player-overlay]")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load subtitle file…" }));
    await waitFor(() => expect(dropdown).toHaveValue("3"));
    expect(screen.getByText("Using: English · Movie.en.srt · External")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Load subtitle file…" })).toHaveFocus());
    fireEvent.keyDown(dropdown, { key: "Escape" });
    expect(screen.queryByRole("combobox", { name: "Subtitle track" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Subtitles" })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("starts Automatic using engine selection instead of a legacy saved subtitle ID", async () => {
    const { service } = fixture();
    vi.mocked(service.getResumeState).mockResolvedValue({ mediaId: media.id, positionMs: 12_000, durationMs: 60_000,
      completed: false, lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: 99 });
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await waitFor(() => expect(result.current.status).toBe("paused"));
    expect(result.current.subtitleMode).toBe("automatic");
    expect(result.current.lastSubtitleTrack).toBe(1);
    await act(() => result.current.selectSubtitleTrack(null));
    expect(service.playbackSelectSubtitleTrack).toHaveBeenCalledWith(null, "1");
    expect(result.current.subtitleMode).toBe("off");
    expect(result.current.lastSubtitleTrack).toBeNull();
    await act(() => result.current.setSubtitleAutomatic());
    expect(service.playbackSetSubtitleAutomatic).toHaveBeenCalledWith("1");
    expect(result.current.subtitleMode).toBe("automatic");
    expect(result.current.lastSubtitleTrack).toBe(1);
  });

  it("preserves omitted IDs, clears explicit null, and ignores stale same-video events", async () => {
    const { service, snapshot } = fixture();
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await waitFor(() => expect(result.current.status).toBe("paused"));
    await act(() => result.current.selectSubtitleTrack(2));
    const event: PlaybackEvent = { ...snapshot(), type: "tracksChanged" };
    act(() => result.current.handlePlaybackEvent({ ...event, subtitleTrack: undefined }));
    expect(result.current.lastSubtitleTrack).toBe(2);
    act(() => result.current.handlePlaybackEvent({ ...event, subtitleSessionId: "old", subtitleTrack: 1 }));
    expect(result.current.lastSubtitleTrack).toBe(2);
    act(() => result.current.handlePlaybackEvent({ ...event, subtitleTrack: null }));
    expect(result.current.lastSubtitleTrack).toBeNull();
    expect(result.current.subtitleMode).toBe("manual");
  });

  it("holds the picker/loading states, prevents overlapping actions, and preserves playback", async () => {
    const { service, snapshot } = fixture();
    const picker = deferred<string | null>();
    const load = deferred<PlaybackSnapshot>();
    vi.mocked(chooseSubtitleFile).mockReturnValue(picker.promise);
    vi.mocked(service.playbackLoadSubtitle!).mockReturnValue(load.promise);
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await waitFor(() => expect(result.current.status).toBe("paused"));
    const before = { positionMs: result.current.positionMs, volume: result.current.volume, speed: result.current.speed };
    let pending!: Promise<void>;
    act(() => { pending = result.current.loadSubtitleFile(); });
    expect(result.current.subtitlePicking).toBe(true);
    await act(() => result.current.selectSubtitleTrack(null));
    expect(service.playbackSelectSubtitleTrack).not.toHaveBeenCalled();
    await act(async () => { picker.resolve("C:\\字幕\\Movie.SRT"); });
    expect(result.current.subtitlePicking).toBe(false);
    expect(result.current.subtitleBusy).toBe(true);
    expect(service.playbackLoadSubtitle).toHaveBeenCalledWith("C:\\字幕\\Movie.SRT", "1");
    await act(async () => { load.resolve({ ...snapshot(), subtitleTrack: 2 }); await pending; });
    expect(result.current.subtitleBusy).toBe(false);
    expect(result.current.subtitleMode).toBe("manual");
    expect(result.current.lastSubtitleTrack).toBe(2);
    expect(result.current).toMatchObject({ ...before, status: "paused", isPlaying: false, error: null });
  });

  it("keeps cancellation and subtitle failures local to the popup", async () => {
    const { service } = fixture();
    const { result } = renderHook(() => usePlaybackController({ media, service, autoPlay: false }));
    await waitFor(() => expect(result.current.status).toBe("paused"));
    vi.mocked(chooseSubtitleFile).mockResolvedValue(null);
    await act(() => result.current.loadSubtitleFile());
    expect(result.current).toMatchObject({ subtitleMode: "automatic", subtitleError: null, subtitleBusy: false });
    expect(service.playbackLoadSubtitle).not.toHaveBeenCalled();
    vi.mocked(chooseSubtitleFile).mockResolvedValue("missing.srt");
    vi.mocked(service.playbackLoadSubtitle!).mockRejectedValue(new Error("missing"));
    await act(() => result.current.loadSubtitleFile());
    expect(result.current).toMatchObject({ status: "paused", error: null, lastSubtitleTrack: 1,
      subtitleMode: "automatic", subtitleError: "The subtitle file could not be loaded. Choose another file." });
    vi.mocked(service.playbackSelectSubtitleTrack).mockRejectedValue(new Error("bad track"));
    await act(() => result.current.selectSubtitleTrack(9));
    expect(result.current.subtitleError).toBe("The subtitle track could not be selected. Try again.");
    expect(result.current.lastSubtitleTrack).toBe(1);
  });

  it("discards a pending picker after the same video reopens", async () => {
    const { service } = fixture();
    const picker = deferred<string | null>();
    vi.mocked(chooseSubtitleFile).mockReturnValue(picker.promise);
    const { result, rerender } = renderHook(({ item }) => usePlaybackController({ media: item, service, autoPlay: false }),
      { initialProps: { item: media } });
    await waitFor(() => expect(result.current.status).toBe("paused"));
    let pending!: Promise<void>;
    act(() => { pending = result.current.loadSubtitleFile(); });
    rerender({ item: { ...media } });
    await waitFor(() => expect(result.current.subtitleSessionId).toBe("2"));
    await act(async () => { picker.resolve("old.srt"); await pending; });
    expect(service.playbackLoadSubtitle).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ subtitleMode: "automatic", subtitleBusy: false, subtitleError: null });
  });

  it("does not apply a late command result to a reopened video", async () => {
    const { service, snapshot } = fixture();
    const command = deferred<PlaybackSnapshot>();
    const { result, rerender } = renderHook(({ item }) => usePlaybackController({ media: item, service, autoPlay: false }),
      { initialProps: { item: media } });
    await waitFor(() => expect(result.current.status).toBe("paused"));
    const old = snapshot();
    vi.mocked(service.playbackSelectSubtitleTrack).mockReturnValueOnce(command.promise);
    let pending!: Promise<void>;
    act(() => { pending = result.current.selectSubtitleTrack(null); });
    rerender({ item: { ...media } });
    await act(async () => { command.resolve({ ...old, subtitleTrack: null }); await pending; });
    await waitFor(() => expect(result.current.subtitleSessionId).toBe("2"));
    expect(result.current).toMatchObject({ subtitleMode: "automatic", lastSubtitleTrack: 1, subtitleBusy: false });
  });
});
