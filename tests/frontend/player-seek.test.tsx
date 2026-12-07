import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SeekBar } from "../../src/features/player/SeekBar";

describe("player seek bar", () => {
  it("aligns the fill with the stepped thumb while playing back and dragging", () => {
    const onSeek = vi.fn();
    const { getByRole, rerender } = render(
      <SeekBar positionMs={2_260} durationMs={6_400} onSeek={onSeek} />,
    );
    const input = getByRole("slider") as HTMLInputElement;

    expect(input.value).toBe("2300");
    expect(input.style.getPropertyValue("--player-progress"))
      .toBe("calc(35.9375% + 0.140625 * var(--player-seek-thumb-width))");

    fireEvent.pointerDown(input, { pointerId: 1 });
    fireEvent.change(input, { target: { value: "4400" } });
    expect(input.style.getPropertyValue("--player-progress"))
      .toBe("calc(68.75% + -0.1875 * var(--player-seek-thumb-width))");
    fireEvent.pointerUp(input, { pointerId: 1 });

    rerender(<SeekBar positionMs={6_400} durationMs={6_400} onSeek={onSeek} />);
    expect(input.style.getPropertyValue("--player-progress")).toBe("100%");
  });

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
