import { ArrowDownToLine, X } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  getInstallerUrl,
  PLATFORM_RELEASES,
  type InstallerArtifact,
} from "../../data/releases";
import { useAppUi } from "../context/AppUiContext";
import { CopyButton } from "./CopyButton";

export function DownloadModal() {
  const { activeDownload, closeDownloadModal } = useAppUi();
  return activeDownload ? (
    <InstallerDialog
      key={activeDownload.id}
      installer={activeDownload}
      onDismiss={closeDownloadModal}
    />
  ) : null;
}

function InstallerDialog({
  installer,
  onDismiss,
}: {
  installer: InstallerArtifact;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const platform = PLATFORM_RELEASES[installer.platform];
  const cli = platform.cliCommands[0];

  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="download-dialog"
      aria-labelledby="download-title"
      onCancel={onDismiss}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onDismiss();
      }}
    >
      <div className="dialog-head">
        <p className="package-spec">
          {platform.name} · {installer.archLabel}
        </p>
        <button
          className="icon-action"
          type="button"
          onClick={onDismiss}
          aria-label="Close download dialog"
        >
          <X size={19} />
        </button>
      </div>
      <h2 id="download-title" className="section-title">
        {installer.label}
      </h2>
      <p className="installer-meta">{installer.notes}</p>
      <div className="dialog-file">
        <code>{installer.fileName}</code>
        <a
          className="primary-action"
          href={getInstallerUrl(installer.fileName)}
          download={installer.fileName}
        >
          <ArrowDownToLine size={16} /> Download {installer.format} ·{" "}
          {installer.sizeLabel}
        </a>
      </div>
      <div className="verification">
        <div>
          <h3>SHA-256 checksum</h3>
          <CopyButton value={installer.sha256} label="Copy SHA-256 checksum" />
        </div>
        <code>{installer.sha256}</code>
      </div>
      {cli && (
        <div className="verification">
          <div>
            <h3>Install with {cli.label}</h3>
            <CopyButton
              value={cli.command}
              label={`Copy ${cli.label} command`}
            />
          </div>
          <code>{cli.command}</code>
        </div>
      )}
    </dialog>
  );
}
