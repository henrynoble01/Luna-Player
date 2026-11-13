//! Native playback abstraction and lifecycle manager.

#[cfg(test)]
pub mod compatibility;
pub mod engine;
pub mod fallback;
pub mod mpv;
pub mod runtime;
mod subtitles;
pub mod surface;
pub mod types;
pub mod upscale;

pub use engine::{PlaybackInternalEvent, PlaybackManager};
pub use types::{
    MediaReference, PlaybackError, PlaybackEvent, PlaybackEventType, PlaybackSnapshot,
};

use fallback::{FallbackFactory, FallbackMediaRegistry};
use mpv::MpvFactory;
use std::path::PathBuf;
use std::sync::Arc;

impl PlaybackManager {
    pub fn new_with_registry_and_paths(
        registry: FallbackMediaRegistry,
        resource_dir: Option<PathBuf>,
        cache_dir: Option<PathBuf>,
    ) -> Self {
        Self::new_with_factories(
            Arc::new(MpvFactory::with_paths(resource_dir, cache_dir)),
            Some(Arc::new(FallbackFactory::new(registry))),
        )
    }
}
