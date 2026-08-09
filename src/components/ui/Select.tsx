import { forwardRef, useId } from "react";
import type { ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "./cn";
import { Icon } from "./Icon";
import type { FieldSize } from "./TextInput";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  options?: ReadonlyArray<SelectOption>;
  size?: FieldSize;
}

const sizeClasses: Record<FieldSize, string> = {
  sm: "min-h-8 text-sm",
  md: "min-h-10 text-sm",
  lg: "min-h-12 text-base",
};

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, id: providedId, label, hint, error, options, size = "md", children, ...props },
  ref,
) {
  const generatedId = useId();
  const selectId = providedId ?? `luna-select-${generatedId}`;
  const hintId = `${selectId}-hint`;
  const errorId = `${selectId}-error`;
  const describedBy = [props["aria-describedby"], error ? errorId : hint ? hintId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid gap-1.5">
      {label ? (
        <label htmlFor={selectId} className="text-sm font-medium text-luna-text">
          {label}
        </label>
      ) : null}
      <div className="relative">
        <select
          ref={ref}
          id={selectId}
          className={cn(
            "w-full appearance-none rounded-lg border border-luna-border bg-luna-surface-raised px-3 pr-10 text-luna-text shadow-sm transition-colors hover:border-luna-border-strong focus:border-luna-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
            sizeClasses[size],
            error ? "border-luna-danger focus:border-luna-danger" : null,
            className,
          )}
          {...props}
          aria-describedby={describedBy || undefined}
          aria-invalid={error ? true : props["aria-invalid"]}
        >
          {options
            ? options.map((option) => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))
            : children}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-luna-dim">
          <Icon name="chevronDown" className="size-4" />
        </span>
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
