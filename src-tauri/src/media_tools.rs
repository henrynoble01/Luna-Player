use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use thiserror::Error;

const MEDIA_TOOLS_DIRECTORY: &str = "media-tools";
const MEDIA_TOOLS_MANIFEST: &str = "manifest.json";
const REQUIRED_TOOLS: [&str; 2] = ["ffmpeg", "ffprobe"];
const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Core tools and optional editing tools are complete, isolated DLL sets.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaToolProfile {
    #[default]
    Core,
    Editor,
}

/// The release record shipped next to the approved media-tool binaries.
///
/// The manifest deliberately contains more than a version and a hash. A
/// release reviewer needs to be able to answer where the artifact came from,
/// which license notices ship with it, and what the binary depends on without
/// relying on an installer machine's PATH or package cache.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolManifest {
    pub schema_version: u32,
    pub status: String,
    /// Older manifests describe the core package. Editor packages must opt in.
    #[serde(default)]
    pub profile: MediaToolProfile,
    pub target: MediaToolTarget,
    pub tools: Vec<MediaToolRecord>,
    /// Shared DLLs are validated once for the whole tool set. Static packages
    /// from older manifests legitimately have no additional runtime files.
    #[serde(default)]
    pub runtime_files: Vec<MediaToolRuntimeFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolRuntimeFile {
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolTarget {
    pub os: String,
    pub architecture: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolRecord {
    pub name: String,
    pub path: String,
    pub version: String,
    pub build: String,
    pub architecture: String,
    pub source: MediaToolSource,
    pub licenses: Vec<MediaToolLicense>,
    pub sha256: String,
    pub dependencies: Vec<MediaToolDependency>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolSource {
    pub url: String,
    pub retrieved_at: String,
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolLicense {
    pub name: String,
    pub spdx: String,
    pub notice_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolDependency {
    pub name: String,
    pub version: String,
    pub license: String,
    pub source: String,
}

#[derive(Debug, Error)]
pub enum MediaToolsError {
    #[error("packaged media tools require a resolved Tauri resource directory")]
    MissingResourceDirectory,
    #[error("media-tool manifest could not be read at {path}: {source}")]
    ManifestRead { path: PathBuf, source: io::Error },
    #[error("media-tool manifest at {path} is invalid: {source}")]
    ManifestParse {
        path: PathBuf,
        source: serde_json::Error,
    },
    #[error("media-tool manifest is not approved for release: {reason}")]
    ManifestRejected { reason: String },
    #[error("packaged {name} is missing at {path}")]
    ArtifactMissing { name: String, path: PathBuf },
    #[error("packaged {name} hash mismatch: expected {expected}, got {actual}")]
    HashMismatch {
        name: String,
        expected: String,
        actual: String,
    },
    #[error("license notice for packaged {name} is missing at {path}")]
    LicenseNoticeMissing { name: String, path: PathBuf },
    #[error("packaged {name} failed clean-PATH validation: {detail}")]
    CleanPathValidation { name: String, detail: String },
    #[error("could not hash packaged media tool at {path}: {source}")]
    HashRead { path: PathBuf, source: io::Error },
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Build a [`Command`] configured to run as a background helper without
/// allocating or flashing a console window on Windows.
pub fn hidden_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Resolved media-tool locations. Packaged builds use the bundled resource
/// directory; bare executable names are retained only for development.
#[derive(Clone, Debug)]
pub struct MediaTools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

impl MediaTools {
    /// Resolve tools for the running application.
    ///
    /// Debug builds preserve the developer-friendly PATH fallback. Release
    /// builds must use an approved resource manifest and never silently pick up
    /// a machine-installed FFmpeg. Manifest metadata, licenses, and artifact
    /// presence are checked synchronously before the window opens; the full
    /// SHA-256 read of the ~120 MB runtime runs asynchronously on a background
    /// thread so cold startup is not blocked by disk I/O.
    pub fn for_application(resource_dir: Option<&Path>) -> Result<Self, MediaToolsError> {
        if cfg!(debug_assertions) {
            return Ok(Self::from_resource_dir(resource_dir));
        }

        let resource_dir = resource_dir.ok_or(MediaToolsError::MissingResourceDirectory)?;
        let tools = Self::from_packaged_resource_dir_with_options(resource_dir, false)?;
        let verify_root = resource_dir.to_path_buf();
        let _ = std::thread::Builder::new()
            .name("luna-media-tools-verify".to_owned())
            .spawn(move || {
                let _ = Self::from_packaged_resource_dir_with_options(&verify_root, true);
            });
        Ok(tools)
    }

    pub fn from_resource_dir(resource_dir: Option<impl AsRef<Path>>) -> Self {
        let resource_dir = resource_dir.map(|path| path.as_ref().to_owned());
        Self {
            ffmpeg: resolve_tool(resource_dir.as_deref(), "ffmpeg"),
            ffprobe: resolve_tool(resource_dir.as_deref(), "ffprobe"),
        }
    }

    /// Resolve and verify the approved binaries from a packaged resource
    /// directory. This is also the entry point used by release validation.
    pub fn from_packaged_resource_dir(
        resource_dir: impl AsRef<Path>,
    ) -> Result<Self, MediaToolsError> {
        Self::from_packaged_resource_dir_with_options(resource_dir, true)
    }

    fn from_packaged_resource_dir_with_options(
        resource_dir: impl AsRef<Path>,
        verify_hashes: bool,
    ) -> Result<Self, MediaToolsError> {
        let resource_root = media_tools_resource_root(resource_dir.as_ref());
        Self::from_package_directory(
            &resource_root.join(MEDIA_TOOLS_DIRECTORY),
            MediaToolProfile::Core,
            verify_hashes,
        )
    }

    /// Resolve a future editor package by its explicit versioned directory.
    /// The installer must first authenticate the package against a trusted
    /// release descriptor. This verifies its complete payload before use and
    /// never falls back to core tools or a machine-installed FFmpeg.
    pub fn from_editing_package(package_dir: impl AsRef<Path>) -> Result<Self, MediaToolsError> {
        Self::from_package_directory(package_dir.as_ref(), MediaToolProfile::Editor, true)
    }

    fn from_package_directory(
        resource_dir: &Path,
        expected_profile: MediaToolProfile,
        verify_hashes: bool,
    ) -> Result<Self, MediaToolsError> {
        let manifest_path = resource_dir.join(MEDIA_TOOLS_MANIFEST);
        let manifest_bytes =
            std::fs::read(&manifest_path).map_err(|source| MediaToolsError::ManifestRead {
                path: manifest_path.clone(),
                source,
            })?;
        let manifest: MediaToolManifest =
            serde_json::from_slice(&manifest_bytes).map_err(|source| {
                MediaToolsError::ManifestParse {
                    path: manifest_path.clone(),
                    source,
                }
            })?;

        if manifest.profile != expected_profile {
            return Err(MediaToolsError::ManifestRejected {
                reason: format!(
                    "expected {expected_profile:?} package, got {:?}",
                    manifest.profile
                ),
            });
        }
        validate_manifest(resource_dir, &manifest, verify_hashes)?;

        let ffmpeg = packaged_artifact_path(resource_dir, &manifest, "ffmpeg")?;
        let ffprobe = packaged_artifact_path(resource_dir, &manifest, "ffprobe")?;
        Ok(Self { ffmpeg, ffprobe })
    }

    /// Verify that both packaged tools execute when no PATH-provided tool is
    /// available. The absolute artifact paths are intentional: a successful
    /// result proves the bundled executables and their colocated runtime
    /// dependencies are sufficient for startup/tool invocation.
    pub fn validate_clean_path(resource_dir: impl AsRef<Path>) -> Result<Self, MediaToolsError> {
        let tools = Self::from_packaged_resource_dir(resource_dir)?;
        for (name, path) in [("ffmpeg", &tools.ffmpeg), ("ffprobe", &tools.ffprobe)] {
            let mut command = hidden_command(path);
            command
                .arg("-version")
                .env_clear()
                .env("PATH", "")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            if let Some(system_root) = std::env::var_os("SystemRoot") {
                command.env("SystemRoot", system_root);
            }

            let output =
                command
                    .output()
                    .map_err(|error| MediaToolsError::CleanPathValidation {
                        name: name.to_owned(),
                        detail: error.to_string(),
                    })?;
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr)
                    .trim()
                    .chars()
                    .take(512)
                    .collect::<String>();
                return Err(MediaToolsError::CleanPathValidation {
                    name: name.to_owned(),
                    detail: if detail.is_empty() {
                        format!("process exited with {}", output.status)
                    } else {
                        detail
                    },
                });
            }
        }
        Ok(tools)
    }
}

fn resolve_tool(resource_dir: Option<&Path>, name: &str) -> PathBuf {
    if let Some(resource_dir) = resource_dir {
        let resource_dir = media_tools_resource_root(resource_dir);
        for candidate in [
            resource_dir
                .join(MEDIA_TOOLS_DIRECTORY)
                .join(format!("{name}.exe")),
            resource_dir.join(MEDIA_TOOLS_DIRECTORY).join(name),
            resource_dir.join(format!("{name}.exe")),
            resource_dir.join(name),
        ] {
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    PathBuf::from(if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    })
}

/// Tauri's Windows resource directory is the executable directory. Our bundle
/// preserves the source `resources/` prefix; validation scripts can also pass
/// that resources directory directly. Prefer the direct layout when present,
/// so an invalid direct manifest is never bypassed by a second copy.
fn media_tools_resource_root(resource_dir: &Path) -> PathBuf {
    if !resource_dir.join(MEDIA_TOOLS_DIRECTORY).is_dir()
        && resource_dir
            .join("resources")
            .join(MEDIA_TOOLS_DIRECTORY)
            .is_dir()
    {
        resource_dir.join("resources")
    } else {
        resource_dir.to_owned()
    }
}

fn validate_manifest(
    resource_dir: &Path,
    manifest: &MediaToolManifest,
    verify_hashes: bool,
) -> Result<(), MediaToolsError> {
    if manifest.schema_version != MANIFEST_SCHEMA_VERSION {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!(
                "unsupported schema version {}; expected {}",
                manifest.schema_version, MANIFEST_SCHEMA_VERSION
            ),
        });
    }
    if manifest.status != "approved" {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("status is `{}`", manifest.status),
        });
    }
    if manifest.target.os != "windows" || manifest.target.architecture != "x86_64" {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!(
                "target must be windows/x86_64, got {}/{}",
                manifest.target.os, manifest.target.architecture
            ),
        });
    }

    for required_tool in REQUIRED_TOOLS {
        let matches = manifest
            .tools
            .iter()
            .filter(|record| record.name == required_tool)
            .collect::<Vec<_>>();
        if matches.len() != 1 {
            return Err(MediaToolsError::ManifestRejected {
                reason: format!("manifest must contain exactly one `{required_tool}` record"),
            });
        }
        validate_tool_record(resource_dir, matches[0], verify_hashes)?;
    }

    if manifest
        .tools
        .iter()
        .any(|record| !REQUIRED_TOOLS.contains(&record.name.as_str()))
    {
        return Err(MediaToolsError::ManifestRejected {
            reason: "manifest contains an unrecognized media tool".to_owned(),
        });
    }

    for runtime in &manifest.runtime_files {
        validate_packaged_file(
            resource_dir,
            &runtime.path,
            &runtime.path,
            &runtime.sha256,
            verify_hashes,
        )?;
    }

    Ok(())
}

