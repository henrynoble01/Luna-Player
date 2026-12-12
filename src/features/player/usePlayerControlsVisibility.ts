import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { PlaybackService } from "./playerTypes";

export const PLAYER_CONTROLS_IDLE_MS = 3_000;
type ControlsVisibility = "shown" | "idle" | "tapped";

/** Keep the playback controls available during deliberate keyboard focus. */
export function usePlayerControlsVisibility({ fullscreen, pinned, rootRef, service, onVideoPress, onVideoDoublePress }: {
  fullscreen: boolean;
  pinned: boolean;
  rootRef: RefObject<HTMLElement | null>;
  service: PlaybackService;
  onVideoPress?: () => void;
  onVideoDoublePress?: () => void;
}) {
  const [visibility, setVisibility] = useState<ControlsVisibility>("shown");
  const [cursorIdle, setCursorIdle] = useState(false);
  const visibilityRef = useRef<ControlsVisibility>("shown");
  const latest = useRef({ fullscreen, pinned, onVideoPress, onVideoDoublePress });
  latest.current = { fullscreen, pinned, onVideoPress, onVideoDoublePress };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyboard = useRef(false);
  const dragging = useRef(false);

  const clearHideTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hide = useCallback((reason: "idle" | "tapped") => {
    clearHideTimer();
    visibilityRef.current = reason;
    setVisibility(reason);
  }, [clearHideTimer]);

  const restartHideTimer = useCallback(() => {
    clearHideTimer();
    if (visibilityRef.current !== "shown") return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const root = rootRef.current;
      if (latest.current.pinned || dragging.current ||
        (keyboard.current && root?.contains(document.activeElement)) ||
        root?.querySelector('[role="menu"], [role="dialog"], [data-player-hold-open="true"]')) return;
      hide("idle");
    }, PLAYER_CONTROLS_IDLE_MS);
  }, [clearHideTimer, hide, rootRef]);

  const show = useCallback(() => {
    visibilityRef.current = "shown";
    setVisibility("shown");
    restartHideTimer();
  }, [restartHideTimer]);

  const clearCursorTimer = useCallback(() => {
    if (cursorTimer.current !== null) clearTimeout(cursorTimer.current);
    cursorTimer.current = null;
  }, []);

  const showCursor = useCallback(() => {
    clearCursorTimer();
    setCursorIdle(false);
    if (!latest.current.fullscreen) return;
    cursorTimer.current = setTimeout(() => {
      cursorTimer.current = null;
      setCursorIdle(true);
    }, PLAYER_CONTROLS_IDLE_MS);
  }, [clearCursorTimer]);

  const handleVideoPress = useCallback(() => {
    keyboard.current = false;
    latest.current.onVideoPress?.();
    showCursor();
    if (visibilityRef.current === "shown") hide("tapped");
    else show();
  }, [hide, show, showCursor]);

  useEffect(() => {
    show();
    showCursor();
    return () => { clearHideTimer(); clearCursorTimer(); };
  }, [fullscreen, show, showCursor, clearHideTimer, clearCursorTimer]);

  useEffect(() => { restartHideTimer(); }, [pinned, restartHideTimer]);

  useEffect(() => {
    const inside = (event: Event) => event.target instanceof Node && rootRef.current?.contains(event.target);
    const pointerActivity = () => {
      if (latest.current.fullscreen) showCursor();
      if (latest.current.fullscreen || visibilityRef.current !== "tapped") show();
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && inside(event)) pointerActivity();
    };
    const wheel = (event: WheelEvent) => {
      if (latest.current.fullscreen && !event.ctrlKey && inside(event)) pointerActivity();
    };
    const pointerDown = (event: PointerEvent) => {
      if (!inside(event) || event.button > 0) return;
      keyboard.current = false;
      dragging.current = event.target instanceof Element && !!event.target.closest('input[type="range"]');
      const videoPress = event.target instanceof Element && event.target.closest("[data-player-video]");
      if (!latest.current.fullscreen && !videoPress) {
        show();
        return;
      }
      if (latest.current.fullscreen && event.pointerType !== "touch") showCursor();
      restartHideTimer();
    };
    const pointerUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      restartHideTimer();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
      keyboard.current = true;
      // Make the controls focusable before the browser handles this Tab.
      if (visibilityRef.current !== "shown") flushSync(show);
      else restartHideTimer();
    };
    const focusChanged = () => { if (keyboard.current) restartHideTimer(); };
    document.addEventListener("pointermove", pointerMove);
    // Observe the wheel before the volume control consumes it.
    document.addEventListener("wheel", wheel, { capture: true, passive: true });
    document.addEventListener("pointerdown", pointerDown);
    document.addEventListener("pointerup", pointerUp);
    document.addEventListener("pointercancel", pointerUp);
    document.addEventListener("keydown", keyDown, true);
    document.addEventListener("focusin", focusChanged);
    document.addEventListener("focusout", focusChanged);
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void Promise.resolve(service.subscribeToPointerActivity?.((activity) => {
      if (disposed) return;
      if (activity === "press") handleVideoPress();
      else if (activity === "doublePress") latest.current.onVideoDoublePress?.();
      else pointerActivity();
    }))
      .then((off) => { if (disposed) off?.(); else unsubscribe = off; }).catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe?.();
      document.removeEventListener("pointermove", pointerMove);
      document.removeEventListener("wheel", wheel, true);
      document.removeEventListener("pointerdown", pointerDown);
      document.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointercancel", pointerUp);
      document.removeEventListener("keydown", keyDown, true);
      document.removeEventListener("focusin", focusChanged);
      document.removeEventListener("focusout", focusChanged);
    };
  }, [rootRef, service, handleVideoPress, restartHideTimer, show, showCursor]);
  const hidden = visibility !== "shown";
  return { hidden, cursorHidden: fullscreen && hidden && cursorIdle, handleVideoPress, show };
}
