use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

/// Shared workspace root state, managed by Tauri.
pub struct WorkspaceState {
    pub root: Mutex<Option<String>>,
    notes_root: Mutex<Option<String>>,
}

impl Default for WorkspaceState {
    fn default() -> Self {
        Self::new()
    }
}

impl WorkspaceState {
    pub fn new() -> Self {
        WorkspaceState { root: Mutex::new(None), notes_root: Mutex::new(None) }
    }

    pub fn get(&self) -> Option<String> {
        self.root.lock().ok()?.clone()
    }

    pub fn set_notes_root(&self, path: String) {
        if let Ok(mut root) = self.notes_root.lock() { *root = Some(path); }
    }

    pub fn is_notes_path(&self, path: &str) -> bool {
        self.notes_root.lock().ok().and_then(|root| root.clone())
            .is_some_and(|root| validate_path(path, &root).is_ok())
    }

    pub fn set(&self, path: Option<String>) {
        if let Ok(mut root) = self.root.lock() {
            *root = path;
        }
    }
}

/// Validate an existing path or a future destination within the workspace.
/// Returns the canonical existing ancestor plus its missing, normal components.
/// Parent traversal is rejected rather than normalized: `symlink/..` must not
/// change meaning between validation and the filesystem operation.
pub fn validate_path(path: &str, workspace: &str) -> Result<PathBuf, String> {
    if workspace.is_empty() {
        return Err("No workspace root set. Open a folder first.".into());
    }
    let target = Path::new(path);
    if path.is_empty() || target.components().any(|part| part == Component::ParentDir) {
        return Err("Invalid path: empty paths and parent traversal are not allowed".into());
    }
    let workspace_canonical = fs::canonicalize(workspace)
        .map_err(|e| format!("Invalid workspace root: {e}"))?;
    if !workspace_canonical.is_dir() {
        return Err("Invalid workspace root: not a directory".into());
    }
    let target = if target.is_absolute() {
        target.to_path_buf()
    } else {
        std::env::current_dir().map_err(|e| format!("Invalid current directory: {e}"))?.join(target)
    };
    let mut ancestor = target.as_path();
    let mut missing = Vec::new();
    let mut resolved = loop {
        // Unlike exists(), this distinguishes a dangling symlink from an absent
        // component and propagates permission / non-directory / symlink-loop errors.
        match fs::symlink_metadata(ancestor) {
            Ok(_) => {
                let canonical = fs::canonicalize(ancestor)
                    .map_err(|e| format!("Invalid path: {e}"))?;
                if !missing.is_empty() && !canonical.is_dir() {
                    return Err("Invalid path: ancestor is not a directory".into());
                }
                break canonical;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let name = ancestor.file_name().ok_or("Invalid path: no existing ancestor")?;
                missing.push(name);
                ancestor = ancestor.parent().ok_or("Invalid path: no parent directory")?;
            }
            Err(error) => return Err(format!("Invalid path: {error}")),
        }
    };
    for component in missing.into_iter().rev() {
        resolved.push(component);
    }
    if !resolved.starts_with(&workspace_canonical) {
        return Err(format!("Path is outside workspace: {path}"));
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn rejects_parent_traversal_even_when_ancestors_are_missing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("workspace");
        fs::create_dir(&root).unwrap();
        fs::write(dir.path().join("outside.txt"), "keep").unwrap();
        for suffix in ["new/../../outside.txt", "new/deep/../../../outside.txt", "../outside.txt", "new/../inside.txt", ".."] {
            let path = root.join(suffix);
            assert!(validate_path(path.to_str().unwrap(), root.to_str().unwrap()).is_err(), "{suffix}");
        }
        assert!(!root.join("new").exists());
        assert_eq!(fs::read_to_string(dir.path().join("outside.txt")).unwrap(), "keep");
    }

    #[test]
    fn resolves_missing_descendants_and_checks_the_entire_destination() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let canonical = fs::canonicalize(&root).unwrap();
        for suffix in ["file.txt", "new/deep/café 📝.txt", "./new/./file.txt"] {
            let path = root.join(suffix);
            assert_eq!(validate_path(path.to_str().unwrap(), root.to_str().unwrap()).unwrap(), canonical.join(suffix));
        }
        for path in [dir.path().join("outside/new.txt"), dir.path().join("workspace-other/new.txt")] {
            assert!(validate_path(path.to_str().unwrap(), root.to_str().unwrap()).unwrap_err().contains("outside workspace"));
        }
        assert!(!root.join("new").exists());
    }

    #[test]
    fn accepts_relative_paths_without_changing_the_process_directory() {
        let dir = tempfile::tempdir_in(".").unwrap();
        let root = dir.path();
        let target = root.join("new/deep/file.txt");
        assert_eq!(validate_path(target.to_str().unwrap(), root.to_str().unwrap()).unwrap(),
            fs::canonicalize(root).unwrap().join("new/deep/file.txt"));
    }

    #[test]
    fn rejects_empty_paths_and_non_directory_ancestors_or_roots() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        fs::write(&file, "keep").unwrap();
        assert!(validate_path("", dir.path().to_str().unwrap()).is_err());
        assert!(validate_path(file.join("child/grandchild").to_str().unwrap(), dir.path().to_str().unwrap()).is_err());
        assert!(validate_path(file.to_str().unwrap(), file.to_str().unwrap()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn resolves_safe_symlinks_and_rejects_escaping_broken_and_looping_links() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("workspace");
        let outside = dir.path().join("outside");
        fs::create_dir_all(root.join("real")).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("file.txt"), "keep").unwrap();
        symlink(root.join("real"), root.join("inside")).unwrap();
        symlink(&outside, root.join("escape")).unwrap();
        symlink(outside.join("missing"), root.join("broken")).unwrap();
        symlink(root.join("loop"), root.join("loop")).unwrap();
        let alias = dir.path().join("workspace-alias");
        symlink(&root, &alias).unwrap();
        assert_eq!(validate_path(alias.join("inside/new/deep.txt").to_str().unwrap(), alias.to_str().unwrap()).unwrap(),
            fs::canonicalize(&root).unwrap().join("real/new/deep.txt"));
        for suffix in ["escape/file.txt", "escape/new/file.txt", "broken", "broken/new/file.txt", "loop", "loop/new/file.txt", "inside/../file.txt"] {
            assert!(validate_path(root.join(suffix).to_str().unwrap(), root.to_str().unwrap()).is_err(), "{suffix}");
        }
    }

    #[test]
    fn notes_allowlist_cannot_be_reached_by_parent_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        fs::create_dir(&root).unwrap();
        let state = WorkspaceState::new();
        state.set_notes_root(root.to_string_lossy().into_owned());
        assert!(state.is_notes_path(root.join("new/note.md").to_str().unwrap()));
        assert!(!state.is_notes_path(root.join("new/../../outside.txt").to_str().unwrap()));
    }

    #[test]
    fn rejects_empty_workspace() {
        assert!(validate_path("/some/file.txt", "").is_err());
    }

    #[test]
    fn accepts_file_inside_workspace() {
        let tmp = env::temp_dir().join("buster_ws_shared_test");
        let _ = fs::create_dir_all(&tmp);
        let file = tmp.join("test.txt");
        fs::write(&file, "hello").unwrap();

        let result = validate_path(file.to_str().unwrap(), tmp.to_str().unwrap());
        assert!(result.is_ok());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_file_outside_workspace() {
        let tmp = env::temp_dir().join("buster_ws_shared_reject");
        let _ = fs::create_dir_all(&tmp);

        let result = validate_path("/etc/passwd", tmp.to_str().unwrap());
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("outside workspace"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn workspace_state_set_and_get() {
        let state = WorkspaceState::new();
        assert!(state.get().is_none());
        state.set(Some("/test/path".into()));
        assert_eq!(state.get(), Some("/test/path".into()));
        state.set(None);
        assert!(state.get().is_none());
    }
}
