import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Grid2X2, List, LockKeyhole, Monitor, Moon, Palette, ShieldCheck, Sparkles, Sun, Trash2 } from "lucide-react";
import type {
  AppSettings,
  CommandError,
  Density,
  NavigationRoute,
  SortDirection,
  SortField,
  Theme,
  VideoUpscalePreset,
} from "../../types";
import {
  clearHistory,
} from "../../services/tauriApi";
import {
  Button,
  ConfirmDialog,
  Select,
  Slider,
} from "../../components/ui";
import { TopBarContentContext } from "../../components/layout/TopBarContentContext";
import { describeSettingsError, settingsEqual } from "./settingsFormatters";
import "./settings.css";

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
  icon,
}: {
  value: T;
  selected: boolean;
  label: string;
  onChange: (value: T) => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className="lp-settings-choice"
      onClick={() => onChange(value)}
    >
      {icon}{label}
    </button>
  );
}

function ThemeChoice({ theme, selected, onChange }: {
  theme: Theme;
  selected: boolean;
  onChange: (theme: Theme) => void;
}) {
  const label = theme === "system" ? "System" : theme === "light" ? "Light" : "Dark";
  const Icon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;
  return (
    <button type="button" aria-pressed={selected} aria-label={label}
      className="lp-settings-theme" onClick={() => onChange(theme)}>
      <span className={`lp-settings-theme-preview lp-settings-theme-preview-${theme}`} aria-hidden="true">
        <span className="lp-settings-preview-rail"><span /><span /><span /></span>
        <span className="lp-settings-preview-content"><span /><span /><span /></span>
      </span>
      <span className="lp-settings-theme-label"><Icon size={15} aria-hidden="true" />{label}
        <span className="lp-settings-theme-check" aria-hidden="true">{selected && <Check size={12} />}</span>
      </span>
    </button>
  );
}

