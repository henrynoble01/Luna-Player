import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SubtitleMenu } from "../../src/features/player/SubtitleMenu";
import { PlayerTrackMenu } from "../../src/features/player/PlayerTrackMenu";

const track = { id: 2, kind: "subtitle" as const, label: "Movie.en.srt", language: "en", codec: "srt", selected: true, external: true };
function props() {
  return { tracks: [track], selected: 2, mode: "automatic" as "automatic" | "manual" | "off",
    ready: true, available: true, busy: false, picking: false, error: null as string | null,
    open: true, onOpenChange: vi.fn(), onSelect: vi.fn(), onAutomatic: vi.fn(), onLoad: vi.fn(async () => undefined) };
}

describe("subtitle popup", () => {
  it("shows Automatic separately from the active track and routes all choices", () => {
    const input = props();
    render(<SubtitleMenu {...input} />);
    expect(screen.getByRole("combobox", { name: "Subtitle track" })).toHaveValue("automatic");
    expect(screen.getByRole("combobox", { name: "Subtitle track" })).toHaveAccessibleDescription(
      "Using: English · Movie.en.srt · External Chooses an embedded track or a matching subtitle file beside the video.",
    );
    expect(screen.getByRole("group", { name: "Subtitles" })).toBeInTheDocument();
    expect(screen.getByText("SRT, ASS, SSA or VTT")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Using: English · Movie.en.srt · External");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "off" } });
    expect(input.onSelect).toHaveBeenLastCalledWith(null);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "2" } });
    expect(input.onSelect).toHaveBeenLastCalledWith(2);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "automatic" } });
    expect(input.onAutomatic).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Load subtitle file…" }));
    expect(input.onLoad).toHaveBeenCalledOnce();
    expect(input.onOpenChange).not.toHaveBeenCalled();
  });

  it("allows loading with no tracks and shows confirmed Off, pending, and inline errors", () => {
    const input = { ...props(), tracks: [], selected: null };
    const { rerender } = render(<SubtitleMenu {...input} />);
    expect(screen.getByRole("status")).toHaveTextContent("No subtitle tracks found.");
    expect(screen.getByRole("button", { name: "Load subtitle file…" })).toBeEnabled();
    rerender(<SubtitleMenu {...input} tracks={[track]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Subtitles are off.");
    rerender(<SubtitleMenu {...input} mode="off" />);
    expect(screen.getByRole("status")).toHaveTextContent("Subtitles are off.");
    rerender(<SubtitleMenu {...input} busy />);
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Loading subtitle…" })).toBeDisabled();
    rerender(<SubtitleMenu {...input} error="The subtitle file could not be loaded. Choose another file." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Choose another file.");
  });

  it("suspends dismissal during the picker, closes on outside clicks and Escape, and restores trigger focus", () => {
    const input = props();
    const { rerender } = render(<SubtitleMenu {...input} picking busy />);
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(input.onOpenChange).not.toHaveBeenCalled();
    rerender(<SubtitleMenu {...input} />);
    fireEvent.pointerDown(document.body);
    expect(input.onOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Subtitles" })).toHaveFocus();
  });

  it("disables unsupported compatibility actions and leaves the audio menu functional", () => {
    const input = props();
    render(<><SubtitleMenu {...input} available={false} /><PlayerTrackMenu kind="audio" tracks={[]}
      selected={null} open onOpenChange={vi.fn()} onChange={input.onSelect} /></>);
    expect(screen.getByRole("combobox", { name: "Subtitle track" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Load subtitle file…" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Subtitle loading is unavailable in compatibility mode.");
    expect(screen.getByRole("combobox", { name: "Audio track" })).toBeEnabled();
  });
});
