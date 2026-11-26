use std::fs;
use std::path::Path;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use tauri::command;
use crate::workspace::{self, WorkspaceState};

#[command]
pub fn set_workspace_root(state: tauri::State<WorkspaceState>, path: Option<String>) -> Result<(), String> {
    state.set(path);
    Ok(())
}

/// Validate a path against workspace, or allow if no workspace is set (single-file mode).
fn check_path(path: &str, state: &WorkspaceState) -> Result<(), String> {
    if state.is_notes_path(path) { return Ok(()); }
    if let Some(root) = state.get() {
        workspace::validate_path(path, &root)?;
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub file_name: String,
}

#[command]
pub fn read_file(path: String, state: tauri::State<WorkspaceState>) -> Result<FileContent, String> {
    check_path(&path, &state)?;
    let content = String::from_utf8(crate::file_tools::read_limited(Path::new(&path), 8 * 1024 * 1024)?).map_err(|e| e.to_string())?;
    let file_name = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    Ok(FileContent {
        path: fs::canonicalize(&path).map_err(|e| e.to_string())?.to_string_lossy().into_owned(),
        content,
        file_name,
    })
}

/// Canonical identity for an existing file or a new file in an existing directory.
#[command]
pub fn resolve_file_path(path: String) -> Result<String, String> {
    let target = Path::new(&path);
    let resolved = match fs::canonicalize(target) {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && fs::symlink_metadata(target).is_err() => {
            let parent = target.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
            fs::canonicalize(parent).map_err(|e| e.to_string())?.join(target.file_name().ok_or("Invalid file name")?)
        }
        Err(error) => return Err(error.to_string()),
    };
    Ok(resolved.to_string_lossy().into_owned())
}

#[command]
pub fn write_file(
    path: String,
    content: String,
    must_exist: Option<bool>,
    state: tauri::State<WorkspaceState>,
    watcher: tauri::State<crate::watcher::FileWatcher>,
) -> Result<(), String> {
    write_file_at(&path, &content, must_exist.unwrap_or(false), &state, &watcher)
}

fn write_file_at(path: &str, content: &str, must_exist: bool, state: &WorkspaceState, watcher: &crate::watcher::FileWatcher) -> Result<(), String> {
    check_path(path, state)?;
    watcher.suppress_then_clear(path);
    crate::storage::write(Path::new(path), content.as_bytes(), must_exist)
        .map_err(|e| format!("Could not save file: {e}"))
}

/// Save a destination chosen by the writer in Open/Save As. This has the same
/// user-selected-file scope as the former plugin-fs writer; assistant tools use
/// write_file, which retains workspace/Notes validation.
#[command]
pub fn write_selected_file(path: String, content: String, must_exist: Option<bool>) -> Result<(), String> {
    crate::storage::write(Path::new(&path), content.as_bytes(), must_exist.unwrap_or(false))
        .map_err(|e| format!("Could not save file: {e}"))
}

#[command]
pub fn watch_file(path: String, watcher: tauri::State<crate::watcher::FileWatcher>) -> Result<(), String> {
    watcher.watch(&path)
}

#[command]
pub fn unwatch_file(path: String, watcher: tauri::State<crate::watcher::FileWatcher>) -> Result<(), String> {
    watcher.unwatch(&path)
}

#[command]
pub fn list_directory(path: String, state: tauri::State<WorkspaceState>) -> Result<Vec<DirEntry>, String> {
    check_path(&path, &state)?;
    let dir_path = Path::new(&path);

    // Build gitignore matcher — walks up to find .gitignore files
    let gitignore = load_gitignore(dir_path);

    let mut entries = Vec::new();
    let read_dir = fs::read_dir(dir_path).map_err(|e| e.to_string())?;
    for entry in read_dir {
        let entry = entry.map_err(|e| e.to_string())?;
        let metadata = entry.metadata().map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();

        // Skip hidden files
        if name.starts_with('.') {
            continue;
        }

        // Check gitignore
        let entry_path = entry.path();
        if let Some(ref gi) = gitignore {
            let matched = gi.matched_path_or_any_parents(&entry_path, metadata.is_dir());
            if matched.is_ignore() {
                continue;
            }
        }

        entries.push(DirEntry {
            name,
            path: entry_path.to_string_lossy().to_string(),
            is_dir: metadata.is_dir(),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name))
    });
    Ok(entries)
}

