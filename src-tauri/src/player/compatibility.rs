//! Release media matrix for native playback validation.
//!
//! The matrix is deliberately data-driven so a Windows QA run can report the
//! same cases for libmpv and any future libVLC comparison backend. A case is
//! considered passing only after open, native render, seek, resize, pause,
//! fullscreen, and close have all completed without an error event.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompatibilityStatus {
    Required,
    Optional,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CompatibilityCase {
    pub id: &'static str,
    pub container: &'static str,
    pub video_codec: &'static str,
    pub audio_codec: &'static str,
    pub extension: &'static str,
    pub status: CompatibilityStatus,
}

pub const COMPATIBILITY_MATRIX: &[CompatibilityCase] = &[
    CompatibilityCase {
        id: "mp4-h264-aac",
        container: "MP4",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "mp4",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "mp4-hevc-aac",
        container: "MP4",
        video_codec: "HEVC",
        audio_codec: "AAC",
        extension: "mp4",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "mkv-h264-aac",
        container: "Matroska",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "mkv",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "mkv-av1-opus",
        container: "Matroska",
        video_codec: "AV1",
        audio_codec: "Opus",
        extension: "mkv",
        status: CompatibilityStatus::Optional,
    },
    CompatibilityCase {
        id: "avi-mpeg4-mp3",
        container: "AVI",
        video_codec: "MPEG-4",
        audio_codec: "MP3",
        extension: "avi",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "mov-h264-aac",
        container: "QuickTime",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "mov",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "webm-vp9-opus",
        container: "WebM",
        video_codec: "VP9",
        audio_codec: "Opus",
        extension: "webm",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "ts-h264-aac",
        container: "MPEG-TS",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "ts",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "m2ts-hevc-ac3",
        container: "MPEG-TS",
        video_codec: "HEVC",
        audio_codec: "AC-3",
        extension: "m2ts",
        status: CompatibilityStatus::Optional,
    },
    CompatibilityCase {
        id: "m4v-h264-aac",
        container: "M4V",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "m4v",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "wmv-vc1-wma",
        container: "ASF/WMV",
        video_codec: "VC-1",
        audio_codec: "WMA",
        extension: "wmv",
        status: CompatibilityStatus::Optional,
    },
    CompatibilityCase {
        id: "threegp-h264-aac",
        container: "3GPP",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "3gp",
        status: CompatibilityStatus::Optional,
    },
    CompatibilityCase {
        id: "four-k-hevc",
        container: "MP4",
        video_codec: "HEVC 10-bit",
        audio_codec: "AAC",
        extension: "mp4",
        status: CompatibilityStatus::Required,
    },
    CompatibilityCase {
        id: "external-subtitle-srt",
        container: "Matroska",
        video_codec: "H.264",
        audio_codec: "AAC",
        extension: "mkv",
        status: CompatibilityStatus::Required,
    },
];

pub fn cases_for_extension(extension: &str) -> Vec<&'static CompatibilityCase> {
    let extension = extension.trim_start_matches('.');
    COMPATIBILITY_MATRIX
        .iter()
        .filter(move |case| case.extension.eq_ignore_ascii_case(extension))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{cases_for_extension, CompatibilityStatus, COMPATIBILITY_MATRIX};

    #[test]
    fn matrix_covers_every_supported_video_extension() {
        for extension in [
            "mp4", "mkv", "avi", "mov", "webm", "m4v", "wmv", "ts", "m2ts", "3gp",
        ] {
            assert!(
                !cases_for_extension(extension).is_empty(),
                "missing {extension}"
            );
        }
    }

    #[test]
    fn required_cases_cover_native_lifecycle_operations() {
        let required = COMPATIBILITY_MATRIX
            .iter()
            .filter(|case| case.status == CompatibilityStatus::Required)
            .count();
        assert!(required >= 10);
        assert!(COMPATIBILITY_MATRIX
            .iter()
            .any(|case| case.id == "four-k-hevc"));
        assert!(COMPATIBILITY_MATRIX
            .iter()
            .any(|case| case.id == "external-subtitle-srt"));
    }
}
