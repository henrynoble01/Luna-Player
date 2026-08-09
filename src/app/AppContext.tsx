import { createContext, useContext } from "react";
import type { AppSettings, MediaItem, NavigationRoute } from "../types";
import type { PlayerMedia } from "../features/player/playerTypes";

export interface AppContextValue {
  currentFolder: string | null;
  selectedMedia: PlayerMedia | null;
  queue: readonly PlayerMedia[];
  completedMediaIds: ReadonlySet<string>;
  settings: AppSettings;
  refreshRevision: number;
  openFolder: (path: string, targetRoute?: "videos" | "folders") => Promise<void>;
  openFile: (path: string) => Promise<void>;
  openMedia: (media: MediaItem, playableMedia?: MediaItem[]) => Promise<void>;
  navigateToRoute: (route: NavigationRoute) => void;
  navigateToFolder: (path: string) => void;
  chooseAndOpenFolder: (targetRoute?: "videos" | "folders") => Promise<void>;
  selectFolder: (path: string) => Promise<void>;
  persistSettingsPatch: (changes: Partial<AppSettings>) => void;
  acceptSettings: (settings: AppSettings) => void;
  persistSettings: (settings: AppSettings) => Promise<void>;
  refreshCompletedMedia: () => Promise<void>;
  handleMediaCompleted: (mediaId: string) => void;
  bumpRefreshRevision: () => void;
  closePlayer: () => void;
  selectPlayerMedia: (media: PlayerMedia) => void;
  handleDirectMediaLoaded: (media: PlayerMedia) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useAppContext(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useAppContext must be used within AppContext.Provider");
  }
  return context;
}
