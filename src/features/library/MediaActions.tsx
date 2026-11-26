import { useRef } from "react";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { CheckSquare, FolderOpen, Info, Play, Trash2 } from "lucide-react";
import { LibraryContextMenu } from "./LibraryContextMenu";
import { formatBytes, formatDate, formatDisplayPath, formatDuration, formatResolution } from "./libraryFormatters";
import type { useMediaActions } from "./useMediaActions";

export function MediaActions({ actions }: { actions: ReturnType<typeof useMediaActions> }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { menu, info, pendingDelete } = actions;
  const deleteCount = actions.menuDeleteTargets.filter((item) => item.available).length;
  const details = info ? [
    ["Name", info.fileName],
    ["Location", formatDisplayPath(info.canonicalPath)],
    ["Type", `${info.extension.toUpperCase()} ${info.mediaType}`],
    ["Size", formatBytes(info.sizeBytes)],
    ...(info.mediaType === "video" ? [["Duration", formatDuration(info.durationMs)]] : []),
    ["Resolution", formatResolution(info.width, info.height)],
    ["Modified", formatDate(info.modifiedAt)],
    ["Availability", info.available ? "Available" : "File unavailable"],
  ] : [];

  return <>
    {actions.selectionMode && (
      <div role="toolbar" aria-label="Selected files" className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-luna-border bg-luna-surface px-3 py-2">
        <span className="mr-auto text-sm" role="status">{actions.selected.length} selected</span>
        <Button size="sm" variant="ghost" onClick={actions.selectAll}>Select all</Button>
        <Button size="sm" variant="ghost" disabled={actions.selected.length !== 1} onClick={() => actions.showInfo(actions.selected[0])}>Info</Button>
        <Button size="sm" variant="ghost" className="text-luna-danger" disabled={!actions.selected.some((item) => item.available)} onClick={() => actions.requestDelete(actions.selected)}>Delete</Button>
        <Button size="sm" onClick={actions.clearSelection}>Done</Button>
      </div>
    )}
    <span className="sr-only" role="status">{actions.notice}</span>
    {menu && <LibraryContextMenu target={menu} name={menu.media.fileName} onClose={actions.closeMenu}
      items={[
        { label: menu.media.mediaType === "video" ? "Play" : "Open", icon: Play, disabled: !menu.media.available, action: () => actions.open(menu.media) },
        { label: actions.cardInteractions.selectedMediaIds.has(menu.media.id) ? "Deselect" : "Select", icon: CheckSquare, action: () => actions.cardInteractions.onToggleSelection(menu.media) },
        { label: "Show in folder", icon: FolderOpen, action: () => void actions.reveal(menu.media) },
        { label: "Info", icon: Info, action: () => actions.showInfo(menu.media) },
        { label: deleteCount > 1 ? `Delete ${deleteCount} selected files…` : "Delete…", icon: Trash2, danger: true, disabled: !menu.media.available, action: () => actions.requestDelete(actions.menuDeleteTargets) },
      ]} />}
    <Dialog open={info !== null} onClose={actions.closeInfo} title="File info"
      className="max-h-[calc(100vh-2rem)] overflow-y-auto"
      footer={<Button onClick={actions.closeInfo}>Close</Button>}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm">
        {details.map(([label, value]) => <div key={label} className="contents">
          <dt className="text-luna-muted">{label}</dt><dd className="m-0 select-text wrap-anywhere">{value}</dd>
        </div>)}
      </dl>
    </Dialog>
    <Dialog open={pendingDelete.length > 0} onClose={actions.cancelDelete}
      title={pendingDelete.length === 1 ? "Delete this file?" : `Delete ${pendingDelete.length} files?`}
      description="The files will be moved to the Recycle Bin. You can restore them from there."
      initialFocusRef={cancelRef} closeOnEscape={!actions.deleting} closeOnOverlayClick={!actions.deleting} showCloseButton={!actions.deleting}
      footer={<>
        <Button ref={cancelRef} disabled={actions.deleting} onClick={actions.cancelDelete}>Cancel</Button>
        <Button variant="danger" loading={actions.deleting} onClick={() => void actions.confirmDelete()}>{actions.deleting ? "Moving…" : "Move to Recycle Bin"}</Button>
      </>}>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-sm text-luna-muted">
        {pendingDelete.map((item) => <li key={item.id} className="wrap-break-word">{item.fileName}</li>)}
      </ul>
      {actions.deleteError && <p role="alert" className="mt-4 max-h-36 overflow-y-auto whitespace-pre-wrap wrap-break-word text-sm text-luna-danger">{actions.deleteError}</p>}
    </Dialog>
    <Dialog open={actions.error !== null} onClose={actions.closeError} title="Couldn’t open the folder"
      footer={<Button onClick={actions.closeError}>Close</Button>}>
      <p className="text-sm text-luna-muted">{actions.error}</p>
    </Dialog>
  </>;
}
