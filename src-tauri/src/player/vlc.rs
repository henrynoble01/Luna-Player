//! libVLC fallback adapter seam.
//!
//! libVLC remains a comparison candidate only.  It is kept behind the same
//! trait so a Windows spike can swap factories without changing commands or
//! event serialization.

use super::engine::{PlaybackBackendFactory, PlaybackEngine};
use super::types::{
    idle_snapshot, validate_media_file, BackendDescriptor, CommandErrorCode, MediaReference,
    PlaybackError, PlaybackSnapshot, PlaybackSurface,
};

pub const VLC_DESCRIPTOR: BackendDescriptor = BackendDescriptor {
    name: "libvlc",
    surface: PlaybackSurface::Native,
};

pub struct VlcFactory;

impl PlaybackBackendFactory for VlcFactory {
    fn descriptor(&self) -> BackendDescriptor {
        VLC_DESCRIPTOR
    }

    fn create(&self) -> Box<dyn PlaybackEngine> {
        Box::new(VlcBackend::new())
    }
}

/// Placeholder comparison adapter.  No libVLC crate or runtime is added by
/// this agent; the dependency request is recorded in the spike document.
pub struct VlcBackend {
    snapshot: PlaybackSnapshot,
    path: Option<String>,
}

impl VlcBackend {
    pub fn new() -> Self {
        Self {
            snapshot: idle_snapshot(),
            path: None,
        }
    }

    fn unavailable(&self) -> PlaybackError {
        match &self.path {
            Some(path) => crate::contracts::CommandError::with_path(
                CommandErrorCode::Playback,
                "libVLC is a comparison backend and is not linked in this build.",
                path.clone(),
            ),
            None => crate::contracts::CommandError::new(
                CommandErrorCode::Playback,
                "libVLC is a comparison backend and is not linked in this build.",
            ),
        }
    }
}

impl Default for VlcBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl PlaybackEngine for VlcBackend {
    fn descriptor(&self) -> BackendDescriptor {
        VLC_DESCRIPTOR
    }

    fn open(&mut self, media: &MediaReference) -> Result<(), PlaybackError> {
        let _ = validate_media_file(media)?;
        self.path = Some(media.canonical_path.clone());
        Err(crate::contracts::CommandError::with_path(
            CommandErrorCode::Playback,
            "libVLC is not linked in this build; use it only after the libmpv surface test fails.",
            media.canonical_path.clone(),
        ))
    }

    fn play(&mut self) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn pause(&mut self) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn seek(&mut self, _position_ms: u64) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn set_volume(&mut self, _value: f32) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn set_speed(&mut self, _value: f32) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn select_audio_track(&mut self, _id: Option<i32>) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn select_subtitle_track(&mut self, _id: Option<i32>) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn resize(&mut self, _width: u32, _height: u32) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn set_fullscreen(&mut self, _enabled: bool) -> Result<(), PlaybackError> {
        Err(self.unavailable())
    }

    fn state(&self) -> PlaybackSnapshot {
        self.snapshot.clone()
    }

    fn close(&mut self) -> Result<(), PlaybackError> {
        self.snapshot = idle_snapshot();
        self.path = None;
        Ok(())
    }
}
