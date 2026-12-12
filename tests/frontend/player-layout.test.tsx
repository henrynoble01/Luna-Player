import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { settingsAtom } from "../../src/app/state/appAtoms";
import { AppShell } from "../../src/components/layout/AppShell";
import { PlayerView } from "../../src/features/player/PlayerView";
import type { PlaybackService, PlaybackSnapshot, PlayerMedia } from "../../src/features/player/playerTypes";
import { PLAYER_CONTROLS_IDLE_MS } from "../../src/features/player/usePlayerControlsVisibility";

const appWindow = vi.hoisted(() => ({
  isFullscreen: vi.fn(),
  setFullscreen: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => appWindow }));

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  let fullscreen = false;
  appWindow.isFullscreen.mockImplementation(async () => fullscreen);
  appWindow.setFullscreen.mockImplementation(async (enabled: boolean) => {
    fullscreen = enabled;
  });
});

const media: PlayerMedia = {
  id: "one", canonicalPath: "C:\\Videos\\one.mp4", fileName: "one.mp4",
  extension: "mp4", mediaType: "video", available: true,
  durationMs: 60000, modifiedAt: null, sizeBytes: 100,
  width: null, height: null, thumbnailKey: null, updatedAt: "2026-08-01T00:00:00Z",
};
const second = { ...media, id: "two", fileName: "two.mp4", canonicalPath: "C:\\Videos\\two.mp4" };

function renderPlayer(fallbackSource?: string, resumePositionMs = 0, skipAnimation?: boolean) {
  const snapshot: PlaybackSnapshot = {
    mediaId: media.id, positionMs: 0, durationMs: 60000, volume: 100, speed: 1,
    audioTracks: [], subtitleTracks: [], audioTrack: null, subtitleTrack: null,
    status: "paused", error: null,
  };
  const service: PlaybackService = {
    getResumeState: vi.fn().mockResolvedValue(resumePositionMs > 0 ? {
      mediaId: media.id, positionMs: resumePositionMs, durationMs: 60_000, completed: false,
      lastPlayedAt: null, playCount: 1, lastAudioTrack: null, lastSubtitleTrack: null,
    } : null),
    savePlaybackState: vi.fn().mockResolvedValue(undefined),
    playbackOpen: vi.fn().mockResolvedValue(snapshot),
    playbackPlay: vi.fn().mockResolvedValue({ ...snapshot, status: "playing" }),
    playbackPause: vi.fn().mockResolvedValue(snapshot),
    playbackSeek: vi.fn().mockResolvedValue(snapshot),
    playbackSetVolume: vi.fn().mockResolvedValue(snapshot),
    playbackSetSpeed: vi.fn().mockResolvedValue(snapshot),
    playbackSelectAudioTrack: vi.fn().mockResolvedValue(snapshot),
    playbackSelectSubtitleTrack: vi.fn().mockResolvedValue(snapshot),
    playbackGetState: vi.fn().mockResolvedValue(snapshot),
    playbackSetFullscreen: vi.fn().mockResolvedValue(snapshot),
    playbackSetVideoSizing: vi.fn().mockResolvedValue(snapshot),
    playbackClose: vi.fn().mockResolvedValue(snapshot),
  };
  const onSelectMedia = vi.fn();
  const onClose = vi.fn();
  const router = createMemoryRouter([{
    path: "/player",
    element: <AppShell playerMode onBack={onClose} backLabel="Back to videos">
      <PlayerView media={media} queue={[media, second]} playbackService={service}
        fallbackSource={fallbackSource}
        onClose={onClose} onSelectMedia={onSelectMedia} />
    </AppShell>,
  }], { initialEntries: ["/player"] });
  if (skipAnimation === undefined) {
    render(<RouterProvider router={router} />);
  } else {
    const store = createStore();
    store.set(settingsAtom, { ...DEFAULT_SETTINGS, skipAnimation });
    render(<Provider store={store}><RouterProvider router={router} /></Provider>);
  }
  return { service, onSelectMedia, onClose };
}

function surface() {
  return within(screen.getByRole("region", { name: `${media.fileName} playback surface` }));
}