fn load_gitignore(dir: &Path) -> Option<Gitignore> {
    // Look for .gitignore in this directory and parent directories
    let mut builder = GitignoreBuilder::new(dir);
    let mut current = Some(dir);
    while let Some(d) = current {
        let gi_path = d.join(".gitignore");
        if gi_path.exists() {
            let _ = builder.add(gi_path);
        }
        current = d.parent();
    }
    builder.build().ok()
}

#[command]
pub fn move_entry(source: String, dest_dir: String, state: tauri::State<WorkspaceState>) -> Result<String, String> {
    move_entry_at(&source, &dest_dir, &state)
}

fn move_entry_at(source: &str, dest_dir: &str, state: &WorkspaceState) -> Result<String, String> {
    check_path(source, state)?;
    check_path(dest_dir, state)?;
    let src = Path::new(source);
    let dest = Path::new(dest_dir);

    let file_name = src
        .file_name()
        .ok_or("Invalid source path")?;

    let target = dest.join(file_name);
    check_path(target.to_str().ok_or("Invalid destination path")?, state)?;

    if target.exists() {
        return Err(format!("{} already exists in destination", file_name.to_string_lossy()));
    }

    fs::rename(source, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[command]
pub fn create_file(path: String, state: tauri::State<WorkspaceState>) -> Result<(), String> {
    create_file_at(&path, &state)
}

fn create_file_at(path: &str, state: &WorkspaceState) -> Result<(), String> {
    check_path(path, state)?;
    let p = Path::new(path);
    if p.exists() {
        return Err("File already exists".to_string());
    }
    // Ensure parent directory exists
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::OpenOptions::new().write(true).create_new(true).open(path)
        .map(|_| ()).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists { "File already exists".into() }
            else { e.to_string() }
        })
}

#[command]
pub fn create_directory(path: String, state: tauri::State<WorkspaceState>) -> Result<(), String> {
    create_directory_at(&path, &state)
}

fn create_directory_at(path: &str, state: &WorkspaceState) -> Result<(), String> {
    check_path(path, state)?;
    let p = Path::new(path);
    if p.exists() {
        return Err("Directory already exists".to_string());
    }
    fs::create_dir_all(path).map_err(|e| e.to_string())
}

#[command]
pub fn rename_entry(old_path: String, new_name: String, state: tauri::State<WorkspaceState>) -> Result<String, String> {
    rename_entry_at(&old_path, &new_name, &state)
}

fn rename_entry_at(old_path: &str, new_name: &str, state: &WorkspaceState) -> Result<String, String> {
    if new_name.is_empty() || new_name == "." || new_name == ".." || new_name.contains(['/', '\\', '\0']) {
        return Err("Enter a file or folder name without path separators".into());
    }
    check_path(old_path, state)?;
    let src = Path::new(old_path);
    if !src.exists() {
        return Err("Source does not exist".to_string());
    }
    let parent = src.parent().ok_or("Invalid path")?;
    let target = parent.join(new_name);
    check_path(target.to_str().ok_or("Invalid destination path")?, state)?;
    if target.exists() {
        return Err(format!("\"{}\" already exists", new_name));
    }
    fs::rename(old_path, &target).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[command]
pub fn delete_entry(path: String, state: tauri::State<WorkspaceState>) -> Result<String, String> {
    check_path(&path, &state)?;
    crate::file_tools::trash(&path)
}

#[derive(serde::Serialize)]
pub struct BinaryFileContent {
    pub path: String,
    pub data_url: String,
    pub file_name: String,
    pub size: u64,
}

#[command]
pub fn read_binary_file(path: String, state: tauri::State<WorkspaceState>) -> Result<BinaryFileContent, String> {
    check_path(&path, &state)?;
    let bytes = crate::file_tools::read_limited(Path::new(&path), 20 * 1024 * 1024)?;
    let size = bytes.len() as u64;

    // Detect MIME type from magic bytes
    let mime = match bytes.get(0..8) {
        Some([0x89, 0x50, 0x4E, 0x47, ..]) => "image/png",
        Some([0xFF, 0xD8, 0xFF, ..]) => "image/jpeg",
        Some([71, 73, 70, 56, ..]) => "image/gif",
        Some([82, 73, 70, 70, ..]) => {
            // Check for WEBP after RIFF header
            if bytes.get(8..12) == Some(b"WEBP") { "image/webp" } else { "application/octet-stream" }
        }
        Some([66, 77, ..]) => "image/bmp",
        Some([0x00, 0x00, 0x01, 0x00, ..]) => "image/x-icon",
        _ => {
            // Check for SVG (text-based)
            let text_start = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]);
            if text_start.contains("<svg") { "image/svg+xml" } else { "application/octet-stream" }
        }
    };

    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{};base64,{}", mime, b64);

    let file_name = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    Ok(BinaryFileContent { path, data_url, file_name, size })
}

