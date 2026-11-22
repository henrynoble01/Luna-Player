import { forwardRef, useId } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./Icon";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  description?: ReactNode;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { className, id: providedId, label, description, ...props },
  ref,
) {
  const generatedId = useId();
  const checkboxId = providedId ?? `luna-checkbox-${generatedId}`;
  const descriptionId = `${checkboxId}-description`;
  const describedBy = [props["aria-describedby"], description ? descriptionId : null].filter(Boolean).join(" ");

  return (
    <label className={cn("flex cursor-pointer items-start gap-3", props.disabled && "cursor-not-allowed opacity-50", className)}>
      <span className="relative mt-0.5 flex size-5 shrink-0 items-center justify-center">
        <input
          ref={ref}
          id={checkboxId}
          type="checkbox"
          className="peer sr-only"
          {...props}
          aria-describedby={describedBy || undefined}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none flex size-5 items-center justify-center rounded-md border border-luna-border-strong bg-luna-surface-raised text-luna-text transition-colors peer-checked:border-luna-accent peer-checked:bg-luna-accent peer-checked:text-luna-on-accent peer-focus-visible:ring-2 peer-focus-visible:ring-luna-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-luna-canvas peer-checked:[&>svg]:opacity-100"
        >
          <Icon name="check" className="size-3.5 opacity-0 transition-opacity peer-checked:opacity-100" />
        </span>
      </span>
      <span className="grid gap-0.5">
        <span className="text-sm font-medium text-luna-text">{label}</span>
        {description ? (
          <span id={descriptionId} className="text-sm leading-5 text-luna-muted">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
});
