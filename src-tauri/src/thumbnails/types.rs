#[cfg(test)]
use super::error::{self, CommandError, CommandErrorCode};
#[cfg(test)]
use crate::contracts::MediaReference;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MIN_THUMBNAIL_DIMENSION: u32 = 32;
pub const MAX_THUMBNAIL_DIMENSION: u32 = 1024;
pub const MAX_DECODE_DIMENSION: u32 = 4096;
pub const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailSize {
    pub width: u32,
    pub height: u32,
}

impl ThumbnailSize {
    pub const fn new(width: u32, height: u32) -> Self {
        Self { width, height }
    }

    pub fn clamp(self) -> Self {
        Self {
            width: self
                .width
                .clamp(MIN_THUMBNAIL_DIMENSION, MAX_THUMBNAIL_DIMENSION),
            height: self
                .height
                .clamp(MIN_THUMBNAIL_DIMENSION, MAX_THUMBNAIL_DIMENSION),
        }
    }
}

/// The frontend contract normally sends a single square size. Dimensions are
/// also accepted so callers can request a non-square bounding box without
/// changing the cache/service boundary later.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum ThumbnailSizeInput {
    Square(u32),
    Dimensions { width: u32, height: u32 },
}

impl ThumbnailSizeInput {
    pub fn clamp(self) -> ThumbnailSize {
        match self {
            Self::Square(size) => ThumbnailSize::new(size, size).clamp(),
            Self::Dimensions { width, height } => ThumbnailSize::new(width, height).clamp(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Video,
    Image,
}

impl MediaKind {
    pub fn from_path(path: &Path) -> Option<Self> {
        let extension = path.extension()?.to_string_lossy().to_ascii_lowercase();
        if matches!(
            extension.as_str(),
            "mp4" | "mkv" | "avi" | "mov" | "webm" | "m4v" | "wmv" | "ts" | "m2ts" | "3gp"
        ) {
            Some(Self::Video)
        } else if matches!(
            extension.as_str(),
            "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp"
        ) {
            Some(Self::Image)
        } else {
            None
        }
    }
}

/// Build a shared-contract media reference from a currently existing file.
/// Commands still revalidate it immediately before extraction; this helper is
/// mainly useful for tests and native callers.
#[cfg(test)]
pub fn media_reference_from_path(
    id: impl Into<String>,
    path: impl AsRef<Path>,
) -> Result<MediaReference, CommandError> {
    let canonical_path = std::fs::canonicalize(path.as_ref()).map_err(|error| {
        error::with_path(
            CommandErrorCode::NotFound,
            format!("media file could not be resolved: {error}"),
            path.as_ref().to_string_lossy(),
        )
    })?;
    let metadata = std::fs::metadata(&canonical_path).map_err(|error| {
        error::with_path(
            CommandErrorCode::NotFound,
            format!("media metadata could not be read: {error}"),
            canonical_path.to_string_lossy(),
        )
    })?;

    Ok(MediaReference {
        id: id.into(),
        canonical_path: canonical_path.to_string_lossy().into_owned(),
        size_bytes: metadata.len(),
        modified_at: modified_at_string(metadata.modified().map_err(|error| {
            error::with_path(
                CommandErrorCode::Internal,
                format!("media modified timestamp could not be read: {error}"),
                canonical_path.to_string_lossy(),
            )
        })?),
    })
}

#[derive(Debug, Clone)]
pub(crate) struct ValidatedMedia {
    pub path: PathBuf,
    pub kind: MediaKind,
    pub size_bytes: u64,
    pub modified_at: SystemTime,
}

pub fn modified_at_string(timestamp: SystemTime) -> String {
    let (seconds, nanos) = system_time_parts(timestamp);
    format_rfc3339(seconds, nanos)
}

pub(crate) fn system_time_parts(timestamp: SystemTime) -> (i64, u32) {
    match timestamp.duration_since(UNIX_EPOCH) {
        Ok(duration) => (duration.as_secs() as i64, duration.subsec_nanos()),
        Err(error) => {
            let duration = error.duration();
            if duration.subsec_nanos() == 0 {
                (-(duration.as_secs() as i64), 0)
            } else {
                (
                    -(duration.as_secs() as i64) - 1,
                    1_000_000_000 - duration.subsec_nanos(),
                )
            }
        }
    }
}

pub(crate) fn modified_at_matches(timestamp: SystemTime, expected: &str) -> bool {
    let actual = system_time_parts(timestamp);
    parse_timestamp(expected)
        .map(|parsed| parsed == actual)
        .unwrap_or_else(|| modified_at_string(timestamp) == expected)
}

fn format_rfc3339(seconds: i64, nanos: u32) -> String {
    let (days, seconds_of_day) = floor_div_rem(seconds, 86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;

    if nanos == 0 {
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
    } else {
        let fraction = format!("{nanos:09}").trim_end_matches('0').to_owned();
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{fraction}Z")
    }
}

fn floor_div_rem(value: i64, divisor: i64) -> (i64, i64) {
    let mut quotient = value / divisor;
    let mut remainder = value % divisor;
    if remainder < 0 {
        quotient -= 1;
        remainder += divisor;
    }
    (quotient, remainder)
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    let year = year + if month <= 2 { 1 } else { 0 };
    (year, month, day)
}

fn parse_timestamp(value: &str) -> Option<(i64, u32)> {
    if let Some((seconds, nanos)) = value.split_once(':') {
        if let (Ok(seconds), Ok(nanos)) = (seconds.parse::<i64>(), nanos.parse::<u32>()) {
            if nanos < 1_000_000_000 {
                return Some((seconds, nanos));
            }
        }
    }

    let (date, time_and_zone) = value.split_once('T')?;
    let mut date_parts = date.split('-');
    let year = date_parts.next()?.parse::<i64>().ok()?;
    let month = date_parts.next()?.parse::<i64>().ok()?;
    let day = date_parts.next()?.parse::<i64>().ok()?;
    if date_parts.next().is_some() || !(1..=12).contains(&month) || day == 0 {
        return None;
    }

    let timezone_start = time_and_zone
        .find(['Z', '+', '-'])
        .unwrap_or(time_and_zone.len());
    let time = &time_and_zone[..timezone_start];
    let timezone = &time_and_zone[timezone_start..];
    let mut time_parts = time.split(':');
    let hour = time_parts.next()?.parse::<i64>().ok()?;
    let minute = time_parts.next()?.parse::<i64>().ok()?;
    let second_and_fraction = time_parts.next()?;
    if time_parts.next().is_some() {
        return None;
    }

    let (second_text, fraction_text) = second_and_fraction
        .split_once('.')
        .map_or((second_and_fraction, ""), |parts| parts);
    let second = second_text.parse::<i64>().ok()?;
    if !(0..=23).contains(&hour) || !(0..=59).contains(&minute) || !(0..=60).contains(&second) {
        return None;
    }
    let nanos = if fraction_text.is_empty() {
        0
    } else {
        if fraction_text.len() > 9
            || !fraction_text
                .chars()
                .all(|character| character.is_ascii_digit())
        {
            return None;
        }
        let mut padded = fraction_text.to_owned();
        while padded.len() < 9 {
            padded.push('0');
        }
        padded.parse::<u32>().ok()?
    };

    let offset_seconds = match timezone {
        "" | "Z" | "z" => 0,
        offset => {
            let sign = if offset.starts_with('+') {
                1
            } else if offset.starts_with('-') {
                -1
            } else {
                return None;
            };
            let offset = &offset[1..];
            let (hours, minutes) = if let Some((hours, minutes)) = offset.split_once(':') {
                (hours.parse::<i64>().ok()?, minutes.parse::<i64>().ok()?)
            } else if offset.len() == 4 {
                (
                    offset[..2].parse::<i64>().ok()?,
                    offset[2..].parse::<i64>().ok()?,
                )
            } else {
                return None;
            };
            if hours > 23 || minutes > 59 {
                return None;
            }
            sign * (hours * 3_600 + minutes * 60)
        }
    };

    let days = days_from_civil(year, month, day)?;
    let seconds = days
        .checked_mul(86_400)?
        .checked_add(hour * 3_600 + minute * 60 + second)?
        .checked_sub(offset_seconds)?;
    Some((seconds, nanos))
}

fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if !(1..=31).contains(&day) {
        return None;
    }
    let year = year - if month <= 2 { 1 } else { 0 };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_prime = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * month_prime + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era.checked_mul(146_097)?
        .checked_add(day_of_era)?
        .checked_sub(719_468)
}
