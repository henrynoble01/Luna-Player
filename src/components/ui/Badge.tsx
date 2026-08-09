import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export type BadgeVariant = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  dot?: boolean;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: "border-luna-border bg-luna-surface-raised text-luna-muted",
  accent: "border-luna-accent/30 bg-luna-accent-soft text-luna-accent",
  success: "border-luna-success/30 bg-luna-success/10 text-luna-success",
  warning: "border-luna-warning/30 bg-luna-warning/10 text-luna-warning",
  danger: "border-luna-danger/30 bg-luna-danger/10 text-luna-danger",
  info: "border-luna-info/30 bg-luna-info/10 text-luna-info",
};

export function Badge({ className, variant = "neutral", dot = false, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-none",
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}
