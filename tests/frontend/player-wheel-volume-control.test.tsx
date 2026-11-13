import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WheelVolumeControl } from "../../src/features/player/WheelVolumeControl";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const onVolumeChange = vi.fn();
  const props = { volume: 50, activity: 0, enabled: true, onVolumeChange };
  const view = render(<WheelVolumeControl {...props} />);
  view.rerender(<WheelVolumeControl {...props} volume={55} activity={1} />);
  return { ...view, props, overlay: screen.getByRole("group", { name: "Mouse volume control" }) };
}

it("keeps the overlay visible during a drag and fades after pointer interaction ends", () => {
  const { overlay } = setup();
  const slider = screen.getByRole("slider", { name: "Mouse volume" });
  fireEvent.pointerEnter(overlay);
  fireEvent.pointerDown(slider, { pointerId: 1 });
  act(() => slider.focus());
  fireEvent.pointerLeave(overlay);
  act(() => vi.advanceTimersByTime(5_000));
  expect(overlay).not.toHaveClass("is-leaving");
  fireEvent.pointerUp(slider, { pointerId: 1 });
  act(() => vi.advanceTimersByTime(1_200));
  expect(overlay).toHaveClass("is-leaving");
  act(() => vi.advanceTimersByTime(180));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
});

it("supports keyboard focus without dismissing the slider and resumes dismissal on blur", () => {
  const { overlay } = setup();
  const slider = screen.getByRole("slider", { name: "Mouse volume" });
  act(() => slider.focus());
  act(() => vi.advanceTimersByTime(5_000));
  expect(overlay).not.toHaveClass("is-leaving");
  act(() => slider.blur());
  act(() => vi.advanceTimersByTime(1_380));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
});

it("refreshes the dismissal timer for repeated wheel input and clears feedback on disable", () => {
  const { rerender, props, overlay } = setup();
  act(() => vi.advanceTimersByTime(1_000));
  rerender(<WheelVolumeControl {...props} volume={60} activity={2} />);
  act(() => vi.advanceTimersByTime(1_000));
  expect(overlay).not.toHaveClass("is-leaving");
  fireEvent.pointerEnter(overlay);
  rerender(<WheelVolumeControl {...props} volume={60} activity={2} enabled={false} />);
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
  rerender(<WheelVolumeControl {...props} volume={65} activity={3} />);
  act(() => vi.advanceTimersByTime(1_380));
  expect(screen.queryByRole("slider", { name: "Mouse volume" })).not.toBeInTheDocument();
});
