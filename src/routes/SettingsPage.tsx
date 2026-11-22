import { useAtomValue, useSetAtom } from "jotai";

import {
  acceptSettingsAtom,
  bumpRefreshRevisionAtom,
  persistSettingsAtom,
  refreshCompletedMediaAtom,
  settingsAtom,
} from "../app/state/appAtoms";
import { useNavigationCommands } from "../app/useNavigationCommands";
import { SettingsView } from "../features/settings";
import { loadLibraryCatalogAtom } from "../features/library/libraryState";

export function SettingsPage() {
  const settings = useAtomValue(settingsAtom);
  const acceptSettings = useSetAtom(acceptSettingsAtom);
  const persistSettings = useSetAtom(persistSettingsAtom);
  const loadCatalog = useSetAtom(loadLibraryCatalogAtom);
  const bumpRefreshRevision = useSetAtom(bumpRefreshRevisionAtom);
  const refreshCompletedMedia = useSetAtom(refreshCompletedMediaAtom);
  const { navigateToRoute } = useNavigationCommands();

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
          void refreshCompletedMedia();
        }
      }}
      onThemeChange={(theme) => acceptSettings({ ...settings, theme })}
      onNavigate={navigateToRoute}
      onHistoryCleared={() => {
        bumpRefreshRevision();
        void refreshCompletedMedia();
      }}
    />
  );
}
