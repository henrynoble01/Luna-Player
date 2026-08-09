import type { ReactNode } from "react";
import { cn } from "../ui/cn";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import type { BreadcrumbItem } from "../../types";

export type { BreadcrumbItem } from "../../types";

export interface BreadcrumbsProps {
  items: ReadonlyArray<BreadcrumbItem>;
  onNavigate?: (item: BreadcrumbItem) => void;
  onBack?: () => void;
  onUp?: () => void;
  disabled?: boolean;
  leading?: ReactNode;
  className?: string;
}

export function Breadcrumbs({ items, onNavigate, onBack, onUp, disabled = false, leading, className }: BreadcrumbsProps) {
  return (
    <nav aria-label="Breadcrumb" className={cn("flex min-w-0 items-center gap-1.5", className)}>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      {onBack ? (
        <IconButton label="Go back" size="sm" disabled={disabled} onClick={onBack}>
          <Icon name="arrowLeft" className="size-4" />
        </IconButton>
      ) : null}
      {onUp ? (
        <IconButton label="Go to parent folder" size="sm" disabled={disabled} onClick={onUp}>
          <Icon name="arrowUp" className="size-4" />
        </IconButton>
      ) : null}
      <ol className="flex min-w-0 items-center gap-1.5 overflow-hidden text-sm">
        {items.map((item, index) => {
          const isCurrent = index === items.length - 1;
          return (
            <li key={`${item.path}-${index}`} className="flex min-w-0 items-center gap-1.5">
              {index > 0 ? <Icon name="chevronRight" className="size-3.5 shrink-0 text-luna-dim" /> : null}
              {isCurrent || !onNavigate ? (
                <span className={cn("truncate", isCurrent ? "font-medium text-luna-text" : "text-luna-muted")} aria-current={isCurrent ? "page" : undefined}>
                  {item.name}
                </span>
              ) : (
                <button
                  type="button"
                  className="truncate rounded px-1 text-luna-muted transition-colors hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={disabled}
                  onClick={() => onNavigate(item)}
                >
                  {item.name}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
