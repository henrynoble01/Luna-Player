import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { ReactNode } from "react";
import { useCurrentNavigation } from "../../app/useCurrentNavigation";
import { cn } from "../ui/cn";
import { ContentFrame } from "./ContentFrame";
import { Sidebar } from "./Sidebar";
import { PlayerSidebarContext } from "./PlayerSidebarContext";
import { PlayerChromeContext } from "./PlayerChromeContext";
import { TopBar } from "./TopBar";
import { TopBarContentContext } from "./TopBarContentContext";
import type { NavigationRoute } from "../../types";

export interface AppShellProps {
  onBeforeRouteChange?: (route: NavigationRoute) => void;
  children: ReactNode;
  playerMode?: boolean;
  title?: ReactNode;
  customHeader?: boolean;
  breadcrumbs?: ReactNode;
  searchSlot?: ReactNode;
  actions?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  sidebarFooter?: ReactNode;
  className?: string;
  contentClassName?: string;
}

export function AppShell({
  onBeforeRouteChange,
  children,
  playerMode = false,
  title,
  customHeader = false,
  breadcrumbs,
  searchSlot,
  actions,
  onBack,
  backLabel,
  sidebarFooter,
  className,
  contentClassName,
}: AppShellProps) {
  const currentNavigation = useCurrentNavigation();
  const [playerSidebarCollapsed, setPlayerSidebarCollapsed] = useState(false);
  const [playerSidebar, setPlayerSidebar] = useState<HTMLDivElement | null>(null);
  const [topBarContent, setTopBarContent] = useState<HTMLDivElement | null>(null);
  const sidebarCollapsed = !playerMode || playerSidebarCollapsed;
  const rootRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreenState] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);
  const fullscreenRef = useRef(false);
  const collapsedRef = useRef(sidebarCollapsed);
  const previousCollapsed = useRef(false);
  collapsedRef.current = sidebarCollapsed;
  const setFullscreen = useCallback((enabled: boolean) => {
    if (fullscreenRef.current === enabled) return;
    fullscreenRef.current = enabled;
    if (enabled) previousCollapsed.current = collapsedRef.current;
    setPlayerSidebarCollapsed(enabled ? true : previousCollapsed.current);
    setFullscreenState(enabled);
    setControlsHidden(false);
  }, []);
  const chrome = useMemo(() => ({ rootRef, sidebarCollapsed, setFullscreen, setControlsHidden }), [sidebarCollapsed, setFullscreen]);
  const toggleSidebar = playerMode
    ? () => setPlayerSidebarCollapsed((collapsed) => !collapsed)
    : undefined;

  useEffect(() => {
    // Each visit to the player starts with its queue visible. Pausing or
    // switching queue items leaves the user's current sidebar choice alone.
    if (!playerMode) { setFullscreen(false); setPlayerSidebarCollapsed(false); setControlsHidden(false); }
  }, [playerMode, setFullscreen]);

  return (
    <TopBarContentContext.Provider value={topBarContent}>
    <PlayerChromeContext.Provider value={chrome}>
    <PlayerSidebarContext.Provider value={playerSidebar}>
      <div ref={rootRef} style={{ "--player-sidebar-width": sidebarCollapsed ? "64px" : "288px" } as CSSProperties}
        className={cn("flex h-screen min-h-150 min-w-0 bg-transparent text-luna-text", playerMode && "lp-player-shell", fullscreen && "lp-shell-fullscreen", controlsHidden && "lp-shell-controls-hidden", className)}>
        <Sidebar
          playerMode={playerMode}
          playerQueueRef={setPlayerSidebar}
          onBeforeRouteChange={onBeforeRouteChange}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
          footer={sidebarFooter}
          className={playerMode ? "lp-shell-sidebar lp-player-chrome" : undefined}
          controlsHidden={playerMode && controlsHidden}
        />
        <div className="lp-shell-content flex min-w-0 flex-1 flex-col overflow-hidden">
          {!playerMode && <TopBar
            contentRef={customHeader ? setTopBarContent : undefined}
            title={title ?? currentNavigation.title}
            breadcrumbs={breadcrumbs}
            searchSlot={searchSlot}
            actions={actions}
            onBack={onBack}
            backLabel={backLabel}
          />}
          <main className={cn("min-h-0 flex-1 overflow-y-auto", playerMode ? "bg-black" : "bg-transparent",
            !playerMode && currentNavigation.route === "folders" && "[scrollbar-gutter:stable] [overflow-anchor:none]")}>
            <ContentFrame width="full" flush className={cn(playerMode ? "h-full" : null, contentClassName)}>
              {children}
            </ContentFrame>
          </main>
        </div>
      </div>
    </PlayerSidebarContext.Provider>
    </PlayerChromeContext.Provider>
    </TopBarContentContext.Provider>
  );
}
