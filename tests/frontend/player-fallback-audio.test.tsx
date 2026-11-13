import { act, fireEvent, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { acquireFallbackAudio, volumeToGain } from "../../src/features/player/fallbackAudio";
import { HtmlVideoFallback } from "../../src/features/player/HtmlVideoFallback";

afterEach(() => vi.unstubAllGlobals());

function mockAudioContext(state: "running" | "suspended" = "running") {
  const gain = { gain: { value: 0, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const context = { state, currentTime: 0, destination: {}, createGain: vi.fn(() => gain),
    createMediaElementSource: vi.fn(() => source), close: vi.fn(async () => undefined),
    resume: vi.fn(async () => { context.state = "running"; }) };
  const constructor = vi.fn(function () { return context; });
  vi.stubGlobal("AudioContext", constructor);
  return { context, source, gain, constructor };
}

it("uses the native cubic curve at normal and boosted levels", () => {
  expect(volumeToGain(0)).toBe(0);
  expect(volumeToGain(50)).toBe(0.125);
  expect(volumeToGain(100)).toBe(1);
  expect(volumeToGain(160)).toBeCloseTo(4.096);
  expect(volumeToGain(200)).toBe(8);
  expect(volumeToGain(250)).toBe(8);
});

it("routes through one gain node and reuses the element across Strict Mode cleanup", async () => {
  const f = mockAudioContext();
  const video = document.createElement("video");
  const first = acquireFallbackAudio(video);
  first.setVolume(160);
  expect(video.volume).toBe(1);
  expect(f.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(4.096000000000001, 0);
  expect(f.source.connect).toHaveBeenCalledWith(f.gain);
  first.release();
  const second = acquireFallbackAudio(video);
  await Promise.resolve();
  expect(f.constructor).toHaveBeenCalledTimes(1);
  expect(f.context.close).not.toHaveBeenCalled();
  second.setVolume(0);
  expect(video.muted).toBe(true);
  second.release(); await Promise.resolve();
  expect(f.source.disconnect).toHaveBeenCalledOnce();
  expect(f.context.close).toHaveBeenCalledOnce();
});

it("restores gain before playback and emits the logical 160% value on media events", async () => {
  const f = mockAudioContext("suspended");
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const emit = vi.fn();
  const view = render(<StrictMode><HtmlVideoFallback source="http://luna-media.localhost/opaque"
    mediaId="one" isPlaying positionMs={0} volume={160} speed={1} onPlaybackEvent={emit} /></StrictMode>);
  await act(async () => { await Promise.resolve(); });
  expect(f.constructor).toHaveBeenCalledOnce();
  expect(f.context.resume).toHaveBeenCalled();
  expect(f.gain.gain.setValueAtTime.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]);
  const video = view.container.querySelector("video")!;
  expect(video).toHaveAttribute("crossorigin", "anonymous");
  fireEvent.timeUpdate(video);
  expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ volume: 160 }));
  view.unmount(); await Promise.resolve();
  expect(f.context.close).toHaveBeenCalledOnce();
});

it("reports unavailable amplification instead of silently applying 100%", () => {
  vi.stubGlobal("AudioContext", undefined);
  const video = document.createElement("video");
  const audio = acquireFallbackAudio(video);
  expect(() => audio.setVolume(160)).toThrow(/boost is unavailable/);
  expect(video.muted).toBe(true);
  audio.setVolume(100);
  expect(video.muted).toBe(false);
});
