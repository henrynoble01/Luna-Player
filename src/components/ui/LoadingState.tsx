import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./Icon";

export interface LoadingStateProps {
  label?: ReactNode;
  className?: string;
  inline?: boolean;
}

export function LoadingState({ label = "Loading", className, inline = false }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center justify-center gap-3 text-sm text-luna-muted",
        inline ? "py-3" : "min-h-56 flex-col rounded-2xl border border-luna-border bg-luna-surface/45 py-12",
        className,
      )}
    >
      <Icon name="loader" className="size-5 animate-spin text-luna-accent" />
      <span>{label}</span>
    </div>
  );
}
