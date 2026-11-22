import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  PLATFORM_RELEASES,
  type InstallerArtifact,
  type PlatformId,
} from "../../data/releases";

export type SiteTheme = "dark" | "light";

interface AppUiContextValue {
  theme: SiteTheme;
  toggleTheme: () => void;
  setTheme: (theme: SiteTheme) => void;
  detectedPlatform: PlatformId;
  activeDownload: InstallerArtifact | null;
  openDownloadModal: (installer: InstallerArtifact) => void;
  closeDownloadModal: () => void;
  triggerQuickDownload: (platform?: PlatformId) => void;
}

const AppUiContext = createContext<AppUiContextValue | null>(null);

export function AppUiProvider({
  initialPlatform = "windows",
  children,
}: {
  initialPlatform?: PlatformId;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState<SiteTheme>("dark");
  const [activeDownload, setActiveDownload] = useState<InstallerArtifact | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
  }, [theme]);

  const setTheme = useCallback((next: SiteTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => (current === "dark" ? "light" : "dark"));
  }, []);

  const openDownloadModal = useCallback((installer: InstallerArtifact) => {
    setActiveDownload(installer);
  }, []);

  const closeDownloadModal = useCallback(() => {
    setActiveDownload(null);
  }, []);

  const triggerQuickDownload = useCallback(
    (platform: PlatformId = initialPlatform) => {
      const release = PLATFORM_RELEASES[platform];
      const recommended =
        release.installers.find((item) => item.recommended) ?? release.installers[0];
      if (recommended) {
        setActiveDownload(recommended);
      }
    },
    [initialPlatform],
  );

  const value = useMemo<AppUiContextValue>(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      detectedPlatform: initialPlatform,
      activeDownload,
      openDownloadModal,
      closeDownloadModal,
      triggerQuickDownload,
    }),
    [
      theme,
      toggleTheme,
      setTheme,
      initialPlatform,
      activeDownload,
      openDownloadModal,
      closeDownloadModal,
      triggerQuickDownload,
    ],
  );

  return <AppUiContext.Provider value={value}>{children}</AppUiContext.Provider>;
}

export function useAppUi(): AppUiContextValue {
  const ctx = useContext(AppUiContext);
  if (!ctx) {
    throw new Error("useAppUi must be used inside AppUiProvider");
  }
  return ctx;
}
