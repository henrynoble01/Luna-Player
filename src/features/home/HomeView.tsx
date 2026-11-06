import { useCallback, useEffect, useRef, useState } from "react";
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
} from "../../services/tauriApi";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  ProgressBar,
  Skeleton,
} from "../../components/ui";
import { PageHeader, SectionHeader } from "../../components/layout";
import { displayFolderName } from "../library/libraryFormatters";
import {
  formatDuration,
  formatLastPlayedAt,
  getProgressPercent,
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

function HistoryCard({
  item,
  actionLabel,
  onOpenMedia,
}: {
  item: HistoryItem;
  actionLabel: string;
  onOpenMedia: HomeViewProps["onOpenMedia"];
}) {
  const progress = getProgressPercent(item);
  const available = item.media.available;
  const displayedActionLabel = item.playback.completed ? "Play" : actionLabel;

  return (
    <Card variant="highlighted" className="flex min-w-0 flex-col gap-4 p-4">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-medium" title={item.media.fileName}>
            {item.media.fileName}
          </h3>
          <p
            className="mt-1 truncate text-sm text-luna-muted"
            title={item.media.fileName}
          >
            {item.media.canonicalPath}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-luna-surface-raised px-2 py-1 text-xs text-luna-muted">
          {formatLastPlayedAt(item.playback.lastPlayedAt)}
        </span>
      </div>

      <div className="space-y-2">
        <ProgressBar value={progress} max={100} label="Playback progress" />
        <div className="flex items-center justify-between gap-3 text-xs text-luna-muted">
          <span>{available ? `${progress}% played` : "File unavailable"}</span>
          <span>
            {formatDuration(item.playback.durationMs || item.media.durationMs)}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        {!available && (
          <p className="text-sm text-luna-warning" role="status">
            This file may have been moved or the drive may be disconnected.
          </p>
        )}
        {available && <span aria-hidden="true" />}
        <Button
          type="button"
          variant="secondary"
          disabled={!available}
          aria-label={available
            ? `${displayedActionLabel} ${item.media.fileName}`
            : `${item.media.fileName} is unavailable`}
          onClick={() => {
            void onOpenMedia(item.media);
          }}
        >
          {available ? displayedActionLabel : "Unavailable"}
        </Button>
      </div>
    </Card>
  );
}

function SectionEmpty(
  { title, description }: { title: string; description: string },
) {
  return (
    <div className="rounded-xl border border-dashed border-luna-border p-6">
      <EmptyState title={title} description={description} compact />
    </div>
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

  const hasHistory = sections.continueWatching.length > 0 ||
    sections.recentlyPlayed.length > 0;

  return (
    <main className="space-y-8" aria-label="Home">
      <PageHeader
        title="Home"
        description="Pick up where you left off or open something new."
        actions={
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => void runOpenFolder()}
            >
              Open folder
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void runOpenFile()}
            >
              Open file
            </Button>
          </div>
        }
      />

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

      {!isLoading && !sections.lastOpenedFolder && (
        <Card className="overflow-hidden p-6 md:p-8">
          <div className="max-w-2xl space-y-4">
            <p className="text-sm font-medium uppercase tracking-[0.18em] text-luna-accent">
              Welcome to Luna
            </p>
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
              Your local media library, ready when you are.
            </h2>
            <p className="max-w-xl text-luna-muted">
              Choose a folder to browse your videos, or open one file directly.
              Luna keeps your library and playback history on this device.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="primary"
                onClick={() => void runOpenFolder()}
              >
                Choose a folder
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void runOpenFile()}
              >
                Open a file
              </Button>
            </div>
          </div>
        </Card>
      )}

      <section aria-label="Continue watching" className="space-y-4">
        <SectionHeader title="Continue watching" />
        {isLoading && sections.continueWatching.length === 0
          ? <HomeLoadingState />
          : sections.continueWatching.length > 0
          ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {sections.continueWatching.map((item) => (
                <HistoryCard
                  key={item.media.id}
                  item={item}
                  actionLabel="Resume"
                  onOpenMedia={openMedia}
                />
              ))}
            </div>
          )
          : (
            <SectionEmpty
              title="Nothing in progress"
              description="Videos you pause will appear here with a resume action."
            />
          )}
      </section>

      <section aria-label="Recently played" className="space-y-4">
        <SectionHeader
          title="Recently played"
          actions={
            <Button
              type="button"
              variant="ghost"
              onClick={() => onNavigate("history")}
            >
              View history
            </Button>
          }
        />
        {isLoading && sections.recentlyPlayed.length === 0
          ? <HomeLoadingState />
          : sections.recentlyPlayed.length > 0
          ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {sections.recentlyPlayed.map((item) => (
                <HistoryCard
                  key={item.media.id}
                  item={item}
                  actionLabel="Play"
                  onOpenMedia={openMedia}
                />
              ))}
            </div>
          )
          : (
            <SectionEmpty
              title="No recent plays"
              description="Your recently played media will show up here."
            />
          )}
      </section>

      <section aria-label="Last opened folder" className="space-y-4">
        <SectionHeader title="Last opened folder" />
        {sections.lastOpenedFolder
          ? (
            <Card variant="highlighted" className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h3 className="font-medium">Your saved library location</h3>
                <p
                  className="mt-1 truncate text-sm text-luna-muted"
                  title={displayFolderName(sections.lastOpenedFolder)}
                >
                  {sections.lastOpenedFolder}
                </p>
                <p className="mt-2 text-xs text-luna-muted">
                  If the drive is disconnected, choose another folder and Luna
                  will keep the rest of the page usable.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void openSavedFolder()}
              >
                Open / rescan
              </Button>
            </Card>
          )
          : (
            <SectionEmpty
              title="No folder selected"
              description="Choose a folder to make it your saved library location."
            />
          )}
      </section>

      {hasHistory && (
        <p className="text-xs text-luna-muted">
          Media stays local. File details update when Luna can reach the
          original path; unavailable entries can be removed from History.
        </p>
      )}
    </main>
  );
}
