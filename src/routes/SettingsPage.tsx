import { useAtomValue, useSetAtom } from "jotai";
import { useLocation, useNavigate } from "react-router";

import {
  acceptSettingsAtom,
  bumpRefreshRevisionAtom,
  persistSettingsAtom,
  refreshPlaybackHistoryAtom,
  settingsAtom,
} from "../app/state/appAtoms";
import { ROUTE_PATHS } from "../app/navigationPaths";
import { SettingsView } from "../features/settings";
import { loadLibraryCatalogAtom } from "../features/library/libraryState";

export function SettingsPage() {
  const settings = useAtomValue(settingsAtom);
  const acceptSettings = useSetAtom(acceptSettingsAtom);
  const persistSettings = useSetAtom(persistSettingsAtom);
  const loadCatalog = useSetAtom(loadLibraryCatalogAtom);
  const bumpRefreshRevision = useSetAtom(bumpRefreshRevisionAtom);
  const refreshPlaybackHistory = useSetAtom(refreshPlaybackHistoryAtom);
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <SettingsView
      settings={settings}
      onSettingsChanged={acceptSettings}
      onSaveSettings={async (nextSettings) => {
        const visibilityChanged = nextSettings.includeRecycleBin !== settings.includeRecycleBin;
        await persistSettings(nextSettings);
        if (visibilityChanged) {
          void loadCatalog("refresh");
          bumpRefreshRevision();
          void refreshPlaybackHistory();
        }
      }}
      onThemeChange={(theme) => acceptSettings({ ...settings, theme })}
      onBack={() => {
        // Only pop history when the app opened Settings from another page.
        if (location.state?.fromAppMenu) void navigate(-1);
        else void navigate(ROUTE_PATHS.library, { replace: true });
      }}
      onHistoryCleared={() => {
        bumpRefreshRevision();
        void refreshPlaybackHistory();
      }}
    />
  );
}
