import type { ReactNode, Ref } from "react";
import { cn } from "../ui/cn";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { SidebarMenu } from "./SidebarMenu";
import type { NavigationRoute } from "../../types";

export interface SidebarProps {
  onBeforeRouteChange?: (route: NavigationRoute) => void;
  collapsed?: boolean;
  disabled?: boolean;
  onToggleCollapse?: () => void;
  footer?: ReactNode;
  className?: string;
  playerMode?: boolean;
  playerQueueRef?: Ref<HTMLDivElement>;
  controlsHidden?: boolean;
}

export function Sidebar({
  onBeforeRouteChange,
  collapsed = false,
  disabled = false,
  onToggleCollapse,
  footer,
  className,
  playerMode = false,
  playerQueueRef,
  controlsHidden = false,
}: SidebarProps) {
  return (
    <aside
      inert={controlsHidden}
      data-player-overlay={playerMode || undefined}
      aria-label={playerMode ? "Player sidebar" : "Primary navigation"}
      className={cn(
        "flex h-full w-64 min-w-64 flex-col border-r border-luna-border bg-luna-surface px-3 py-3 transition-[width,min-width,padding] duration-280 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
        playerMode && !collapsed ? "w-72 min-w-72" : null,
        collapsed ? "w-16 min-w-16 px-2" : null,
        className,
      )}
    >
      {playerMode && onToggleCollapse && (
        <div
          className={cn(
            "mb-4 flex min-h-10 items-center px-1",
            collapsed ? "justify-center" : "justify-end",
          )}
        >
          <IconButton
            label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            size="sm"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
          >
            <Icon name={collapsed ? "panelLeftOpen" : "panelLeftClose"} className="size-4" />
          </IconButton>
        </div>
      )}

      {playerMode ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div ref={playerQueueRef} className="min-h-0 flex-1 overflow-hidden" hidden={collapsed} />
        </div>
      ) : (
        <div className="min-h-0 flex-1" />
      )}

      {footer ? <div className={cn("mt-4 border-t border-luna-border pt-4", collapsed ? "hidden" : null)}>{footer}</div> : null}
      <SidebarMenu collapsed={collapsed} disabled={disabled} onBeforeRouteChange={onBeforeRouteChange} />
    </aside>
  );
}
