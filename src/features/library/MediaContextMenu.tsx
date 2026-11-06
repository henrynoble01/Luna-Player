import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckSquare, FolderOpen, Info, Play, Trash2 } from "lucide-react";
import type { MediaMenuTarget } from "./MediaCard";

interface MediaContextMenuProps {
  target: MediaMenuTarget;
  selected: boolean;
  deleteCount: number;
  onClose: () => void;
  onPlay: () => void;
  onSelect: () => void;
  onReveal: () => void;
  onInfo: () => void;
  onDelete: () => void;
}

export function MediaContextMenu({
  target,
  selected,
  deleteCount,
  onClose,
  onPlay,
  onSelect,
  onReveal,
  onInfo,
  onDelete,
}: MediaContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x: target.x, y: target.y });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const bounds = menu.getBoundingClientRect();
    setPosition({
      x: Math.max(8, Math.min(target.x, window.innerWidth - bounds.width - 8)),
      y: Math.max(
        8,
        Math.min(target.y, window.innerHeight - bounds.height - 8),
      ),
    });
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const dismissOutside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) onClose();
    };
    const dismissOnScroll = (event: Event) => {
      if (!menu.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("scroll", dismissOnScroll, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("scroll", dismissOnScroll, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [target, onClose]);

  const items = [
    {
      label: target.media.mediaType === "video" ? "Play" : "Open",
      icon: Play,
      action: onPlay,
      disabled: !target.media.available,
    },
    {
      label: selected ? "Deselect" : "Select",
      icon: CheckSquare,
      action: onSelect,
    },
    { label: "Show in folder", icon: FolderOpen, action: onReveal },
    { label: "Info", icon: Info, action: onInfo },
    {
      label:
        deleteCount > 1 ? `Delete ${deleteCount} selected files…` : "Delete…",
      icon: Trash2,
      action: onDelete,
      disabled: !target.media.available,
      danger: true,
    },
  ];

  return createPortal(
    <div
      ref={menuRef}
      role='menu'
      aria-label={`Actions for ${target.media.fileName}`}
      className='fixed z-50 w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-luna-border-strong bg-luna-surface-raised p-1.5 text-sm text-luna-text shadow-2xl'
      style={{
        left: position.x,
        top: position.y,
        maxHeight: "calc(100vh - 1rem)",
      }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        );
        const index = buttons.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          event.key === "ArrowDown"
            ? (index + 1) % buttons.length
            : event.key === "ArrowUp"
              ? (index - 1 + buttons.length) % buttons.length
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : null;
        if (next !== null) {
          event.preventDefault();
          buttons[next]?.focus();
        }
      }}
    >
      {items.map(({ label, icon: Icon, action, disabled, danger }) => (
        <div
          key={label}
          className={
            danger ? "mt-1 border-t border-luna-border pt-1" : undefined
          }
        >
          <button
            type='button'
            role='menuitem'
            tabIndex={-1}
            disabled={disabled}
            className={
              "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-normal outline-none hover:bg-luna-surface-hover focus:bg-luna-surface-hover disabled:opacity-40 " +
              (danger ? "text-luna-danger" : "")
            }
            onClick={() => {
              onClose();
              action();
            }}
          >
            <Icon size={16} aria-hidden='true' />
            {label}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
