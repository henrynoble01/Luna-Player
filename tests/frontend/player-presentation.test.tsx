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
  const nativePress = vi.fn();
  const unsubscribe = vi.fn();
  const service = { subscribeToPointerActivity: (listener: (activity: "move" | "press") => void) => {
    nativeActivity = listener;
    return unsubscribe;
  } } as PlaybackService;
  function Harness({ fullscreen = true, pinned = false }) {
    const rootRef = useRef<HTMLDivElement>(null);
    const { hidden } = useFullscreenControls({ fullscreen, pinned, rootRef, service, onNativePress: nativePress });
    return <div ref={rootRef} data-testid="chrome" data-hidden={hidden}>
      <button>Control</button><input type="range" aria-label="Test slider" />
    </div>;
  }
  const view = render(<Harness />);
  const advance = () => act(() => vi.advanceTimersByTime(FULLSCREEN_IDLE_MS));
  const hidden = () => expect(screen.getByTestId("chrome")).toHaveAttribute("data-hidden", "true");
  const visible = () => expect(screen.getByTestId("chrome")).toHaveAttribute("data-hidden", "false");
  return { ...view, Harness, advance, hidden, visible,
    nativeActivity: (activity: "move" | "press" = "move") => act(() => nativeActivity(activity)), nativePress, unsubscribe };
}

it("hides after inactivity or native clicks, wakes on movement, and cancels timers on exit", async () => {
  const chrome = setupChrome();
  chrome.visible(); chrome.advance(); chrome.hidden();
  fireEvent.pointerMove(screen.getByTestId("chrome"));
  chrome.visible(); chrome.advance(); chrome.hidden();
  chrome.nativeActivity(); chrome.visible(); chrome.advance(); chrome.hidden();
  expect(chrome.nativePress).not.toHaveBeenCalled();
  chrome.nativeActivity("press");
  expect(chrome.nativePress).toHaveBeenCalledOnce();
  chrome.hidden();
  chrome.nativeActivity(); chrome.visible();
  chrome.nativeActivity("press"); chrome.hidden();
  chrome.advance(); chrome.hidden();
  fireEvent.pointerDown(screen.getByTestId("chrome"));
  chrome.visible();
  chrome.rerender(<chrome.Harness fullscreen={false} />);
  chrome.advance(); chrome.visible();
  chrome.nativeActivity("press"); chrome.visible();
  await act(async () => {});
  chrome.unmount();
  expect(chrome.unsubscribe).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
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
  act(() => button.focus());
  chrome.advance(); chrome.visible();
  fireEvent.pointerMove(screen.getByTestId("chrome"));
  chrome.advance(); chrome.hidden();
});
