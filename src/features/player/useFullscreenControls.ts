import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { PlaybackService } from "./playerTypes";

export const FULLSCREEN_IDLE_MS = 3_000;

/** Pointer focus must not pin controls; deliberate keyboard focus must. */
export function useFullscreenControls({ fullscreen, pinned, rootRef, service, onVideoPress }: {
  fullscreen: boolean;
  pinned: boolean;
  rootRef: RefObject<HTMLElement | null>;
  service: PlaybackService;
  onVideoPress?: () => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [cursorIdle, setCursorIdle] = useState(false);
  const hiddenRef = useRef(false);
  const latest = useRef({ fullscreen, pinned, onVideoPress });
  latest.current = { fullscreen, pinned, onVideoPress };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyboard = useRef(false);
  const dragging = useRef(false);

  const clearHideTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hide = useCallback(() => {
    clearHideTimer();
    hiddenRef.current = true;
    setHidden(true);
  }, [clearHideTimer]);

  const restartHideTimer = useCallback(() => {
    clearHideTimer();
    if (!latest.current.fullscreen || hiddenRef.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const root = rootRef.current;
      if (latest.current.pinned || dragging.current ||
        (keyboard.current && root?.contains(document.activeElement)) ||
        root?.querySelector('[role="menu"], [role="dialog"], [data-player-hold-open="true"]')) return;
      hide();
    }, FULLSCREEN_IDLE_MS);
  }, [clearHideTimer, hide, rootRef]);

  const show = useCallback(() => {
    hiddenRef.current = false;
    setHidden(false);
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
    }, FULLSCREEN_IDLE_MS);
  }, [clearCursorTimer]);

  const handleVideoPress = useCallback(() => {
    keyboard.current = false;
    latest.current.onVideoPress?.();
    if (latest.current.fullscreen) {
      showCursor();
      if (hiddenRef.current) show();
      else hide();
    }
  }, [hide, show, showCursor]);

  useEffect(() => {
    show();
    showCursor();
    return () => { clearHideTimer(); clearCursorTimer(); };
  }, [fullscreen, show, showCursor, clearHideTimer, clearCursorTimer]);

  useEffect(() => { restartHideTimer(); }, [pinned, restartHideTimer]);

  useEffect(() => {
    const inside = (event: Event) => event.target instanceof Node && rootRef.current?.contains(event.target);
    const pointerMove = (event: PointerEvent) => {
      if (latest.current.fullscreen && event.pointerType !== "touch" && inside(event)) showCursor();
    };
    const pointerDown = (event: PointerEvent) => {
      if (!inside(event) || event.button > 0) return;
      keyboard.current = false;
      dragging.current = event.target instanceof Element && !!event.target.closest('input[type="range"]');
      if (latest.current.fullscreen && event.pointerType !== "touch") showCursor();
      restartHideTimer();
    };
    const pointerUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      restartHideTimer();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey ||
        !latest.current.fullscreen) return;
      keyboard.current = true;
      // Make the controls focusable before the browser handles this Tab.
      if (hiddenRef.current) flushSync(show);
      else restartHideTimer();
    };
    const focusChanged = () => { if (keyboard.current) restartHideTimer(); };
    document.addEventListener("pointermove", pointerMove);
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
      else if (latest.current.fullscreen) showCursor();
    }))
      .then((off) => { if (disposed) off?.(); else unsubscribe = off; }).catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe?.();
      document.removeEventListener("pointermove", pointerMove);
      document.removeEventListener("pointerdown", pointerDown);
      document.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointercancel", pointerUp);
      document.removeEventListener("keydown", keyDown, true);
      document.removeEventListener("focusin", focusChanged);
      document.removeEventListener("focusout", focusChanged);
    };
  }, [rootRef, service, handleVideoPress, restartHideTimer, show, showCursor]);
  return { hidden: fullscreen && hidden, cursorHidden: fullscreen && hidden && cursorIdle, handleVideoPress };
}