it("groups the header tools and places playback, navigation, and options below the seek bar", async () => {
  const { service } = renderPlayer(undefined, 12_000);
  await surface().findByRole("button", { name: "Pause video" });
  const headerActions = screen.getByRole("button", { name: "Audio tracks" }).closest<HTMLElement>(".lp-player-header-actions")!;
  expect(within(headerActions).getByRole("button", { name: "Equalizer" })).toBeInTheDocument();
  expect(within(headerActions).getByRole("button", { name: "Video upscaling" })).toBeInTheDocument();

  const playbackGroup = screen.getByRole("group", { name: "Playback and volume" });
  const playback = within(playbackGroup);
  const transport = screen.getByRole("group", { name: "Playback transport controls" });
  const playbackOptions = screen.getByRole("group", { name: "Playback options" });
  const navigation = within(transport);
  const options = within(playbackOptions);

  const seekBar = screen.getByRole("slider", { name: "Seek through video" });
  expect(seekBar.closest(".lp-player-control-row")).toBeNull();
  const controls = screen.getByLabelText("Player controls");
  expect(controls).not.toHaveAttribute("data-player-overlay");
  expect(controls.querySelectorAll("[data-player-overlay]")).toHaveLength(0);
  await waitFor(() => expect(playback.getByLabelText(/^Current time /)).toHaveTextContent("0:12 / 1:00"));
  expect(playback.getByRole("button", { name: "Volume controls" })).toBeEnabled();
  expect(navigation.getByRole("button", { name: "Play previous video" })).toBeDisabled();
  expect(navigation.getByRole("button", { name: "Play next video" })).toBeEnabled();
  expect(options.getByRole("button", { name: "Subtitles" })).toBeEnabled();
  expect(options.getByRole("button", { name: "Enter fullscreen" })).toBeEnabled();

  fireEvent.click(playback.getByRole("button", { name: "Pause video" }));
  await waitFor(() => expect(service.playbackPause).toHaveBeenCalledOnce());

  fireEvent.click(options.getByRole("button", { name: "Playback speed" }));
  expect(options.getByRole("menu", { name: "Playback speed options" })).toHaveAttribute("data-player-overlay");
});

it("hides the windowed bottom overlay after idle and reveals it over the video on movement", async () => {
  const { service } = renderPlayer();
  const video = await surface().findByRole("button", { name: "Pause video" });
  const controls = screen.getByLabelText("Player controls").closest(".lp-player-bottom")!;
  vi.useFakeTimers();
  try {
    fireEvent.pointerMove(video);
    act(() => vi.advanceTimersByTime(PLAYER_CONTROLS_IDLE_MS));
    expect(controls).toHaveAttribute("inert");
    expect(screen.getByRole("button", { name: "Audio tracks" }).closest(".lp-player-upper")).not.toHaveAttribute("inert");
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();

    fireEvent.pointerMove(video);
    expect(controls).not.toHaveAttribute("inert");
    expect(service.playbackPause).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])("reveals hidden controls on pause and resumes auto-hide with playback (fullscreen=%s)", async (fullscreen) => {
  const { service } = renderPlayer();
  const video = await surface().findByRole("button", { name: "Pause video" });
  if (fullscreen) {
    fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
    await screen.findByRole("button", { name: "Exit fullscreen" });
  }
  const player = video.closest(".lp-player")!;
  const toolbar = player.querySelector(".lp-player-bottom")!;
  vi.useFakeTimers();
  try {
    fireEvent.pointerMove(video);
    act(() => vi.advanceTimersByTime(PLAYER_CONTROLS_IDLE_MS));
    expect(toolbar).toHaveAttribute("inert");

    await act(async () => fireEvent.keyDown(document.body, { key: " " }));
    expect(service.playbackPause).toHaveBeenCalledOnce();
    expect(toolbar).not.toHaveAttribute("inert");
    expect(player.querySelector(".lp-player-upper")).not.toHaveAttribute("inert");
    expect(player).not.toHaveClass("lp-player-cursor-hidden");
    act(() => vi.advanceTimersByTime(PLAYER_CONTROLS_IDLE_MS));
    expect(toolbar).not.toHaveAttribute("inert");

    await act(async () => fireEvent.keyDown(document.body, { key: " " }));
    expect(service.playbackPlay).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(PLAYER_CONTROLS_IDLE_MS));
    expect(toolbar).toHaveAttribute("inert");
  } finally {
    vi.useRealTimers();
  }
});

