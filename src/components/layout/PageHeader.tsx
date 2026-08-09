import type { ReactNode } from "react";
import { cn } from "../ui/cn";

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  backAction?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, eyebrow, actions, backAction, className }: PageHeaderProps) {
  return (
    <header className={cn("mb-8 flex flex-wrap items-start justify-between gap-5", className)}>
      <div className="flex min-w-0 items-start gap-3">
        {backAction ? <div className="shrink-0 pt-0.5">{backAction}</div> : null}
        <div className="min-w-0">
          {eyebrow ? <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-luna-accent">{eyebrow}</p> : null}
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-luna-text sm:text-3xl">{title}</h1>
          {description ? <p className="mt-2 max-w-2xl text-sm leading-6 text-luna-muted sm:text-base">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
