import { useEffect, useRef, type RefObject } from "react";
import type { PlaybackPresentation } from "../../types";
import type { PlaybackService } from "./playerTypes";

/** Keep one native viewport; reveal WebView controls using window regions. */
export function useNativePresentation(rootRef: RefObject<HTMLElement | null>, service: PlaybackService,
  fullscreen: boolean, controlsHidden: boolean, onError: (message: string) => void) {
  const state = useRef({ fullscreen, controlsHidden, onError });
  state.current = { fullscreen, controlsHidden, onError };
  useEffect(() => {
    const root = rootRef.current;
    const send = service.playbackSetPresentation;
    if (!root || !send) return;
    let stopped = false, running = false, frame = 0, previous = "";
    let pending: PlaybackPresentation | null = null;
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
      const next = { fullscreen: state.current.fullscreen, controlsHidden: state.current.controlsHidden, overlays };
      const key = JSON.stringify(next);
      if (key !== previous) { previous = key; pending = next; void flush(); }
      root.querySelectorAll<HTMLElement>("[data-player-overlay]").forEach((element) => resize?.observe(element));
    };
    const schedule = () => { if (!frame && !stopped) frame = requestAnimationFrame(measure); };
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(root);
    const mutations = new MutationObserver(schedule);
    mutations.observe(root, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["class", "style", "hidden", "inert", "data-player-overlay", "data-player-overlay-rounded"] });
    root.addEventListener("transitionend", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    measure();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      resize?.disconnect(); mutations.disconnect();
      root.removeEventListener("transitionend", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      pending = { fullscreen: false, controlsHidden: false, overlays: [] };
      void flush();
    };
  }, [rootRef, service]);
}
