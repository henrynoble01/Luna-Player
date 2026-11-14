import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { AppShell } from "../../src/components/layout/AppShell";
import { PlayerView } from "../../src/features/player/PlayerView";
import type { PlaybackService, PlaybackSnapshot, PlayerMedia } from "../../src/features/player/playerTypes";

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

function renderPlayer(fallbackSource?: string, resumePositionMs = 0) {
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
  render(<RouterProvider router={router} />);
  return { service, onSelectMedia, onClose };
}

function surface() {
  return within(screen.getByRole("region", { name: `${media.fileName} playback surface` }));
}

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

it("toggles playback once per click on the WebView surface", async () => {
  const { service } = renderPlayer();
  fireEvent.click(await surface().findByRole("button", { name: "Pause video" }));
  await waitFor(() => expect(service.playbackPause).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  fireEvent.click(await surface().findByRole("button", { name: "Play video" }));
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
  "hides fullscreen chrome on a video click and toggles once per double-click (%s)", async (fallbackSource) => {
    const { service } = renderPlayer(fallbackSource);
    await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
    await screen.findByRole("button", { name: "Exit fullscreen" });
    const region = screen.getByRole("region", { name: `${media.fileName} playback surface` });
    const video = region.querySelector<HTMLElement>("[data-player-video]")!;
    const player = region.closest(".lp-player")!;
    // A click also closes an open popover, without its pinning effect waking chrome.
    fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
    fireEvent.pointerDown(video);
    fireEvent.click(video, { detail: 1 });
    expect(player).toHaveClass("lp-player-controls-hidden");
    expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
    expect(service.playbackPause).not.toHaveBeenCalled();

    fireEvent.pointerMove(video);
    expect(player).not.toHaveClass("lp-player-controls-hidden");
    const doubleClick = () => {
      fireEvent.pointerDown(video);
      fireEvent.click(video, { detail: 1 });
      fireEvent.pointerDown(video);
      fireEvent.click(video, { detail: 2 });
      fireEvent.doubleClick(video, { detail: 2 });
    };
    doubleClick();
    await waitFor(() => expect(service.playbackPause).toHaveBeenCalledTimes(1));
    expect(player).toHaveClass("lp-player-controls-hidden");
    doubleClick();
    await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(2));
    expect(player).toHaveClass("lp-player-controls-hidden");

    fireEvent.keyDown(document.body, { key: " " });
    await waitFor(() => expect(service.playbackPause).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await screen.findByRole("button", { name: "Enter fullscreen" });
    expect(player).not.toHaveClass("lp-player-controls-hidden");
    fireEvent.click(video, { detail: 1 });
    await waitFor(() => expect(service.playbackPlay).toHaveBeenCalledTimes(3));
  },
);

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

it("cycles sizing directly and retains the current mode when the engine rejects a change", async () => {
  const { service } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  await waitFor(() => expect(service.playbackSetVideoSizing).toHaveBeenCalledWith("fit"));
  for (const [current, next, value] of [
    ["Fit to screen", "Fill / crop", "fill"],
    ["Fill / crop", "Stretch", "stretch"],
    ["Stretch", "Fit to screen", "fit"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: `Video size: ${current}` }));
    await screen.findByRole("button", { name: `Video size: ${next}` });
    expect(service.playbackSetVideoSizing).toHaveBeenLastCalledWith(value);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  }
  vi.mocked(service.playbackSetVideoSizing!).mockRejectedValueOnce(new Error("Unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Video size: Fit to screen" }));
  expect(await screen.findByRole("status")).toHaveTextContent("could not be changed");
  expect(screen.getByRole("button", { name: "Video size: Fit to screen" })).toBeInTheDocument();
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

it("keeps the toolbar icon-only and dismisses speed before leaving fullscreen", async () => {
  const { service } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  expect(screen.getByLabelText("Playback shortcuts")).toHaveTextContent(/^1×$/);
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
  expect(video.closest(".lp-player")).toHaveClass("lp-player-controls-hidden");
});

it("hides fullscreen controls without toggling playback and restores the sidebar on exit", async () => {
  const { service } = renderPlayer();
  await surface().findByRole("button", { name: "Pause video" });
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
  await screen.findByRole("button", { name: "Exit fullscreen" });
  expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  const video = surface().getByRole("button", { name: "Pause video" });
  fireEvent.click(video, { detail: 1 });
  expect(service.playbackPause).not.toHaveBeenCalled();
  fireEvent.pointerMove(video);
  fireEvent.click(screen.getByRole("button", { name: "Exit fullscreen" }));
  await screen.findByRole("button", { name: "Collapse sidebar" });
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
