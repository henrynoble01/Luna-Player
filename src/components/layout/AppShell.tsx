import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { cn } from "../ui/cn";
import { ContentFrame } from "./ContentFrame";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { routeFromPathname } from "../../app/routes";
import type { NavigationRoute } from "../../types";

export interface AppShellProps {
  onBeforeRouteChange?: (route: NavigationRoute) => void;
  children: ReactNode;
  playerMode?: boolean;
  title?: ReactNode;
  breadcrumbs?: ReactNode;
  searchSlot?: ReactNode;
  actions?: ReactNode;
  sidebarFooter?: ReactNode;
  className?: string;
  contentClassName?: string;
}

const routeTitles: Record<NavigationRoute, string> = {
  home: "Home",
  videos: "Videos",
  folders: "Folders",
  history: "History",
  settings: "Settings",
};

function isNarrowViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023px)").matches;
}

export function AppShell({
  onBeforeRouteChange,
  children,
  playerMode = false,
  title,
  breadcrumbs,
  searchSlot,
  actions,
  sidebarFooter,
  className,
  contentClassName,
}: AppShellProps) {
  const location = useLocation();
  const activeRoute = routeFromPathname(location.pathname);
  const [isNarrow, setIsNarrow] = useState(isNarrowViewport);
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const sidebarCollapsed = sidebarOverride ?? isNarrow;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }

    const mediaQuery = window.matchMedia("(max-width: 1023px)");
    const syncSidebarMode = () => {
      setIsNarrow(mediaQuery.matches);
    };

    syncSidebarMode();
    mediaQuery.addEventListener("change", syncSidebarMode);
    return () => mediaQuery.removeEventListener("change", syncSidebarMode);
  }, []);

  return (
    <div className={cn("flex h-screen min-h-[37.5rem] min-w-0 bg-luna-canvas text-luna-text", className)}>
      <Sidebar
        onBeforeRouteChange={onBeforeRouteChange}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => {
          setSidebarOverride((current) => !(current ?? isNarrow));
        }}
        footer={sidebarFooter}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          title={title ?? routeTitles[activeRoute]}
          breadcrumbs={breadcrumbs}
          searchSlot={searchSlot}
          actions={actions}
          onMenuToggle={() => {
            setSidebarOverride((current) => !(current ?? isNarrow));
          }}
        />
        <main className={cn("min-h-0 flex-1 overflow-y-auto", playerMode ? "bg-black" : "bg-luna-canvas")}>
          <ContentFrame width="full" flush className={cn(playerMode ? "h-full" : null, contentClassName)}>
            {children}
          </ContentFrame>
        </main>
      </div>
    </div>
  );
}
