import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowDownToLine, ArrowRight, ArrowUpRight, Film } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAppUi } from "../components/context/AppUiContext";
import {
  getInstallerUrl,
  LATEST_VERSION,
  PLATFORM_RELEASES,
} from "../data/releases";

export const Route = createFileRoute("/")({ component: HomePage });

const GUIDE = [
  {
    title: "Picture",
    detail: "Compare upscaling presets on the same frame.",
    hash: "upscaler-lab",
  },
  {
    title: "Sound",
    detail: "Hear how five equalizer bands shape a test tone.",
    hash: "audio-lab",
  },
  {
    title: "Subtitles",
    detail: "See captions move as playback controls appear.",
    hash: "subtitle-lab",
  },
  {
    title: "Library",
    detail: "Browse a folder and resume a film from its saved position.",
    hash: "app-frame",
  },
];

function HomePage() {
  const { detectedPlatform, triggerQuickDownload } = useAppUi();
  const release = PLATFORM_RELEASES[detectedPlatform];
  const installer =
    release.installers.find((item) => item.recommended) ??
    release.installers[0];
  const [mediaFailed, setMediaFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    // The poster and media request can finish before React attaches its handlers.
    if (video.current?.error) setMediaFailed(true);
  }, []);

  return (
    <div className="site-width">
      <section className="screening-room" aria-labelledby="home-title">
        <div className="screening-intro">
          <h1 id="home-title">Your desktop cinema</h1>
          <p>
            A video player for your own collection. Open a folder, tune the
            sound and pick up a film where you left off.
          </p>
          <div className="download-actions">
            <a
              className="primary-action"
              href={getInstallerUrl(installer.fileName)}
              download={installer.fileName}
              aria-haspopup="dialog"
              onClick={(event) => {
                if (
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                event.preventDefault();
                triggerQuickDownload();
              }}
            >
              <ArrowDownToLine size={18} aria-hidden="true" /> Download for{" "}
              {release.name}
            </a>
            <Link to="/download" className="text-action">
              All installers <ArrowRight size={15} />
            </Link>
          </div>
          <p className="build-details">
            v{LATEST_VERSION} · {installer.archLabel} · {installer.sizeLabel}
          </p>
        </div>

        <figure className="feature-film">
          <div className="film-window">
            <div className="film-titlebar">
              <span>
                <Film size={16} aria-hidden="true" />
                earthrise.mp4
              </span>
              <span>720p · 30 fps</span>
            </div>
            {mediaFailed ? (
              <div className="film-error">
                <p>The preview couldn’t load.</p>
                <button
                  className="text-action"
                  type="button"
                  onClick={() => setMediaFailed(false)}
                >
                  Retry preview
                </button>
              </div>
            ) : (
              <video
                ref={video}
                controls
                playsInline
                preload="metadata"
                width="1280"
                height="720"
                aria-label="Earthrise, a silent 24-second preview of Earth above the Moon"
                poster="/assets/earthrise.jpg"
                src="/assets/earthrise.mp4"
                onError={() => setMediaFailed(true)}
              />
            )}
          </div>
          <figcaption>
            <span>Earthrise</span>
            <a href="https://svs.gsfc.nasa.gov/4593/">
              NASA’s Scientific Visualization Studio{" "}
              <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </figcaption>
        </figure>
      </section>

      <section className="player-guide" aria-labelledby="guide-heading">
        <div>
          <h2 className="section-title" id="guide-heading">
            Inside the player
          </h2>
          <Link to="/features" className="text-action">
            Explore all features <ArrowRight size={16} />
          </Link>
        </div>
        <ul className="guide-index">
          {GUIDE.map((entry) => (
            <li key={entry.hash}>
              <Link to="/features" hash={entry.hash}>
                <strong>{entry.title}</strong>
                <span>{entry.detail}</span>
                <ArrowUpRight size={19} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
