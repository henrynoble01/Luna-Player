import { useRef } from "react";
import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useNativePresentation } from "../../src/features/player/useNativePresentation";
import type { PlaybackService } from "../../src/features/player/playerTypes";

it("matches the wheel overlay's native cutout to its rounded corners and restores it on dismissal", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-player-overlay-rounded")
      ? new DOMRect(820, 160, 64, 240) : new DOMRect(0, 0, 900, 64);
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  const send = vi.fn().mockResolvedValue(undefined);
  const service = { playbackSetPresentation: send } as unknown as PlaybackService;
  const onError = vi.fn();
  function Harness({ radius = 18, visible = true }) {
    const root = useRef<HTMLDivElement>(null);
    useNativePresentation(root, service, false, false, onError);
    return <div ref={root}>
      <div data-player-overlay style={{ borderRadius: 8 }}>Toolbar</div>
      {visible && <div data-player-overlay data-player-overlay-rounded style={{ borderTopLeftRadius: radius }}>Wheel volume</div>}
    </div>;
  }
  const view = render(<Harness />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith({
    fullscreen: false, controlsHidden: false, overlays: [
      { x: 0, y: 0, width: 900, height: 64 },
      { x: 820, y: 160, width: 64, height: 240, borderRadius: 18 },
    ],
  }));
  // CSS clamps a corner radius to half the shorter dimension.
  view.rerender(<Harness radius={90} />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
    overlays: expect.arrayContaining([expect.objectContaining({ borderRadius: 32 })]),
  })));
  view.rerender(<Harness visible={false} />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith({
    fullscreen: false, controlsHidden: false, overlays: [{ x: 0, y: 0, width: 900, height: 64 }],
  }));
  expect(onError).not.toHaveBeenCalled();
});
