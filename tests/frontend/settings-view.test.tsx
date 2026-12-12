import { transferableAbortController } from "node:util";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { AppShell } from "../../src/components/layout/AppShell";
import { SettingsView } from "../../src/features/settings/SettingsView";
import { SettingsPage } from "../../src/routes/SettingsPage";
import { clearHistory } from "../../src/services/tauriApi";

describe("Settings navigation", () => {
  afterEach(() => vi.unstubAllGlobals());

  function openRoute(path: string) {
    vi.stubGlobal("AbortController", function () { return transferableAbortController(); });
    const router = createMemoryRouter([{
      element: <AppShell customHeader><Outlet /></AppShell>,
      children: [
        { path: "/settings", element: <SettingsPage /> },
        { path: "*", element: <p>Previous page</p> },
      ],
    }], { initialEntries: [path] });
    render(<RouterProvider router={router} />);
    return router;
  }

  function selectSettings() {
    fireEvent.click(screen.getByRole("button", { name: "Open app menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
  }

  it.each(["/home", "/history", "/library/folder?path=Videos%2FTrips", "/player?path=movie.mp4"])(
    "returns from the fixed header to %s", async (path) => {
      const router = openRoute(path);
      const previous = router.state.location;
      selectSettings();
      const title = await screen.findByRole("heading", { name: "Settings", level: 1 });
      const back = within(screen.getByRole("banner")).getByRole("button", { name: "Go back" });
      expect(title.previousElementSibling).toBe(back);
      expect(screen.queryByRole("button", { name: "Back to library" })).not.toBeInTheDocument();
      fireEvent.click(back);
      await waitFor(() => expect(router.state.location).toEqual(previous));
    },
  );

  it("falls back to Library on direct visits even after reselecting Settings", async () => {
    const router = openRoute("/settings");
    selectSettings();
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/library"));
    expect(router.state.historyAction).toBe("REPLACE");
  });
});

function renderSettings() {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onChanged = vi.fn();
  const onTheme = vi.fn();
  const router = createMemoryRouter([{
    path: "/settings", handle: { route: "settings", title: "Settings" },
    element: <AppShell customHeader title="Settings"><SettingsView settings={DEFAULT_SETTINGS}
      onSaveSettings={onSave} onSettingsChanged={onChanged} onThemeChange={onTheme} /></AppShell>,
  }], { initialEntries: ["/settings"] });
  render(<RouterProvider router={router} />);
  return { onSave, onChanged, onTheme };
}

it("keeps one Settings heading and lets changed preferences save from the fixed header", async () => {
  const { onSave, onChanged, onTheme } = renderSettings();
  expect(screen.getAllByRole("heading", { name: "Settings", level: 1 })).toHaveLength(1);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(screen.getByRole("main")).not.toContainElement(save);
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Dark", exact: true }));
  expect(onTheme).toHaveBeenLastCalledWith("dark");
  fireEvent.click(screen.getByRole("button", { name: "List", exact: true }));
  fireEvent.change(screen.getByRole("combobox", { name: "Density" }), { target: { value: "compact" } });
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  fireEvent.click(save);
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ theme: "dark", viewMode: "list", density: "compact" })));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(save).toBeDisabled();
});

it("keeps history clearing behind confirmation and preserves the requested privacy copy", async () => {
  renderSettings();
  expect(screen.getByText(/Nothing in this app sends your library to a server\./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear history", exact: true }));
  const dialog = screen.getByRole("dialog", { name: "Clear playback history?" });
  expect(clearHistory).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Keep history" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(clearHistory).not.toHaveBeenCalled();
});

it("defaults Recycle Bin videos to hidden and saves an explicit opt-in", async () => {
  const { onSave } = renderSettings();
  const toggle = screen.getByRole("switch", { name: /Show Recycle Bin videos/ });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ includeRecycleBin: true })));
  expect(toggle).toHaveAttribute("aria-checked", "true");
});

it("defaults skip animation to on and saves the toggle in either direction", async () => {
  const { onChanged, onSave } = renderSettings();
  const toggle = screen.getByRole("switch", { name: "Skip animation" });
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(toggle).toHaveAttribute("aria-checked", "true");

  for (const enabled of [false, true]) {
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", String(enabled));
    fireEvent.click(save);
    await waitFor(() => expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ skipAnimation: enabled })));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ skipAnimation: enabled }));
  }
});

it("preserves automatically saved equalizer and upscale settings when saving an existing Settings draft", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onChanged = vi.fn();
  const props = { onSaveSettings: onSave, onSettingsChanged: onChanged };
  const view = render(<SettingsView settings={DEFAULT_SETTINGS} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Dark", exact: true }));
  view.rerender(<SettingsView settings={{ ...DEFAULT_SETTINGS, equalizerGains: [-12, -4, 2, 8, 12], upscalePreset: "balanced", libraryBrowseMode: "all" }} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({
    theme: "dark", equalizerGains: [-12, -4, 2, 8, 12], upscalePreset: "balanced", libraryBrowseMode: "all",
  })));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ equalizerGains: [-12, -4, 2, 8, 12], upscalePreset: "balanced" }));
});

it("lets the user select Off, Balanced, or Auto GPU upscaling and saves the choice", async () => {
  const { onSave, onChanged } = renderSettings();
  expect(screen.getByRole("button", { name: "Off", exact: true })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Auto", exact: true }));
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ upscalePreset: "auto" })));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ upscalePreset: "auto" }));
});

it("lets the user toggle Noise reduction and Dialogue clarity and saves both preferences", async () => {
  const { onSave, onChanged } = renderSettings();
  const noiseSwitch = screen.getByRole("switch", { name: /Noise reduction/ });
  const claritySwitch = screen.getByRole("switch", { name: /Dialogue clarity/ });
  expect(noiseSwitch).toHaveAttribute("aria-checked", "false");
  expect(claritySwitch).toHaveAttribute("aria-checked", "false");
  fireEvent.click(noiseSwitch);
  fireEvent.click(claritySwitch);
  expect(noiseSwitch).toHaveAttribute("aria-checked", "true");
  expect(claritySwitch).toHaveAttribute("aria-checked", "true");
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({
    audioNoiseReduction: true,
    audioDialogueClarity: true,
  })));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    audioNoiseReduction: true,
    audioDialogueClarity: true,
  }));
});
