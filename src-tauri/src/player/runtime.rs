//! Native playback runtime discovery and release-gate validation.
//!
//! The application never loads a DLL from the process working directory. A
//! packaged build must provide the approved x64 runtime under
//! `resources/media-tools`, while development builds may point at an explicitly
//! selected DLL with `LUNA_PLAYER_LIBMPV`.

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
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
        // Serialize the first validation with background prewarming so a
        // quick first click cannot hash the same DLL twice concurrently.
        let mut cache = VALIDATED_PATHS
            .lock()
            .map_err(|_| "Native runtime validation state was poisoned.".to_owned())?;
        for path in &candidates {
            if cache.contains(path) {
                return Ok(path.clone());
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
            cache.insert(path.clone());

            return Ok(path);
        }

        let locations = if inspected.is_empty() {
            "no candidate DLL was found".to_owned()
        } else {
            format!("inspected: {}", inspected.join(", "))
        };
        Err(format!(
            "The approved x64 libmpv runtime is unavailable ({locations}). Install libmpv-2.dll and its approved transitive DLLs under resources/media-tools."
        ))
    }

    pub fn candidates(&self) -> Vec<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(path) = std::env::var("LUNA_PLAYER_LIBMPV") {
            candidates.push(PathBuf::from(path));
        }

        if let Some(resource_dir) = &self.resource_dir {
            candidates.push(resource_dir.join("media-tools").join(LIBMPV_DLL));
            candidates.push(
                resource_dir
                    .join("resources")
                    .join("media-tools")
                    .join(LIBMPV_DLL),
            );
            candidates.push(resource_dir.join("playback").join(LIBMPV_DLL));
            candidates.push(resource_dir.join(LIBMPV_DLL));
        }

        if let Ok(executable) = std::env::current_exe() {
            if let Some(parent) = executable.parent() {
                candidates.push(
                    parent
                        .join("resources")
                        .join("media-tools")
                        .join(LIBMPV_DLL),
                );
                candidates.push(parent.join("resources").join("playback").join(LIBMPV_DLL));
                candidates.push(parent.join("playback").join(LIBMPV_DLL));
                candidates.push(parent.join(LIBMPV_DLL));
            }
        }

        candidates.push(
            PathBuf::from("resources")
                .join("media-tools")
                .join(LIBMPV_DLL),
        );
        candidates.push(PathBuf::from("resources").join("playback").join(LIBMPV_DLL));
        candidates
    }
}

/// Validate off the UI thread while the user browses the library. Failures are
/// reported by the normal open/fallback path, never as a startup blocker.
pub fn prewarm(resource_dir: Option<PathBuf>, logger: crate::diagnostics::DiagnosticLogger) {
    let _ = std::thread::Builder::new()
        .name("luna-runtime-validation".into())
        .spawn(move || {
            let started = std::time::Instant::now();
            match NativeRuntimeLocator::new(resource_dir).libmpv_path() {
                Ok(_) => logger.record(
                    "playback.timing",
                    &format!("background_validation_ms={}", started.elapsed().as_millis()),
                ),
                Err(error) => logger.record("playback.prepare", &error),
            }
        });
}

