import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export type CardVariant = "default" | "interactive" | "inset" | "highlighted";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
}

const variantClasses: Record<CardVariant, string> = {
  default: "border-luna-border bg-luna-surface shadow-sm",
  interactive:
    "border-luna-border bg-luna-surface shadow-sm transition-colors hover:border-luna-border-strong hover:bg-luna-surface-hover",
  inset: "border-luna-border bg-luna-surface-raised",
  highlighted: "border-luna-accent/45 bg-luna-accent-soft shadow-sm",
};

export function Card({ className, variant = "default", ...props }: CardProps) {
  return <div className={cn("rounded-xl border", variantClasses[variant], className)} {...props} />;
}
