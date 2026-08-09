import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { AppShell } from "../../src/components/layout/AppShell";
import { Sidebar } from "../../src/components/layout/Sidebar";
import { Button } from "../../src/components/ui/Button";

describe("desktop accessibility surface", () => {
  it("exposes named navigation, a current route, a main landmark, and keyboard buttons", () => {
    render(
      <MemoryRouter initialEntries={["/videos"]}>
        <AppShell onBeforeRouteChange={vi.fn()}>
          <h2>Library content</h2>
          <Button>Choose folder</Button>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.getByRole("complementary", { name: "Primary navigation" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Home" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Videos" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeEnabled();
  });

  it("keeps an accessible expand control in the collapsed rail", () => {
    const onToggleCollapse = vi.fn();

    render(
      <MemoryRouter initialEntries={["/videos"]}>
        <Sidebar collapsed onToggleCollapse={onToggleCollapse} />
      </MemoryRouter>,
    );

    const expandButton = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandButton).toBeInTheDocument();

    fireEvent.click(expandButton);
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);
  });
});
