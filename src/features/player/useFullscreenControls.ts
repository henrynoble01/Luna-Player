import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PlaybackService } from "./playerTypes";

export const FULLSCREEN_IDLE_MS = 3_000;

/** Pointer focus must not pin controls; deliberate keyboard focus must. */
export function useFullscreenControls({ fullscreen, pinned, rootRef, service, onNativePress }: {
  fullscreen: boolean;
  pinned: boolean;
  rootRef: RefObject<HTMLElement | null>;
  service: PlaybackService;
  onNativePress?: () => void;
}) {
  const [hidden, setHidden] = useState(false);
  const latest = useRef({ fullscreen, pinned, onNativePress });
  latest.current = { fullscreen, pinned, onNativePress };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyboard = useRef(false);
  const dragging = useRef(false);
  const manuallyHidden = useRef(false);
  const wake = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    manuallyHidden.current = false;
    setHidden(false);
    if (!latest.current.fullscreen) return;
    timer.current = setTimeout(() => {
      const root = rootRef.current;
      if (!latest.current.fullscreen || latest.current.pinned || dragging.current ||
        (keyboard.current && root?.contains(document.activeElement)) ||
        root?.querySelector('[role="menu"], [role="dialog"], [data-player-hold-open="true"]')) return;
      setHidden(true);
    }, FULLSCREEN_IDLE_MS);
  }, [rootRef]);

  const hide = useCallback(() => {
    if (!latest.current.fullscreen) return;
    if (timer.current) clearTimeout(timer.current);
    keyboard.current = false;
    manuallyHidden.current = true;
    setHidden(true);
  }, []);

  useEffect(() => {
    // Closing a menu as part of a video click must not undo that click's hide.
    if (!fullscreen || pinned || !manuallyHidden.current) wake();
  }, [fullscreen, pinned, wake]);
  useEffect(() => {
    const inside = (event: Event) => event.target instanceof Node && rootRef.current?.contains(event.target);
    const pointerMove = (event: Event) => { if (inside(event)) { keyboard.current = false; wake(); } };
    const pointerDown = (event: PointerEvent) => {
      if (!inside(event)) return;
      keyboard.current = false;
      dragging.current = event.target instanceof Element && !!event.target.closest('input[type="range"]');
      if (latest.current.fullscreen && event.target instanceof Element &&
        event.target.closest("[data-player-video]")) return;
      wake();
    };
    const pointerUp = () => { if (dragging.current) { dragging.current = false; wake(); } };
    const keyDown = (event: KeyboardEvent) => { if (inside(event) || latest.current.fullscreen) { keyboard.current = true; wake(); } };
    const focusIn = () => { if (keyboard.current) wake(); };
    const focusOut = () => { if (keyboard.current) wake(); };
    document.addEventListener("pointermove", pointerMove);
    document.addEventListener("pointerdown", pointerDown);
    document.addEventListener("pointerup", pointerUp);
    document.addEventListener("pointercancel", pointerUp);
    document.addEventListener("keydown", keyDown, true);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("focusout", focusOut);
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void Promise.resolve(service.subscribeToPointerActivity?.((activity) => {
      keyboard.current = false;
      if (activity === "press") {
        latest.current.onNativePress?.();
        if (latest.current.fullscreen) { hide(); return; }
      }
      wake();
    }))
      .then((off) => { if (disposed) off?.(); else unsubscribe = off; }).catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe?.();
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("pointermove", pointerMove);
      document.removeEventListener("pointerdown", pointerDown);
      document.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointercancel", pointerUp);
      document.removeEventListener("keydown", keyDown, true);
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("focusout", focusOut);
    };
  }, [rootRef, service, wake, hide]);
  return { hidden: fullscreen && hidden, wake, hide };
}
