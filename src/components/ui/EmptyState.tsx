import { useId } from "react";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon, type IconName } from "./Icon";

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  compact?: boolean;
  className?: string;
}

export function EmptyState({ title, description, action, icon = "folder", compact = false, className }: EmptyStateProps) {
  const titleId = useId();

  return (
    <section
      className={cn(
        "flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-luna-border-strong bg-luna-surface/45 px-6 text-center",
        compact ? "min-h-40 py-8" : "py-12",
        className,
      )}
      aria-labelledby={titleId}
    >
      <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-luna-accent-soft text-luna-accent">
        <Icon name={icon} className="size-6" />
      </span>
      <h2 id={titleId} className="text-base font-semibold text-luna-text">
        {title}
      </h2>
      {description ? <p className="mt-2 max-w-md text-sm leading-6 text-luna-muted">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </section>
  );
}
