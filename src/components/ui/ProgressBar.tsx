import type { CSSProperties, HTMLAttributes } from "react";
import { cn } from "./cn";

export interface ProgressBarProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  value: number;
  max?: number;
  label?: string;
  showValue?: boolean;
  size?: "sm" | "md";
}

export function ProgressBar({
  className,
  value,
  max = 100,
  label,
  showValue = false,
  size = "sm",
  style,
  ...props
}: ProgressBarProps) {
  const safeMax = max > 0 ? max : 100;
  const percentage = Math.min(100, Math.max(0, (value / safeMax) * 100));
  const progressStyle = {
    ...style,
    "--luna-progress-width": `${percentage}%`,
  } as CSSProperties;

  return (
    <div className={cn("grid gap-1.5", className)} {...props}>
      {label || showValue ? (
        <div className="flex items-center justify-between gap-3 text-xs text-luna-muted">
          {label ? <span>{label}</span> : <span />}
          {showValue ? <span>{Math.round(percentage)}%</span> : null}
        </div>
      ) : null}
      <div
        className={cn("w-full overflow-hidden rounded-full bg-luna-border", size === "sm" ? "h-1.5" : "h-2.5")}
        role="progressbar"
        aria-label={label ?? "Progress"}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={Math.min(safeMax, Math.max(0, value))}
        style={progressStyle}
      >
        <div className="h-full w-[var(--luna-progress-width)] rounded-full bg-luna-accent transition-[width] duration-300" />
      </div>
    </div>
  );
}
