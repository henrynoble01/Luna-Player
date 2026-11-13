import { useEffect, useId, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { ROUTE_PATHS } from "../../app/navigationPaths";
import type { NavigationRoute } from "../../types";
import { cn } from "../ui/cn";
import { Icon, type IconName } from "../ui/Icon";

const items: { route: NavigationRoute; label: string; icon: IconName }[] = [
  { route: "home", label: "Home", icon: "home" },
  { route: "library", label: "Library", icon: "layoutGrid" },
  { route: "folders", label: "Folders", icon: "folder" },
  { route: "history", label: "History", icon: "history" },
  { route: "settings", label: "Settings", icon: "settings" },
];

export function SidebarMenu({ collapsed, disabled, onBeforeRouteChange }: {
  collapsed: boolean;
  disabled?: boolean;
  onBeforeRouteChange?: (route: NavigationRoute) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname, collapsed]);
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div ref={rootRef} className="relative mt-auto pt-3" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }}>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label="App menu" data-player-overlay
          className="absolute bottom-full left-0 z-50 mb-2 w-56 rounded-2xl border border-luna-border bg-luna-surface-raised p-1.5 shadow-2xl"
          onKeyDown={(event) => {
            const links = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"));
            const index = links.indexOf(document.activeElement as HTMLElement);
            const next = event.key === "ArrowDown" ? (index + 1) % links.length
              : event.key === "ArrowUp" ? (index - 1 + links.length) % links.length
              : event.key === "Home" ? 0 : event.key === "End" ? links.length - 1 : null;
            if (next !== null) {
              event.preventDefault();
              event.stopPropagation();
              links[next]?.focus();
            }
          }}>
          <div className="px-3 py-2 text-xs text-luna-dim">Luma Player</div>
          {items.map((item) => (
            <NavLink key={item.route} to={ROUTE_PATHS[item.route]} role="menuitem" tabIndex={-1}
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-normal text-luna-text hover:bg-luna-surface-hover focus:bg-luna-surface-hover focus:outline-none"
              onClick={() => {
                setOpen(false);
                onBeforeRouteChange?.(item.route);
              }}>
              <Icon name={item.icon} className="size-4 text-luna-muted" />
              {item.label}
            </NavLink>
          ))}
        </div>
      )}
      <button ref={triggerRef} type="button" aria-label="Open app menu" aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? menuId : undefined} disabled={disabled}
        title={collapsed ? "App menu" : undefined}
        className={cn("flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-2 text-sm font-normal text-luna-muted hover:bg-luna-surface-hover hover:text-luna-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent", collapsed && "justify-center")}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }
        }}>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-luna-surface-hover"><Icon name="sliders" className="size-4" /></span>
        {!collapsed && <><span className="flex-1 text-left">Luma Player</span><span aria-hidden="true" className="px-1">···</span></>}
      </button>
    </div>
  );
}
