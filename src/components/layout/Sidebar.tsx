import type { ReactNode } from "react";
import { cn } from "../ui/cn";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { NavItem } from "./NavItem";
import { SidebarSection } from "./SidebarSection";
import type { NavigationRoute } from "../../types";
import { ROUTE_PATHS } from "../../app/routes";

export interface SidebarProps {
  onBeforeRouteChange?: (route: NavigationRoute) => void;
  collapsed?: boolean;
  disabled?: boolean;
  onToggleCollapse?: () => void;
  footer?: ReactNode;
  className?: string;
}

const navigationItems: ReadonlyArray<{ route: NavigationRoute; label: string; icon: "home" | "film" | "folder" | "history" | "settings" }> = [
  { route: "videos", label: "Videos", icon: "film" },
  { route: "folders", label: "Folders", icon: "folder" },
  { route: "history", label: "History", icon: "history" },
  { route: "settings", label: "Settings", icon: "settings" },
];

export function Sidebar({
  onBeforeRouteChange,
  collapsed = false,
  disabled = false,
  onToggleCollapse,
  footer,
  className,
}: SidebarProps) {
  return (
    <aside
      aria-label="Primary navigation"
      className={cn(
        "flex h-full w-64 min-w-64 flex-col border-r border-luna-border bg-luna-surface px-3 py-4 transition-[width,min-width] duration-200",
        collapsed ? "w-16 min-w-16 px-2" : null,
        className,
      )}
    >
      <div className="mb-6 flex min-h-10 items-center gap-3 px-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-luna-accent text-luna-text shadow-sm">
          <Icon name="layoutGrid" className="size-5" />
        </span>
        <span className={cn("min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.02em] text-luna-text", collapsed ? "hidden" : null)}>
          Luna
        </span>
        {onToggleCollapse && !collapsed ? (
          <IconButton
            label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            size="sm"
            className="hidden lg:inline-flex"
            onClick={onToggleCollapse}
          >
            <Icon name={collapsed ? "panelLeftOpen" : "panelLeftClose"} className="size-4" />
          </IconButton>
        ) : null}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto" aria-label="Library">
        <SidebarSection title="Library" collapsed={collapsed}>
          {navigationItems.map((item) => (
            <NavItem
              key={item.route}
              route={item.route}
              to={ROUTE_PATHS[item.route]}
              label={item.label}
              icon={item.icon}
              collapsed={collapsed}
              disabled={disabled}
              onSelect={onBeforeRouteChange}
            />
          ))}
        </SidebarSection>
      </nav>

      {footer ? <div className={cn("mt-4 border-t border-luna-border pt-4", collapsed ? "hidden" : null)}>{footer}</div> : null}
      {onToggleCollapse ? (
        <div className={cn("mt-4", collapsed ? "flex justify-center" : "lg:hidden")}>
          <IconButton
            label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            size="sm"
            className={collapsed ? undefined : "w-full"}
            onClick={onToggleCollapse}
          >
            <Icon name={collapsed ? "panelLeftOpen" : "panelLeftClose"} className="size-4" />
          </IconButton>
        </div>
      ) : null}
    </aside>
  );
}
