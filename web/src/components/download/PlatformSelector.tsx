import { ArrowDownToLine } from "lucide-react";
import { useState } from "react";
import { PLATFORM_RELEASES, type PlatformId } from "../../data/releases";
import { useAppUi } from "../context/AppUiContext";
import { CopyButton } from "./CopyButton";

const PLATFORMS = Object.keys(PLATFORM_RELEASES) as PlatformId[];

export function PlatformSelector({
  initialPlatform,
}: {
  initialPlatform?: PlatformId;
}) {
  const { detectedPlatform, openDownloadModal } = useAppUi();
  const [selectedPlatform, setSelectedPlatform] = useState(
    initialPlatform ?? detectedPlatform,
  );
  const release = PLATFORM_RELEASES[selectedPlatform];

  return (
    <div>
      <div
        role="tablist"
        aria-label="Operating system"
        className="platform-tabs"
        onKeyDown={(event) => {
          const index = PLATFORMS.indexOf(selectedPlatform);
          let next: PlatformId;
          switch (event.key) {
            case "ArrowRight":
              next = PLATFORMS[(index + 1) % PLATFORMS.length];
              break;
            case "ArrowLeft":
              next =
                PLATFORMS[(index + PLATFORMS.length - 1) % PLATFORMS.length];
              break;
            case "Home":
              next = PLATFORMS[0];
              break;
            case "End":
              next = PLATFORMS[PLATFORMS.length - 1];
              break;
            default:
              return;
          }
          event.preventDefault();
          setSelectedPlatform(next);
          document.getElementById(`platform-${next}`)?.focus();
        }}
      >
        {PLATFORMS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`platform-${id}`}
            aria-selected={id === selectedPlatform}
            aria-controls="installer-list"
            tabIndex={id === selectedPlatform ? 0 : -1}
            onClick={() => setSelectedPlatform(id)}
          >
            {PLATFORM_RELEASES[id].name}
          </button>
        ))}
      </div>
      <section
        role="tabpanel"
        id="installer-list"
        aria-labelledby={`platform-${selectedPlatform}`}
        className="installer-list"
      >
        <h2 className="section-title">Luna Player for {release.name}</h2>
        <p className="installer-meta">
          {release.minOs} · {release.gpuBackend}
        </p>
        <ul>
          {release.installers.map((installer) => (
            <li key={installer.id} className="installer-row">
              <div>
                <h3>{installer.label}</h3>
                <p>{installer.notes}</p>
              </div>
              <span className="package-spec">
                {installer.archLabel}
                <br />
                {installer.sizeLabel}
              </span>
              <button
                type="button"
                className={
                  installer.recommended ? "primary-action" : "secondary-action"
                }
                onClick={() => openDownloadModal(installer)}
              >
                <ArrowDownToLine size={16} /> Download {installer.format}
              </button>
            </li>
          ))}
        </ul>
        <h3 className="command-heading">Install from the terminal</h3>
        {release.cliCommands.map((cli) => (
          <div className="command-row" key={cli.id}>
            <span>{cli.label}</span>
            <code>{cli.command}</code>
            <CopyButton
              value={cli.command}
              label={`Copy ${cli.label} command`}
            />
          </div>
        ))}
      </section>
    </div>
  );
}
