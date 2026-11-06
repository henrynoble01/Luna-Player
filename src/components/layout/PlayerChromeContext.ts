import { createContext, type RefObject } from "react";

export const PlayerChromeContext = createContext<{
  rootRef: RefObject<HTMLDivElement | null>;
  sidebarCollapsed: boolean;
  setFullscreen: (fullscreen: boolean) => void;
  setControlsHidden: (hidden: boolean) => void;
} | null>(null);
