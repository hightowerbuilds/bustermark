use std::path::Path;
use tauri::command;

/// All coordinates are zero-based, with columns measured in original UTF-16 code units.
#[derive(serde::Serialize, Debug)]
pub struct SearchResult {
    pub path: String, pub relative_path: String, pub line_number: usize,
    pub line_content: String, pub col: usize,
}
#[derive(serde::Serialize)]
pub struct SearchResponse {
    pub results: Vec<SearchResult>, pub skipped_files: usize, pub scanned_files: usize, pub truncated: bool,
}
const MAX_FILE_SIZE: usize = 1024 * 1024;

#[command]
pub fn workspace_search(workspace_root: String, query: String, limit: Option<usize>, exclude_paths: Option<Vec<String>>) -> Result<SearchResponse, String> {
    let mut response=SearchResponse {results:vec![],skipped_files:0,scanned_files:0,truncated:false};
    if query.is_empty() { return Ok(response); }
    if query.len()>1024 { return Err("Use a search phrase up to 1024 bytes".into()); }
    let needle=query.to_lowercase();
    let root=Path::new(&workspace_root);
    if !root.is_dir() { return Err("Search folder is missing or unavailable".into()); }
    let excluded: std::collections::HashSet<_>=exclude_paths.unwrap_or_default().into_iter().collect();
    let limit=limit.unwrap_or(200).clamp(1,1000);
    let mut bytes=0;
    for entry in ignore::WalkBuilder::new(root).hidden(true).git_ignore(true).git_global(true).git_exclude(true).build() {
        let entry=match entry {Ok(e)=>e,Err(_)=>{response.skipped_files+=1;continue;}};
        if !entry.file_type().is_some_and(|t|t.is_file()) {continue;}
        if response.scanned_files+response.skipped_files>=10_000 || bytes>=32*1024*1024 {response.truncated=true;break;}
        let path=entry.path();
        let canonical=std::fs::canonicalize(path).unwrap_or_else(|_|path.to_path_buf()).to_string_lossy().to_string();
        if excluded.contains(&canonical) {continue;}
        let content=match crate::file_tools::read_limited(path,MAX_FILE_SIZE).and_then(|b|String::from_utf8(b).map_err(|e|e.to_string())) {
            Ok(c) if !c.contains('\0')=>c,_=>{response.skipped_files+=1;continue;}
        };
        bytes+=content.len(); response.scanned_files+=1;
        for (line_number,line) in content.lines().enumerate() {
            if let Some(offset)=line.to_lowercase().find(&needle) {
                if response.results.len()>=limit {response.truncated=true;return Ok(response);}
                response.results.push(SearchResult {path:canonical.clone(),relative_path:path.strip_prefix(root).unwrap_or(path).to_string_lossy().to_string(),line_number,
                    col:original_column(line, offset),line_content:line.to_string()});
            }
        }
    }
    Ok(response)
}

fn original_column(line: &str, lower_offset: usize) -> usize {
    let (mut folded, mut utf16) = (0, 0);
    for c in line.chars() {
        if folded >= lower_offset { break; }
        let width = c.to_lowercase().map(|x| x.len_utf8()).sum::<usize>();
        if folded + width > lower_offset { break; }
        folded += width; utf16 += c.len_utf16();
    }
    utf16
}

#[cfg(test)]
mod search_tests {
    use super::*;
    #[test]
    fn original_utf16_coordinates_and_limits() {
        let dir=tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.md"),"İ🙂é target\nTARGET\nthird target").unwrap();
        let result=workspace_search(dir.path().to_string_lossy().into(),"target".into(),Some(2),None).unwrap();
        assert_eq!((result.results[0].line_number,result.results[0].col),(0,5));
        assert_eq!((result.results[1].line_number,result.results[1].col),(1,0)); assert!(result.truncated);
        let file=std::fs::File::create(dir.path().join("huge.md")).unwrap();file.set_len(2*1024*1024).unwrap();
        let all=workspace_search(dir.path().to_string_lossy().into(),"target".into(),Some(1000),None).unwrap();
        assert_eq!(all.results.len(),3);assert_eq!(all.skipped_files,1);assert!(!all.truncated);
    }
}

/// Walk a directory recursively and return all file paths (for command palette).
/// Respects .gitignore via the ignore crate.
#[command]
pub fn list_workspace_files(root: String) -> Result<Vec<WorkspaceFile>, String> {
    use ignore::WalkBuilder;

    let mut files = Vec::new();
    let walker = WalkBuilder::new(&root)
        .hidden(true) // skip hidden
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .build();

    let root_path = Path::new(&root);
    for entry in walker {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().is_some_and(|ft| ft.is_file()) {
            let path = entry.path().to_string_lossy().to_string();
            let relative = entry
                .path()
                .strip_prefix(root_path)
                .unwrap_or(entry.path())
                .to_string_lossy()
                .to_string();
            let name = entry
                .path()
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            files.push(WorkspaceFile {
                path,
                relative_path: relative,
                name,
            });
        }
    }

    Ok(files)
}

#[derive(serde::Serialize)]
pub struct WorkspaceFile {
    pub path: String,
    pub relative_path: String,
    pub name: String,
}
