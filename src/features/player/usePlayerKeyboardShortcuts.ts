import { useEffect, useRef } from "react";

export const PLAYER_KEYBOARD_SHORTCUTS = {
  playPause: "Space",
  seekBackward: "Left",
  seekForward: "Right",
  volumeUp: "Up",
  volumeDown: "Down",
  mute: "M",
  fullscreen: "F / F11",
  previous: "[",
  next: "]",
  escape: "Esc",
} as const;

export interface UsePlayerKeyboardShortcutsOptions {
  enabled?: boolean;
  isFullscreen?: boolean;
  onTogglePlayback: () => void;
  onSeekBackward: () => void;
  onSeekForward: () => void;
  onVolumeUp: () => void;
  onVolumeDown: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onEscape: () => void;
}

function isTypingOrInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (
    target.closest(
      "input:not([type=range]), textarea, select, dialog, [contenteditable], [role=dialog], [data-player-keyboard-ignore=true]",
    )
  ) {
    return true;
  }

  // Let buttons, links, and sliders retain their native Space/Arrow behavior.
  return target.closest("button, a, input[type=range]") !== null;
}

/**
 * Player keyboard map:
 * Space play/pause, Left/Right seek 10 seconds, Up/Down volume, M mute,
 * F/F11 fullscreen, [/] previous/next, and Esc exit fullscreen or leave player.
 * F11 and fullscreen Escape work with focused controls. Other shortcuts leave
 * text fields and interactive controls to handle their own keys.
 */
export function usePlayerKeyboardShortcuts({
  enabled = true,
  isFullscreen = false,
  onTogglePlayback,
  onSeekBackward,
  onSeekForward,
  onVolumeUp,
  onVolumeDown,
  onToggleMute,
  onToggleFullscreen,
  onPrevious,
  onNext,
  onEscape,
}: UsePlayerKeyboardShortcutsOptions) {
  const handlersRef = useRef<UsePlayerKeyboardShortcutsOptions>({
    enabled,
    isFullscreen,
    onTogglePlayback,
    onSeekBackward,
    onSeekForward,
    onVolumeUp,
    onVolumeDown,
    onToggleMute,
    onToggleFullscreen,
    onPrevious,
    onNext,
    onEscape,
  });

  handlersRef.current = {
    enabled,
    isFullscreen,
    onTogglePlayback,
    onSeekBackward,
    onSeekForward,
    onVolumeUp,
    onVolumeDown,
    onToggleMute,
    onToggleFullscreen,
    onPrevious,
    onNext,
    onEscape,
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const handlers = handlersRef.current;
      if (
        !handlers.enabled || event.defaultPrevented
      ) {
        return;
      }

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      // A fullscreen button, seek slider, or track selector may retain focus.
      // Let Escape/F11 reach the window before filtering interactive targets.
      if (key === "F11" || (key === "Escape" && handlers.isFullscreen)) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) {
          if (key === "F11") handlers.onToggleFullscreen();
          else handlers.onEscape();
        }
        return;
      }

      if (isTypingOrInteractiveTarget(event.target)) return;

      switch (key) {
        case " ":
        case "Space":
        case "Spacebar":
          event.preventDefault();
          handlers.onTogglePlayback();
          break;
        case "ArrowLeft":
          event.preventDefault();
          handlers.onSeekBackward();
          break;
        case "ArrowRight":
          event.preventDefault();
          handlers.onSeekForward();
          break;
        case "ArrowUp":
          event.preventDefault();
          handlers.onVolumeUp();
          break;
        case "ArrowDown":
          event.preventDefault();
          handlers.onVolumeDown();
          break;
        case "m":
          event.preventDefault();
          handlers.onToggleMute();
          break;
        case "f":
          event.preventDefault();
          if (!event.repeat) handlers.onToggleFullscreen();
          break;
        case "[":
          event.preventDefault();
          handlers.onPrevious();
          break;
        case "]":
          event.preventDefault();
          handlers.onNext();
          break;
        case "Escape":
          event.preventDefault();
          // Holding Escape after leaving fullscreen must not close the player.
          if (!event.repeat) handlers.onEscape();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
