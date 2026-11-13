import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { AppShell } from "../../src/components/layout/AppShell";
import { Sidebar } from "../../src/components/layout/Sidebar";
import { Button } from "../../src/components/ui/Button";

describe("desktop accessibility surface", () => {
  it("keeps navigation in the bottom menu with a current route and no sidebar logo", () => {
    const router = createMemoryRouter([
      {
        path: "/library",
        handle: { route: "library", title: "Library" },
        element: (
          <AppShell onBeforeRouteChange={vi.fn()}>
            <h2>Library content</h2>
            <Button>Choose folder</Button>
          </AppShell>
        ),
      },
    ], { initialEntries: ["/library"] });

    render(
      <RouterProvider router={router} />,
    );

    expect(screen.getByRole("complementary", { name: "Primary navigation" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Home" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Library" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Folders" })).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Luma Player" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeEnabled();
    expect(screen.getByRole("complementary", { name: "Primary navigation" })).toHaveClass("w-16");
    expect(screen.queryByRole("button", { name: /Expand sidebar|Collapse sidebar|Toggle navigation/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open app menu" }));
    expect(screen.getByRole("menuitem", { name: "Home" })).toHaveAttribute("href", "/home");
    expect(screen.getByRole("menuitem", { name: "Library" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("menuitem", { name: "Folders" })).toHaveAttribute("href", "/folders");
    expect(screen.getByRole("menuitem", { name: "History" })).toHaveAttribute("href", "/history");
    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveAttribute("href", "/settings");
  });

  it("keeps an accessible expand control in the collapsed player rail", () => {
    const onToggleCollapse = vi.fn();

    render(
      <MemoryRouter initialEntries={["/library"]}>
        <Sidebar playerMode collapsed onToggleCollapse={onToggleCollapse} />
      </MemoryRouter>,
    );

    const expandButton = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandButton).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Luma Player" })).not.toBeInTheDocument();

    fireEvent.click(expandButton);
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);
  });

  it("toggles between collapse and expand controls in the sidebar header", () => {
    const onToggleCollapse = vi.fn();

    const { rerender } = render(
      <MemoryRouter initialEntries={["/library"]}>
        <Sidebar playerMode collapsed={false} onToggleCollapse={onToggleCollapse} />
      </MemoryRouter>,
    );

    const collapseButton = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapseButton).toBeInTheDocument();
    fireEvent.click(collapseButton);
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter initialEntries={["/library"]}>
        <Sidebar playerMode collapsed={true} onToggleCollapse={onToggleCollapse} />
      </MemoryRouter>,
    );

    const expandButton = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandButton).toBeInTheDocument();
    fireEvent.click(expandButton);
    expect(onToggleCollapse).toHaveBeenCalledTimes(2);
  });

  it("opens the queue for each playback visit and locks browsing to a compact rail", () => {
    function RouteShell() {
      const [playerMode, setPlayerMode] = useState(false);
      return <>
        <button onClick={() => setPlayerMode(true)}>Open video</button>
        <button onClick={() => setPlayerMode(false)}>Return to browsing</button>
        <AppShell playerMode={playerMode}><div>Page content</div></AppShell>
      </>;
    }
    const router = createMemoryRouter([{
      path: "/library",
      element: <RouteShell />,
    }], { initialEntries: ["/library"] });
    render(<RouterProvider router={router} />);

    for (let visit = 0; visit < 2; visit += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Open video" }));
      expect(screen.getByRole("complementary", { name: "Player sidebar" })).toHaveClass("w-72");
      fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
      expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Return to browsing" }));
      expect(screen.getByRole("complementary", { name: "Primary navigation" })).toHaveClass("w-16");
      expect(screen.queryByRole("button", { name: /Expand sidebar|Collapse sidebar|Toggle navigation|Show playback queue/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open app menu" })).toBeEnabled();
    }
  });
});
