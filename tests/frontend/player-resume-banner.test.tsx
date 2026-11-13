import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResumeBanner } from "../../src/features/player/ResumeBanner";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const onDismiss = vi.fn();
  const onStartOver = vi.fn();
  render(<ResumeBanner positionMs={12_000} onDismiss={onDismiss} onStartOver={onStartOver} />);
  return { onDismiss, onStartOver, banner: screen.getByRole("region", { name: "Resumed playback" }) };
}

it("keeps Start over actionable after the first second instead of passing clicks to the video", () => {
  const { banner, onStartOver, onDismiss } = setup();
  act(() => vi.advanceTimersByTime(1_500));
  expect(banner).not.toHaveAttribute("inert");
  expect(banner).not.toHaveClass("is-fading");
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  expect(onStartOver).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
});

it("stays interactive while fading and cancels dismissal when the pointer reaches it", () => {
  const { banner, onStartOver, onDismiss } = setup();
  act(() => vi.advanceTimersByTime(8_000));
  expect(banner).toHaveClass("is-fading");
  expect(banner).not.toHaveAttribute("inert");
  fireEvent.pointerEnter(banner);
  expect(banner).not.toHaveClass("is-fading");
  act(() => vi.advanceTimersByTime(20_000));
  expect(onDismiss).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start over" }));
  expect(onStartOver).toHaveBeenCalledTimes(1);
  fireEvent.pointerLeave(banner);
  act(() => vi.advanceTimersByTime(8_000));
  act(() => vi.advanceTimersByTime(500));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

it("keeps the restart action available while a keyboard user focuses it", () => {
  const { banner, onDismiss } = setup();
  const restart = screen.getByRole("button", { name: "Start over" });
  act(() => restart.focus());
  act(() => vi.advanceTimersByTime(20_000));
  expect(banner).not.toHaveAttribute("inert");
  expect(onDismiss).not.toHaveBeenCalled();
  // Moving focus between the banner's two buttons must not start dismissal.
  act(() => screen.getByRole("button", { name: "Dismiss resume banner" }).focus());
  act(() => vi.advanceTimersByTime(20_000));
  expect(onDismiss).not.toHaveBeenCalled();
  act(() => (document.activeElement as HTMLElement).blur());
  act(() => vi.advanceTimersByTime(8_000));
  act(() => vi.advanceTimersByTime(500));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