fn validate_tool_record(
    resource_dir: &Path,
    record: &MediaToolRecord,
    verify_hashes: bool,
) -> Result<(), MediaToolsError> {
    if !is_complete_field(&record.version)
        || !is_complete_field(&record.build)
        || record.architecture != "x86_64"
        || !is_complete_field(&record.source.url)
        || !is_complete_field(&record.source.retrieved_at)
        || !is_complete_field(&record.source.provenance)
    {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!(
                "{} has incomplete version/build/source metadata",
                record.name
            ),
        });
    }
    if !is_sha256(record.sha256.as_str()) {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("{} has an invalid SHA-256 value", record.name),
        });
    }
    if record.licenses.is_empty() {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("{} has no license records", record.name),
        });
    }
    if record.dependencies.is_empty() {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("{} has no dependency records", record.name),
        });
    }
    for license in &record.licenses {
        if !is_complete_field(&license.name) || !is_complete_field(&license.spdx) {
            return Err(MediaToolsError::ManifestRejected {
                reason: format!("{} has an incomplete license record", record.name),
            });
        }
        if !is_safe_relative_path(&license.notice_file) {
            return Err(MediaToolsError::ManifestRejected {
                reason: format!("{} has an unsafe license notice path", record.name),
            });
        }
        let notice_path = safe_media_tool_path(resource_dir, &license.notice_file);
        if !notice_path.is_file() {
            return Err(MediaToolsError::LicenseNoticeMissing {
                name: record.name.clone(),
                path: notice_path,
            });
        }
    }
    for dependency in &record.dependencies {
        if !is_complete_field(&dependency.name)
            || !is_complete_field(&dependency.version)
            || !is_complete_field(&dependency.license)
            || !is_complete_field(&dependency.source)
        {
            return Err(MediaToolsError::ManifestRejected {
                reason: format!("{} has an incomplete dependency record", record.name),
            });
        }
    }

    validate_packaged_file(
        resource_dir,
        &record.name,
        &record.path,
        &record.sha256,
        verify_hashes,
    )
}

