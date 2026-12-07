import { useEffect, useRef, type RefObject } from "react";
import { VOLUME_STEP } from "./playerFormatters";

/** Consume vertical wheel input over video, toolbar gaps, and volume controls. */
export function usePlayerVolumeWheel(rootRef: RefObject<HTMLElement | null>, mediaId: string,
  onAdjust: (delta: number) => void) {
  const adjust = useRef(onAdjust);
  adjust.current = onAdjust;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let remainder = 0;
    let lastInput = 0;
    const wheel = (event: WheelEvent) => {
      const target = event.target;
      if (event.ctrlKey || !Number.isFinite(event.deltaY) || !event.deltaY || !(target instanceof Element)) return;
      const toolbarGap = target.closest(".lp-player-bottom") &&
        !target.closest("button, .lp-player-timestamp, .lp-player-seek-input, [data-player-overlay]");
      if (!toolbarGap && !target.closest("[data-player-volume-wheel]")) return;
      event.preventDefault();
      event.stopPropagation();
      const units = event.deltaY * (event.deltaMode === 1 ? 100 / 3 : event.deltaMode === 2 ? 100 : 1);
      const now = Date.now();
      if (now - lastInput > 250 || Math.sign(units) !== Math.sign(remainder)) remainder = 0;
      lastInput = now;
      remainder += units;
      const steps = Math.trunc(remainder / 100);
      if (steps) {
        remainder -= steps * 100;
        adjust.current(-steps * VOLUME_STEP);
      }
    };
    root.addEventListener("wheel", wheel, { passive: false });
    return () => root.removeEventListener("wheel", wheel);
  }, [mediaId, rootRef]);
}
