import { forwardRef, useId } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type FieldSize = "sm" | "md" | "lg";

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  size?: FieldSize;
}

const sizeClasses: Record<FieldSize, string> = {
  sm: "min-h-8 text-sm",
  md: "min-h-10 text-sm",
  lg: "min-h-12 text-base",
};

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { className, id: providedId, label, hint, error, leading, trailing, size = "md", ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = providedId ?? `luna-input-${generatedId}`;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [props["aria-describedby"], error ? errorId : hint ? hintId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid gap-1.5">
      {label ? (
        <label htmlFor={inputId} className="text-sm font-medium text-luna-text">
          {label}
        </label>
      ) : null}
      <div className="relative">
        {leading ? (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-luna-dim">
            {leading}
          </span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            "w-full rounded-lg border border-luna-border bg-luna-surface-raised px-3 text-luna-text shadow-sm transition-colors placeholder:text-luna-dim hover:border-luna-border-strong focus:border-luna-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
            sizeClasses[size],
            leading ? "pl-10" : null,
            trailing ? "pr-10" : null,
            error ? "border-luna-danger focus:border-luna-danger" : null,
            className,
          )}
          {...props}
          aria-describedby={describedBy || undefined}
          aria-invalid={error ? true : props["aria-invalid"]}
        />
        {trailing ? (
          <span className="absolute inset-y-0 right-3 flex items-center text-luna-dim">{trailing}</span>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} className="text-sm text-luna-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-luna-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