/// Validates the PE machine field without loading the library. This prevents
/// a 32-bit DLL from being selected by an x64 build and gives packaging tests
/// a deterministic check that does not require Windows loader APIs.
pub fn validate_x64_pe(path: &Path) -> Result<(), String> {
    let mut file = fs::File::open(path).map_err(|error| {
        format!(
            "Unable to read native playback runtime {}: {error}",
            path.display()
        )
    })?;
    // Only the DOS header and PE signature/machine are needed here. Reading
    // the entire ~120 MB runtime duplicates the subsequent integrity hash.
    let mut dos_header = [0_u8; 0x40];
    if file.read_exact(&mut dos_header).is_err() || &dos_header[0..2] != b"MZ" {
        return Err(format!(
            "Native runtime {} is not a PE DLL.",
            path.display()
        ));
    }

    let pe_offset = u32::from_le_bytes(
        dos_header[0x3c..0x40]
            .try_into()
            .expect("PE header offset is four bytes"),
    );
    let mut pe_header = [0_u8; 6];
    if file.seek(SeekFrom::Start(u64::from(pe_offset))).is_err()
        || file.read_exact(&mut pe_header).is_err()
        || &pe_header[..4] != b"PE\0\0"
    {
        return Err(format!(
            "Native runtime {} has an invalid PE header.",
            path.display()
        ));
    }

    let machine = u16::from_le_bytes(
        pe_header[4..6]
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
    let mut file = fs::File::open(path).map_err(|error| {
        format!(
            "Unable to hash native playback runtime {}: {error}",
            path.display()
        )
    })?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|error| {
            format!(
                "Unable to hash native playback runtime {}: {error}",
                path.display()
            )
        })?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[derive(Debug, Deserialize)]
struct RuntimeManifest {
    library: String,
    architecture: String,
    sha256: String,
    approved: bool,
    #[serde(default, rename = "runtimeFiles")]
    runtime_files: Vec<RuntimeFile>,
}

#[derive(Debug, Deserialize)]
struct RuntimeFile {
    path: String,
    sha256: String,
}

pub fn validate_manifest(path: &Path) -> Result<(), String> {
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
    for dependency in manifest.runtime_files {
        if dependency.path.is_empty()
            || dependency.path.contains(['/', '\\', ':'])
            || dependency.path == "."
            || dependency.path == ".."
            || !dependency.path.to_ascii_lowercase().ends_with(".dll")
            || dependency.sha256.len() != 64
            || !dependency
                .sha256
                .chars()
                .all(|value| value.is_ascii_hexdigit())
        {
            return Err("Native runtime manifest contains an invalid dependency record.".into());
        }
        let dependency_path = path.parent().unwrap().join(&dependency.path);
        validate_x64_pe(&dependency_path)?;
        if sha256_file(&dependency_path)? != dependency.sha256.to_ascii_lowercase() {
            return Err(format!(
                "Native runtime dependency SHA-256 mismatch for {}.",
                dependency_path.display()
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_x64_pe;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    #[test]
    fn shared_runtime_rejects_missing_changed_or_escaping_dependencies() {
        let root = std::env::temp_dir().join(format!("luna-shared-runtime-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let mut pe = vec![0; 0x80];
        pe[..2].copy_from_slice(b"MZ");
        pe[0x3c..0x40].copy_from_slice(&0x40_u32.to_le_bytes());
        pe[0x40..0x44].copy_from_slice(b"PE\0\0");
        pe[0x44..0x46].copy_from_slice(&0x8664_u16.to_le_bytes());
        let engine = root.join("libmpv-2.dll");
        let dependency = root.join("avcodec-63.dll");
        fs::write(&engine, &pe).unwrap();
        fs::write(&dependency, &pe).unwrap();
        let mut manifest = serde_json::json!({
            "library": "libmpv-2.dll", "architecture": "x86_64", "approved": true,
            "sha256": super::sha256_file(&engine).unwrap(),
            "runtimeFiles": [{"path": "avcodec-63.dll", "sha256": super::sha256_file(&dependency).unwrap()}]
        });
        let write_manifest = |value: &serde_json::Value| {
            fs::write(
                root.join("native-runtime.json"),
                serde_json::to_vec(value).unwrap(),
            )
            .unwrap();
        };
        write_manifest(&manifest);
        assert!(super::validate_manifest(&engine).is_ok());
        pe[0x70] = 1;
        fs::write(&dependency, &pe).unwrap();
        assert!(super::validate_manifest(&engine)
            .unwrap_err()
            .contains("dependency SHA-256 mismatch"));
        fs::remove_file(&dependency).unwrap();
        assert!(super::validate_manifest(&engine).is_err());
        manifest["runtimeFiles"][0]["path"] = serde_json::json!("../avcodec-63.dll");
        write_manifest(&manifest);
        assert!(super::validate_manifest(&engine)
            .unwrap_err()
            .contains("invalid dependency"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn shared_runtime_directory_has_priority() {
        let root = PathBuf::from("C:/luna-package");
        let candidates = super::NativeRuntimeLocator::new(Some(root.clone())).candidates();
        let shared = candidates
            .iter()
            .position(|path| *path == root.join("media-tools/libmpv-2.dll"))
            .unwrap();
        let old = candidates
            .iter()
            .position(|path| *path == root.join("playback/libmpv-2.dll"))
            .unwrap();
        assert!(shared < old);
    }

    #[test]
    fn streamed_hash_preserves_integrity_across_buffer_boundaries() {
        use sha2::{Digest, Sha256};
        let path = std::env::temp_dir().join(format!("luna-runtime-{}.dll", Uuid::new_v4()));
        let bytes: Vec<u8> = (0..150_003).map(|i| (i % 251) as u8).collect();
        fs::write(&path, &bytes).unwrap();
        let expected = format!("{:x}", Sha256::digest(&bytes));
        assert_eq!(super::sha256_file(&path).unwrap(), expected);
        fs::remove_file(path).unwrap();
    }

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
        let mut bytes = fs::read(&path).unwrap();
        bytes[0x44..0x46].copy_from_slice(&(0x8664_u16).to_le_bytes());
        fs::write(&path, &bytes).unwrap();
        assert!(validate_x64_pe(&path).is_ok());
        bytes[0x3c..0x40].copy_from_slice(&u32::MAX.to_le_bytes());
        fs::write(&path, &bytes).unwrap();
        assert!(validate_x64_pe(&path)
            .unwrap_err()
            .contains("invalid PE header"));
        let _ = fs::remove_file(path);
    }
}