#[derive(serde::Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::WorkspaceState;
    use std::env;

    fn workspace_fixture() -> (tempfile::TempDir, std::path::PathBuf, WorkspaceState) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let state = WorkspaceState::new();
        state.set(Some(root.to_string_lossy().into_owned()));
        (dir, root, state)
    }

    #[test]
    fn file_mutations_reject_missing_component_traversal_without_side_effects() {
        let (dir, root, state) = workspace_fixture();
        let outside = dir.path().join("outside.txt");
        fs::write(&outside, "keep").unwrap();
        let source = root.join("source.txt");
        fs::write(&source, "source").unwrap();
        let escape = root.join("new/../../outside.txt");
        let escape_dir = root.join("new/../../outside-dir");
        let watcher = crate::watcher::FileWatcher::new();
        assert!(create_file_at(escape.to_str().unwrap(), &state).is_err());
        assert!(create_directory_at(escape_dir.to_str().unwrap(), &state).is_err());
        assert!(write_file_at(escape.to_str().unwrap(), "lost", false, &state, &watcher).is_err());
        assert!(move_entry_at(source.to_str().unwrap(), escape_dir.to_str().unwrap(), &state).is_err());
        assert!(move_entry_at(escape.to_str().unwrap(), root.to_str().unwrap(), &state).is_err());
        assert!(rename_entry_at(escape.to_str().unwrap(), "renamed.txt", &state).is_err());
        assert!(rename_entry_at(source.to_str().unwrap(), "../outside.txt", &state).is_err());
        assert!(!root.join("new").exists());
        assert!(!dir.path().join("outside-dir").exists());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
        assert_eq!(fs::read_to_string(&source).unwrap(), "source");
    }

    #[test]
    fn allows_nested_create_write_move_and_rename_in_workspace_and_notes() {
        let (dir, root, state) = workspace_fixture();
        let notes = dir.path().join("notes");
        fs::create_dir(&notes).unwrap();
        state.set_notes_root(notes.to_string_lossy().into_owned());
        let watcher = crate::watcher::FileWatcher::new();
        for allowed in [&root, &notes] {
            let file = allowed.join("new/deep/café 📝.txt");
            create_file_at(file.to_str().unwrap(), &state).unwrap();
            write_file_at(file.to_str().unwrap(), "draft", true, &state, &watcher).unwrap();
            let dest = allowed.join("other/nested");
            create_directory_at(dest.to_str().unwrap(), &state).unwrap();
            let moved = move_entry_at(file.to_str().unwrap(), dest.to_str().unwrap(), &state).unwrap();
            let renamed = rename_entry_at(&moved, "finished.txt", &state).unwrap();
            assert_eq!(fs::read_to_string(&renamed).unwrap(), "draft");
            assert!(!file.exists());
            assert!(!Path::new(&moved).exists());
            // Overwrite protections still preserve existing files.
            assert!(create_file_at(&renamed, &state).is_err());
        }
        let escaped_notes = notes.join("new/../../outside.txt");
        assert!(create_file_at(escaped_notes.to_str().unwrap(), &state).is_err());
        assert!(!dir.path().join("outside.txt").exists());
    }

    #[cfg(unix)]
    #[test]
    fn escaping_and_dangling_symlinks_cannot_be_used_as_mutation_destinations() {
        use std::os::unix::fs::symlink;
        let (dir, root, state) = workspace_fixture();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep.txt"), "keep").unwrap();
        symlink(&outside, root.join("escape")).unwrap();
        symlink(outside.join("missing"), root.join("broken")).unwrap();
        let source = root.join("source.txt");
        fs::write(&source, "source").unwrap();
        let watcher = crate::watcher::FileWatcher::new();
        for link in ["escape", "broken"] {
            let dest = root.join(link);
            assert!(create_file_at(dest.join("new/file.txt").to_str().unwrap(), &state).is_err());
            assert!(create_directory_at(dest.join("new/dir").to_str().unwrap(), &state).is_err());
            assert!(write_file_at(dest.join("keep.txt").to_str().unwrap(), "lost", false, &state, &watcher).is_err());
            assert!(move_entry_at(source.to_str().unwrap(), dest.to_str().unwrap(), &state).is_err());
        }
        // Also reject a dangling link in the final target, even if the destination directory is safe.
        let dest = root.join("dest");
        fs::create_dir(&dest).unwrap();
        symlink(outside.join("missing.txt"), dest.join("source.txt")).unwrap();
        assert!(move_entry_at(source.to_str().unwrap(), dest.to_str().unwrap(), &state).is_err());
        symlink(outside.join("missing.txt"), root.join("renamed.txt")).unwrap();
        assert!(rename_entry_at(source.to_str().unwrap(), "renamed.txt", &state).is_err());
        assert!(fs::symlink_metadata(dest.join("source.txt")).unwrap().file_type().is_symlink());
        assert!(fs::symlink_metadata(root.join("renamed.txt")).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(source).unwrap(), "source");
        assert_eq!(fs::read_to_string(outside.join("keep.txt")).unwrap(), "keep");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn rename_checks_the_target_when_an_outside_symlink_points_to_a_safe_source() {
        use std::os::unix::fs::symlink;
        let (dir, root, state) = workspace_fixture();
        let source = root.join("source.txt");
        fs::write(&source, "source").unwrap();
        let alias = dir.path().join("alias.txt");
        symlink(&source, &alias).unwrap();
        // The source resolves inside the workspace, but its sibling destination does not.
        assert!(check_path(alias.to_str().unwrap(), &state).is_ok());
        assert!(rename_entry_at(alias.to_str().unwrap(), "outside.txt", &state).is_err());
        assert!(!dir.path().join("outside.txt").exists());
        assert!(fs::symlink_metadata(&alias).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(source).unwrap(), "source");
    }

    #[cfg(unix)]
    #[test]
    fn safe_symlink_aliases_still_support_nested_creation_and_save() {
        use std::os::unix::fs::symlink;
        let (dir, root, state) = workspace_fixture();
        let alias = dir.path().join("workspace-alias");
        symlink(&root, &alias).unwrap();
        let path = alias.join("new/deep/draft.txt");
        create_file_at(path.to_str().unwrap(), &state).unwrap();
        let file_link = root.join("shortcut.txt");
        symlink(&path, &file_link).unwrap();
        write_file_at(file_link.to_str().unwrap(), "updated", true, &state, &crate::watcher::FileWatcher::new()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "updated");
        assert!(fs::symlink_metadata(file_link).unwrap().file_type().is_symlink());
    }

    #[cfg(unix)]
    #[test]
    fn file_identity_collapses_shortcuts_and_missing_save_destinations() {
        use std::os::unix::fs::symlink;
        let (dir, root, _) = workspace_fixture();
        let alias = dir.path().join("Desktop Notes");
        symlink(&root, &alias).unwrap();
        let file = root.join("note.md");
        fs::write(&file, "same").unwrap();
        assert_eq!(resolve_file_path(alias.join("note.md").to_string_lossy().into_owned()).unwrap(),
            resolve_file_path(file.to_string_lossy().into_owned()).unwrap());
        assert_eq!(resolve_file_path(alias.join("new.md").to_string_lossy().into_owned()).unwrap(),
            fs::canonicalize(&root).unwrap().join("new.md").to_string_lossy());
    }

    #[test]
    fn workspace_state_starts_empty() {
        let state = WorkspaceState::new();
        assert!(state.get().is_none());
    }

    #[test]
    fn check_path_validates_inside_workspace() {
        let tmp = env::temp_dir().join("buster_file_test");
        let _ = fs::create_dir_all(&tmp);
        let file = tmp.join("test.txt");
        fs::write(&file, "hello").unwrap();

        let result = workspace::validate_path(file.to_str().unwrap(), tmp.to_str().unwrap());
        assert!(result.is_ok());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn check_path_rejects_outside_workspace() {
        let tmp = env::temp_dir().join("buster_file_reject_test");
        let _ = fs::create_dir_all(&tmp);

        let result = workspace::validate_path("/etc/passwd", tmp.to_str().unwrap());
        assert!(result.is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn file_roundtrip_via_filesystem() {
        let tmp = env::temp_dir().join("buster_file_roundtrip");
        let _ = fs::create_dir_all(&tmp);
        let path = tmp.join("roundtrip.txt");

        // Write
        fs::write(&path, "hello world").unwrap();

        // Read back
        let content = fs::read_to_string(&path).unwrap();
        assert_eq!(content, "hello world");

        // Overwrite
        fs::write(&path, "updated content").unwrap();
        let content2 = fs::read_to_string(&path).unwrap();
        assert_eq!(content2, "updated content");

        let _ = fs::remove_dir_all(&tmp);
    }
}
