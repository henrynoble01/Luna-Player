import { useState } from "react";
import { Provider, createStore } from "jotai";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/app/appConstants";
import { commandErrorAtom, settingsAtom } from "../../src/app/state/appAtoms";
import { loadAppSettings } from "../../src/app/useAppSettings";
import { EqualizerControl } from "../../src/features/player/EqualizerControl";
import { SeekBar } from "../../src/features/player/SeekBar";
import type { PlaybackService } from "../../src/features/player/playerTypes";
import { getPreferences, savePreferences } from "../../src/services/tauriApi";
import type { AppSettings, EqualizerGains } from "../../src/types";

beforeEach(() => {
  vi.mocked(savePreferences).mockReset().mockResolvedValue(undefined);
  vi.mocked(getPreferences).mockReset().mockResolvedValue(DEFAULT_SETTINGS);
});

function setup(available = true, settings: AppSettings = DEFAULT_SETTINGS, openPopover = true) {
  const apply = vi.fn().mockResolvedValue({});
  const applyCleanup = vi.fn().mockResolvedValue({});
  const service = {
    playbackSetEqualizer: apply,
    playbackSetAudioCleanup: applyCleanup,
  } as unknown as PlaybackService;
  const store = createStore();
  store.set(settingsAtom, settings);
  function Harness({ mediaId }: { mediaId: string }) {
    const [open, setOpen] = useState(false);
    return <EqualizerControl mediaId={mediaId} ready available={available} service={service} open={open} onOpenChange={setOpen} />;
  }
  const player = (mediaId: string, key = "player") => <Provider store={store}><Harness key={key} mediaId={mediaId} /></Provider>;
  const view = render(player("one"));
  if (openPopover) fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  return { apply, applyCleanup, store, view, nextMedia: () => view.rerender(player("two")),
    reopenPlayer: () => view.rerender(player("two", "reopened")) };
}

function mockPreferenceStorage() {
  let saved = structuredClone(DEFAULT_SETTINGS);
  vi.mocked(savePreferences).mockImplementation(async (settings) => { saved = structuredClone(settings); });
  vi.mocked(getPreferences).mockImplementation(async () => structuredClone(saved));
  return () => saved;
}

it("applies presets and custom gains, reapplies on new media, and resets to flat", async () => {
  const { apply, nextMedia } = setup();
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: "Voice" } });
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([-3, -1, 3, 4, 0]));
  fireEvent.change(screen.getByRole("slider", { name: "1 kHz gain" }), { target: { value: "7" } });
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([-3, -1, 7, 4, 0]));
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue("Custom");
  apply.mockClear();
  nextMedia();
  await waitFor(() => expect(apply).toHaveBeenCalledWith([-3, -1, 7, 4, 0]));
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith([0, 0, 0, 0, 0]));
});

it.each([
  ["Voice", [-3, -1, 3, 4, 0]],
  ["Bass boost", [6, 3, 0, 0, 0]],
] as const)("restores %s after leaving the player and after a fresh app settings load", async (preset, gains) => {
  const saved = mockPreferenceStorage();
  const first = setup();
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: preset } });
  await waitFor(() => expect(saved().equalizerGains).toEqual(gains));
  first.reopenPlayer();
  expect(screen.getByTitle(`Equalizer: ${preset}`)).toHaveAttribute("aria-expanded", "false");
  await waitFor(() => expect(first.apply).toHaveBeenLastCalledWith(gains));
  first.view.unmount();

  // A fresh store receives preferences through the same loader used at startup.
  const restarted = setup(true, await loadAppSettings(), false);
  await waitFor(() => expect(restarted.apply).toHaveBeenCalledWith(gains));
  fireEvent.click(screen.getByRole("button", { name: "Equalizer" }));
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue(preset);
  expect(screen.getAllByRole("slider").map((slider) => Number((slider as HTMLInputElement).value))).toEqual(gains);
});

it("saves all custom bands even when leaving before native application, then remembers Reset", async () => {
  const saved = mockPreferenceStorage();
  const first = setup();
  const gains: EqualizerGains = [-12, -4, 2, 8, 12];
  screen.getAllByRole("slider").forEach((slider, index) => {
    fireEvent.change(slider, { target: { value: String(gains[index]) } });
  });
  first.view.unmount();
  await waitFor(() => expect(saved().equalizerGains).toEqual(gains));
  expect(first.apply).not.toHaveBeenCalled();

  const restarted = setup(true, await loadAppSettings());
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue("Custom");
  await waitFor(() => expect(restarted.apply).toHaveBeenCalledWith(gains));
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(saved().equalizerGains).toEqual([0, 0, 0, 0, 0]));
  restarted.view.unmount();

  setup(true, await loadAppSettings());
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue("Flat");
  expect(screen.getAllByRole("slider")).toSatisfy((sliders: HTMLInputElement[]) => sliders.every((slider) => slider.value === "0"));
});

