import { useEffect, useRef } from "react";

export const PLAYER_KEYBOARD_SHORTCUTS = {
  playPause: "Space",
  seekBackward: "Left",
  seekForward: "Right",
  volumeUp: "Up",
  volumeDown: "Down",
  mute: "M",
  fullscreen: "F / F11",
  previous: "P / [",
  next: "N / ]",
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

/**
 * Player keyboard map:
 * Space play/pause, Left/Right seek 10 seconds, Up/Down volume, M mute,
 * F/F11 fullscreen, P/N and [/] previous/next, and Esc to exit or leave player.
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
      if (!handlers.enabled || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      // A fullscreen button, seek slider, or track selector may retain focus.
      // Let Escape/F11 reach the window before filtering interactive targets.
      if (key === "F11" || (key === "Escape" && handlers.isFullscreen)) {
        if (event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) {
          if (key === "F11") handlers.onToggleFullscreen();
          else handlers.onEscape();
        }
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, dialog, [contenteditable], [role=dialog], [role=menu], [data-player-keyboard-ignore=true]")) return;
      const focusedButtonOrLink = target?.closest("button, a");

      switch (key) {
        case " ":
        case "Space":
        case "Spacebar":
          if (focusedButtonOrLink) return;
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
          if (focusedButtonOrLink) return;
          event.preventDefault();
          handlers.onToggleMute();
          break;
        case "f":
          if (focusedButtonOrLink) return;
          event.preventDefault();
          if (!event.repeat) handlers.onToggleFullscreen();
          break;
        case "[":
        case "p":
          event.preventDefault();
          if (!event.repeat) handlers.onPrevious();
          break;
        case "]":
        case "n":
          event.preventDefault();
          if (!event.repeat) handlers.onNext();
          break;
        case "Escape":
          if (focusedButtonOrLink) return;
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
