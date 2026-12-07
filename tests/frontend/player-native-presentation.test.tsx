import { useRef } from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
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
    useNativePresentation(root, service, { fullscreen: false, controlsHidden: false, cursorHidden: false }, onError);
    return <div ref={root}>
      <div data-player-overlay style={{ borderRadius: 8 }}>Toolbar</div>
      {visible && <div data-player-overlay data-player-overlay-rounded style={{ borderTopLeftRadius: radius }}>Wheel volume</div>}
    </div>;
  }
  const view = render(<Harness />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith({
    fullscreen: false, controlsHidden: false, cursorHidden: false, animateSubtitlePosition: true, overlays: [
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
    fullscreen: false, controlsHidden: false, cursorHidden: false, animateSubtitlePosition: true, overlays: [{ x: 0, y: 0, width: 900, height: 64 }],
  }));
  expect(onError).not.toHaveBeenCalled();
});

it("honors reduced motion and responds to preference changes without a layout change", async () => {
  let reduced = false;
  const listeners = new Set<() => void>();
  const motion = {
    get matches() { return reduced; },
    addEventListener: vi.fn((_event: string, listener: () => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_event: string, listener: () => void) => listeners.delete(listener)),
  };
  vi.stubGlobal("matchMedia", vi.fn(() => motion));
  const send = vi.fn().mockResolvedValue(undefined);
  const service = { playbackSetPresentation: send } as unknown as PlaybackService;
  function Harness() {
    const root = useRef<HTMLDivElement>(null);
    useNativePresentation(root, service, { fullscreen: true, controlsHidden: false, cursorHidden: false }, vi.fn());
    return <div ref={root} />;
  }
  try {
    const view = render(<Harness />);
    await waitFor(() => expect(send.mock.lastCall?.[0].animateSubtitlePosition).toBe(true));
    act(() => { reduced = true; listeners.forEach((listener) => listener()); });
    await waitFor(() => expect(send.mock.lastCall?.[0].animateSubtitlePosition).toBe(false));
    act(() => { reduced = false; listeners.forEach((listener) => listener()); });
    await waitFor(() => expect(send.mock.lastCall?.[0].animateSubtitlePosition).toBe(true));
    view.unmount();
    expect(listeners.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it("reports toolbar click bounds separately from video cutouts and lifts subtitles in both window modes", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("lp-player-surface-frame")) return new DOMRect(100, 50, 900, 600);
    if (this.classList.contains("lp-player-bottom")) {
      const height = Number.parseFloat(this.style.height);
      return new DOMRect(100, 650 - height, 900, height);
    }
    return new DOMRect(0, 0, 1100, 750);
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  const send = vi.fn().mockResolvedValue(undefined);
  const service = { playbackSetPresentation: send } as unknown as PlaybackService;
  function Harness({ fullscreen = true, hidden = false, cursorHidden = false, height = 100, visible = true }) {
    const root = useRef<HTMLDivElement>(null);
    useNativePresentation(root, service, { fullscreen, controlsHidden: hidden, cursorHidden }, vi.fn());
    return <div ref={root}>
      <div className="lp-player-surface-frame" />
      <div className="lp-player-bottom" style={{ height, visibility: visible ? "visible" : "hidden" }}>Controls</div>
    </div>;
  }
  const view = render(<Harness />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
    bottomControlsBounds: { x: 100, y: 550, width: 900, height: 100 }, overlays: [], subtitleBottomInset: 0.18,
  })));
  // Responsive wrapping increases the toolbar height; the reserved area follows it.
  view.rerender(<Harness height={160} />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
    bottomControlsBounds: { x: 100, y: 490, width: 900, height: 160 }, subtitleBottomInset: 0.28,
  })));
  // These state changes do not alter the DOM: the hook must schedule its own measurement.
  view.rerender(<Harness height={160} hidden cursorHidden />);
  await waitFor(() => expect(send.mock.lastCall?.[0]).toMatchObject({ fullscreen: true, controlsHidden: true, cursorHidden: true }));
  expect(send.mock.lastCall?.[0].subtitleBottomInset).toBeUndefined();
  expect(send.mock.lastCall?.[0].bottomControlsBounds).toBeUndefined();
  view.rerender(<Harness height={160} hidden />);
  await waitFor(() => expect(send.mock.lastCall?.[0]).toMatchObject({ fullscreen: true, controlsHidden: true, cursorHidden: false }));
  expect(send.mock.lastCall?.[0].subtitleBottomInset).toBeUndefined();
  view.rerender(<Harness />);
  await waitFor(() => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ subtitleBottomInset: 0.18 })));
  view.rerender(<Harness fullscreen={false} />);
  await waitFor(() => expect(send.mock.lastCall?.[0]).toMatchObject({ fullscreen: false, controlsHidden: false }));
  expect(send.mock.lastCall?.[0].subtitleBottomInset).toBe(0.18);
  expect(send.mock.lastCall?.[0].bottomControlsBounds).toEqual({ x: 100, y: 550, width: 900, height: 100 });
  view.rerender(<Harness fullscreen={false} hidden />);
  await waitFor(() => expect(send.mock.lastCall?.[0]).toMatchObject({ fullscreen: false, controlsHidden: true }));
  expect(send.mock.lastCall?.[0].subtitleBottomInset).toBeUndefined();
  expect(send.mock.lastCall?.[0].bottomControlsBounds).toBeUndefined();
  view.rerender(<Harness visible={false} />);
  await waitFor(() => expect(send.mock.lastCall?.[0]).toMatchObject({ fullscreen: true, controlsHidden: false }));
  expect(send.mock.lastCall?.[0].subtitleBottomInset).toBeUndefined();
  expect(send.mock.lastCall?.[0].bottomControlsBounds).toBeUndefined();
  view.rerender(<Harness />);
  await waitFor(() => expect(send.mock.lastCall?.[0].subtitleBottomInset).toBe(0.18));
  view.unmount();
  await waitFor(() => expect(send).toHaveBeenLastCalledWith({ fullscreen: false, controlsHidden: false, cursorHidden: false, overlays: [] }));
});

