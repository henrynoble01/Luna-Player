import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, FolderOpen, Info, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { getFolderInfo, normalizeCommandError, recycleFolder } from "../../services/tauriApi";
import type { FolderInfo, FolderItem } from "../../types";
import { formatBytes, formatDate, formatDisplayPath } from "./libraryFormatters";
import { LibraryContextMenu } from "./LibraryContextMenu";
import type { FolderMenuTarget } from "./contextMenuTrigger";
import type { RecycledFolder } from "./libraryTypes";

interface FolderActionsProps {
  menu: FolderMenuTarget | null;
  closeMenu: () => void;
  open: (folder: FolderItem) => void;
  reveal: (folder: FolderItem) => void;
  onRecycled: (folder: RecycledFolder) => void;
}

function isRoot(path: string) {
  const clean = formatDisplayPath(path).replace(/\\/g, "/").replace(/\/+$/, "");
  return !clean || /^[a-z]:$/i.test(clean) || /^\/\/[^/]+\/[^/]+$/.test(clean);
}

export function FolderActions({ menu, closeMenu, open, reveal, onRecycled }: FolderActionsProps) {
  const [dialog, setDialog] = useState<{ target: FolderMenuTarget; mode: "info" | "delete" } | null>(null);
  const close = useCallback(() => setDialog(null), []);
  return <>
    {menu && <LibraryContextMenu target={menu} name={menu.folder.name} onClose={closeMenu} items={[
      ...(menu.current ? [] : [{ label: "Open folder", icon: FolderOpen, action: () => open(menu.folder) }]),
      { label: "Open in Explorer", icon: ExternalLink, action: () => reveal(menu.folder) },
      { label: "Info", icon: Info, action: () => setDialog({ target: menu, mode: "info" }) },
      { label: "Delete…", icon: Trash2, danger: true, disabled: isRoot(menu.folder.canonicalPath),
        action: () => setDialog({ target: menu, mode: "delete" }) },
    ]} />}
    {dialog && <FolderDialog {...dialog} onClose={close} onRecycled={onRecycled} />}
  </>;
}

function FolderDialog({ target, mode, onClose, onRecycled }: {
  target: FolderMenuTarget;
  mode: "info" | "delete";
  onClose: () => void;
  onRecycled: FolderActionsProps["onRecycled"];
}) {
  const { folder } = target;
  const deleting = mode === "delete";
  const [info, setInfo] = useState<FolderInfo | null>(null);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    getFolderInfo(folder.canonicalPath, !deleting).then(
      (result) => { if (active) setInfo(result); },
      (failure) => { if (active) setError(normalizeCommandError(failure).message); },
    );
    return () => { active = false; mounted.current = false; };
  }, [deleting, folder.canonicalPath]);

  async function confirm() {
    if (busy.current || !info?.recycleReference) return;
    busy.current = true;
    setMoving(true);
    setError("");
    try {
      const parent = await recycleFolder(info.recycleReference);
      if (mounted.current) {
        onClose();
        onRecycled({ path: info.recycleReference.canonicalPath, parent, wasOpen: Boolean(target.current) });
      }
    } catch (failure) {
      if (mounted.current) setError(normalizeCommandError(failure).message);
    } finally {
      busy.current = false;
      if (mounted.current) setMoving(false);
    }
  }

  const details = [
    ["Name", folder.name],
    ["Location", formatDisplayPath(info?.canonicalPath ?? folder.canonicalPath)],
    ...(!deleting && info ? [
      ["Last modified", formatDate(info.modifiedAt)],
      ["Size", formatBytes(info.sizeBytes)],
      ["Files", String(info.files)],
      ["Subfolders", String(info.folders)],
    ] : []),
  ];
  return <Dialog open onClose={onClose} title={deleting ? "Delete this folder?" : "Folder info"}
    description={deleting ? "This folder and everything inside it, including all files and subfolders, will be moved to the Recycle Bin." : undefined}
    initialFocusRef={cancelRef} closeOnEscape={!moving} closeOnOverlayClick={!moving} showCloseButton={!moving}
    footer={<>
      <Button ref={cancelRef} disabled={moving} onClick={onClose}>{deleting ? "Cancel" : "Close"}</Button>
      {deleting && <Button variant="danger" disabled={!info?.recycleReference || moving} onClick={() => void confirm()}>
        {moving ? "Moving…" : "Move to Recycle Bin"}
      </Button>}
    </>}>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm">
      {details.map(([label, value]) => <div key={label} className="contents">
        <dt className="text-luna-muted">{label}</dt><dd className="m-0 select-text wrap-anywhere">{value}</dd>
      </div>)}
    </dl>
    {!info && !error && <p role="status" className="mt-3 text-sm text-luna-muted">Reading folder details…</p>}
    {deleting && info && !info.recycleReference && <p role="status" className="mt-3 text-sm">This folder cannot be moved to the Recycle Bin.</p>}
    {error && <p role="alert" className="mt-3 text-sm text-luna-danger">{error}</p>}
  </Dialog>;
}
