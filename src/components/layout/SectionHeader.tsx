import type { ReactNode } from "react";
import { cn } from "../ui/cn";

export interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
}

export function SectionHeader({ title, description, actions, headingLevel = 2, className }: SectionHeaderProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <header className={cn("mb-4 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <Heading className="text-base font-semibold tracking-[-0.02em] text-luna-text sm:text-lg">{title}</Heading>
        {description ? <p className="mt-1 text-sm leading-5 text-luna-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