function SettingsSection({ id, title, description, icon, children }: {
  id: string;
  title: string;
  description?: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="lp-settings-section" aria-labelledby={id}>
      <div className="lp-settings-section-heading">
        <span className="lp-settings-section-icon" aria-hidden="true">{icon}</span>
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      <div className="lp-settings-section-content">{children}</div>
    </section>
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
  const topBarContent = useContext(TopBarContentContext);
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
        libraryBrowseMode: settings.libraryBrowseMode,
        equalizerGains: settings.equalizerGains,
        audioNoiseReduction: settings.audioNoiseReduction,
        audioDialogueClarity: settings.audioDialogueClarity,
        upscalePreset: settings.upscalePreset,
      };
      const nextConfirmed = {
        ...confirmedRef.current,
        lastFolder: settings.lastFolder,
        lastOpenedMedia: settings.lastOpenedMedia,
        libraryBrowseMode: settings.libraryBrowseMode,
        equalizerGains: settings.equalizerGains,
        audioNoiseReduction: settings.audioNoiseReduction,
        audioDialogueClarity: settings.audioDialogueClarity,
        upscalePreset: settings.upscalePreset,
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

  const pageHeader = (
    <div className="lp-settings-header">
      <div className="lp-settings-title">
        <h1>Settings</h1>
      </div>
      <div className="lp-settings-save">
        <span className="lp-settings-save-status" data-dirty={isDirty || undefined} role="status" aria-live="polite">
          {isDirty ? <span className="lp-settings-unsaved-dot" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {isSaving ? "Saving…" : isDirty ? "Unsaved changes" : lastSavedAt || statusMessage ? "Saved" : "All changes saved"}
        </span>
        <Button type="button" variant="primary" className="lp-settings-save-button" loading={isSaving}
          disabled={!isDirty || isSaving} onClick={() => void handleSave()}>
          {isSaving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );

  return (
    <section className="lp-settings" aria-label="Settings preferences">
      {topBarContent ? createPortal(pageHeader, topBarContent) : <header className="lp-settings-local-header">{pageHeader}</header>}
      {(saveError || statusMessage) && (
        <div
          className={`lp-settings-notice rounded-lg border p-4 text-sm ${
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

      <div className="lp-settings-sections">
          <SettingsSection id="settings-appearance" title="Appearance" icon={<Palette size={18} />}>
            <fieldset className="lp-settings-field">
              <legend>Theme</legend>
              <div className="lp-settings-themes">
                {(["system", "light", "dark"] as const).map((theme) => (
                  <ThemeChoice key={theme} theme={theme} selected={draft.theme === theme}
                    onChange={(value) => updateDraft("theme", value)} />
                ))}
              </div>
              <p className="lp-settings-hint">
                Preview a theme, then save your choice. System follows your device's appearance.
              </p>
            </fieldset>
          </SettingsSection>

          <SettingsSection id="settings-library" title="Library" icon={<Grid2X2 size={18} />}>
            <div className="lp-settings-library-grid">
              <fieldset className="lp-settings-field">
                <legend>Default view</legend>
                <div className="lp-settings-segmented">
                  <ChoiceButton
                    value="grid"
                    selected={draft.viewMode === "grid"}
                    label="Grid"
                    icon={<Grid2X2 size={15} aria-hidden="true" />}
                    onChange={(value) => updateDraft("viewMode", value)}
                  />
                  <ChoiceButton
                    value="list"
                    selected={draft.viewMode === "list"}
                    label="List"
                    icon={<List size={15} aria-hidden="true" />}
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

              <div className="lp-settings-thumbnail-field">
                <Slider
                  id="settings-thumbnail-size"
                  className="lp-settings-range"
                  label="Thumbnail size"
                  valueLabel={<span className="lp-settings-value">{draft.thumbnailSize}<span>px</span></span>}
                  min={120}
                  max={360}
                  step={10}
                  value={draft.thumbnailSize}
                  hint="Adjust the size of video thumbnails in grid view."
                  onChange={(event) =>
                    updateDraft(
                      "thumbnailSize",
                      Number(event.currentTarget.value),
                    )}
                />
              </div>

              <SettingSelect<SortField>
                id="settings-sort-field"
                label="Sort by"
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
              <button type="button" role="switch" className="lp-settings-toggle col-span-full"
                aria-labelledby="recycle-bin-label" aria-describedby="recycle-bin-description"
                aria-checked={draft.includeRecycleBin}
                onClick={() => updateDraft("includeRecycleBin", !draft.includeRecycleBin)}>
                <span>
                  <strong id="recycle-bin-label">Show Recycle Bin videos</strong>
                  <small id="recycle-bin-description">Include deleted videos in Library, Home, and History.</small>
                </span>
                <span className="lp-settings-toggle-pill">{draft.includeRecycleBin ? "On" : "Off"}</span>
              </button>
            </div>
          </SettingsSection>

          <SettingsSection id="settings-playback" title="Playback" icon={<Sparkles size={18} />}>
            <button type="button" role="switch" className="lp-settings-toggle"
              aria-labelledby="skip-animation-label" aria-describedby="skip-animation-description"
              aria-checked={draft.skipAnimation}
              onClick={() => updateDraft("skipAnimation", !draft.skipAnimation)}>
              <span>
                <strong id="skip-animation-label">Skip animation</strong>
                <small id="skip-animation-description">Show a brief indicator when skipping forward or backward.</small>
              </span>
              <span className="lp-settings-toggle-pill">{draft.skipAnimation ? "On" : "Off"}</span>
            </button>
            <fieldset className="lp-settings-field">
              <legend>GPU upscaling preset</legend>
              <div className="lp-settings-segmented lp-settings-segmented-3">
                {([
                  { value: "off", label: "Off" },
                  { value: "balanced", label: "Balanced" },
                  { value: "auto", label: "Auto" },
                ] as const).map((option) => (
                  <ChoiceButton<VideoUpscalePreset>
                    key={option.value}
                    value={option.value}
                    selected={draft.upscalePreset === option.value}
                    label={option.label}
                    onChange={(value) => updateDraft("upscalePreset", value)}
                  />
                ))}
              </div>
              <p className="lp-settings-hint">
                Off uses standard scaling. Balanced applies crisp GPU upscaling when scaling video up. Auto enables Balanced automatically when playback is smooth.
              </p>
            </fieldset>
            <fieldset className="lp-settings-field lp-settings-audio-toggles">
              <legend>Audio cleanup</legend>
              <div className="lp-settings-toggle-list">
                <button
                  type="button"
                  role="switch"
                  className="lp-settings-toggle"
                  aria-checked={draft.audioNoiseReduction}
                  onClick={() => updateDraft("audioNoiseReduction", !draft.audioNoiseReduction)}
                >
                  <span>
                    <strong>Noise reduction</strong>
                    <small>Reduces background hiss and low-frequency hum during playback.</small>
                  </span>
                  <span className="lp-settings-toggle-pill">{draft.audioNoiseReduction ? "On" : "Off"}</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  className="lp-settings-toggle"
                  aria-checked={draft.audioDialogueClarity}
                  onClick={() => updateDraft("audioDialogueClarity", !draft.audioDialogueClarity)}
                >
                  <span>
                    <strong>Dialogue clarity</strong>
                    <small>Brings up quiet voices and tames sudden loud peaks.</small>
                  </span>
                  <span className="lp-settings-toggle-pill">{draft.audioDialogueClarity ? "On" : "Off"}</span>
                </button>
              </div>
            </fieldset>
          </SettingsSection>

          <SettingsSection id="settings-privacy" title="Privacy and history" icon={<ShieldCheck size={18} />}
            description="Your collection stays on your device.">
            <div className="lp-settings-privacy">
              <span className="lp-settings-local-badge"><LockKeyhole size={13} aria-hidden="true" /> Stored locally</span>
              <p>
                Luna keeps preferences, playback positions, and history locally
                on this device. Nothing in this app sends your library to a
                server.
              </p>
              <div className="lp-settings-history-row">
                <div><h3>Playback history</h3><p>Remove watch history and saved playback positions.</p></div>
                <Button
                  type="button"
                  variant="danger"
                  className="lp-settings-clear-button"
                  onClick={() => setIsClearDialogOpen(true)}
                  disabled={isClearingHistory}
                >
                  <Trash2 size={14} aria-hidden="true" /> Clear history
                </Button>
              </div>
            </div>
          </SettingsSection>
        </div>

      {onNavigate && (
        <Button
          type="button"
          variant="ghost"
          className="lp-settings-back"
          onClick={() => onNavigate("library")}
        >
          <ArrowLeft size={15} aria-hidden="true" /> Back to library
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
    </section>
  );
}
