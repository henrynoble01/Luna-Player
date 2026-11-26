import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FolderItem, MediaItem } from "../../types";
import type { FolderMenuTarget } from "./contextMenuTrigger";
import { normalizeCommandError, openContainingFolder, recycleMedia } from "../../services/tauriApi";
import type { MediaMenuTarget } from "./MediaCard";

export function useMediaActions({ media, folders, scope, onOpen, onRefresh }: {
  media: MediaItem[];
  folders?: FolderItem[];
  scope: string | null;
  onOpen: (media: MediaItem) => void;
  onRefresh: () => void;
}) {
  const [target, setMenu] = useState<MediaMenuTarget | FolderMenuTarget | null>(null);
  const menu = target && "media" in target ? target : null;
  const folderMenu = target && "folder" in target ? target : null;
  const [info, setInfo] = useState<MediaItem | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<MediaItem[]>([]);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const selected = useMemo(() => media.filter((item) => selectedIds.has(item.id)), [media, selectedIds]);
  const selectedMediaIds = useMemo(() => new Set(selected.map((item) => item.id)), [selected]);

  useEffect(() => {
    setMenu(null);
    setInfo(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
    setPendingDelete([]);
    setError(null);
    setNotice("");
  }, [scope]);

  // Filtering or a filesystem refresh must not leave hidden files selected.
  useEffect(() => {
    const visibleIds = new Set(media.map((item) => item.id));
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => visibleIds.has(id)));
      return next.size === current.size ? current : next;
    });
    setMenu((current) => {
      if (!current) return null;
      if ("media" in current) return visibleIds.has(current.media.id) ? current : null;
      return current.current || folders?.some((folder) => folder.canonicalPath === current.folder.canonicalPath) ? current : null;
    });
  }, [media, folders]);

  const closeMenu = useCallback(() => {
    target?.trigger.focus({ preventScroll: true });
    setMenu(null);
  }, [target]);
  const closeInfo = useCallback(() => setInfo(null), []);
  const closeError = useCallback(() => setError(null), []);
  const cancelDelete = useCallback(() => {
    if (!deletingRef.current) {
      setPendingDelete([]);
      setDeleteError(null);
    }
  }, []);
  const toggleSelection = useCallback((item: MediaItem) => {
    setSelectionMode(true);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);
  const requestDelete = (items: MediaItem[]) => {
    setDeleteError(null);
    setPendingDelete(items.filter((item) => item.available));
  };
  const reveal = async (item: { canonicalPath: string }) => {
    try {
      await openContainingFolder(item.canonicalPath);
    } catch (failure) {
      setError(normalizeCommandError(failure).message);
    }
  };
  const confirmDelete = async () => {
    if (deletingRef.current || pendingDelete.length === 0) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    const failed: MediaItem[] = [];
    const errors: string[] = [];
    const removed = new Set<string>();
    try {
      for (const item of pendingDelete) {
        try {
          await recycleMedia({ id: item.id, canonicalPath: item.canonicalPath, sizeBytes: item.sizeBytes, modifiedAt: item.modifiedAt });
          removed.add(item.id);
        } catch (failure) {
          failed.push(item);
          errors.push(`${item.fileName}: ${normalizeCommandError(failure).message}`);
        }
      }
      setSelectedIds((current) => new Set([...current].filter((id) => !removed.has(id))));
      setPendingDelete(failed);
      setDeleteError(errors.length ? errors.join("\n") : null);
      if (removed.size) setNotice(`${removed.size} ${removed.size === 1 ? "file moved" : "files moved"} to the Recycle Bin.`);
      if (failed.length === 0) clearSelection();
      onRefresh();
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };
  const menuDeleteTargets = menu && selectedMediaIds.has(menu.media.id) ? selected : menu ? [menu.media] : [];

  return {
    menu, folderMenu, openFolderMenu: setMenu, info, selectionMode, selected, pendingDelete, deleting, deleteError, error, notice,
    closeMenu, closeInfo, closeError, cancelDelete, clearSelection, requestDelete, confirmDelete, reveal,
    showInfo: setInfo,
    open: onOpen,
    menuDeleteTargets,
    selectAll: () => setSelectedIds(new Set(media.map((item) => item.id))),
    cardInteractions: { selectionMode, selectedMediaIds, onToggleSelection: toggleSelection, onContextMenu: setMenu },
  };
}
