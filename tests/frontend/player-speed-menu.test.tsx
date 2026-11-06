import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { PlaybackSpeedMenu } from "../../src/features/player/PlaybackSpeedMenu";

it("selects a speed from the compact menu, closes, and returns focus", async () => {
  const user = userEvent.setup(), onSpeedChange = vi.fn();
  render(<PlaybackSpeedMenu speed={1} onSpeedChange={onSpeedChange} />);
  const trigger = screen.getByRole("button", { name: "Playback speed" });
  await user.click(trigger);
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  expect(screen.getByRole("menuitemradio", { name: "1×" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("menu")).toHaveAttribute("data-player-overlay");
  await user.click(screen.getByRole("menuitemradio", { name: "1.5×" }));
  expect(onSpeedChange).toHaveBeenCalledExactlyOnceWith(1.5);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it("supports keyboard navigation, selection, Escape and Tab without trapping focus", async () => {
  const user = userEvent.setup(), onSpeedChange = vi.fn();
  render(<><PlaybackSpeedMenu speed={1} onSpeedChange={onSpeedChange} /><button>Next control</button></>);
  const trigger = screen.getByRole("button", { name: "Playback speed" });
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitemradio", { name: "1×" })).toHaveFocus();
  await user.keyboard("{ArrowRight}{Enter}");
  expect(onSpeedChange).toHaveBeenLastCalledWith(1.25);
  await user.keyboard("{ArrowUp}{End}");
  expect(screen.getByRole("menuitemradio", { name: "2×" })).toHaveFocus();
  await user.keyboard("{Home}");
  expect(screen.getByRole("menuitemradio", { name: "0.5×" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.keyboard("{ArrowDown}{Home}{Tab}");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next control" })).toHaveFocus();
});

it("dismisses outside without changing speed and honors disabled state", () => {
  const onSpeedChange = vi.fn();
  const { rerender } = render(<PlaybackSpeedMenu speed={1} onSpeedChange={onSpeedChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(onSpeedChange).not.toHaveBeenCalled();
  rerender(<PlaybackSpeedMenu speed={1} disabled onSpeedChange={onSpeedChange} />);
  expect(screen.getByRole("button", { name: "Playback speed" })).toBeDisabled();
});
