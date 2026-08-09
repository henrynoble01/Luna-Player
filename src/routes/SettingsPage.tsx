import { useAppContext } from "../app/AppContext";
import { SettingsView } from "../features/settings";

export function SettingsPage() {
  const {
    settings,
    acceptSettings,
    persistSettings,
    navigateToRoute,
    bumpRefreshRevision,
    refreshCompletedMedia,
  } = useAppContext();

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
