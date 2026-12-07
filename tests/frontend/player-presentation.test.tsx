import { useRef } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VolumeControl } from "../../src/features/player/VolumeControl";
import { useFullscreenControls, FULLSCREEN_IDLE_MS } from "../../src/features/player/useFullscreenControls";
import type { PlaybackService } from "../../src/features/player/playerTypes";

afterEach(() => vi.useRealTimers());

it("opens volume without muting, places the icon and percentage beside the slider, and dismisses outside", () => {
  const onToggleMute = vi.fn(), onVolumeChange = vi.fn();
  const { rerender } = render(<VolumeControl volume={59} muted={false}
    onToggleMute={onToggleMute} onVolumeChange={onVolumeChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Volume controls" }));
  expect(onToggleMute).not.toHaveBeenCalled();
  const group = screen.getByRole("group", { name: "Volume adjustment" });
  expect(group.children[0]).toBe(within(group).getByRole("button", { name: "Mute audio" }));
  expect(group.children[1]).toContainElement(within(group).getByRole("slider"));
  expect(group.children[2]).toHaveTextContent("59%");
  fireEvent.change(within(group).getByRole("slider"), { target: { value: "35" } });
  expect(onVolumeChange).toHaveBeenCalledWith(35);
  fireEvent.click(within(group).getByRole("button", { name: "Mute audio" }));
  expect(onToggleMute).toHaveBeenCalledTimes(1);
  rerender(<VolumeControl volume={0} muted onToggleMute={onToggleMute} onVolumeChange={onVolumeChange} />);
  expect(within(group).getByRole("slider")).toHaveValue("0");
  expect(within(group).getByRole("button", { name: "Unmute audio" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(group).getByRole("button", { name: "Unmute audio" }));
  expect(onToggleMute).toHaveBeenCalledTimes(2);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Volume controls" })).toHaveAttribute("aria-expanded", "false");
});

it.each([false, true])("never changes mute or volume when toggling the volume panel (muted=%s)", (muted) => {
  const onToggleMute = vi.fn(), onVolumeChange = vi.fn();
  render(<VolumeControl volume={59} muted={muted} onToggleMute={onToggleMute} onVolumeChange={onVolumeChange} />);
  const trigger = screen.getByRole("button", { name: "Volume controls" });
  fireEvent.click(trigger);
  expect(screen.getByRole("group", { name: "Volume adjustment" })).toBeInTheDocument();
  fireEvent.click(trigger);
  expect(screen.queryByRole("group", { name: "Volume adjustment" })).not.toBeInTheDocument();
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(onToggleMute).not.toHaveBeenCalled();
  expect(onVolumeChange).not.toHaveBeenCalled();
});

function setupChrome() {
  vi.useFakeTimers();
  let nativeActivity = (_activity: "move" | "press") => {};
  const videoPress = vi.fn();
  const unsubscribe = vi.fn();
  const service = { subscribeToPointerActivity: (listener: (activity: "move" | "press") => void) => {
    nativeActivity = listener;
    return unsubscribe;
  } } as PlaybackService;
  function Harness({ fullscreen = true, pinned = false }) {
    const rootRef = useRef<HTMLDivElement>(null);
    const { hidden, cursorHidden } = useFullscreenControls({ fullscreen, pinned, rootRef, service, onVideoPress: videoPress });
    return <div ref={rootRef} data-testid="chrome" data-hidden={hidden} data-cursor-hidden={cursorHidden}>
      <button>Control</button><input type="range" aria-label="Test slider" />
    </div>;
  }
  const view = render(<Harness />);
  const advance = (duration = FULLSCREEN_IDLE_MS) => act(() => vi.advanceTimersByTime(duration));
  const hidden = () => expect(screen.getByTestId("chrome")).toHaveAttribute("data-hidden", "true");
  const visible = () => expect(screen.getByTestId("chrome")).toHaveAttribute("data-hidden", "false");
  return { ...view, Harness, advance, hidden, visible,
    nativePress: () => act(() => nativeActivity("press")),
    nativeMove: () => act(() => nativeActivity("move")), videoPress, unsubscribe };
}

it("hides on schedule through movement and wakes on native video presses", async () => {
  const chrome = setupChrome();
  chrome.visible(); chrome.advance(FULLSCREEN_IDLE_MS - 1);
  fireEvent.pointerMove(screen.getByTestId("chrome"));
  chrome.advance(1);
  chrome.hidden();
  fireEvent.pointerMove(screen.getByTestId("chrome"));
  fireEvent.wheel(screen.getByTestId("chrome"));
  fireEvent.pointerDown(screen.getByTestId("chrome"));
  chrome.hidden();
  expect(chrome.videoPress).not.toHaveBeenCalled();
  chrome.nativePress(); chrome.visible();
  expect(chrome.videoPress).toHaveBeenCalledOnce();
  chrome.nativePress(); chrome.hidden();
  chrome.rerender(<chrome.Harness fullscreen={false} />);
  chrome.advance(); chrome.visible();
  chrome.nativePress(); chrome.visible();
  await act(async () => {});
  chrome.unmount();
  expect(chrome.unsubscribe).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("shows the idle cursor on browser and native movement while the controls stay hidden", () => {
  const chrome = setupChrome();
  const root = screen.getByTestId("chrome");
  chrome.advance();
  chrome.hidden();
  expect(root).toHaveAttribute("data-cursor-hidden", "true");

  fireEvent.pointerMove(root);
  chrome.hidden();
  expect(root).toHaveAttribute("data-cursor-hidden", "false");
  chrome.advance();
  expect(root).toHaveAttribute("data-cursor-hidden", "true");

  chrome.nativeMove();
  chrome.hidden();
  expect(root).toHaveAttribute("data-cursor-hidden", "false");
  chrome.advance();
  expect(root).toHaveAttribute("data-cursor-hidden", "true");
  chrome.rerender(<chrome.Harness fullscreen={false} />);
  expect(root).toHaveAttribute("data-cursor-hidden", "false");
});

it("keeps chrome visible through menus, range dragging, and deliberate keyboard focus", () => {
  const chrome = setupChrome();
  chrome.rerender(<chrome.Harness pinned />);
  chrome.advance(); chrome.visible();
  chrome.rerender(<chrome.Harness />);
  fireEvent.pointerDown(screen.getByRole("slider"));
  chrome.advance(); chrome.visible();
  fireEvent.pointerUp(document.body);
  chrome.advance(); chrome.hidden();
  const button = screen.getByRole("button", { name: "Control" });
  fireEvent.keyDown(document.body, { key: "Tab" });
  chrome.visible();
  act(() => button.focus());
  chrome.advance(); chrome.visible();
  fireEvent.pointerMove(screen.getByTestId("chrome"));
  chrome.advance(); chrome.visible();
  act(() => button.blur());
  chrome.advance(); chrome.hidden();
});
