use std::path::Path;

use super::models::MediaType;

const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "ts", "m2ts", "3gp",
];

const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "bmp"];

#[cfg(test)]
const SUBTITLE_EXTENSIONS: &[&str] = &["srt", "ass", "ssa", "vtt"];

pub(crate) fn extension_for(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .filter(|extension| !extension.is_empty())
}

pub(crate) fn classify_media_extension(path: &Path, include_images: bool) -> Option<MediaType> {
    let extension = extension_for(path)?;
    if VIDEO_EXTENSIONS.contains(&extension.as_str()) {
        return Some(MediaType::Video);
    }

    if include_images && IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Some(MediaType::Image);
    }

    None
}

#[cfg(test)]
pub(crate) fn is_supported_media_extension(path: &Path, include_images: bool) -> bool {
    classify_media_extension(path, include_images).is_some()
}

#[cfg(test)]
pub(crate) fn is_subtitle_extension(path: &Path) -> bool {
    extension_for(path)
        .map(|extension| SUBTITLE_EXTENSIONS.contains(&extension.as_str()))
        .unwrap_or(false)
}

#[cfg(test)]
pub(crate) fn video_extensions() -> &'static [&'static str] {
    VIDEO_EXTENSIONS
}

#[cfg(test)]
pub(crate) fn image_extensions() -> &'static [&'static str] {
    IMAGE_EXTENSIONS
}

#[cfg(test)]
pub(crate) fn subtitle_extensions() -> &'static [&'static str] {
    SUBTITLE_EXTENSIONS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_video_extensions_case_insensitively() {
        for extension in video_extensions() {
            let path = std::path::PathBuf::from(format!("sample.{extension}"));
            assert_eq!(
                classify_media_extension(&path, false),
                Some(MediaType::Video),
                "extension {extension} should be a video"
            );

            let upper = std::path::PathBuf::from(format!("sample.{}", extension.to_uppercase()));
            assert_eq!(
                classify_media_extension(&upper, false),
                Some(MediaType::Video)
            );
        }
    }

    #[test]
    fn images_are_optional_and_subtitles_are_not_playable_media() {
        for extension in image_extensions() {
            let path = std::path::PathBuf::from(format!("cover.{extension}"));
            assert_eq!(classify_media_extension(&path, false), None);
            assert_eq!(
                classify_media_extension(&path, true),
                Some(MediaType::Image)
            );
        }

        for extension in subtitle_extensions() {
            let path = std::path::PathBuf::from(format!("captions.{extension}"));
            assert!(is_subtitle_extension(&path));
            assert!(!is_supported_media_extension(&path, true));
        }
    }

    #[test]
    fn unrelated_and_extensionless_files_are_ignored() {
        assert_eq!(
            classify_media_extension(std::path::Path::new("notes.txt"), true),
            None
        );
        assert_eq!(
            classify_media_extension(std::path::Path::new("README"), true),
            None
        );
        assert_eq!(extension_for(std::path::Path::new(".mp4")), None);
    }
}