fn validate_packaged_file(
    resource_dir: &Path,
    name: &str,
    relative_path: &str,
    expected_sha256: &str,
    verify_hashes: bool,
) -> Result<(), MediaToolsError> {
    if !is_sha256(expected_sha256) {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("{name} has an invalid SHA-256 value"),
        });
    }
    if !is_safe_relative_path(relative_path) {
        return Err(MediaToolsError::ManifestRejected {
            reason: format!("{name} has an unsafe artifact path"),
        });
    }
    let artifact_path = safe_media_tool_path(resource_dir, relative_path);
    if !artifact_path.is_file() {
        return Err(MediaToolsError::ArtifactMissing {
            name: name.to_owned(),
            path: artifact_path,
        });
    }
    if !verify_hashes {
        return Ok(());
    }
    let actual = sha256_file(&artifact_path).map_err(|source| MediaToolsError::HashRead {
        path: artifact_path.clone(),
        source,
    })?;
    if actual != expected_sha256.to_ascii_lowercase() {
        return Err(MediaToolsError::HashMismatch {
            name: name.to_owned(),
            expected: expected_sha256.to_owned(),
            actual,
        });
    }
    Ok(())
}

fn packaged_artifact_path(
    resource_dir: &Path,
    manifest: &MediaToolManifest,
    name: &str,
) -> Result<PathBuf, MediaToolsError> {
    let record = manifest
        .tools
        .iter()
        .find(|record| record.name == name)
        .ok_or_else(|| MediaToolsError::ManifestRejected {
            reason: format!("missing `{name}` record"),
        })?;
    Ok(safe_media_tool_path(resource_dir, &record.path))
}

