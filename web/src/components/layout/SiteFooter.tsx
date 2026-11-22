import { Link } from "@tanstack/react-router";
import { LATEST_VERSION } from "../../data/releases";
import { LunaMark } from "../icons/LunaLogo";

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-width footer-inner">
        <Link to="/" className="wordmark">
          <LunaMark className="size-6" /> Luna Player
        </Link>
        <nav aria-label="Footer navigation">
          <Link to="/features">Features</Link>
          <Link to="/download">Downloads</Link>
          <Link to="/releases">Release notes · v{LATEST_VERSION}</Link>
        </nav>
      </div>
    </footer>
  );
}
