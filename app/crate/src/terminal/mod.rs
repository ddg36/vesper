// PTY engine (portable-pty: Linux, macOS and Windows ConPTY natively, no
// WSL or Node/Python worker required on Windows). Unix shells are strictly
// native Linux/macOS functionality retained for the future Linux release.
// No tab: the terminal tab
// (features/terminal) is built on it.

use std::io::{Read, Write};
use std::path::PathBuf;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};

pub struct Spawn {
    pub shell: String,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
}

pub struct PtySession {
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    writer: Box<dyn Write + Send>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// `$SHELL` on Unix, `%COMSPEC%` on Windows.
pub fn default_shell() -> String {
    let (var, fallback) = if cfg!(windows) {
        ("COMSPEC", "cmd.exe")
    } else {
        ("SHELL", "/bin/sh")
    };
    std::env::var(var)
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.into())
}

impl PtySession {
    /// Returns the session and its output reader. The reader blocks: read it
    /// on a thread; it ends (EOF or error) when the shell exits.
    pub fn spawn(spec: &Spawn) -> Result<(Self, Box<dyn Read + Send>), String> {
        let pair = native_pty_system()
            .openpty(size(spec.cols, spec.rows))
            .map_err(|e| e.to_string())?;
        let mut command = CommandBuilder::new(&spec.shell);
        command.cwd(&spec.cwd);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        // The parent must not keep the slave open, or the reader never sees EOF.
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        // portable-pty 0.8: the writer must be taken once, right after spawning.
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        Ok((
            Self {
                master: pair.master,
                child,
                writer,
            },
            reader,
        ))
    }

    pub fn write(&mut self, data: &[u8]) -> Result<(), String> {
        self.writer.write_all(data).map_err(|e| e.to_string())?;
        self.writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<(), String> {
        self.master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string())
    }

    pub fn kill(&mut self) -> Result<(), String> {
        self.child.kill().map_err(|e| e.to_string())
    }

    /// Exit code once the shell is gone (call after the reader ended).
    pub fn wait(&mut self) -> Option<u32> {
        self.child.wait().ok().map(|status| status.exit_code())
    }
}

/// Turns PTY byte chunks into text without breaking a UTF-8 character that
/// is split across two reads.
#[derive(Default)]
pub struct Utf8Stream {
    carry: Vec<u8>,
}

impl Utf8Stream {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.carry.extend_from_slice(bytes);
        let valid = match std::str::from_utf8(&self.carry) {
            Ok(_) => self.carry.len(),
            // An incomplete sequence at the end waits for the next chunk.
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => {
                let text = String::from_utf8_lossy(&self.carry).into_owned();
                self.carry.clear();
                return text;
            }
        };
        String::from_utf8(self.carry.drain(..valid).collect()).expect("checked above")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_split_across_reads_is_kept_whole() {
        let bytes = "añ€b".as_bytes();
        let mut stream = Utf8Stream::default();
        let mut text = String::new();
        for chunk in bytes.chunks(1) {
            text += &stream.push(chunk);
        }
        assert_eq!(text, "añ€b");
        assert_eq!(
            stream.push(&[0xff, b'x']),
            "\u{fffd}x",
            "invalid bytes do not stall the stream"
        );
    }
}
