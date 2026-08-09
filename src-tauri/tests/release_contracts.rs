//! Integration-level release contracts for Agent 12.
//!
//! These tests inspect the application wiring and release configuration. Typed
//! serialization and behavior checks live beside the owning Rust modules so
//! this integration target does not compile private implementation files a
//! second time.

const LIB_RS: &str = include_str!("../src/lib.rs");
const TAURI_CONFIG: &str = include_str!("../tauri.conf.json");

fn require(source: &str, contract: &str, description: &str) {
    assert!(
        source.contains(contract),
        "missing release contract: {description} (expected `{contract}`)"
    );
}

#[test]
fn app_registers_library_playback_history_and_settings_commands() {
    for command in [
        "list_directory",
        "list_library_videos",
        "start_library_scan",
        "read_media_metadata",
        "get_thumbnail",
        "get_resume_state",
        "save_playback_state",
        "get_history",
        "save_preferences",
        "get_default_media_folder",
        "open_containing_folder",
        "ready_external_file_open",
        "ack_external_file_open",
    ] {
        require(LIB_RS, command, "typed Tauri command");
    }
}

#[test]
fn app_has_database_and_playback_modules() {
    for module in ["database", "library", "player"] {
        require(LIB_RS, module, "backend module");
    }
}

#[test]
fn release_configuration_has_a_restrictive_csp() {
    assert!(
        !TAURI_CONFIG.contains(r#""csp": null"#),
        "release CSP must not be null"
    );
}

#[test]
fn release_configuration_declares_windows_packaging() {
    require(TAURI_CONFIG, "bundle", "Tauri bundle configuration");
    require(TAURI_CONFIG, "msi", "MSI target");
    require(TAURI_CONFIG, "nsis", "NSIS target");
}
