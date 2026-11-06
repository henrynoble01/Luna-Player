import type { ReactNode, Ref } from "react";
import { cn } from "../ui/cn";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";

export interface TopBarProps {
  title: ReactNode;
  contentRef?: Ref<HTMLDivElement>;
  breadcrumbs?: ReactNode;
  searchSlot?: ReactNode;
  actions?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  onMenuToggle?: () => void;
  className?: string;
}

export function TopBar({
  title,
  contentRef,
  breadcrumbs,
  searchSlot,
  actions,
  onBack,
  backLabel = "Go back",
  onMenuToggle,
  className,
}: TopBarProps) {
  return (
    <header
      className={cn(
        "flex min-h-16 shrink-0 items-center gap-3 border-b border-luna-border bg-luna-surface/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8",
        className,
      )}
      data-tauri-drag-region="true"
    >
      {onMenuToggle ? (
        <IconButton label="Toggle navigation" size="sm" className="lg:hidden" onClick={onMenuToggle}>
          <Icon name="menu" className="size-4" />
        </IconButton>
      ) : null}
      {onBack ? (
        <IconButton
          label={backLabel}
          size="sm"
          onClick={onBack}
        >
          <Icon name="arrowLeft" className="size-4" />
        </IconButton>
      ) : null}
      {contentRef ? <div ref={contentRef} className="min-w-0 flex-1" /> : <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-lg font-semibold tracking-[-0.02em] text-luna-text" title={typeof title === "string" ? title : undefined}>{title}</h1>
          {breadcrumbs ? <div className="hidden min-w-0 md:block">{breadcrumbs}</div> : null}
        </div>
      </div>}
      {searchSlot ? <div className="hidden min-w-0 max-w-sm flex-1 md:block">{searchSlot}</div> : null}
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
