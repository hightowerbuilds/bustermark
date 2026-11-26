//! Bounded process output. Always drain stderr; terminate the entire process group on failure.
use std::{io, process::Output, time::Duration};
use tokio::{io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt}, process::Child};

pub const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;
pub const LINE_LIMIT: usize = 1024 * 1024;
pub const TAIL_LIMIT: usize = 64 * 1024;

pub fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(pid) = pid { unsafe { libc::kill(-(pid as i32), libc::SIGKILL); } }
}

pub async fn drain_tail(mut reader: impl AsyncRead + Unpin) -> io::Result<Vec<u8>> {
    let mut tail = Vec::new();
    let mut chunk = [0; 8192];
    loop {
        let n = reader.read(&mut chunk).await?;
        if n == 0 { return Ok(tail); }
        let excess = (tail.len() + n).saturating_sub(TAIL_LIMIT);
        tail.drain(..excess);
        tail.extend_from_slice(&chunk[..n]);
    }
}

async fn read_bounded(reader: impl AsyncRead + Unpin) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take((OUTPUT_LIMIT + 1) as u64).read_to_end(&mut bytes).await?;
    if bytes.len() > OUTPUT_LIMIT { return Err(io::Error::other("CLI output exceeded 4 MB")); }
    Ok(bytes)
}

pub async fn read_line(reader: &mut (impl AsyncBufRead + Unpin)) -> io::Result<Option<String>> {
    let mut bytes = Vec::new();
    loop {
        let chunk = reader.fill_buf().await?;
        if chunk.is_empty() { break; }
        let end = chunk.iter().position(|b| *b == b'\n').map(|i| i + 1);
        let n = end.unwrap_or(chunk.len());
        if bytes.len() + n > LINE_LIMIT { return Err(io::Error::other("CLI protocol line exceeded 1 MB")); }
        bytes.extend_from_slice(&chunk[..n]);
        reader.consume(n);
        if end.is_some() { break; }
    }
    if bytes.is_empty() { return Ok(None); }
    String::from_utf8(bytes).map(Some).map_err(|_| io::Error::other("CLI output was not UTF-8"))
}

pub async fn collect(child: &mut Child, timeout: Duration) -> Result<Output, String> {
    let pid = child.id();
    let stdout = child.stdout.take().ok_or("CLI stdout unavailable")?;
    let stderr = child.stderr.take().ok_or("CLI stderr unavailable")?;
    let result = tokio::time::timeout(timeout, async {
        tokio::try_join!(read_bounded(stdout), drain_tail(stderr), child.wait())
    }).await;
    match result {
        Ok(Ok((stdout, stderr, status))) => { kill_group(pid); Ok(Output {status, stdout, stderr}) }
        failure => {
            kill_group(pid);
            let _ = child.kill().await;
            let _ = child.wait().await;
            Err(match failure { Err(_) => "CLI took too long to answer".into(), Ok(Err(error)) => error.to_string(), _ => unreachable!() })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;
    use tokio::process::Command;
    #[cfg(unix)]
    async fn shell(script: &str, duration: Duration) -> Result<Output, String> {
        let mut command = Command::new("sh");
        command.args(["-c", script]).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).process_group(0);
        collect(&mut command.spawn().unwrap(), duration).await
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn drains_large_stderr_and_keeps_its_tail() {
        let output = shell("head -c 200000 /dev/zero >&2; printf tail >&2; printf '{\"ok\":true}'", Duration::from_secs(5)).await.unwrap();
        assert!(output.status.success());
        assert_eq!(output.stderr.len(), TAIL_LIMIT);
        assert!(output.stderr.ends_with(b"tail"));
        assert_eq!(output.stdout, b"{\"ok\":true}");
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn refuses_oversized_stdout_and_times_out_descendant_held_pipes() {
        assert!(shell("head -c 5000000 /dev/zero", Duration::from_secs(5)).await.unwrap_err().contains("exceeded"));
        assert!(shell("sleep 60 & wait", Duration::from_millis(150)).await.unwrap_err().contains("too long"));
        assert!(shell("printf retry", Duration::from_secs(5)).await.unwrap().status.success());
    }
    #[tokio::test]
    async fn bounds_protocol_lines_before_allocating_and_rejects_invalid_utf8() {
        assert!(read_line(&mut &vec![b'a'; LINE_LIMIT + 1][..]).await.unwrap_err().to_string().contains("exceeded"));
        assert!(read_line(&mut &[0xff, b'\n'][..]).await.is_err());
        assert_eq!(read_line(&mut &b"{}\n"[..]).await.unwrap(), Some("{}\n".into()));
    }
}
