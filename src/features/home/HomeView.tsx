import { createPortal } from "react-dom";
import { Film, FolderOpen, Play } from "lucide-react";
import { FileName } from "../../components/ui/FileName";
import { TopBarContentContext } from "../../components/layout/TopBarContentContext";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  CommandError,
  HistoryItem,
  HomeSections,
  MediaItem,
  NavigationRoute,
} from "../../types";
import {
  chooseFile,
  chooseFolder,
  getHomeSections,
  getThumbnail,
} from "../../services/tauriApi";
import {
  Button,
  Card,
  ErrorState,
  ProgressBar,
  Skeleton,
} from "../../components/ui";
import { SectionHeader } from "../../components/layout";
import { displayFolderName, formatDisplayPath } from "../library/libraryFormatters";
import {
  formatDuration,
  formatLastPlayedAt,
  getProgressPercent,
  playbackActionLabel,
} from "./homeFormatters";

export interface HomeViewProps {
  onOpenFolder: (path: string) => void | Promise<void>;
  onOpenFile: (path: string) => void | Promise<void>;
  onOpenMedia: (media: MediaItem) => void | Promise<void>;
  onNavigate: (route: NavigationRoute) => void;
}

const EMPTY_SECTIONS: HomeSections = {
  continueWatching: [],
  recentlyPlayed: [],
  lastOpenedFolder: null,
};

function getErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const code = (error as Partial<CommandError>).code;
  return typeof code === "string" ? code : null;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") {
    return fallback;
  }

  const message = (error as Partial<CommandError>).message;
  return typeof message === "string" && message.trim().length > 0
    ? message
    : fallback;
}

function describeHomeError(error: unknown): string {
  switch (getErrorCode(error)) {
    case "not_found":
      return "The saved library location is no longer available. Choose another folder to continue.";
    case "access_denied":
      return "Luna could not read the saved library location. Check its permissions or choose another folder.";
    case "database":
      return "Your local library data could not be read. The rest of Luna is still available, and you can try again.";
    default:
      return getErrorMessage(
        error,
        "Home could not be refreshed. Try again or choose a folder manually.",
      );
  }
}

function describeActionError(error: unknown): string {
  switch (getErrorCode(error)) {
    case "not_found":
      return "That location is no longer available. Choose a different folder or file.";
    case "access_denied":
      return "Luna could not open that location because access was denied.";
    case "unsupported_media":
      return "That file is not a supported media file.";
    case "database":
      return "Luna could not save the latest library selection. Try again.";
    default:
      return getErrorMessage(
        error,
        "Luna could not complete that action. Try again.",
      );
  }
}

function ResumeThumbnail({ media }: { media: MediaItem }) {
  const [src, setSrc] = useState<string | null>(null);
  const { id, canonicalPath, sizeBytes, modifiedAt } = media;
  useEffect(() => {
    let active = true;
    getThumbnail({ id, canonicalPath, sizeBytes, modifiedAt }, 320)
      .then((thumbnail) => { if (active) setSrc(thumbnail?.src ?? null); })
      .catch(() => { if (active) setSrc(null); });
    return () => { active = false; };
  }, [id, canonicalPath, sizeBytes, modifiedAt]);
  return (
    <div className="grid aspect-video w-48 shrink-0 place-items-center overflow-hidden rounded-md bg-luna-surface-hover md:w-60" aria-hidden="true">
      {src
        ? <img className="size-full object-cover" alt="" src={src} onError={() => setSrc(null)} />
        : <Film size={32} strokeWidth={1.25} className="text-luna-dim" />}
    </div>
  );
}

function HistoryCard({ item, featured = false, onOpenMedia }: {
  item: HistoryItem;
  featured?: boolean;
  onOpenMedia: HomeViewProps["onOpenMedia"];
}) {
  const { media, playback } = item;
  const action = playbackActionLabel(item);
  const path = formatDisplayPath(media.canonicalPath);
  return (
    <article className={featured
      ? "flex items-center gap-6 rounded-xl border border-luna-border bg-luna-surface p-5"
      : "flex items-center gap-4 border-b border-luna-border py-3"}>
      {featured && <ResumeThumbnail key={media.id} media={media} />}
      <div className="min-w-0 flex-1">
        <h3 aria-label={media.fileName} className={featured ? "text-xl font-semibold" : "text-sm font-medium"}>
          <FileName name={media.fileName} />
        </h3>
        <p className="mt-1 truncate text-xs text-luna-muted" title={path}>{path}</p>
        {featured && <div className="mt-4 max-w-lg">
          <ProgressBar value={getProgressPercent(item)} />
          <p className="mt-1.5 text-xs tabular-nums text-luna-muted">
            {formatDuration(playback.durationMs || media.durationMs)} · {formatLastPlayedAt(playback.lastPlayedAt)}
          </p>
        </div>}
        {!media.available && <p className="mt-1 text-sm text-luna-warning">File unavailable. Reconnect the drive or open the file from its new location.</p>}
      </div>
      <Button variant={featured ? "primary" : "secondary"} disabled={!media.available}
        className="shrink-0 tabular-nums" aria-label={media.available ? action + " " + media.fileName : media.fileName + " is unavailable"}
        onClick={() => void onOpenMedia(media)}>
        {featured && <Play size={15} aria-hidden="true" />}
        {media.available ? action : "Unavailable"}
      </Button>
    </article>
  );
}

function HomeLoadingState() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-label="Loading home">
      {["home-skeleton-1", "home-skeleton-2"].map((key) => (
        <Card key={key} className="space-y-4 p-4">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-2 w-full" />
          <Skeleton className="h-10 w-28" />
        </Card>
      ))}
    </div>
  );
}

