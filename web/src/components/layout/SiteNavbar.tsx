import { Link } from "@tanstack/react-router";
import { Menu, Moon, Sun, X } from "lucide-react";
import { useRef, useState } from "react";
import { useAppUi } from "../context/AppUiContext";
import { LunaMark } from "../icons/LunaLogo";

const NAV_LINKS = [
  { to: "/", label: "Overview" },
  { to: "/features", label: "Features" },
  { to: "/download", label: "Downloads" },
  { to: "/releases", label: "Releases" },
] as const;

export function SiteNavbar() {
  const { theme, toggleTheme } = useAppUi();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <header
      className="site-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          menuButton.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <div className="site-width header-inner">
        <Link to="/" className="wordmark" onClick={() => setOpen(false)}>
          <LunaMark className="size-8" />
          <span>Luna Player</span>
        </Link>
        <nav
          id="site-nav"
          className={open ? "site-nav is-open" : "site-nav"}
          aria-label="Main navigation"
        >
          {NAV_LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              activeOptions={{ exact: true }}
              onClick={() => setOpen(false)}
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="header-controls">
          <button
            type="button"
            className="icon-action"
            onClick={toggleTheme}
            aria-label={
              theme === "dark"
                ? "Switch to light theme"
                : "Switch to dark theme"
            }
          >
            {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button
            type="button"
            ref={menuButton}
            className="icon-action menu-toggle"
            aria-label={open ? "Close navigation menu" : "Open navigation menu"}
            aria-controls="site-nav"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      </div>
    </header>
  );
}
