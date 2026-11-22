import { cloneElement, isValidElement, useEffect, useId, useRef } from "react";
import type { MouseEvent, ReactElement, ReactNode } from "react";
import { cn } from "./cn";

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  children: ReactNode;
  label: string;
  disabled?: boolean;
  align?: "start" | "center" | "end";
  className?: string;
}

type PopoverTriggerProps = {
  onClick?: (event: MouseEvent) => void;
  [key: string]: unknown;
};

const alignClasses: Record<NonNullable<PopoverProps["align"]>, string> = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
};

export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  label,
  disabled = false,
  align = "start",
  className,
}: PopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const contentId = useId();

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        onOpenChange(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        document.getElementById(triggerId)?.focus();
        onOpenChange(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onOpenChange, open, triggerId]);

  if (!isValidElement(trigger)) {
    return null;
  }

  const typedTrigger = trigger as ReactElement<PopoverTriggerProps>;
  const triggerProps = typedTrigger.props;

  const enhancedTrigger = cloneElement(typedTrigger, {
    id: triggerId,
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    "aria-controls": open ? contentId : undefined,
    "aria-disabled": disabled || undefined,
    disabled: disabled || undefined,
    onClick: (event: MouseEvent) => {
      if (disabled) {
        event.preventDefault();
        return;
      }

      triggerProps.onClick?.(event);
      onOpenChange(!open);
    },
  });

  return (
    <div ref={rootRef} className="relative inline-flex" onBlur={(event) => {
      if (open && !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false);
    }}>
      {enhancedTrigger}
      {open ? (
        <div
          id={contentId}
          role="dialog"
          aria-label={label}
          aria-labelledby={triggerId}
          className={cn(
            "absolute top-[calc(100%+0.5rem)] z-40 min-w-56 rounded-xl border border-luna-border-strong bg-luna-surface p-3 text-luna-text shadow-(--luna-shadow)",
            alignClasses[align],
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
