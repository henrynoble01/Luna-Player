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

export function SettingsPage() {
  const settings = useAtomValue(settingsAtom);
  const acceptSettings = useSetAtom(acceptSettingsAtom);
  const persistSettings = useSetAtom(persistSettingsAtom);
  const bumpRefreshRevision = useSetAtom(bumpRefreshRevisionAtom);
  const refreshCompletedMedia = useSetAtom(refreshCompletedMediaAtom);
  const { navigateToRoute } = useNavigationCommands();

  return (
    <SettingsView
      settings={settings}
      onSettingsChanged={acceptSettings}
      onSaveSettings={persistSettings}
      onThemeChange={(theme) => acceptSettings({ ...settings, theme })}
      onNavigate={navigateToRoute}
      onHistoryCleared={() => {
        bumpRefreshRevision();
        void refreshCompletedMedia();
      }}
    />
  );
}
