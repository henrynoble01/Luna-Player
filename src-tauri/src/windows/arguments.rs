//! Command-line normalization for Explorer/Open With and single-instance flows.

use super::paths::{normalize_external_paths, ExternalPath};
use std::path::PathBuf;

/// Parse an argv-like sequence. The first argument is the executable path in a
/// normal process launch; flags are ignored, while paths containing spaces or
/// Unicode are preserved by the OS argument parser.
pub fn external_paths_from_args<I, S>(args: I) -> Vec<ExternalPath>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut args = args.into_iter().map(Into::into);
    let _executable = args.next();
    let mut after_separator = false;
    let mut paths = Vec::new();
    while let Some(argument) = args.next() {
        if after_separator {
            paths.push(PathBuf::from(argument));
            continue;
        }
        if argument == "--" {
            after_separator = true;
            continue;
        }
        if argument.starts_with('-') {
            // Tauri/Windows launchers may pass option/value pairs. Values for
            // known options are metadata, not media paths. `--key=value`
            // consumes no following argv item.
            if !argument.contains('=') && option_takes_value(&argument) {
                let _ = args.next();
            }
            continue;
        }
        paths.push(PathBuf::from(argument));
    }
    normalize_external_paths(paths)
}

fn option_takes_value(option: &str) -> bool {
    matches!(
        option,
        "--profile" | "--config" | "--user-data-dir" | "--remote-debugging-port"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_executable_flags_and_their_values() {
        let paths = external_paths_from_args([
            "C:/Program Files/Luna/luna-player.exe",
            "--profile",
            "default",
            "C:/Videos/My Movie.mp4",
        ]);
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0].path, PathBuf::from("C:/Videos/My Movie.mp4"));
    }

    #[test]
    fn preserves_paths_after_argument_separator() {
        let paths = external_paths_from_args([
            "luna-player.exe",
            "--profile=default",
            "--",
            "C:/Videos/default.mp4",
        ]);
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0].path, PathBuf::from("C:/Videos/default.mp4"));
    }
}
