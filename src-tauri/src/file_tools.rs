/// Read no more than the budget, including files growing after metadata inspection.
pub fn read_limited(path: &std::path::Path, limit: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > limit as u64 { return Err(format!("File exceeds the {} MiB limit", limit / 1024 / 1024)); }
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > limit { return Err("File grew beyond the read limit".into()); }
    Ok(bytes)
}

#[cfg(target_os = "macos")]
extern "C" {
    fn bm_trash_file(path: *const std::ffi::c_char, result: *mut std::ffi::c_char, capacity: usize) -> bool;
    fn bm_image_dimensions(bytes: *const u8, length: usize, width: *mut usize, height: *mut usize) -> bool;
}

pub fn trash(path: &str) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let path = std::ffi::CString::new(path).map_err(|_| "Invalid file path")?;
        let mut output = vec![0i8; 16384];
        let ok = unsafe { bm_trash_file(path.as_ptr(), output.as_mut_ptr(), output.len()) };
        let result = unsafe { std::ffi::CStr::from_ptr(output.as_ptr()) }.to_string_lossy().into_owned();
        if ok { Ok(result) } else { Err(result) }
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = path; Err("Trash is only available on macOS; the original item was preserved".into()) }
}

#[tauri::command]
pub fn image_dimensions(data: String) -> Result<(usize, usize), String> {
    use base64::Engine;
    if data.len() > 28 * 1024 * 1024 { return Err("Image exceeds 20 MB".into()); }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "Invalid image data")?;
    if bytes.len() > 20 * 1024 * 1024 { return Err("Image exceeds 20 MB".into()); }
    #[cfg(target_os = "macos")]
    {
        let (mut width, mut height) = (0usize, 0usize);
        if !unsafe { bm_image_dimensions(bytes.as_ptr(), bytes.len(), &mut width, &mut height) } {
            return Err("Image dimensions could not be read safely".into());
        }
        validate_dimensions(width, height)?;
        Ok((width, height))
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = bytes; Err("Image inspection requires macOS".into()) }
}

fn validate_dimensions(width: usize, height: usize) -> Result<(), String> {
    if width == 0 || height == 0 || width > 16384 || height > 16384 || width.saturating_mul(height) > 16_000_000 {
        return Err("Image exceeds the 16-megapixel limit or has invalid dimensions; resize it before opening or attaching it".into());
    }
    Ok(())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn bounds_file_reads_before_allocation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge.md");
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(1_000_000_000).unwrap();
        assert!(super::read_limited(&path, 8 * 1024 * 1024).unwrap_err().contains("8 MiB"));
        std::fs::write(&path, "small draft").unwrap();
        assert_eq!(super::read_limited(&path, 11).unwrap(), b"small draft");
        assert!(super::read_limited(&path, 10).is_err());
    }

    #[test]
    fn rejects_oversized_pixels_and_invalid_encoded_images_before_decode() {
        assert!(super::validate_dimensions(4000,4000).is_ok());
        for (w,h) in [(0,0),(16385,1),(4001,4000),(usize::MAX,usize::MAX)] {assert!(super::validate_dimensions(w,h).is_err());}
        assert!(super::image_dimensions("not-an-image".into()).is_err());
        assert_eq!(super::image_dimensions("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5t8AAAAASUVORK5CYII=".into()).unwrap(),(1,1));
    }

    #[test]
    fn trash_round_trip_preserves_folders_and_duplicate_names() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("a").join("BusterMark-test-note");
        let second = dir.path().join("b").join("BusterMark-test-note");
        for path in [&first, &second] { std::fs::create_dir_all(path).unwrap(); std::fs::write(path.join("draft.txt"), "keep").unwrap(); }
        let a = super::trash(first.to_str().unwrap()).unwrap();
        let b = super::trash(second.to_str().unwrap()).unwrap();
        assert_ne!(a, b);
        assert!(!first.exists()); assert!(!second.exists());
        // Restore only the disposable entries created by this test; leave the user's Trash alone.
        std::fs::rename(a, &first).unwrap(); std::fs::rename(b, &second).unwrap();
        assert_eq!(std::fs::read_to_string(first.join("draft.txt")).unwrap(), "keep");
        assert!(super::trash(dir.path().join("missing").to_str().unwrap()).is_err());
    }
}
