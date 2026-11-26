//! Versioned chat history, replaced atomically. Invalid existing history is never overwritten.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, fs, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Manager};

const MAX_BYTES: usize = 64 * 1024 * 1024;
static HISTORY_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatHistory {
    version: u32,
    active_id: String,
    chats: Vec<Value>,
}

fn validate(history: &ChatHistory) -> Result<(), String> {
    if history.version != 1 { return Err("Unsupported chat history version; existing history was preserved.".into()); }
    let mut ids = HashSet::new();
    for chat in &history.chats {
        let id = chat["id"].as_str().ok_or("A saved chat has no ID")?;
        if id.is_empty() || id.len() > 128 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') || !ids.insert(id) {
            return Err("Invalid or duplicate chat ID; existing history was preserved.".into());
        }
        if !chat["title"].is_string() || !chat["entries"].is_array() || !chat["model"].is_string() {
            return Err("Invalid saved chat; existing history was preserved.".into());
        }
    }
    if !history.chats.is_empty() && !ids.contains(history.active_id.as_str()) {
        return Err("The active chat is missing; existing history was preserved.".into());
    }
    Ok(())
}

fn load(path: &Path) -> Result<Option<ChatHistory>, String> {
    match fs::metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
        Ok(meta) if meta.len() > MAX_BYTES as u64 => return Err("Chat history exceeds the 64 MiB limit; existing history was preserved.".into()),
        _ => {}
    }
    let bytes = crate::file_tools::read_limited(path, MAX_BYTES)?;
    let history = serde_json::from_slice(&bytes).map_err(|e| format!("Could not read chat history; existing history was preserved: {e}"))?;
    validate(&history)?;
    Ok(Some(history))
}

#[cfg(test)]
fn save(path: &Path, history: &ChatHistory) -> Result<(), String> {
    validate(history)?;
    // Legacy attachment-only chats can have blank titles. Keep load permissive
    // so the frontend can repair them, but never accept new blank-title writes.
    if history.chats.iter().any(|chat| chat["title"].as_str().is_none_or(|title|
        title.chars().all(|c| c.is_whitespace() || c == '\u{feff}')
    )) {
        return Err("A saved chat must have a nonempty title; existing history was preserved.".into());
    }
    // Do not overwrite damaged or future-version archives, even after a failed startup.
    load(path)?;
    let bytes = serde_json::to_vec(history).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES { return Err("Chat history is full (64 MiB). Delete an unneeded chat before saving more.".into()); }
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    crate::storage::write(path, &bytes, false).map_err(|e| format!("Could not save chat history: {e}"))
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("chats/history.json"))
}

#[tauri::command]
pub fn chat_history_load(app: AppHandle) -> Result<Option<ChatHistory>, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "Chat history is unavailable")?;
    load_partitioned(path(&app)?.parent().unwrap())
}

#[tauri::command]
pub fn chat_history_save(app: AppHandle, history: ChatHistory) -> Result<(), String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "Chat history is unavailable")?;
    validate(&history)?;
    checkpoint(path(&app)?.parent().unwrap(), ChatUpdate {active_id: history.active_id, chats: history.chats}, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> ChatHistory {
        serde_json::from_value(serde_json::json!({"version":1,"activeId":"chat-1","chats":[{"id":"chat-1","title":"Déjà 📝","entries":[],"model":""}]})).unwrap()
    }
    #[test]
    fn roundtrip_and_atomic_replacement() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("chats/history.json");
        assert!(load(&path).unwrap().is_none());
        let mut history = example(); save(&path, &history).unwrap();
        history.chats[0]["title"] = Value::String("Revised".into()); save(&path, &history).unwrap();
        assert_eq!(load(&path).unwrap().unwrap().chats[0]["title"], "Revised");
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }
    #[test]
    fn refuses_corrupt_future_and_duplicate_history_without_replacing_it() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("history.json");
        for bytes in [b"broken".as_slice(), br#"{"version":99,"activeId":"","chats":[]}"#] {
            fs::write(&path, bytes).unwrap(); assert!(save(&path, &example()).is_err());
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
        let mut history = example(); history.chats.push(history.chats[0].clone());
        assert!(validate(&history).is_err());
    }
    #[test]
    fn refuses_new_blank_titles_without_creating_or_replacing_history() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.json");
        save(&path, &example()).unwrap();
        let original = fs::read(&path).unwrap();
        for title in ["", " \n\t", "\u{00a0}", " \u{feff} "] {
            let mut history = example();
            history.chats[0]["title"] = Value::String(title.into());
            assert!(save(&path, &history).unwrap_err().contains("nonempty title"));
            assert_eq!(fs::read(&path).unwrap(), original);
            let new_path = dir.path().join("new/history.json");
            assert!(save(&new_path, &history).is_err());
            assert!(!new_path.exists());
        }
    }
    #[test]
    fn loads_legacy_blank_titles_and_allows_repaired_history_to_replace_them() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.json");
        let mut legacy = example();
        legacy.chats[0]["title"] = Value::String(" \n".into());
        legacy.chats[0]["entries"] = serde_json::json!([
            {"id":"message-1","kind":"user","text":"","attachments":[{"kind":"text","name":"Notes.md"}]}
        ]);
        let original = serde_json::to_vec(&legacy).unwrap();
        fs::write(&path, &original).unwrap();
        let mut repaired = load(&path).unwrap().unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        repaired.chats[0]["title"] = Value::String("Notes.md".into());
        save(&path, &repaired).unwrap();
        let restored = load(&path).unwrap().unwrap();
        assert_eq!(restored.chats[0]["title"], "Notes.md");
        assert_eq!(restored.chats[0]["entries"], legacy.chats[0]["entries"]);
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatUpdate { active_id: String, chats: Vec<Value> }
#[derive(Debug, Serialize, Deserialize, Clone)]
struct ChatFile { id: String, file: String, bytes: usize }
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest { version: u32, active_id: String, chats: Vec<ChatFile> }

