import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SeekBar } from "../../src/features/player/SeekBar";

describe("player seek bar", () => {
  it("keeps the drag value stable while playback position props change", () => {
    const onSeek = vi.fn();
    const { getByRole, rerender } = render(
      <SeekBar
        positionMs={2_000}
        durationMs={13_000}
        onSeek={onSeek}
      />,
    );
    const input = getByRole("slider") as HTMLInputElement;

    fireEvent.pointerDown(input, { pointerId: 1 });
    fireEvent.change(input, { target: { value: "10000" } });
    rerender(
      <SeekBar
        positionMs={3_000}
        durationMs={13_000}
        onSeek={onSeek}
      />,
    );

    expect(input.value).toBe("10000");
    expect(onSeek).not.toHaveBeenCalled();

    fireEvent.pointerUp(input, { pointerId: 1 });

    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(10_000);
  });

  it("commits keyboard-style changes immediately when not dragging", () => {
    const onSeek = vi.fn();
    const { getByRole } = render(
      <SeekBar
        positionMs={2_000}
        durationMs={13_000}
        onSeek={onSeek}
      />,
    );
    const input = getByRole("slider") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "5000" } });

    expect(onSeek).toHaveBeenCalledWith(5_000);
  });
});
