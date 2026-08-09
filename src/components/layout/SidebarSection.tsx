import type { ReactNode } from "react";
import { cn } from "../ui/cn";

export interface SidebarSectionProps {
  title?: string;
  children: ReactNode;
  collapsed?: boolean;
  className?: string;
}

export function SidebarSection({ title, children, collapsed = false, className }: SidebarSectionProps) {
  const titleId = title ? `sidebar-section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : undefined;

  return (
    <div className={cn("grid gap-2", className)} role={title ? "group" : undefined} aria-labelledby={titleId}>
      {title ? (
        <h2 id={titleId} className={cn("px-3 text-[0.68rem] font-semibold uppercase tracking-[0.16em] text-luna-dim", collapsed ? "hidden" : null)}>
          {title}
        </h2>
      ) : null}
      <div className="grid gap-1">{children}</div>
    </div>
  );
}
