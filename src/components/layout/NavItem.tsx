import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { cn } from "../ui/cn";
import { Icon, type IconName } from "../ui/Icon";
import type { NavigationRoute } from "../../types";

export interface NavItemProps {
  route: NavigationRoute;
  to: string;
  label: string;
  icon: IconName;
  collapsed?: boolean;
  disabled?: boolean;
  onSelect?: (route: NavigationRoute) => void;
  badge?: ReactNode;
  className?: string;
}

export function NavItem({ route, to, label, icon, collapsed = false, disabled = false, onSelect, badge, className }: NavItemProps) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) => cn(
        "group flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent focus-visible:ring-offset-2 focus-visible:ring-offset-luna-surface",
        isActive
          ? "bg-luna-accent-soft text-luna-accent"
          : "text-luna-muted hover:bg-luna-surface-hover hover:text-luna-text",
        collapsed ? "justify-center px-2" : null,
        disabled ? "pointer-events-none cursor-not-allowed opacity-50" : null,
        className,
      )}
      aria-disabled={disabled || undefined}
      aria-label={label}
      title={collapsed ? label : undefined}
      onClick={() => onSelect?.(route)}
    >
      {({ isActive }) => (
        <>
          <Icon name={icon} className={cn("size-5 shrink-0", isActive ? "text-luna-accent" : "text-luna-dim group-hover:text-luna-text")} />
          <span className={cn("min-w-0 flex-1 truncate", collapsed ? "hidden" : null)}>{label}</span>
          {badge && !collapsed ? <span>{badge}</span> : null}
        </>
      )}
    </NavLink>
  );
}
