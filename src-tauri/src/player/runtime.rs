//! Native playback runtime discovery and release-gate validation.
//!
//! The application never loads a DLL from the process working directory. A
//! packaged build must provide the approved x64 runtime under
//! `resources/playback`, while development builds may point at an explicitly
//! selected DLL with `LUNA_PLAYER_LIBMPV`.

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

const LIBMPV_DLL: &str = "libmpv-2.dll";

static VALIDATED_PATHS: LazyLock<Mutex<HashSet<PathBuf>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

#[derive(Clone, Debug, Default)]
pub struct NativeRuntimeLocator {
    resource_dir: Option<PathBuf>,
}

impl NativeRuntimeLocator {
    pub fn new(resource_dir: Option<PathBuf>) -> Self {
        Self { resource_dir }
    }

    pub fn libmpv_path(&self) -> Result<PathBuf, String> {
        let candidates = self.candidates();
        let mut inspected = Vec::new();

        // Check the validation cache first to avoid re-reading the DLL on
        // every open call.
        if let Ok(cache) = VALIDATED_PATHS.lock() {
            for path in &candidates {
                if cache.contains(path) {
                    return Ok(path.clone());
                }
            }
        }

        for path in candidates {
            if !path.is_file() {
                continue;
            }

            inspected.push(path.display().to_string());
            validate_x64_pe(&path)?;
            validate_manifest(&path)?;

            // Cache the validated path so subsequent opens skip I/O-heavy checks.
            if let Ok(mut cache) = VALIDATED_PATHS.lock() {
                cache.insert(path.clone());
            }

            return Ok(path);
        }

        let locations = if inspected.is_empty() {
            "no candidate DLL was found".to_owned()
        } else {
            format!("inspected: {}", inspected.join(", "))
        };
        Err(format!(
            "The approved x64 libmpv runtime is unavailable ({locations}). Install libmpv-2.dll and its approved transitive DLLs under resources/playback."
        ))
    }

    pub fn candidates(&self) -> Vec<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(path) = std::env::var("LUNA_PLAYER_LIBMPV") {
            candidates.push(PathBuf::from(path));
        }

        if let Some(resource_dir) = &self.resource_dir {
            candidates.push(resource_dir.join("playback").join(LIBMPV_DLL));
            candidates.push(resource_dir.join(LIBMPV_DLL));
        }

        if let Ok(executable) = std::env::current_exe() {
            if let Some(parent) = executable.parent() {
                candidates.push(parent.join("resources").join("playback").join(LIBMPV_DLL));
                candidates.push(parent.join("playback").join(LIBMPV_DLL));
                candidates.push(parent.join(LIBMPV_DLL));
            }
        }

        candidates.push(PathBuf::from("resources").join("playback").join(LIBMPV_DLL));
        candidates
    }
}

/// Validates the PE machine field without loading the library. This prevents
/// a 32-bit DLL from being selected by an x64 build and gives packaging tests
/// a deterministic check that does not require Windows loader APIs.
pub fn validate_x64_pe(path: &Path) -> Result<(), String> {
    let bytes = fs::read(path).map_err(|error| {
        format!(
            "Unable to read native playback runtime {}: {error}",
            path.display()
        )
    })?;
    if bytes.len() < 0x40 || &bytes[0..2] != b"MZ" {
        return Err(format!(
            "Native runtime {} is not a PE DLL.",
            path.display()
        ));
    }

    let pe_offset = u32::from_le_bytes(
        bytes[0x3c..0x40]
            .try_into()
            .expect("PE header offset is four bytes"),
    ) as usize;
    let machine_offset = pe_offset.saturating_add(4);
    if bytes.len() < machine_offset.saturating_add(2)
        || &bytes[pe_offset..pe_offset + 4] != b"PE\0\0"
    {
        return Err(format!(
            "Native runtime {} has an invalid PE header.",
            path.display()
        ));
    }

    let machine = u16::from_le_bytes(
        bytes[machine_offset..machine_offset + 2]
            .try_into()
            .expect("PE machine field is two bytes"),
    );
    if machine != 0x8664 {
        return Err(format!(
            "Native runtime {} is not x64 (PE machine 0x{machine:04x}).",
            path.display()
        ));
    }
    Ok(())
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| {
        format!(
            "Unable to hash native playback runtime {}: {error}",
            path.display()
        )
    })?;
    let digest = Sha256::digest(bytes);
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[derive(Debug, Deserialize)]
struct RuntimeManifest {
    library: String,
    architecture: String,
    sha256: String,
    approved: bool,
}

fn validate_manifest(path: &Path) -> Result<(), String> {
    let manifest_path = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("native-runtime.json");
    if !manifest_path.is_file() {
        if cfg!(debug_assertions) {
            return Ok(());
        }
        return Err(format!(
            "The release native runtime manifest is missing next to {}.",
            path.display()
        ));
    }

    let contents = fs::read_to_string(&manifest_path).map_err(|error| {
        format!(
            "Unable to read native runtime manifest {}: {error}",
            manifest_path.display()
        )
    })?;
    let manifest: RuntimeManifest = serde_json::from_str(&contents).map_err(|error| {
        format!(
            "Native runtime manifest {} is invalid: {error}",
            manifest_path.display()
        )
    })?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if !manifest.approved
        || manifest.architecture != "x86_64"
        || !manifest.library.eq_ignore_ascii_case(file_name)
    {
        return Err(format!(
            "Native runtime manifest {} is not an approved x86_64 libmpv package.",
            manifest_path.display()
        ));
    }
    let expected = manifest.sha256.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.chars().all(|value| value.is_ascii_hexdigit()) {
        return Err(format!(
            "Native runtime manifest {} does not contain a valid SHA-256.",
            manifest_path.display()
        ));
    }
    let actual = sha256_file(path)?;
    if actual != expected {
        return Err(format!(
            "Native runtime SHA-256 mismatch for {}.",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_x64_pe;
    use std::fs;
    use uuid::Uuid;

    #[test]
    fn rejects_non_pe_and_non_x64_runtime_files() {
        let path = std::env::temp_dir().join(format!("luna-runtime-{}.dll", Uuid::new_v4()));
        let mut bytes = vec![0; 0x80];
        bytes[0..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&(0x40_u32).to_le_bytes());
        bytes[0x40..0x44].copy_from_slice(b"PE\0\0");
        bytes[0x44..0x46].copy_from_slice(&(0x014c_u16).to_le_bytes());
        fs::write(&path, bytes).unwrap();

        assert!(validate_x64_pe(&path).unwrap_err().contains("not x64"));
        let _ = fs::remove_file(path);
    }
}