export function HomeView(
  { onOpenFolder, onOpenFile, onOpenMedia, onNavigate }: HomeViewProps,
) {
  const [sections, setSections] = useState<HomeSections>(EMPTY_SECTIONS);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<CommandError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setIsLoading(true);
    setLoadError(null);

    try {
      const nextSections = await getHomeSections();
      if (version !== requestVersion.current) {
        return;
      }

      setSections(nextSections);
    } catch (error: unknown) {
      if (version !== requestVersion.current) {
        return;
      }

      setLoadError(error as CommandError);
    } finally {
      if (version === requestVersion.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => {
      mountedRef.current = false;
      requestVersion.current += 1;
    };
  }, [refresh]);

  const runOpenFolder = async () => {
    setActionError(null);
    try {
      const path = await chooseFolder();
      if (path) {
        await onOpenFolder(path);
        if (mountedRef.current) {
          void refresh();
        }
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setActionError(describeActionError(error));
      }
    }
  };

  const runOpenFile = async () => {
    setActionError(null);
    try {
      const path = await chooseFile();
      if (path) {
        await onOpenFile(path);
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setActionError(describeActionError(error));
      }
    }
  };

  const openSavedFolder = async () => {
    const path = sections.lastOpenedFolder;
    if (!path) {
      return;
    }

    setActionError(null);
    try {
      await onOpenFolder(path);
      if (mountedRef.current) {
        void refresh();
      }
    } catch (error: unknown) {
      if (mountedRef.current) {
        setActionError(describeActionError(error));
      }
    }
  };

  const openMedia = async (media: MediaItem) => {
    setActionError(null);
    try {
      await onOpenMedia(media);
    } catch (error: unknown) {
      if (mountedRef.current) {
        setActionError(describeActionError(error));
      }
    }
  };

  const topBar = useContext(TopBarContentContext);
  const savedFolderLabel = sections.lastOpenedFolder && formatDisplayPath(sections.lastOpenedFolder);
  const lead = sections.continueWatching.find((item) => item.media.available && !item.playback.completed);
  const otherUnfinished = sections.continueWatching.filter((item) => item !== lead);
  const inProgressIds = new Set(sections.continueWatching.map((item) => item.media.id));
  const recent = sections.recentlyPlayed.filter((item) => !inProgressIds.has(item.media.id));
  const firstUse = !isLoading && !loadError && !sections.lastOpenedFolder &&
    !sections.continueWatching.length && !sections.recentlyPlayed.length;
  const viewHistory = <Button variant="ghost" size="sm" onClick={() => onNavigate("history")}>View history</Button>;
  const openActions = (
    <div className="flex gap-2">
      <Button variant={firstUse ? "primary" : "secondary"} onClick={() => void runOpenFolder()}>Open folder</Button>
      <Button variant="secondary" onClick={() => void runOpenFile()}>Open file</Button>
    </div>
  );
  const header = (
    <div className="flex items-center justify-between gap-4">
      <h1 className="text-xl font-semibold">Home</h1>
      {!firstUse && openActions}
    </div>
  );

  return (
    <section className="space-y-7 px-4 py-6 sm:px-6 lg:px-8" aria-label="Home">
      {topBar ? createPortal(header, topBar) : header}
      {actionError && (
        <div
          className="flex items-start justify-between gap-4 rounded-lg border border-luna-danger/30 bg-luna-danger/5 p-4 text-sm"
          role="alert"
        >
          <p>{actionError}</p>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setActionError(null)}
            aria-label="Dismiss message"
          >
            Dismiss
          </Button>
        </div>
      )}

      {loadError && (
        <div role="alert">
          <ErrorState
            title="Home could not be refreshed"
            description={describeHomeError(loadError)}
            action={
              <Button
                type="button"
                variant="secondary"
                onClick={() => void refresh()}
              >
                Try again
              </Button>
            }
          />
        </div>
      )}

      {firstUse && (
        <section className="max-w-xl py-8">
          <h2 className="text-2xl font-semibold">Open your first video</h2>
          <p className="mb-5 mt-2 text-sm text-luna-muted">Browse a local folder or play a single file. Luna remembers where you stopped.</p>
          {openActions}
        </section>
      )}

      {isLoading && !sections.recentlyPlayed.length && <HomeLoadingState />}
      {sections.continueWatching.length > 0 && (
        <section aria-label="Continue watching">
          <SectionHeader title="Continue watching" actions={recent.length === 0 ? viewHistory : undefined} />
          {lead && <HistoryCard key={lead.media.id} item={lead} featured onOpenMedia={openMedia} />}
          {otherUnfinished.map((item) => <HistoryCard key={item.media.id} item={item} onOpenMedia={openMedia} />)}
        </section>
      )}
      {recent.length > 0 && (
        <section aria-label="Recently played">
          <SectionHeader title="Recently played" actions={viewHistory} />
          {recent.map((item) => <HistoryCard key={item.media.id} item={item} onOpenMedia={openMedia} />)}
        </section>
      )}
      {sections.lastOpenedFolder && (
        <section aria-label="Last opened folder">
          <SectionHeader title="Last opened folder" />
          <button type="button" onClick={() => void openSavedFolder()} title={savedFolderLabel ?? undefined}
            className="flex max-w-full items-center gap-3 rounded-md py-2 text-left hover:underline focus-visible:outline-luna-accent">
            <FolderOpen size={20} className="shrink-0 text-luna-muted" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{displayFolderName(sections.lastOpenedFolder)}</span>
              <span className="block truncate text-xs text-luna-muted">{savedFolderLabel}</span>
            </span>
          </button>
        </section>
      )}
    </section>
  );
}
