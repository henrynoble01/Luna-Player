import { useEffect, useRef, useState } from "react";
import type {
  AppSettings,
  CommandError,
  Density,
  NavigationRoute,
  SortDirection,
  SortField,
  Theme,
} from "../../types";
import {
  clearHistory,
} from "../../services/tauriApi";
import {
  Button,
  Card,
  ConfirmDialog,
  Select,
  Slider,
} from "../../components/ui";
import { PageHeader, SectionHeader } from "../../components/layout";
import { describeSettingsError, settingsEqual } from "./settingsFormatters";

export interface SettingsViewProps {
  settings: AppSettings;
  onSettingsChanged: (settings: AppSettings) => void;
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onThemeChange?: (theme: Theme) => void;
  onNavigate?: (route: NavigationRoute) => void;
  onHistoryCleared?: () => void | Promise<void>;
}

function ChoiceButton<T extends string>({
  value,
  selected,
  label,
  onChange,
}: {
  value: T;
  selected: boolean;
  label: string;
  onChange: (value: T) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-luna-accent ${
        selected
          ? "border-luna-accent bg-luna-accent-soft text-luna-text"
          : "border-luna-border bg-luna-surface text-luna-muted hover:border-luna-accent"
      }`}
      onClick={() => onChange(value)}
    >
      {label}
    </button>
  );
}

function SettingSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <Select
      id={id}
      label={label}
      value={value}
      options={options}
      onChange={(event) => onChange(event.currentTarget.value as T)}
    />
  );
}

export function SettingsView({
  settings,
  onSettingsChanged,
  onSaveSettings,
  onThemeChange,
  onNavigate,
  onHistoryCleared,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [confirmed, setConfirmed] = useState<AppSettings>(settings);
  const [isSaving, setIsSaving] = useState(false);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const draftRef = useRef(settings);
  const confirmedRef = useRef(settings);
  const isDirtyRef = useRef(false);
  const isSavingRef = useRef(false);
  const mountedRef = useRef(true);

  const isDirty = !settingsEqual(draft, confirmed);

  useEffect(() => {
    draftRef.current = draft;
    isDirtyRef.current = !settingsEqual(draft, confirmedRef.current);
  }, [draft]);

  useEffect(() => {
    confirmedRef.current = confirmed;
  }, [confirmed]);

  useEffect(() => {
    if (isDirtyRef.current || isSavingRef.current) {
      const nextDraft = {
        ...draftRef.current,
        lastFolder: settings.lastFolder,
        lastOpenedMedia: settings.lastOpenedMedia,
      };
      const nextConfirmed = {
        ...confirmedRef.current,
        lastFolder: settings.lastFolder,
        lastOpenedMedia: settings.lastOpenedMedia,
      };
      draftRef.current = nextDraft;
      confirmedRef.current = nextConfirmed;
      setDraft(nextDraft);
      setConfirmed(nextConfirmed);
      return;
    }

    draftRef.current = settings;
    confirmedRef.current = settings;
    setDraft(settings);
    setConfirmed(settings);
  }, [settings]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const updateDraft = <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
  ) => {
    const nextDraft = { ...draftRef.current, [key]: value };
    draftRef.current = nextDraft;
    isDirtyRef.current = !settingsEqual(nextDraft, confirmedRef.current);
    setDraft(nextDraft);
    setSaveError(null);
    setStatusMessage(null);

    if (key === "theme") {
      onThemeChange?.(value as Theme);
    }
  };

  const handleSave = async () => {
    if (!isDirty || isSavingRef.current) {
      return;
    }

    const nextSettings = draftRef.current;
    isSavingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    setStatusMessage(null);

    try {
      await onSaveSettings(nextSettings);
      if (!mountedRef.current) {
        return;
      }
      confirmedRef.current = nextSettings;
      draftRef.current = nextSettings;
      isDirtyRef.current = false;
      setConfirmed(nextSettings);
      setDraft(nextSettings);
      setLastSavedAt(Date.now());
      setStatusMessage("Preferences saved on this device.");
      onSettingsChanged(nextSettings);
    } catch (error: unknown) {
      if (mountedRef.current) {
        setSaveError(describeSettingsError(error as CommandError, "save"));
        setStatusMessage(null);
        onThemeChange?.(confirmedRef.current.theme);
      }
    } finally {
      if (mountedRef.current) {
        isSavingRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const handleClearHistory = async () => {
    if (isClearingHistory) {
      return;
    }

    setIsClearingHistory(true);
    setSaveError(null);
    setStatusMessage(null);
    try {
      await clearHistory();
      if (!mountedRef.current) {
        return;
      }
      setIsClearDialogOpen(false);
      setStatusMessage("Playback history cleared from this device.");
      if (mountedRef.current) {
        await onHistoryCleared?.();
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setSaveError(describeSettingsError(error as CommandError, "clear"));
      }
    } finally {
      if (mountedRef.current) {
        setIsClearingHistory(false);
      }
    }
  };

  return (
    <main className="space-y-6" aria-label="Settings">
      <PageHeader
        title="Settings"
        description="Tune the library to your screen and keep your local preferences under your control."
        actions={
          <div className="flex items-center gap-3">
            <span
              className="text-sm text-luna-muted"
              role="status"
              aria-live="polite"
            >
              {isSaving
                ? "Saving…"
                : isDirty
                ? "Unsaved changes"
                : lastSavedAt || statusMessage
                ? "Saved"
                : "Saved values"}
            </span>
            <Button
              type="button"
              variant="primary"
              disabled={!isDirty || isSaving}
              onClick={() => void handleSave()}
            >
              {isSaving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        }
      />
      {(saveError || statusMessage) && (
        <div
          className={`rounded-lg border p-4 text-sm ${
            saveError
              ? "border-luna-danger/30 bg-luna-danger/5"
              : "border-luna-success/30 bg-luna-success/5"
          }`}
          role={saveError ? "alert" : "status"}
          aria-live="polite"
        >
          {saveError ?? statusMessage}
        </div>
      )}

      <div className="space-y-5">
          <Card className="space-y-5 p-5">
            <SectionHeader title="Appearance" />
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Theme</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                <ChoiceButton
                  value="system"
                  selected={draft.theme === "system"}
                  label="System"
                  onChange={(value) => updateDraft("theme", value)}
                />
                <ChoiceButton
                  value="light"
                  selected={draft.theme === "light"}
                  label="Light"
                  onChange={(value) => updateDraft("theme", value)}
                />
                <ChoiceButton
                  value="dark"
                  selected={draft.theme === "dark"}
                  label="Dark"
                  onChange={(value) => updateDraft("theme", value)}
                />
              </div>
              <p className="text-xs text-luna-muted">
                Theme preview is applied by the composition layer and is saved
                when you choose Save changes.
              </p>
            </fieldset>
          </Card>

          <Card className="space-y-5 p-5">
            <SectionHeader title="Library" />
            <div className="grid gap-5 lg:grid-cols-2">
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium">Default view</legend>
                <div className="grid grid-cols-2 gap-2">
                  <ChoiceButton
                    value="grid"
                    selected={draft.viewMode === "grid"}
                    label="Grid"
                    onChange={(value) => updateDraft("viewMode", value)}
                  />
                  <ChoiceButton
                    value="list"
                    selected={draft.viewMode === "list"}
                    label="List"
                    onChange={(value) => updateDraft("viewMode", value)}
                  />
                </div>
              </fieldset>

              <SettingSelect<Density>
                id="settings-density"
                label="Density"
                value={draft.density}
                options={[
                  { value: "compact", label: "Compact" },
                  { value: "comfortable", label: "Comfortable" },
                  { value: "large", label: "Large thumbnails" },
                ]}
                onChange={(value) => updateDraft("density", value)}
              />

              <Slider
                id="settings-thumbnail-size"
                className="lg:col-span-2"
                label="Thumbnail size"
                valueLabel={`${draft.thumbnailSize}px`}
                min={120}
                max={360}
                step={10}
                value={draft.thumbnailSize}
                hint="Applies to grid thumbnails when the library view supports them."
                onChange={(event) =>
                  updateDraft(
                    "thumbnailSize",
                    Number(event.currentTarget.value),
                  )}
              />

              <SettingSelect<SortField>
                id="settings-sort-field"
                label="Default sort field"
                value={draft.sortField}
                options={[
                  { value: "name", label: "Name" },
                  { value: "date", label: "Modified date" },
                  { value: "size", label: "File size" },
                  { value: "duration", label: "Duration" },
                  { value: "type", label: "Type" },
                ]}
                onChange={(value) => updateDraft("sortField", value)}
              />

              <SettingSelect<SortDirection>
                id="settings-sort-direction"
                label="Sort direction"
                value={draft.sortDirection}
                options={[
                  { value: "asc", label: "Ascending" },
                  { value: "desc", label: "Descending" },
                ]}
                onChange={(value) => updateDraft("sortDirection", value)}
              />
            </div>
          </Card>

          <Card className="space-y-5 p-5">
            <SectionHeader title="Privacy and history" />
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-sm text-luna-muted">
                Luna keeps preferences, playback positions, and history locally
                on this device. Nothing in this screen sends your library to a
                server.
              </p>
              <Button
                type="button"
                variant="danger"
                onClick={() => setIsClearDialogOpen(true)}
                disabled={isClearingHistory}
              >
                Clear history
              </Button>
            </div>
          </Card>
        </div>

      {onNavigate && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => onNavigate("library")}
        >
          Back to library
        </Button>
      )}

      <ConfirmDialog
        open={isClearDialogOpen}
        title="Clear playback history?"
        description="This removes saved playback positions and history entries from this device. Your media files and settings will remain."
        confirmLabel={isClearingHistory ? "Clearing…" : "Clear history"}
        cancelLabel="Keep history"
        confirmVariant="danger"
        confirming={isClearingHistory}
        onConfirm={() => void handleClearHistory()}
        onClose={() => {
          if (!isClearingHistory) {
            setIsClearDialogOpen(false);
          }
        }}
      />
    </main>
  );
}
