//! Durable-in-process delivery for files opened through Windows entry points.
//!
//! Requests are queued before the webview is ready and remain in-flight until
//! the frontend acknowledges handling or dismissal. This covers page reloads
//! and prevents initial argv delivery from depending on listener timing.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use chrono::Utc;

use crate::contracts::{CommandError, CommandErrorCode, ExternalFileKind, ExternalFileOpenedEvent};

use super::paths::{ExternalPath, ExternalPathKind};

#[derive(Clone, Default)]
pub struct ExternalOpenBroker {
    state: Arc<Mutex<BrokerState>>,
}

#[derive(Default)]
struct BrokerState {
    ready: bool,
    initial_enqueued: bool,
    next_id: u64,
    pending: VecDeque<ExternalFileOpenedEvent>,
    in_flight: HashMap<u64, ExternalFileOpenedEvent>,
    in_flight_order: VecDeque<u64>,
}

impl ExternalOpenBroker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn enqueue(&self, path: &ExternalPath) -> ExternalFileOpenedEvent {
        let mut state = self.lock_state();
        state.next_id = state.next_id.saturating_add(1).max(1);
        let request = ExternalFileOpenedEvent {
            id: state.next_id,
            path: path.path.to_string_lossy().into_owned(),
            kind: path.kind.into(),
            received_at: Utc::now().to_rfc3339(),
            error: error_for(path),
        };

        if state.ready {
            insert_in_flight(&mut state, request.clone());
        } else {
            state.pending.push_back(request.clone());
        }
        request
    }

    pub fn enqueue_initial<I>(&self, paths: I) -> Vec<ExternalFileOpenedEvent>
    where
        I: IntoIterator<Item = ExternalPath>,
    {
        let mut state = self.lock_state();
        if state.initial_enqueued {
            return Vec::new();
        }
        state.initial_enqueued = true;
        paths
            .into_iter()
            .map(|path| {
                state.next_id = state.next_id.saturating_add(1).max(1);
                let request = ExternalFileOpenedEvent {
                    id: state.next_id,
                    path: path.path.to_string_lossy().into_owned(),
                    kind: path.kind.into(),
                    received_at: Utc::now().to_rfc3339(),
                    error: error_for(&path),
                };
                if state.ready {
                    insert_in_flight(&mut state, request.clone());
                } else {
                    state.pending.push_back(request.clone());
                }
                request
            })
            .collect()
    }

    /// Mark the frontend ready and return every unacknowledged request once.
    /// Pending requests are moved to in-flight so a reload can request them
    /// again without creating a second request ID.
    pub fn ready_and_drain(&self) -> Vec<ExternalFileOpenedEvent> {
        let mut state = self.lock_state();
        state.ready = true;
        while let Some(request) = state.pending.pop_front() {
            insert_in_flight(&mut state, request);
        }
        state
            .in_flight_order
            .iter()
            .filter_map(|id| state.in_flight.get(id).cloned())
            .collect()
    }

    pub fn should_deliver_immediately(&self) -> bool {
        self.lock_state().ready
    }

    pub fn acknowledge(&self, id: u64) -> bool {
        let mut state = self.lock_state();
        let removed = state.in_flight.remove(&id).is_some();
        if removed {
            state.in_flight_order.retain(|queued_id| *queued_id != id);
        }
        removed
    }

    #[cfg(test)]
    fn pending_count(&self) -> usize {
        let state = self.lock_state();
        state.pending.len() + state.in_flight.len()
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, BrokerState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn insert_in_flight(state: &mut BrokerState, request: ExternalFileOpenedEvent) {
    let id = request.id;
    if state.in_flight.insert(id, request).is_none() {
        state.in_flight_order.push_back(id);
    }
}

fn error_for(path: &ExternalPath) -> Option<CommandError> {
    let (code, message) = match path.kind {
        ExternalPathKind::SupportedFile | ExternalPathKind::Directory => return None,
        ExternalPathKind::Missing => (
            CommandErrorCode::NotFound,
            "The selected path is no longer available.",
        ),
        ExternalPathKind::AccessDenied => (
            CommandErrorCode::AccessDenied,
            "The selected path cannot be accessed.",
        ),
        ExternalPathKind::Unsupported => (
            CommandErrorCode::UnsupportedMedia,
            "The selected file type is not supported.",
        ),
    };
    Some(CommandError::with_path(
        code,
        message,
        path.path.to_string_lossy(),
    ))
}

impl From<ExternalPathKind> for ExternalFileKind {
    fn from(kind: ExternalPathKind) -> Self {
        match kind {
            ExternalPathKind::SupportedFile => Self::File,
            ExternalPathKind::Directory => Self::Directory,
            ExternalPathKind::Missing => Self::Missing,
            ExternalPathKind::AccessDenied => Self::AccessDenied,
            ExternalPathKind::Unsupported => Self::Unsupported,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn request(path: &str, kind: ExternalPathKind) -> ExternalPath {
        ExternalPath {
            path: PathBuf::from(path),
            kind,
            volume: super::super::paths::VolumeKind::Unknown,
        }
    }

    #[test]
    fn queues_before_ready_and_redelivers_until_acknowledged() {
        let broker = ExternalOpenBroker::new();
        let queued = broker.enqueue(&request("movie.mp4", ExternalPathKind::Missing));
        assert_eq!(queued.id, 1);
        assert_eq!(broker.pending_count(), 1);

        let drained = broker.ready_and_drain();
        assert_eq!(drained, vec![queued.clone()]);
        assert_eq!(broker.ready_and_drain(), vec![queued.clone()]);
        assert!(broker.acknowledge(queued.id));
        assert!(broker.ready_and_drain().is_empty());
        assert!(!broker.acknowledge(queued.id));
    }

    #[test]
    fn classifies_recoverable_external_inputs() {
        let broker = ExternalOpenBroker::new();
        let request = broker.enqueue(&request("movie.txt", ExternalPathKind::Unsupported));
        assert_eq!(request.kind, ExternalFileKind::Unsupported);
        assert_eq!(
            request.error.as_ref().map(|error| error.code),
            Some(CommandErrorCode::UnsupportedMedia)
        );
    }

    #[test]
    fn ready_requests_are_in_flight_once_and_initial_args_are_one_shot() {
        let broker = ExternalOpenBroker::new();
        assert!(broker.ready_and_drain().is_empty());
        let first = broker.enqueue(&request("one.mp4", ExternalPathKind::Missing));
        assert_eq!(broker.ready_and_drain(), vec![first]);
        let initial = broker.enqueue_initial([request("initial.mp4", ExternalPathKind::Missing)]);
        assert_eq!(initial.len(), 1);
        assert!(broker
            .enqueue_initial([request("second.mp4", ExternalPathKind::Missing)])
            .is_empty());
    }

    #[test]
    fn preserves_argument_order_for_multiple_external_files() {
        let broker = ExternalOpenBroker::new();
        let initial = broker.enqueue_initial([
            request("first.mp4", ExternalPathKind::Missing),
            request("second.mp4", ExternalPathKind::Missing),
            request("third.mp4", ExternalPathKind::Missing),
        ]);

        assert_eq!(
            broker
                .ready_and_drain()
                .into_iter()
                .map(|event| event.path)
                .collect::<Vec<_>>(),
            initial
                .into_iter()
                .map(|event| event.path)
                .collect::<Vec<_>>()
        );
    }
}
