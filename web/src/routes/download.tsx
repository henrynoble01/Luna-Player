import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PlatformSelector } from "../components/download/PlatformSelector";
import { LATEST_VERSION, PLATFORM_RELEASES } from "../data/releases";

export const Route = createFileRoute("/download")({ component: DownloadPage });

const REQUIREMENTS = [
  {
    platform: PLATFORM_RELEASES.windows,
    arch: "x64 or ARM64",
    graphics: "Direct3D 11 and WebView2",
    disk: "140 MB",
  },
  {
    platform: PLATFORM_RELEASES.macos,
    arch: "Apple Silicon or Intel",
    graphics: "Metal and VideoToolbox",
    disk: "130 MB",
  },
  {
    platform: PLATFORM_RELEASES.linux,
    arch: "x86_64",
    graphics: "Vulkan or OpenGL with VA-API or NVDEC",
    disk: "145 MB",
  },
];

function DownloadPage() {
  return (
    <div className="site-width inner-page">
      <header className="page-intro">
        <h1>Download Luna Player</h1>
        <p>
          Choose an installer for your desktop.{" "}
          <Link to="/releases">What’s new in v{LATEST_VERSION}?</Link>
        </p>
      </header>
      <PlatformSelector />
      <section className="requirements">
        <h2 className="section-title">System requirements</h2>
        <div className="requirements-grid">
          {REQUIREMENTS.map(({ platform, arch, graphics, disk }) => (
            <div key={platform.id}>
              <h3>{platform.name}</h3>
              <p>{platform.minOs}</p>
              <p>
                {arch} · {graphics}
              </p>
              <p>About {disk} installed</p>
            </div>
          ))}
        </div>
        <Link to="/releases" className="text-action">
          Bundled playback components <ArrowRight size={15} />
        </Link>
      </section>
    </div>
  );
}
