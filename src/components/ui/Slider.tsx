import { forwardRef, useId } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: ReactNode;
  valueLabel?: ReactNode;
  hint?: ReactNode;
}

export const Slider = forwardRef<HTMLInputElement, SliderProps>(function Slider(
  { className, id: providedId, label, valueLabel, hint, ...props },
  ref,
) {
  const generatedId = useId();
  const sliderId = providedId ?? `luna-slider-${generatedId}`;
  const hintId = `${sliderId}-hint`;
  const describedBy = [props["aria-describedby"], hint ? hintId : null].filter(Boolean).join(" ");

  return (
    <div className="grid gap-2">
      {label || valueLabel ? (
        <div className="flex items-center justify-between gap-4 text-sm">
          {label ? (
            <label htmlFor={sliderId} className="font-medium text-luna-text">
              {label}
            </label>
          ) : (
            <span />
          )}
          {valueLabel ? <span className="text-luna-muted">{valueLabel}</span> : null}
        </div>
      ) : null}
      <input
        {...props}
        ref={ref}
        id={sliderId}
        type="range"
        className={cn(
          "h-2 w-full cursor-pointer appearance-none rounded-full bg-luna-border accent-luna-accent disabled:cursor-not-allowed disabled:opacity-50",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent focus-visible:ring-offset-2 focus-visible:ring-offset-luna-canvas",
          className,
        )}
        aria-label={props["aria-label"] ?? (label ? undefined : "Slider")}
        aria-describedby={describedBy || undefined}
      />
      {hint ? (
        <p id={hintId} className="text-sm text-luna-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