fn manifest(dir: &Path) -> Result<Option<Manifest>, String> {
    let path = dir.join("index.json");
    if !path.exists() { return Ok(None); }
    let bytes = crate::file_tools::read_limited(&path, 4 * 1024 * 1024)?;
    let index: Manifest = serde_json::from_slice(&bytes).map_err(|e| format!("Chat index is damaged; preserved: {e}"))?;
    let mut ids = HashSet::new();
    if index.version != 1 || index.chats.iter().any(|entry| !ids.insert(entry.id.clone())
        || !entry.file.starts_with("chat-") || entry.file.contains(['/', '\\']) || entry.bytes > MAX_BYTES)
        || (!index.chats.is_empty() && !ids.contains(&index.active_id)) {
        return Err("Invalid chat index; original files were preserved".into());
    }
    Ok(Some(index))
}

fn load_partitioned(dir: &Path) -> Result<Option<ChatHistory>, String> {
    let Some(index) = manifest(dir)? else { return load(&dir.join("history.json")); };
    let mut history = ChatHistory {version: 1, active_id: index.active_id, chats: Vec::new()};
    let mut total = 0;
    for entry in index.chats {
        total += entry.bytes;
        if total > MAX_BYTES { return Err("Chat history exceeds 64 MiB; originals preserved".into()); }
        let bytes = crate::file_tools::read_limited(&dir.join(entry.file), entry.bytes)?;
        let chat: Value = serde_json::from_slice(&bytes).map_err(|e| format!("Saved chat is damaged; preserved: {e}"))?;
        if chat["id"].as_str() != Some(entry.id.as_str()) { return Err("Saved chat identity mismatch; original preserved".into()); }
        history.chats.push(chat);
    }
    validate(&history)?;
    Ok(Some(history))
}

