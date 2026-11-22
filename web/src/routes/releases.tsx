import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowDownToLine, ArrowRight } from "lucide-react";
import { useAppUi } from "../components/context/AppUiContext";
import { PLATFORM_RELEASES, RELEASE_HISTORY } from "../data/releases";

export const Route = createFileRoute("/releases")({ component: ReleasesPage });

function ReleasesPage() {
  const { openDownloadModal } = useAppUi();
  return (
    <div className="site-width inner-page">
      <header className="page-intro">
        <h1>Release notes</h1>
      </header>
      {RELEASE_HISTORY.map((release) => (
        <article key={release.version} className="release-entry">
          <header className="release-stamp">
            <time dateTime={release.releaseDate}>
              {new Intl.DateTimeFormat("en", {
                dateStyle: "long",
                timeZone: "UTC",
              }).format(new Date(release.releaseDate))}
            </time>
            <h2 className="section-title">v{release.version}</h2>
            <p>{release.codename}</p>
          </header>
          <div className="release-body">
            <p className="release-summary">{release.summary}</p>
            <ul className="release-changes">
              {release.highlights.map((item) => (
                <li key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.detail}</p>
                </li>
              ))}
            </ul>
            <h3 className="section-title">Bundled components</h3>
            <table className="manifest">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Version</th>
                  <th>Role</th>
                </tr>
              </thead>
              <tbody>
                {release.engineManifest.map((row) => (
                  <tr key={row.component}>
                    <th scope="row">{row.component}</th>
                    <td>{row.version}</td>
                    <td>{row.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="package-heading">
              <h3 className="section-title">Packages</h3>
              <Link to="/download" className="text-action">
                Compare installers <ArrowRight size={15} />
              </Link>
            </div>
            <ul className="package-links">
              {Object.values(PLATFORM_RELEASES).flatMap((platform) =>
                platform.installers.map((installer) => (
                  <li key={installer.id}>
                    <button
                      type="button"
                      onClick={() => openDownloadModal(installer)}
                    >
                      <span>{installer.fileName}</span>
                      <small>{installer.sizeLabel}</small>
                      <ArrowDownToLine size={16} />
                    </button>
                  </li>
                )),
              )}
            </ul>
          </div>
        </article>
      ))}
    </div>
  );
}
