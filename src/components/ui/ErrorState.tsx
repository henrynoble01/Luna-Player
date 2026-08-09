import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./Icon";

export interface ErrorStateProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({ title = "Something went wrong", description, action, className }: ErrorStateProps) {
  return (
    <section
      role="alert"
      className={cn(
        "flex min-h-56 flex-col items-center justify-center rounded-2xl border border-luna-danger/30 bg-luna-danger/5 px-6 py-12 text-center",
        className,
      )}
    >
      <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-luna-danger/10 text-luna-danger">
        <Icon name="alert" className="size-6" />
      </span>
      <h2 className="text-base font-semibold text-luna-text">{title}</h2>
      {description ? <p className="mt-2 max-w-md text-sm leading-6 text-luna-muted">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </section>
  );
}
