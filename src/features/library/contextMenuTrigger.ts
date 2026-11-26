import type { KeyboardEvent, MouseEvent } from "react";
import type { FolderItem } from "../../types";

export interface MenuAnchor {
  x: number;
  y: number;
  trigger: HTMLButtonElement;
}

export interface FolderMenuTarget extends MenuAnchor {
  folder: FolderItem;
  current?: boolean;
}

export function buttonAnchor(trigger: HTMLButtonElement): MenuAnchor {
  const bounds = trigger.getBoundingClientRect();
  return { trigger, x: bounds.left + 12, y: bounds.bottom };
}

export function contextMenuTrigger(open?: (anchor: MenuAnchor) => void) {
  if (!open) return {};
  return {
    "aria-haspopup": "menu" as const,
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      event.preventDefault();
      event.stopPropagation();
      const anchor = buttonAnchor(event.currentTarget);
      anchor.trigger.focus();
      open({ ...anchor, x: event.clientX || anchor.x, y: event.clientY || anchor.y });
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      open(buttonAnchor(event.currentTarget));
    },
  };
}