it("tracks sliding fullscreen controls while keeping the subtitle target at the toolbar's resting position", async () => {
  let offset = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("lp-player-upper")) return new DOMRect(0, -offset, 900, 64);
    if (this.classList.contains("lp-shell-sidebar")) return new DOMRect(-offset, 0, 64, 600);
    if (this.classList.contains("lp-player-bottom")) return new DOMRect(0, 500 + offset, 900, 100);
    return new DOMRect(0, 0, 900, 600);
  });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  const send = vi.fn().mockResolvedValue(undefined);
  const service = { playbackSetPresentation: send } as unknown as PlaybackService;
  function Harness() {
    const root = useRef<HTMLDivElement>(null);
    useNativePresentation(root, service, { fullscreen: true, controlsHidden: false, cursorHidden: false }, vi.fn());
    return <div ref={root}>
      <div className="lp-player-surface-frame" />
      <div className="lp-player-upper lp-player-chrome" data-player-overlay>Header</div>
      <div className="lp-shell-sidebar lp-player-chrome" data-player-overlay>Sidebar</div>
      <div className="lp-player-bottom lp-player-chrome">Toolbar</div>
    </div>;
  }
  const view = render(<Harness />);
  const transition = (type: string) => fireEvent(view.getByText("Header"), Object.assign(
    new Event(type, { bubbles: true }), { propertyName: "translate" },
  ));
  const expectBounds = (amount: number) => expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
    overlays: [{ x: 0, y: -amount, width: 900, height: 64 }, { x: -amount, y: 0, width: 64, height: 600 }],
    bottomControlsBounds: { x: 0, y: 500 + amount, width: 900, height: 100 },
    subtitleBottomInset: 0.18,
  }));
  transition("transitionrun");
  offset = 20;
  await waitFor(() => expectBounds(20));
  offset = 10;
  await waitFor(() => expectBounds(10));
  transition("transitioncancel");
  offset = 5;
  await waitFor(() => expectBounds(5));
  offset = 2;
  await act(async () => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  expectBounds(5);
});
