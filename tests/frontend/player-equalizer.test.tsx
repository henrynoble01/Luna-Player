import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { EqualizerControl } from "../../src/features/player/EqualizerControl";
import { SeekBar } from "../../src/features/player/SeekBar";
import type { PlaybackService } from "../../src/features/player/playerTypes";

function setup(available = true) {
  const apply = vi.fn().mockResolvedValue({});
  const service = { playbackSetEqualizer: apply } as unknown as PlaybackService;
  function Harness({ mediaId }: { mediaId: string }) {
    const [open, setOpen] = useState(false);
    return <EqualizerControl mediaId={mediaId} ready available={available} service={service} open={open} onOpenChange={setOpen} />;
  }
  const view = render(<Harness mediaId="one" />);
  fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  return { apply, nextMedia: () => view.rerender(<Harness mediaId="two" />) };
}

it("applies presets and custom gains, reapplies on new media, and resets to flat", async () => {
  const { apply, nextMedia } = setup();
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: "Voice" } });
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([-3, -1, 3, 4, 0]));
  fireEvent.change(screen.getByRole("slider", { name: "1 kHz gain" }), { target: { value: "7" } });
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([-3, -1, 7, 4, 0]));
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue("Custom");
  apply.mockClear();
  nextMedia();
  await waitFor(() => expect(apply).toHaveBeenCalledWith([-3, -1, 7, 4, 0]));
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([0, 0, 0, 0, 0]));
});

it("reports native failure and retries without claiming the change was applied", async () => {
  const { apply } = setup();
  apply.mockRejectedValueOnce(new Error("Native failure"));
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: "Voice" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not apply");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  await screen.findByText("Applied");
  expect(apply).toHaveBeenCalledTimes(2);
});

it("dismisses with Escape and restores focus to its trigger", () => {
  setup();
  const slider = screen.getByRole("slider", { name: "100 Hz gain" });
  slider.focus();
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "Audio equalizer" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Equalizer" })).toHaveFocus();
});

it("does not send native commands when using compatibility playback", () => {
  const { apply } = setup(false);
  expect(screen.getByRole("slider", { name: "100 Hz gain" })).toBeDisabled();
  expect(screen.getByText("Equalizer is available with native playback.")).toBeInTheDocument();
  expect(apply).not.toHaveBeenCalled();
});

it("shows remaining time while keeping total duration available", () => {
  const { rerender } = render(<SeekBar positionMs={45000} durationMs={60000} onSeek={() => undefined} />);
  expect(screen.getByLabelText("Remaining time 0:15")).toHaveTextContent("−0:15");
  expect(screen.getByTitle("Total duration 1:00")).toBeInTheDocument();
  rerender(<SeekBar positionMs={60000} durationMs={60000} onSeek={() => undefined} />);
  expect(screen.getByLabelText("Remaining time 0:00")).toHaveTextContent("−0:00");
});
