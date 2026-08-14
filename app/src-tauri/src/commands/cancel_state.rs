use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const CANCEL_TTL: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct CancelState {
    cancelled: Mutex<HashMap<String, Instant>>,
}

impl CancelState {
    pub fn cancel(&self, request_id: &str) {
        if let Ok(mut cancelled) = self.cancelled.lock() {
            prune_expired(&mut cancelled);
            cancelled.insert(request_id.to_string(), Instant::now());
        }
    }

    pub fn clear(&self, request_id: &str) {
        if let Ok(mut cancelled) = self.cancelled.lock() {
            cancelled.remove(request_id);
        }
    }

    pub fn is_cancelled(&self, request_id: &str) -> bool {
        self.cancelled
            .lock()
            .map(|mut cancelled| {
                prune_expired(&mut cancelled);
                cancelled.contains_key(request_id)
            })
            .unwrap_or(false)
    }
}

fn prune_expired(cancelled: &mut HashMap<String, Instant>) {
    cancelled.retain(|_, cancelled_at| cancelled_at.elapsed() <= CANCEL_TTL);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancellation_is_registered_and_cleared() {
        let state = CancelState::default();
        state.cancel("request-1");
        assert!(state.is_cancelled("request-1"));
        state.clear("request-1");
        assert!(!state.is_cancelled("request-1"));
    }
}
