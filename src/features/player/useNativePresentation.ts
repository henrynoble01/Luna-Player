import { useEffect, useRef, type RefObject } from "react";
import type { PlaybackPresentation } from "../../types";
import type { PlaybackService } from "./playerTypes";

function visibleControlsBounds(controls: HTMLElement | null): DOMRect | undefined {
  if (!controls?.getClientRects().length || getComputedStyle(controls).visibility === "hidden") return;
  const bounds = controls.getBoundingClientRect();
  if (bounds.width > 0 && bounds.height > 0) return bounds;
}

function subtitleBottomInset(root: HTMLElement, bar: DOMRect, fullscreen: boolean): number {
  const viewport = root.querySelector<HTMLElement>(".lp-player-surface-frame");
  if (!viewport) return 0;
  const video = viewport.getBoundingClientRect();
  // Use the visible resting position while the fullscreen bar slides into place.
  const top = fullscreen ? video.bottom - bar.height : bar.top;
  if (video.height <= 0 || top >= video.bottom || bar.bottom <= video.top ||
    bar.right <= video.left || bar.left >= video.right) return 0;
  // CSS coordinates cancel out in this ratio, including Windows DPI scaling.
  // Leave a small gap above the seek bar as well as the occupied controls area.
  return Math.min(1, Math.ceil((video.bottom - Math.max(video.top, top) + 8) / video.height * 1000) / 1000);
}

/** Keep one native viewport; reveal WebView controls using window regions. */
export function useNativePresentation(rootRef: RefObject<HTMLElement | null>, service: PlaybackService,
  { fullscreen, controlsHidden, cursorHidden }: Pick<PlaybackPresentation, "fullscreen" | "controlsHidden" | "cursorHidden">,
  onError: (message: string) => void) {
  const state = useRef({ fullscreen, controlsHidden, cursorHidden, onError });
  const scheduleMeasurement = useRef<() => void>(() => undefined);
  state.current = { fullscreen, controlsHidden, cursorHidden, onError };
  useEffect(() => {
    const root = rootRef.current;
    const send = service.playbackSetPresentation;
    if (!root || !send) return;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let stopped = false, running = false, frame = 0, previous = "";
    let pending: PlaybackPresentation | null = null;
    const movingControls = new Set<EventTarget>();
    const flush = async () => {
      if (running) return;
      running = true;
      while (pending) {
        const next = pending;
        pending = null;
        try { await send(next); }
        catch { if (!stopped) { previous = ""; state.current.onError("The native player controls could not be positioned."); } }
      }
      running = false;
    };
    const measure = () => {
      frame = 0;
      if (stopped) return;
      const overlays = [...root.querySelectorAll<HTMLElement>("[data-player-overlay]")]
        .filter((element) => element.getClientRects().length && getComputedStyle(element).visibility !== "hidden")
        .map((element) => {
          const rect = element.getBoundingClientRect();
          const radius = element.hasAttribute("data-player-overlay-rounded")
            ? Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) : 0;
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
            ...(Number.isFinite(radius) && radius > 0
              ? { borderRadius: Math.min(radius, rect.width / 2, rect.height / 2) } : {}) };
        }).filter((rect) => rect.width > 0 && rect.height > 0).slice(0, 32);
      const controls = root.querySelector<HTMLElement>(".lp-player-bottom");
      const bar = state.current.controlsHidden ? undefined : visibleControlsBounds(controls);
      const inset = bar ? subtitleBottomInset(root, bar, state.current.fullscreen) : 0;
      const next = { fullscreen: state.current.fullscreen, controlsHidden: state.current.controlsHidden, overlays,
        cursorHidden: state.current.cursorHidden,
        animateSubtitlePosition: !motion?.matches,
        ...(bar ? { bottomControlsBounds: { x: bar.x, y: bar.y, width: bar.width, height: bar.height } } : {}),
        ...(inset > 0 ? { subtitleBottomInset: inset } : {}) };
      const key = JSON.stringify(next);
      if (key !== previous) { previous = key; pending = next; void flush(); }
      const viewport = root.querySelector(".lp-player-surface-frame");
      if (viewport) resize?.observe(viewport);
      if (controls) resize?.observe(controls);
      root.querySelectorAll<HTMLElement>("[data-player-overlay]").forEach((element) => resize?.observe(element));
      if (movingControls.size) schedule();
    };
    const schedule = () => { if (!frame && !stopped) frame = requestAnimationFrame(measure); };
    const startTransition = (event: TransitionEvent) => {
      const { propertyName, target } = event;
      if (propertyName !== "translate" || !(target instanceof HTMLElement) || !target.classList.contains("lp-player-chrome")) return;
      // CSS translation moves the Win32 cutout without triggering ResizeObserver.
      movingControls.add(target);
      schedule();
    };
    const finishTransition = (event: TransitionEvent) => {
      if (event.propertyName === "translate" && event.target) movingControls.delete(event.target);
      schedule();
    };
    scheduleMeasurement.current = schedule;
    motion?.addEventListener("change", schedule);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(root);
    const mutations = new MutationObserver((records) => {
      // The seek fill changes inside a fixed-size input. ResizeObserver still
      // handles any actual change to the bar's geometry.
      if (records.some(({ attributeName, target }) => attributeName !== "style" ||
        !(target instanceof HTMLInputElement && target.classList.contains("lp-player-seek-input")))) schedule();
    });
    mutations.observe(root, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["class", "style", "hidden", "inert", "data-player-overlay", "data-player-overlay-rounded"] });
    root.addEventListener("transitionrun", startTransition);
    root.addEventListener("transitionend", finishTransition);
    root.addEventListener("transitioncancel", finishTransition);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    measure();
    return () => {
      stopped = true;
      scheduleMeasurement.current = () => undefined;
      cancelAnimationFrame(frame);
      resize?.disconnect(); mutations.disconnect();
      motion?.removeEventListener("change", schedule);
      root.removeEventListener("transitionrun", startTransition);
      root.removeEventListener("transitionend", finishTransition);
      root.removeEventListener("transitioncancel", finishTransition);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      pending = { fullscreen: false, controlsHidden: false, cursorHidden: false, overlays: [] };
      void flush();
    };
  }, [rootRef, service]);
  useEffect(() => { scheduleMeasurement.current(); }, [fullscreen, controlsHidden, cursorHidden]);
}