it("animates skips over browser video without cutting a hole in the native surface", async () => {
  const { service } = renderPlayer("http://luna-media.localhost/test", 25_000);
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(1));
  const snapshot = await service.playbackGetState();
  vi.mocked(service.playbackSeek).mockImplementation(async (positionMs) => ({ ...snapshot, positionMs }));

  vi.useFakeTimers();
  try {
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip forward 10 seconds" })));
    expect(service.playbackSeek).toHaveBeenLastCalledWith(35_000);
    const forward = surface().getByText("+10").closest("[data-direction]");
    expect(forward).toHaveAttribute("data-direction", "forward");
    expect(forward).not.toHaveAttribute("data-player-overlay");

    await act(async () => vi.advanceTimersByTime(500));
    await act(async () => fireEvent.keyDown(screen.getByRole("region", { name: "Video player" }), { key: "ArrowLeft" }));
    expect(service.playbackSeek).toHaveBeenLastCalledWith(25_000);
    expect(surface().getByText("−10").closest("[data-direction]")).toHaveAttribute("data-direction", "backward");
    expect(surface().queryByText("+10")).not.toBeInTheDocument();

    await act(async () => vi.advanceTimersByTime(200));
    expect(surface().getByText("−10")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(500));
    expect(surface().queryByText("−10")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("draws native skip feedback through the playback engine", async () => {
  const { service } = renderPlayer(undefined, 25_000);
  const video = await surface().findByRole("button", { name: "Pause video" });
  const snapshot = await service.playbackGetState();
  vi.mocked(service.playbackSeek).mockImplementation(async (positionMs) => ({ ...snapshot, positionMs }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip forward 10 seconds" })));
  expect(service.playbackSeek).toHaveBeenLastCalledWith(35_000, { seconds: 10, animate: true });
  expect(surface().queryByText("+10")).not.toBeInTheDocument();

  await act(async () => fireEvent.keyDown(video, { key: "ArrowLeft" }));
  expect(service.playbackSeek).toHaveBeenLastCalledWith(25_000, { seconds: -10, animate: true });
  expect(surface().queryByText("−10")).not.toBeInTheDocument();
});

it("still skips normally with the animation turned off", async () => {
  const { service } = renderPlayer(undefined, 25_000, false);
  await surface().findByRole("button", { name: "Pause video" });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip backward 10 seconds" })));
  expect(service.playbackSeek).toHaveBeenLastCalledWith(15_000);
  expect(surface().queryByText("−10")).not.toBeInTheDocument();
});

it("places the queue in the left sidebar and preserves selection and sorting", async () => {
  const { service, onSelectMedia } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  const sidebar = screen.getByRole("complementary", { name: "Player sidebar" });
  const queue = within(sidebar).getByRole("complementary", { name: "Playback queue" });
  expect(screen.getAllByRole("complementary", { name: "Playback queue" })).toHaveLength(1);
  expect(screen.queryByRole("navigation", { name: "Library" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
  fireEvent.click(within(queue).getByRole("button", { name: /two.mp4/ }));
  expect(onSelectMedia).toHaveBeenCalledWith(second);
  fireEvent.change(within(queue).getByLabelText("Sort queue by"), { target: { value: "name" } });
  fireEvent.click(within(queue).getByRole("button", { name: "Sort queue ascending" }));
  expect(within(queue).getAllByRole("listitem")[0]).toHaveTextContent("two.mp4");
  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  expect(queue).not.toBeVisible();
  expect(queue.closest(".lp-player-sidebar-slot")).toHaveAttribute("inert");
  expect(queue.closest(".lp-player-sidebar-slot")).toHaveAttribute("data-collapsed");
  expect(within(sidebar).getAllByRole("button", { name: /sidebar/ })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Show playback queue" })).not.toBeInTheDocument();
  fireEvent.click(within(sidebar).getByRole("button", { name: "Expand sidebar" }));
  expect(queue).toBeVisible();
  expect(queue.closest(".lp-player-sidebar-slot")).not.toHaveAttribute("inert");
  expect(queue.closest(".lp-player-sidebar-slot")).not.toHaveAttribute("data-collapsed");
  expect(service.playbackOpen).toHaveBeenCalledTimes(1);
});

it.each([undefined, "http://luna-media.localhost/test"])("toggles playback from the video and Play button, but not toolbar gaps (%s)", async (fallbackSource) => {
  const { service } = renderPlayer(fallbackSource);
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(1));
  const video = screen.getByRole("region", { name: `${media.fileName} playback surface` }).querySelector("[data-player-video]")!;
  const toolbar = screen.getByLabelText("Player controls").closest(".lp-player-bottom")!;
  fireEvent.click(toolbar);
  fireEvent.doubleClick(toolbar);
  expect(service.playbackPause).not.toHaveBeenCalled();
  const transport = screen.getByRole("group", { name: "Playback transport controls" });
  fireEvent.wheel(within(transport).getByRole("button", { name: "Skip forward 10 seconds" }), { deltaY: 100 });
  expect(service.playbackSetVolume).not.toHaveBeenCalled();
  fireEvent.wheel(transport, { deltaY: 100 });
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(95));
  fireEvent.click(video);
  await waitFor(() => expect(service.playbackPause).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  fireEvent.click(toolbar);
  expect(service.playbackPlay).toHaveBeenCalledTimes(1);
  const playback = within(screen.getByRole("group", { name: "Playback and volume" }));
  fireEvent.click(await playback.findByRole("button", { name: "Play video" }));
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(2));
});

it.each([
  [undefined, false], [undefined, true],
  ["http://luna-media.localhost/test", false], ["http://luna-media.localhost/test", true],
] as const)("starts over after reading the banner without pausing (source=%s, fullscreen=%s)", async (source, fullscreen) => {
  const { service } = renderPlayer(source, 12_000);
  await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(1));
  if (fullscreen) {
    fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
    await screen.findByRole("button", { name: "Exit fullscreen" });
  }
  vi.useFakeTimers();
  try {
    await act(async () => vi.advanceTimersByTime(3_500));
    const banner = screen.getByRole("region", { name: "Resumed playback" });
    expect(banner.closest("[inert]")).toBeNull();
    expect(banner.closest(".lp-player")).not.toHaveClass("lp-player-controls-hidden");
    await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Start over" })));
    expect(service.playbackSeek).toHaveBeenLastCalledWith(0);
    expect(service.playbackPlay).toHaveBeenCalledTimes(2);
    expect(service.playbackPause).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: `${media.fileName} playback surface` })).toHaveAttribute("data-playback-status", "playing");
    expect(screen.queryByRole("region", { name: "Resumed playback" })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it.each([undefined, "http://luna-media.localhost/test"])(
  "toggles the windowed bottom bar and all fullscreen controls on single taps (%s)", async (fallbackSource) => {
    const { service } = renderPlayer(fallbackSource);
    await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(1));
    const region = screen.getByRole("region", { name: `${media.fileName} playback surface` });
    const video = region.querySelector<HTMLElement>("[data-player-video]")!;
    const player = region.closest(".lp-player")!;
    const toolbar = player.querySelector(".lp-player-bottom")!;
    const upper = player.querySelector(".lp-player-upper")!;
    const sidebar = screen.getByRole("complementary", { name: "Player sidebar" });
    const tap = (detail = 1) => fireEvent.click(video, { detail, clientX: 100, clientY: 100 });

    tap();
    await waitFor(() => expect(toolbar).toHaveAttribute("inert"));
    fireEvent.pointerMove(video);
    expect(toolbar).toHaveAttribute("inert");
    expect(upper).not.toHaveAttribute("inert");
    expect(sidebar).not.toHaveAttribute("inert");
    tap();
    await waitFor(() => expect(toolbar).not.toHaveAttribute("inert"));

    tap();
    tap(2);
    await screen.findByRole("button", { name: "Exit fullscreen" });
    expect(player).toHaveClass("lp-player-fullscreen");
    expect(toolbar).not.toHaveAttribute("inert");

    fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
    tap();
    await waitFor(() => expect(toolbar).toHaveAttribute("inert"));
    expect(upper).toHaveAttribute("inert");
    expect(sidebar).toHaveAttribute("inert");
    expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
    tap();
    await waitFor(() => expect(toolbar).not.toHaveAttribute("inert"));
    expect(upper).not.toHaveAttribute("inert");
    expect(sidebar).not.toHaveAttribute("inert");

    tap();
    tap(); // Some touch input reports two clicks with detail=1.
    await screen.findByRole("button", { name: "Enter fullscreen" });
    expect(vi.mocked(service.playbackSetFullscreen!).mock.calls).toEqual([[true], [false]]);
    expect(service.playbackPause).not.toHaveBeenCalled();
    expect(service.playbackPlay).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: " " });
    await waitFor(() => expect(service.playbackPause).toHaveBeenCalledTimes(1));
  },
);

it("keeps arrow shortcuts on a transport button reached through Tab", async () => {
  const { service } = renderPlayer(undefined, 0, false);
  const user = userEvent.setup();
  await surface().findByRole("button", { name: "Pause video" });
  screen.getByRole("button", { name: "Skip forward 10 seconds" }).focus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Play next video" })).toHaveFocus();

  await user.keyboard("{ArrowRight}");
  await waitFor(() => expect(service.playbackSeek).toHaveBeenLastCalledWith(10_000));
  await user.keyboard("{ArrowLeft}");
  await waitFor(() => expect(service.playbackSeek).toHaveBeenLastCalledWith(0));
  await user.keyboard("{ArrowUp}");
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(105));
  await user.keyboard("{ArrowDown}");
  await waitFor(() => expect(service.playbackSetVolume).toHaveBeenLastCalledWith(100));

  const seek = screen.getByRole("slider", { name: /seek/i });
  seek.focus();
  fireEvent.keyDown(seek, { key: "ArrowRight" });
  expect(service.playbackSeek).toHaveBeenCalledTimes(2);
});

it("uses N and P from focused buttons in the displayed queue order", async () => {
  const { onSelectMedia } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  const next = screen.getByRole("button", { name: "Play next video" });
  expect(next).toHaveAttribute("aria-keyshortcuts", "N");
  next.focus();
  fireEvent.keyDown(next, { key: "p" });
  expect(onSelectMedia).not.toHaveBeenCalled();
  fireEvent.keyDown(next, { key: "N" });
  expect(onSelectMedia).toHaveBeenCalledExactlyOnceWith(second);
  fireEvent.keyDown(next, { key: "n", repeat: true });
  fireEvent.keyDown(next, { key: "n", ctrlKey: true });
  expect(onSelectMedia).toHaveBeenCalledTimes(1);

  const sort = screen.getByLabelText("Sort queue by");
  fireEvent.change(sort, { target: { value: "name" } });
  fireEvent.keyDown(sort, { key: "n" });
  expect(onSelectMedia).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Sort queue ascending" }));
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  const fullscreen = await screen.findByRole("button", { name: "Exit fullscreen" });
  fullscreen.focus();
  fireEvent.keyDown(fullscreen, { key: "n" });
  expect(onSelectMedia).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(fullscreen, { key: "P" });
  expect(onSelectMedia).toHaveBeenCalledTimes(2);
  expect(onSelectMedia).toHaveBeenLastCalledWith(second);
});

it.each([
  ["Escape", "button", "Exit fullscreen"],
  ["Escape", "button", "Playback speed"],
  ["F11", "button", "Exit fullscreen"],
  ["F11", "slider", "Volume"],
  ["F11", "button", "Playback speed"],
])("exits fullscreen with %s while %s %s has focus", async (key, role, name) => {
  const { service, onClose } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });

  if (name === "Volume") fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  const control = screen.getByRole(role, { name });
  control.focus();
  fireEvent.keyDown(control, { key });

  await screen.findByRole("button", { name: "Enter fullscreen" });
  expect(appWindow.setFullscreen.mock.calls).toEqual([[true], [false]]);
  expect(service.playbackSetFullscreen).toHaveBeenLastCalledWith(false);
  // A held exit key must neither re-enter fullscreen nor leave playback.
  fireEvent.keyDown(document.body, { key, repeat: true });
  expect(appWindow.setFullscreen).toHaveBeenCalledTimes(2);
  expect(service.playbackClose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("toggles fullscreen with F11 from a focused control", async () => {
  const { onClose } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  const volume = screen.getByRole("slider", { name: "Volume" });
  volume.focus();
  fireEvent.keyDown(volume, { key: "F11" });
  await screen.findByRole("button", { name: "Exit fullscreen" });
  fireEvent.keyDown(volume, { key: "F11", repeat: true });
  expect(appWindow.setFullscreen).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(volume, { key: "F11" });
  await screen.findByRole("button", { name: "Enter fullscreen" });
  expect(appWindow.setFullscreen.mock.calls).toEqual([[true], [false]]);
  expect(onClose).not.toHaveBeenCalled();
});

it.each([
  { renderer: "native", fallbackSource: undefined },
  { renderer: "browser", fallbackSource: "http://luna-media.localhost/test" },
])("keeps $renderer playback mounted while switching the player and sidebar layout", async ({ fallbackSource }) => {
  const { service } = renderPlayer(fallbackSource);
  const viewport = screen.getByRole("region", { name: `${media.fileName} playback surface` });
  await waitFor(() => expect(viewport).toHaveAttribute("data-playback-status", "playing"));
  const video = viewport.querySelector("[data-player-video]");
  expect(video).toBeVisible();
  const snapshot = await service.playbackGetState();
  const finishNativeUpdates: Array<() => void> = [];
  vi.mocked(service.playbackSetFullscreen!).mockImplementation(() => new Promise((resolve) => {
    finishNativeUpdates.push(() => resolve(snapshot));
  }));
  const player = screen.getByRole("region", { name: "Video player" }).closest(".lp-player")!;
  const shell = player.closest(".lp-player-shell");

  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  const exit = await screen.findByRole("button", { name: "Exit fullscreen" });
  expect(player).toHaveClass("lp-player-fullscreen");
  expect(shell).toHaveClass("lp-shell-fullscreen");
  expect(service.playbackSetFullscreen).toHaveBeenCalledWith(true);
  expect(viewport.querySelector("[data-player-video]")).toBe(video);
  expect(video).toBeVisible();
  expect(viewport).toHaveAttribute("data-playback-status", "playing");

  fireEvent.click(exit);
  await screen.findByRole("button", { name: "Enter fullscreen" });
  expect(player).not.toHaveClass("lp-player-fullscreen");
  expect(shell).not.toHaveClass("lp-shell-fullscreen");
  expect(service.playbackSetFullscreen).toHaveBeenCalledWith(false);
  expect(viewport.querySelector("[data-player-video]")).toBe(video);
  expect(video).toBeVisible();
  expect(viewport).toHaveAttribute("data-playback-status", "playing");
  await act(async () => { finishNativeUpdates.forEach((complete) => complete()); });
  expect(player).not.toHaveClass("lp-player-fullscreen");
  expect(service.playbackOpen).toHaveBeenCalledTimes(1);
  expect(service.playbackPause).not.toHaveBeenCalled();
});

it.each([
  { renderer: "native", fallbackSource: undefined },
  { renderer: "browser", fallbackSource: "http://luna-media.localhost/test" },
])("shows each sizing mode in the $renderer player and clears the feedback", async ({ fallbackSource }) => {
  const { service } = renderPlayer(fallbackSource);
  const viewport = screen.getByRole("region", { name: `${media.fileName} playback surface` });
  await waitFor(() => expect(viewport).toHaveAttribute("data-playback-status", "playing"));
  await waitFor(() => expect(service.playbackSetVideoSizing).toHaveBeenCalledWith("fit"));
  expect(surface().queryByText("Fit", { exact: true })).not.toBeInTheDocument();
  for (const [current, next, value, label] of [
    ["Fit to screen", "Fill / crop", "fill", "Fill"],
    ["Fill / crop", "Stretch", "stretch", "Stretch"],
    ["Stretch", "Fit to screen", "fit", "Fit"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: `Video size: ${current}` }));
    await screen.findByRole("button", { name: `Video size: ${next}` });
    expect(service.playbackSetVideoSizing).toHaveBeenLastCalledWith(value, fallbackSource ? undefined : true);
    const feedback = surface().getByText(label, { exact: true }).parentElement;
    expect(feedback).toHaveClass(fallbackSource ? "lp-player-sizing-feedback" : "sr-only");
    expect(feedback).not.toHaveAttribute("data-player-overlay");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  }
  await waitFor(() => expect(surface().queryByText("Fit", { exact: true })).not.toBeInTheDocument(), { timeout: 1600 });
  vi.mocked(service.playbackSetVideoSizing!).mockRejectedValueOnce(new Error("Unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Video size: Fit to screen" }));
  expect(await screen.findByRole("status")).toHaveTextContent("could not be changed");
  expect(screen.getByRole("button", { name: "Video size: Fit to screen" })).toBeInTheDocument();
  expect(surface().queryByText("Fill", { exact: true })).not.toBeInTheDocument();
});

it("uses the first Escape to dismiss volume and the next to exit fullscreen", async () => {
  renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  fireEvent.keyDown(screen.getByRole("slider", { name: "Volume" }), { key: "Escape" });
  expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await screen.findByRole("button", { name: "Enter fullscreen" });
});

it("keeps speed in the bottom bar and dismisses it before leaving fullscreen", async () => {
  const { service } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  expect(within(screen.getByRole("group", { name: "Playback options" }))
    .getByRole("button", { name: "Playback speed" })).toHaveTextContent("1×");
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "1×" }), { key: "Escape" });
  expect(screen.queryByRole("menu", { name: "Playback speed options" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "1.25×" }));
  await waitFor(() => expect(service.playbackSetSpeed).toHaveBeenCalledWith(1.25));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await screen.findByRole("button", { name: "Enter fullscreen" });
});