fn safe_media_tool_path(resource_dir: &Path, relative_path: &str) -> PathBuf {
    if !is_safe_relative_path(relative_path) {
        // Returning a path that cannot be a valid packaged artifact keeps all
        // callers on the same missing-artifact error path without accepting a
        // manifest escape outside the explicitly selected package directory.
        return resource_dir.join("__invalid_media_tool_path__");
    }
    let relative = Path::new(relative_path);
    resource_dir.join(relative)
}

fn is_safe_relative_path(value: &str) -> bool {
    let relative = Path::new(value);
    !value.trim().is_empty()
        && !relative.is_absolute()
        && !value.contains(':')
        && !relative
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
}

fn is_complete_field(value: &str) -> bool {
    !value.trim().is_empty() && !value.contains("PENDING")
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::{
        sha256_file, MediaToolDependency, MediaToolLicense, MediaToolManifest, MediaToolProfile,
        MediaToolRecord, MediaToolRuntimeFile, MediaToolSource, MediaToolTarget, MediaTools,
        MediaToolsError,
    };
    use std::fs;

    fn approved_manifest(sha256: &str) -> MediaToolManifest {
        let record = |name: &str| MediaToolRecord {
            name: name.to_owned(),
            path: format!("{name}.exe"),
            version: "7.1".to_owned(),
            build: "fixture-build".to_owned(),
            architecture: "x86_64".to_owned(),
            source: MediaToolSource {
                url: "https://example.invalid/ffmpeg".to_owned(),
                retrieved_at: "2026-08-09".to_owned(),
                provenance: "release fixture".to_owned(),
            },
            licenses: vec![MediaToolLicense {
                name: "FFmpeg license".to_owned(),
                spdx: "LGPL-2.1-or-later".to_owned(),
                notice_file: "licenses/ffmpeg.LICENSE.txt".to_owned(),
            }],
            sha256: sha256.to_owned(),
            dependencies: vec![MediaToolDependency {
                name: "Windows system libraries".to_owned(),
                version: "10+".to_owned(),
                license: "Microsoft system component".to_owned(),
                source: "Windows SDK dependency inspection".to_owned(),
            }],
        };
        MediaToolManifest {
            schema_version: 1,
            status: "approved".to_owned(),
            profile: MediaToolProfile::Core,
            target: MediaToolTarget {
                os: "windows".to_owned(),
                architecture: "x86_64".to_owned(),
            },
            tools: vec![record("ffmpeg"), record("ffprobe")],
            runtime_files: vec![],
        }
    }

    fn write_manifest(root: &std::path::Path, manifest: &MediaToolManifest) {
        let directory = root.join("media-tools");
        fs::create_dir_all(directory.join("licenses")).unwrap();
        fs::write(
            directory.join("manifest.json"),
            serde_json::to_vec_pretty(manifest).unwrap(),
        )
        .unwrap();
        fs::write(
            directory.join("licenses").join("ffmpeg.LICENSE.txt"),
            b"fixture license",
        )
        .unwrap();
    }

    #[test]
    fn packaged_tools_are_preferred_over_path() {
        let root = std::env::temp_dir().join(format!("luna-media-tools-{}", uuid::Uuid::new_v4()));
        let bin = root.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"fixture").unwrap();
        let tools = MediaTools::from_resource_dir(Some(&root));
        assert_eq!(tools.ffmpeg, bin.join("ffmpeg.exe"));
        assert_eq!(tools.ffprobe, bin.join("ffprobe.exe"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn packaged_manifest_verifies_artifacts_licenses_and_hashes() {
        let root =
            std::env::temp_dir().join(format!("luna-media-manifest-{}", uuid::Uuid::new_v4()));
        let bin = root.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"ffmpeg fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"ffprobe fixture").unwrap();
        let ffmpeg_hash = sha256_file(&bin.join("ffmpeg.exe")).unwrap();
        let mut manifest = approved_manifest(&ffmpeg_hash);
        manifest.tools[1].sha256 = sha256_file(&bin.join("ffprobe.exe")).unwrap();
        write_manifest(&root, &manifest);

        let tools = MediaTools::from_packaged_resource_dir(&root).unwrap();
        assert_eq!(tools.ffmpeg, bin.join("ffmpeg.exe"));
        assert_eq!(tools.ffprobe, bin.join("ffprobe.exe"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installed_layout_resolves_tools_under_resources() {
        let root =
            std::env::temp_dir().join(format!("luna-media-installed-{}", uuid::Uuid::new_v4()));
        let resources = root.join("resources");
        let bin = resources.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"ffmpeg fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"ffprobe fixture").unwrap();
        let mut manifest = approved_manifest(&sha256_file(&bin.join("ffmpeg.exe")).unwrap());
        manifest.tools[1].sha256 = sha256_file(&bin.join("ffprobe.exe")).unwrap();
        write_manifest(&resources, &manifest);

        let packaged = MediaTools::from_packaged_resource_dir(&root).unwrap();
        assert_eq!(packaged.ffmpeg, bin.join("ffmpeg.exe"));
        assert_eq!(packaged.ffprobe, bin.join("ffprobe.exe"));
        let development = MediaTools::from_resource_dir(Some(&root));
        assert_eq!(development.ffmpeg, packaged.ffmpeg);
        assert_eq!(development.ffprobe, packaged.ffprobe);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn shared_runtime_must_be_present_and_match_its_hash() {
        let root = std::env::temp_dir().join(format!("luna-media-shared-{}", uuid::Uuid::new_v4()));
        let bin = root.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"tool fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"tool fixture").unwrap();
        let dll = bin.join("avcodec-63.dll");
        fs::write(&dll, b"shared runtime fixture").unwrap();
        let mut manifest = approved_manifest(&sha256_file(&bin.join("ffmpeg.exe")).unwrap());
        manifest.runtime_files.push(MediaToolRuntimeFile {
            path: "avcodec-63.dll".to_owned(),
            sha256: sha256_file(&dll).unwrap(),
        });
        write_manifest(&root, &manifest);
        assert!(MediaTools::from_packaged_resource_dir(&root).is_ok());

        fs::write(&dll, b"changed runtime").unwrap();
        let error = MediaTools::from_packaged_resource_dir(&root).unwrap_err();
        assert!(
            matches!(error, MediaToolsError::HashMismatch { name, .. } if name == "avcodec-63.dll")
        );

        fs::remove_file(&dll).unwrap();
        let error = MediaTools::from_packaged_resource_dir(&root).unwrap_err();
        assert!(
            matches!(error, MediaToolsError::ArtifactMissing { name, .. } if name == "avcodec-63.dll")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn pending_manifest_is_rejected_before_release_resolution() {
        let root =
            std::env::temp_dir().join(format!("luna-media-pending-{}", uuid::Uuid::new_v4()));
        let directory = root.join("media-tools");
        fs::create_dir_all(&directory).unwrap();
        fs::write(
            directory.join("manifest.json"),
            br#"{"schemaVersion":1,"status":"pendingApproval","target":{"os":"windows","architecture":"x86_64"},"tools":[]}"#,
        )
        .unwrap();

        let error = MediaTools::from_packaged_resource_dir(&root).unwrap_err();
        assert!(matches!(error, MediaToolsError::ManifestRejected { .. }));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn hash_mismatch_is_rejected() {
        let root = std::env::temp_dir().join(format!("luna-media-hash-{}", uuid::Uuid::new_v4()));
        let bin = root.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"ffmpeg fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"ffprobe fixture").unwrap();
        let mut manifest = approved_manifest(&"0".repeat(64));
        manifest.tools[1].sha256 = sha256_file(&bin.join("ffprobe.exe")).unwrap();
        write_manifest(&root, &manifest);

        let error = MediaTools::from_packaged_resource_dir(&root).unwrap_err();
        assert!(matches!(error, MediaToolsError::HashMismatch { name, .. } if name == "ffmpeg"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn editor_package_is_isolated_and_requires_its_own_profile() {
        let root = std::env::temp_dir().join(format!("luna-editor-{}", uuid::Uuid::new_v4()));
        let bin = root.join("media-tools");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("ffmpeg.exe"), b"tool fixture").unwrap();
        fs::write(bin.join("ffprobe.exe"), b"tool fixture").unwrap();
        let mut manifest = approved_manifest(&sha256_file(&bin.join("ffmpeg.exe")).unwrap());
        write_manifest(&root, &manifest);
        assert!(matches!(
            MediaTools::from_editing_package(&bin),
            Err(MediaToolsError::ManifestRejected { .. })
        ));

        manifest.profile = MediaToolProfile::Editor;
        write_manifest(&root, &manifest);
        let tools = MediaTools::from_editing_package(&bin).unwrap();
        assert_eq!(tools.ffmpeg, bin.join("ffmpeg.exe"));
        assert!(matches!(
            MediaTools::from_packaged_resource_dir(&root),
            Err(MediaToolsError::ManifestRejected { .. })
        ));

        fs::write(bin.join("ffmpeg.exe"), b"tampered editor").unwrap();
        assert!(matches!(
            MediaTools::from_editing_package(&bin),
            Err(MediaToolsError::HashMismatch { .. })
        ));
        fs::remove_dir_all(root).unwrap();
        assert!(matches!(
            MediaTools::from_editing_package(&bin),
            Err(MediaToolsError::ManifestRead { .. })
        ));
    }

    #[test]
    fn editor_package_cannot_reference_files_outside_its_directory() {
        let root = std::env::temp_dir().join(format!("luna-editor-path-{}", uuid::Uuid::new_v4()));
        let mut manifest = approved_manifest(&"0".repeat(64));
        manifest.profile = MediaToolProfile::Editor;
        manifest.tools[0].path = "../ffmpeg.exe".to_owned();
        write_manifest(&root, &manifest);
        assert!(matches!(
            MediaTools::from_editing_package(root.join("media-tools")),
            Err(MediaToolsError::ManifestRejected { .. })
        ));
        fs::remove_dir_all(root).unwrap();
    }
}
