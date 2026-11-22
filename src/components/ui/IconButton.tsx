import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type IconButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type IconButtonSize = "sm" | "md" | "lg";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  title?: string;
}

const variantClasses: Record<IconButtonVariant, string> = {
  primary:
    "border border-transparent bg-luna-accent text-luna-on-accent hover:bg-luna-accent-strong active:bg-luna-accent-strong",
  secondary:
    "border border-luna-border-strong bg-luna-surface-raised text-luna-text hover:border-luna-accent/60 hover:bg-luna-surface-hover active:bg-luna-surface",
  ghost:
    "border border-transparent bg-transparent text-luna-muted hover:bg-luna-surface-hover hover:text-luna-text active:bg-luna-surface-raised",
  danger:
    "border border-transparent bg-luna-danger text-luna-on-danger hover:brightness-110 active:brightness-95",
};

const sizeClasses: Record<IconButtonSize, string> = {
  sm: "size-8 rounded-md",
  md: "size-10 rounded-lg",
  lg: "size-12 rounded-xl",
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { className, label, title, variant = "ghost", size = "md", children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        "inline-flex shrink-0 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent focus-visible:ring-offset-2 focus-visible:ring-offset-luna-canvas disabled:pointer-events-none disabled:opacity-45",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
    >
      {children}
    </button>
  );
});
