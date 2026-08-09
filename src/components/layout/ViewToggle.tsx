import { cn } from "../ui/cn";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import type { ViewMode } from "../../types";

export interface ViewToggleProps {
  value: ViewMode;
  onChange: (value: ViewMode) => void;
  disabled?: boolean;
  className?: string;
}

export function ViewToggle({ value, onChange, disabled = false, className }: ViewToggleProps) {
  return (
    <div className={cn("inline-flex items-center gap-1 rounded-lg border border-luna-border bg-luna-surface-raised p-1", className)} role="group" aria-label="View mode">
      <IconButton
        label="Grid view"
        title="Grid view"
        size="sm"
        variant={value === "grid" ? "secondary" : "ghost"}
        disabled={disabled}
        aria-pressed={value === "grid"}
        onClick={() => onChange("grid")}
      >
        <Icon name="grid" className="size-4" />
      </IconButton>
      <IconButton
        label="List view"
        title="List view"
        size="sm"
        variant={value === "list" ? "secondary" : "ghost"}
        disabled={disabled}
        aria-pressed={value === "list"}
        onClick={() => onChange("list")}
      >
        <Icon name="list" className="size-4" />
      </IconButton>
    </div>
  );
}
