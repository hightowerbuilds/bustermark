use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

const DEBOUNCE_MS: u64 = 500;

pub struct FileWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_paths: Arc<Mutex<HashSet<String>>>,
    event_tx: mpsc::Sender<String>,
    event_rx: Mutex<Option<mpsc::Receiver<String>>>,
}

impl Default for FileWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl FileWatcher {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            watcher: Mutex::new(None),
            watched_paths: Arc::new(Mutex::new(HashSet::new())),
            event_tx: tx,
            event_rx: Mutex::new(Some(rx)),
        }
    }

    /// Take the event receiver (called once during app setup).
    pub fn take_event_rx(&self) -> Option<mpsc::Receiver<String>> {
        self.event_rx.lock().unwrap().take()
    }

    /// Start the internal notify watcher.
    pub fn start(&self) -> Result<(), String> {
        let (raw_tx, raw_rx) = mpsc::channel::<Option<Vec<std::path::PathBuf>>>();
        let watcher = RecommendedWatcher::new(
            move |res: Result<notify::Event, notify::Error>| {
                match res {
                    Ok(event) if matches!(event.kind, EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)) => {
                        let _ = raw_tx.send(Some(event.paths));
                    }
                    Err(_) => { let _ = raw_tx.send(None); } // Lost events require a reread, not silence.
                    _ => {}
                }
            },
            Config::default(),
        ).map_err(|e| format!("Failed to create file watcher: {e}"))?;
        let watched = self.watched_paths.clone();
        let tx = self.event_tx.clone();
        std::thread::spawn(move || {
            let mut pending = HashMap::<String, Instant>::new();
            loop {
                match raw_rx.recv_timeout(Duration::from_millis(50)) {
                    Ok(paths) => {
                        let changed = paths.map(|paths| paths.into_iter().map(|path| event_identity(&path)).collect::<Vec<_>>());
                        for path in watched.lock().unwrap().iter() {
                            if changed.as_ref().is_none_or(|paths| paths.iter().any(|changed| Path::new(path).starts_with(changed))) {
                                pending.insert(path.clone(), Instant::now());
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
                let now = Instant::now();
                pending.retain(|path, last| {
                    if !watched.lock().unwrap().contains(path) { return false; }
                    if now.duration_since(*last) < Duration::from_millis(DEBOUNCE_MS) { return true; }
                    let _ = tx.send(path.clone());
                    false
                });
            }
        });

        *self.watcher.lock().unwrap() = Some(watcher);
        Ok(())
    }

    /// Add a path to watch.
    pub fn watch(&self, path: &str) -> Result<(), String> {
        if path.trim().is_empty() {
            return Err("Cannot watch an empty path".into());
        }

        let canonical = std::fs::canonicalize(path)
            .map_err(|e| format!("Cannot watch {}: {}", path, e))?;
        let canonical_key = canonical.to_string_lossy().to_string();

        if self.watched_paths.lock().unwrap().contains(&canonical_key) {
            return Ok(());
        }

        if let Some(ref mut w) = *self.watcher.lock().unwrap() {
            w.watch(canonical.parent().ok_or("File has no parent")?, RecursiveMode::NonRecursive)
                .map_err(|e| format!("Watch failed: {}", e))?;
        }
        self.watched_paths.lock().unwrap().insert(canonical_key);
        Ok(())
    }

    /// Remove a path from watch.
    pub fn unwatch(&self, path: &str) -> Result<(), String> {
        if path.trim().is_empty() {
            return Ok(());
        }

        let canonical_key = match std::fs::canonicalize(path) {
            Ok(path) => path.to_string_lossy().to_string(),
            Err(_) if Path::new(path).is_absolute() => path.to_string(),
            Err(_) => return Ok(()),
        };

        let was_watched = self.watched_paths
            .lock()
            .unwrap()
            .remove(&canonical_key);

        if !was_watched {
            return Ok(());
        }

        if let Some(ref mut w) = *self.watcher.lock().unwrap() {
            let parent = Path::new(&canonical_key).parent();
            let shared = self.watched_paths.lock().unwrap().iter().any(|p| Path::new(p).parent() == parent);
            if !shared {
                if let Some(parent) = parent { let _ = w.unwatch(parent); }
            }
        }

        Ok(())
    }

    /// Self-writes are distinguished by content in the frontend. Never discard
    /// a time window: an external save may arrive immediately after our write.
    pub fn suppress_then_clear(&self, _path: &str) {}

}

/// Resolve the existing ancestor so deleted paths keep their canonical identity.
fn event_identity(path: &Path) -> std::path::PathBuf {
    let mut ancestor = path;
    let mut suffix = Vec::new();
    loop {
        if let Ok(mut canonical) = std::fs::canonicalize(ancestor) {
            for name in suffix.into_iter().rev() { canonical.push(name); }
            return canonical;
        }
        match (ancestor.file_name(), ancestor.parent()) {
            (Some(name), Some(parent)) => { suffix.push(name); ancestor = parent; }
            _ => return path.to_path_buf(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delivers_final_rapid_write_after_self_save_and_external_deletion() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let path = root.join("draft.md");
        std::fs::write(&path, "initial").unwrap();
        let watcher = FileWatcher::new();
        let events = watcher.take_event_rx().unwrap();
        watcher.start().unwrap();
        watcher.watch(path.to_str().unwrap()).unwrap();
        watcher.suppress_then_clear(path.to_str().unwrap());
        crate::storage::write(&path, b"our write", true).unwrap();
        for text in ["external 1", "external 2", "final"] {
            std::thread::sleep(Duration::from_millis(80));
            std::fs::write(&path, text).unwrap();
        }
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), path.to_str().unwrap());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "final");
        // Drain any delayed OS notifications, then require a separate deletion notification.
        while events.recv_timeout(Duration::from_millis(700)).is_ok() {}
        std::fs::remove_file(&path).unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), path.to_str().unwrap());
        watcher.unwatch(path.to_str().unwrap()).unwrap();
    }

    #[test]
    fn parent_watch_survives_atomic_replacement_and_shared_unwatch() {
        let dir = tempfile::tempdir().unwrap();
        // macOS's temporary directory is reached through /var -> /private/var.
        // Watcher events deliberately return canonical paths on every platform.
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let first = root.join("first.md");
        let second = root.join("second.md");
        std::fs::write(&first, "old").unwrap();
        std::fs::write(&second, "old").unwrap();
        let watcher = FileWatcher::new();
        let events = watcher.take_event_rx().unwrap();
        watcher.start().unwrap();
        watcher.watch(first.to_str().unwrap()).unwrap();
        watcher.watch(second.to_str().unwrap()).unwrap();
        crate::storage::write(&first, b"replacement", true).unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(3)).unwrap(), first.to_str().unwrap());
        watcher.unwatch(first.to_str().unwrap()).unwrap();
        crate::storage::write(&second, b"still watched", true).unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(3)).unwrap(), second.to_str().unwrap());
        watcher.unwatch(second.to_str().unwrap()).unwrap();
    }
}
