import { useEffect, useRef } from "react";

export const PLAYER_KEYBOARD_SHORTCUTS = {
  playPause: "Space",
  seekBackward: "Left",
  seekForward: "Right",
  volumeUp: "Up",
  volumeDown: "Down",
  mute: "M",
  fullscreen: "F",
  previous: "[",
  next: "]",
  escape: "Esc",
} as const;

export interface UsePlayerKeyboardShortcutsOptions {
  enabled?: boolean;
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
 * F fullscreen, [/] previous/next, and Esc exit fullscreen or leave player.
 * Text-entry controls and dialogs are deliberately excluded.
 */
export function usePlayerKeyboardShortcuts({
  enabled = true,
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
        !handlers.enabled || event.defaultPrevented ||
        isTypingOrInteractiveTarget(event.target)
      ) {
        return;
      }

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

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
          handlers.onToggleFullscreen();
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
          handlers.onEscape();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
