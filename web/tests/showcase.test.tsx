import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppUiProvider } from "../src/components/context/AppUiContext";
import { DownloadModal } from "../src/components/download/DownloadModal";
import { PlatformSelector } from "../src/components/download/PlatformSelector";
import { CodecMatrix } from "../src/components/showcases/CodecMatrix";
import { InteractiveAppShowcase } from "../src/components/showcases/InteractiveAppShowcase";
import { ShortcutKeyboard } from "../src/components/showcases/ShortcutKeyboard";
import { StudioAudioDeck } from "../src/components/showcases/StudioAudioDeck";
import { SubtitleChoreography } from "../src/components/showcases/SubtitleChoreography";
import { UpscalerComparator } from "../src/components/showcases/UpscalerComparator";
import { DEMO_MEDIA } from "../src/data/demoCatalog";
import { PLATFORM_RELEASES, RELEASE_HISTORY } from "../src/data/releases";
import { parsePlatformFromUserAgent } from "../src/server/platform";

describe("Brand copy & cross-platform positioning", () => {
  it("never uses forbidden 'offline' terminology in release or catalog data", () => {
    const serialized = JSON.stringify({
      PLATFORM_RELEASES,
      RELEASE_HISTORY,
      DEMO_MEDIA,
    }).toLowerCase();

    expect(serialized).not.toContain("offline");
    expect(serialized).not.toContain("local-only");
    expect(serialized).not.toContain("windows-only");
    expect(serialized).toContain("windows");
    expect(serialized).toContain("macos");
    expect(serialized).toContain("linux");
  });

  it("detects Windows, macOS, and Linux platforms from request headers", () => {
    expect(parsePlatformFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toEqual({
      platform: "windows",
      arch: "x64",
    });
    expect(
      parsePlatformFromUserAgent("Mozilla/5.0 (Macintosh; ARM Mac OS X 14_0)"),
    ).toEqual({
      platform: "macos",
      arch: "arm64",
    });
    expect(parsePlatformFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)")).toEqual({
      platform: "linux",
      arch: "x64",
    });
  });
});

describe("Interactive showcase components", () => {
  it("switches between Player, Library (density & search), History, and Settings in InteractiveAppShowcase", () => {
    render(
      <AppUiProvider>
        <InteractiveAppShowcase />
      </AppUiProvider>,
    );

    expect(screen.getByText(/Player preview/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Seek timeline")).toBeInTheDocument();

    // Switch to Library tab
    fireEvent.click(screen.getByRole("tab", { name: /Library/i }));
    expect(screen.getByText("All Videos")).toBeInTheDocument();

    // Test density slider
    const densitySlider = screen.getByLabelText("Library grid density");
    fireEvent.change(densitySlider, { target: { value: "2" } });
    expect(screen.getByText("large")).toBeInTheDocument();

    // Test search filter
    const searchInput = screen.getByLabelText("Filter library items");
    fireEvent.change(searchInput, { target: { value: "Tokyo" } });
    expect(screen.getByText("Tokyo_Neon_Rain_DolbyAtmos.mp4")).toBeInTheDocument();
    expect(screen.queryByText("Arctic_Glacier_TimeLapse_RAW.mov")).not.toBeInTheDocument();

    // Switch to History tab
    fireEvent.click(screen.getByRole("tab", { name: /History/i }));
    expect(screen.getByText(/Continue Watching/i)).toBeInTheDocument();

    // Switch to Settings tab
    fireEvent.click(screen.getByRole("tab", { name: /Settings/i }));
    expect(screen.getByText(/Appearance & Engine Preferences/i)).toBeInTheDocument();
  });

  it("updates GPU upscaler presets and frame-budget telemetry states", () => {
    render(<UpscalerComparator />);

    fireEvent.click(screen.getByRole("button", { name: "off" }));
    expect(screen.getByText("Upscaling Paused / Off")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "balanced" }));
    expect(screen.getByText("Luna Upscale (BALANCED)")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Simulated playback state"), { target: { value: "paused" } });
    expect(
      screen.getByText(/Auto budget guard stepped down shaders to keep motion fluid/i),
    ).toBeInTheDocument();
  });

  it("controls 5-band EQ presets, audio cleanup switches, and 200% boost in StudioAudioDeck", () => {
    render(<StudioAudioDeck />);

    const presetSelect = screen.getByLabelText("Studio equalizer preset");
    fireEvent.change(presetSelect, { target: { value: "Voice" } });
    expect(screen.getByText(/Equalizer preview \(Voice\)/i)).toBeInTheDocument();

    const volumeSlider = screen.getByLabelText("Volume boost level");
    fireEvent.change(volumeSlider, { target: { value: "200" } });
    expect(screen.getByText(/Output Gain: 200% \(Overdrive Active\)/i)).toBeInTheDocument();

    const noiseSwitch = screen.getByRole("switch", { name: /Noise reduction/i });
    expect(noiseSwitch).toHaveAttribute("aria-checked", "true");
    fireEvent.click(noiseSwitch);
    expect(noiseSwitch).toHaveAttribute("aria-checked", "false");
  });

  it("toggles subtitle formats, control-bar inset, and engine capture preview", () => {
    render(<SubtitleChoreography />);

    expect(screen.getByText(/subtitleBottomInset: 0\.18/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Controls Visible/i }));
    expect(screen.getByText(/subtitleBottomInset: 0\.00/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "SRT" }));
    expect(screen.getByText(/SubRip \(\.srt\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Real Engine Capture/i }));
    expect(screen.getByAltText(/Luna Player SRT subtitle engine capture/i)).toBeInTheDocument();
  });

  it("highlights keyboard shortcuts and renders universal codec matrix without forbidden copy", () => {
    const { container } = render(
      <>
        <ShortcutKeyboard />
        <CodecMatrix />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Toggle Fullscreen/i }));
    expect(screen.getByText(/Expands native GPU surface edge-to-edge/i)).toBeInTheDocument();
    expect(screen.getByText(/MKV · MP4/)).toBeInTheDocument();
    expect(container.textContent?.toLowerCase()).not.toContain("offline");
  });

  it("switches OS tabs in PlatformSelector and opens DownloadModal with SHA-256 checksum", () => {
    render(
      <AppUiProvider initialPlatform="windows">
        <PlatformSelector />
        <DownloadModal />
      </AppUiProvider>,
    );

    expect(screen.getByText("Luna Player for Windows")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /macOS/i }));
    expect(screen.getByText("Luna Player for macOS")).toBeInTheDocument();
    expect(screen.getByText(/brew install --cask luna-player/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Linux/i }));
    expect(screen.getByText("Luna Player for Linux")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Download \.AppImage/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Luna-Player_0\.1\.0_amd64\.AppImage/i)).toBeInTheDocument();
    expect(screen.getByText(/SHA-256 Checksum/i)).toBeInTheDocument();
  });
});
