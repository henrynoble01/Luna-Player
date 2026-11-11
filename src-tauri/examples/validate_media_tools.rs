// Build-time validation utility; an example target keeps it out of installers.
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let mut resource_dir = None;
    while let Some(argument) = args.next() {
        if argument == "--resource-dir" {
            resource_dir = args.next().map(PathBuf::from);
        } else {
            eprintln!("unknown argument: {}", argument.to_string_lossy());
            return ExitCode::from(2);
        }
    }

    let resource_dir =
        resource_dir.unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    match luna_player_lib::media_tools::MediaTools::validate_clean_path(&resource_dir) {
        Ok(tools) => {
            let library = tools.ffmpeg.parent().unwrap().join("libmpv-2.dll");
            if library.exists() {
                if let Err(error) = luna_player_lib::playback_runtime::validate_x64_pe(&library)
                    .and_then(|_| luna_player_lib::playback_runtime::validate_manifest(&library))
                {
                    eprintln!("packaged shared playback validation failed: {error}");
                    return ExitCode::from(1);
                }
            }
            println!(
                "validated packaged media tools: ffmpeg={}, ffprobe={}",
                tools.ffmpeg.display(),
                tools.ffprobe.display()
            );
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("packaged media-tool validation failed: {error}");
            ExitCode::from(1)
        }
    }
}