it("closes the speed popover when another panel opens or the fullscreen video is clicked", async () => {
  renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Volume adjustment" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });
  const video = surface().getByRole("button", { name: "Pause video" });
  fireEvent.pointerDown(video);
  fireEvent.click(video, { detail: 1 });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  await waitFor(() => expect(video.closest(".lp-player")).toHaveClass("lp-player-controls-hidden"));
});

it("hides all fullscreen controls on idle and restores the windowed sidebar on exit", async () => {
  const { service } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });
  expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  const video = surface().getByRole("button", { name: "Pause video" });
  const player = video.closest(".lp-player")!;
  const toolbar = player.querySelector(".lp-player-bottom")!;
  const upper = player.querySelector(".lp-player-upper")!;
  const sidebar = screen.getByRole("complementary", { name: "Player sidebar" });
  vi.useFakeTimers();
  try {
    // Tab wakes the controls and starts the idle timer without focusing a control.
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => vi.advanceTimersByTime(PLAYER_CONTROLS_IDLE_MS));
    expect(toolbar).toHaveAttribute("inert");
    expect(upper).toHaveAttribute("inert");
    expect(sidebar).toHaveAttribute("inert");
    await act(async () => fireEvent.wheel(video, { deltaY: -100 }));
    expect(service.playbackSetVolume).toHaveBeenCalledExactlyOnceWith(105);
    expect(toolbar).not.toHaveAttribute("inert");
    expect(upper).not.toHaveAttribute("inert");
    expect(sidebar).not.toHaveAttribute("inert");
  } finally {
    vi.useRealTimers();
  }
  expect(service.playbackPause).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "Escape" });
  await screen.findByRole("button", { name: "Collapse sidebar" });
  expect(upper).not.toHaveAttribute("inert");
  expect(sidebar).not.toHaveAttribute("inert");
});

it("opens the bottom menu with keyboard navigation and dismisses without closing playback", async () => {
  const { onClose } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  const trigger = screen.getByRole("button", { name: "Open app menu" });
  fireEvent.click(trigger);
  const settings = screen.getByRole("menuitem", { name: "Settings" });
  expect(settings).toHaveAttribute("href", "/settings");
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Library" }), { key: "End" });
  expect(settings).toHaveFocus();
  fireEvent.keyDown(settings, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  await act(async () => fireEvent.pointerDown(document.body));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});