it("keeps the curve and playback usable when saving fails and supports retry", async () => {
  const { store, apply } = setup();
  vi.mocked(savePreferences).mockRejectedValueOnce(new Error("Disk unavailable"));
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: "Voice" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save equalizer settings");
  expect(screen.getByLabelText("Equalizer preset")).toHaveValue("Voice");
  expect(store.get(commandErrorAtom)).toBeNull();
  await waitFor(() => expect(apply).toHaveBeenCalledWith([-3, -1, 3, 4, 0]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(savePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ equalizerGains: [-3, -1, 3, 4, 0] }));
  expect(savePreferences).toHaveBeenCalledTimes(2);
});

it("reports native failure and retries without claiming the change was applied", async () => {
  const { apply } = setup();
  apply.mockRejectedValueOnce(new Error("Native failure"));
  fireEvent.change(screen.getByLabelText("Equalizer preset"), { target: { value: "Voice" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not apply");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  await screen.findByText("Applied");
  expect(apply).toHaveBeenCalledTimes(2);
});

it("dismisses with Escape and restores focus to its trigger", () => {
  setup();
  const slider = screen.getByRole("slider", { name: "100 Hz gain" });
  slider.focus();
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "Audio equalizer" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Equalizer" })).toHaveFocus();
});

it("does not send native commands when using compatibility playback", () => {
  const { apply } = setup(false);
  expect(screen.getByRole("slider", { name: "100 Hz gain" })).toBeDisabled();
  expect(screen.getByText("Equalizer is available with native playback.")).toBeInTheDocument();
  expect(apply).not.toHaveBeenCalled();
});

it("shows remaining time while keeping total duration available", () => {
  const { rerender } = render(<SeekBar positionMs={45000} durationMs={60000} onSeek={() => undefined} />);
  expect(screen.getByLabelText("Remaining time 0:15")).toHaveTextContent("−0:15");
  expect(screen.getByTitle("Total duration 1:00")).toBeInTheDocument();
  rerender(<SeekBar positionMs={60000} durationMs={60000} onSeek={() => undefined} />);
  expect(screen.getByLabelText("Remaining time 0:00")).toHaveTextContent("−0:00");
});

it("toggles Noise reduction and Dialogue clarity, persists across reloads, and skips startup apply when both are off", async () => {
  const getSaved = mockPreferenceStorage();
  const { applyCleanup, view } = setup();
  expect(applyCleanup).not.toHaveBeenCalled();

  const noiseSwitch = screen.getByRole("switch", { name: /Noise reduction/ });
  const claritySwitch = screen.getByRole("switch", { name: /Dialogue clarity/ });
  expect(noiseSwitch).toHaveAttribute("aria-checked", "false");
  expect(claritySwitch).toHaveAttribute("aria-checked", "false");

  fireEvent.click(noiseSwitch);
  await waitFor(() => expect(applyCleanup).toHaveBeenLastCalledWith(true, false));
  expect(noiseSwitch).toHaveAttribute("aria-checked", "true");

  fireEvent.click(claritySwitch);
  await waitFor(() => expect(applyCleanup).toHaveBeenLastCalledWith(true, true));
  expect(claritySwitch).toHaveAttribute("aria-checked", "true");
  expect(getSaved()).toMatchObject({ audioNoiseReduction: true, audioDialogueClarity: true });

  view.unmount();
  const reloaded = await loadAppSettings();
  expect(reloaded).toMatchObject({ audioNoiseReduction: true, audioDialogueClarity: true });

  const reopened = setup(true, reloaded);
  await waitFor(() => expect(reopened.applyCleanup).toHaveBeenCalledWith(true, true));
});

it("shows an alert and retries when applying audio cleanup fails", async () => {
  mockPreferenceStorage();
  const { applyCleanup } = setup();
  applyCleanup.mockRejectedValueOnce(new Error("Audio cleanup failed"));

  fireEvent.click(screen.getByRole("switch", { name: /Noise reduction/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not apply audio cleanup. Try again.");

  applyCleanup.mockResolvedValueOnce({});
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(applyCleanup).toHaveBeenLastCalledWith(true, false);
});