// Copy-on-write conversation files followed by one atomic index replacement. A crash
// before the index commit leaves the entire previous archive usable. Unchanged chats
// are neither parsed nor serialized during streaming checkpoints.
fn checkpoint(dir: &Path, mut update: ChatUpdate, replace: bool) -> Result<(), String> {
    use std::io::Write;
    let previous = manifest(dir)?;
    let old_files = previous.as_ref().map(|m| m.chats.clone()).unwrap_or_default();
    let mut entries = if replace { Vec::new() } else { old_files.clone() };
    if previous.is_none() {
        if let Some(legacy) = load(&dir.join("history.json"))? {
            if !replace {
                for chat in legacy.chats { if !update.chats.iter().any(|c| c["id"] == chat["id"]) { update.chats.push(chat); } }
            }
        }
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut staged = Vec::new();
    for chat in update.chats {
        let id = chat["id"].as_str().ok_or("Saved chat has no ID")?.to_string();
        let single = ChatHistory {version: 1, active_id: id.clone(), chats: vec![chat.clone()]};
        validate(&single)?;
        if chat["title"].as_str().is_none_or(|t| t.chars().all(|c| c.is_whitespace() || c == '\u{feff}')) { return Err("A saved chat must have a nonempty title".into()); }
        let bytes = serde_json::to_vec(&chat).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_BYTES { return Err("Chat exceeds 64 MiB".into()); }
        let mut file = tempfile::Builder::new().prefix("chat-").suffix(".json").tempfile_in(dir).map_err(|e| e.to_string())?;
        file.write_all(&bytes).and_then(|_| file.as_file().sync_all()).map_err(|e| e.to_string())?;
        entries.retain(|entry| entry.id != id);
        entries.push(ChatFile {id, file: file.path().file_name().unwrap().to_string_lossy().into_owned(), bytes: bytes.len()});
        staged.push(file);
    }
    if entries.iter().map(|e| e.bytes).sum::<usize>() > MAX_BYTES { return Err("Chat history is full (64 MiB). Delete an unneeded chat before saving more.".into()); }
    if !entries.is_empty() && !entries.iter().any(|e| e.id == update.active_id) { return Err("Active chat is missing".into()); }
    let next = Manifest {version: 1, active_id: update.active_id, chats: entries};
    let bytes = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
    let mut committed_files = Vec::new();
    for file in staged {
        match file.keep() {
            Ok((_, path)) => committed_files.push(path),
            Err(error) => {
                for path in committed_files { let _ = fs::remove_file(path); }
                return Err(error.to_string());
            }
        }
    }
    if let Err(error) = crate::storage::write(&dir.join("index.json"), &bytes, false) {
        // Only remove this attempt's new files. Prior committed records remain intact.
        for path in committed_files { let _ = fs::remove_file(path); }
        return Err(error.to_string());
    }
    for entry in old_files { if !next.chats.iter().any(|e| e.file == entry.file) { let _ = fs::remove_file(dir.join(entry.file)); } }
    Ok(())
}

#[tauri::command]
pub fn chat_history_checkpoint(app: AppHandle, update: ChatUpdate) -> Result<(), String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "Chat history is unavailable")?;
    checkpoint(path(&app)?.parent().unwrap(), update, false)
}

#[cfg(test)]
mod checkpoint_tests {
    use super::*;
    fn chat(id: &str) -> Value { serde_json::json!({"id":id,"title":id,"entries":[],"model":""}) }
    #[test]
    fn migrates_once_and_only_replaces_changed_conversations() {
        let dir = tempfile::tempdir().unwrap();
        save(&dir.path().join("history.json"), &ChatHistory {version:1,active_id:"a".into(),chats:vec![chat("a"),chat("b")]}).unwrap();
        checkpoint(dir.path(),ChatUpdate {active_id:"a".into(),chats:vec![]},false).unwrap();
        let before = manifest(dir.path()).unwrap().unwrap();
        let mut a=chat("a"); a["entries"]=serde_json::json!([{"text":"partial"}]);
        checkpoint(dir.path(),ChatUpdate {active_id:"a".into(),chats:vec![a]},false).unwrap();
        let after=manifest(dir.path()).unwrap().unwrap();
        assert_eq!(before.chats.iter().find(|c|c.id=="b").unwrap().file,after.chats.iter().find(|c|c.id=="b").unwrap().file);
        assert_eq!(load_partitioned(dir.path()).unwrap().unwrap().chats.iter().find(|c|c["id"]=="a").unwrap()["entries"][0]["text"],"partial");
        checkpoint(dir.path(),ChatUpdate {active_id:"b".into(),chats:vec![chat("b")]},true).unwrap();
        assert_eq!(load_partitioned(dir.path()).unwrap().unwrap().chats.len(),1);
        // Old monolithic backup is deliberately retained during migration.
        assert!(dir.path().join("history.json").exists());
    }
    #[test]
    fn failed_checkpoint_and_invalid_index_preserve_committed_state() {
        let dir=tempfile::tempdir().unwrap();
        checkpoint(dir.path(),ChatUpdate {active_id:"a".into(),chats:vec![chat("a")]},false).unwrap();
        let before=fs::read(dir.path().join("index.json")).unwrap();
        assert!(checkpoint(dir.path(),ChatUpdate {active_id:"missing".into(),chats:vec![]},false).is_err());
        assert_eq!(fs::read(dir.path().join("index.json")).unwrap(),before);
        fs::write(dir.path().join("index.json"),"broken").unwrap();
        assert!(checkpoint(dir.path(),ChatUpdate {active_id:"a".into(),chats:vec![chat("a")]},false).is_err());
        assert_eq!(fs::read_to_string(dir.path().join("index.json")).unwrap(),"broken");
    }
}
