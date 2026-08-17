import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), "utf8");

describe("Windows release validation contracts", () => {
  it("configures both Windows installer targets and video associations", () => {
    const config = read("src-tauri/tauri.conf.json");
    expect(config).toMatch(/"targets"\s*:\s*\[\s*"msi"\s*,\s*"nsis"\s*\]/);
    expect(config).toMatch(/"dragDropEnabled"\s*:\s*true/);
    expect(config).toMatch(/"fileAssociations"\s*:/);
    expect(config).toMatch(/"mp4"/);
    expect(config).toMatch(/"mkv"/);
    expect(config).toMatch(/"webm"/);
  });

  it("registers single-instance forwarding before window creation plugins", () => {
    const source = read("src-tauri/src/lib.rs");
    expect(source.indexOf("tauri_plugin_single_instance::init")).toBeGreaterThan(-1);
    expect(source.indexOf("tauri_plugin_single_instance::init")).toBeLessThan(
      source.indexOf("tauri_plugin_window_state::Builder"),
    );
    expect(source).toMatch(/enqueue_external_paths\(app, windows::external_paths_from_args\(args\)\)/);
    expect(source).toMatch(/window\.set_focus\(\)/);
  });

  it("normalizes drag/drop into the durable external-open broker", () => {
    const source = read("src-tauri/src/lib.rs");
    expect(source).toMatch(/WindowEvent::DragDrop\(tauri::DragDropEvent::Drop/);
    expect(source).toMatch(/normalize_drop_paths\(paths\.clone\(\)\)/);
    expect(source).toMatch(/ExternalOpenBroker/);
    expect(read("src-tauri/src/windows/external_open.rs")).toMatch(/in_flight_order/);
  });

  it("keeps recovery typed across the Rust and frontend boundaries", () => {
    const rust = read("src-tauri/src/windows/external_open.rs");
    const app = [
      read("src/App.tsx"),
      read("src/app/useNavigationCommands.ts"),
    ].join("\n");
    const contracts = read("src/types/contracts.ts");
    expect(rust).toMatch(/AccessDenied/);
    expect(rust).toMatch(/UnsupportedMedia/);
    expect(rust).toMatch(/NotFound/);
    expect(app).toMatch(/ackExternalFileOpen\(event\.id\)/);
    expect(app).toMatch(/Choose folder/);
    expect(contracts).toMatch(/kind: "file" \| "directory" \| "unsupported" \| "missing" \| "accessDenied"/);
  });

  it("ships opt-in install, signing, accessibility, display, and performance gates", () => {
    const runner = "scripts/windows/Invoke-WindowsValidation.ps1";
    const signer = "scripts/windows/Sign-WindowsArtifacts.ps1";
    const signatureTest = "scripts/windows/Test-WindowsSignature.ps1";
    expect(existsSync(resolve(root, runner))).toBe(true);
    expect(existsSync(resolve(root, signer))).toBe(true);
    expect(existsSync(resolve(root, signatureTest))).toBe(true);
    const source = read(runner);
    expect(source).toMatch(/-Install/);
    expect(source).toMatch(/Authenticode/);
    expect(source).toMatch(/UIAutomation/);
    expect(source).toMatch(/GetDpiForWindow/);
    expect(source).toMatch(/GetMonitors/);
    expect(source).toMatch(/PrivateBytes/);
    expect(source).toMatch(/Drag\/drop interaction/);
    expect(read(signer)).toMatch(/TimestampUrl/);
    expect(read(signatureTest)).toMatch(/TimeStamperCertificate/);
  });
});
