// Shell command validation (ported from Aurora runtime_shell.py): split a
// command line into segments without breaking quoted text, then check each
// segment's real command.

use crate::core::config;

/// Words that come before the real command and must be skipped.
const PREFIX_WORDS: &[&str] = &[
    "if", "then", "elif", "else", "do", "while", "until", "!", "time",
];
const WRAPPERS: &[&str] = &["sudo", "env", "command", "nohup", "exec", "builtin", "doas"];

/// Splits on ; newline | & ( ) ` without splitting inside quotes.
pub fn shell_segments(cmd: &str) -> Vec<String> {
    let mut segments = Vec::new();
    let mut buf = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;

    let mut flush = |buf: &mut String| {
        let text = buf.trim();
        if !text.is_empty() {
            segments.push(text.to_string());
        }
        buf.clear();
    };
    for ch in cmd.chars() {
        if escaped {
            buf.push(ch);
            escaped = false;
        } else if ch == '\\' && quote != Some('"') {
            buf.push(ch);
            escaped = true;
        } else if let Some(q) = quote {
            buf.push(ch);
            if ch == q {
                quote = None;
            }
        } else if ch == '\'' || ch == '"' {
            quote = Some(ch);
            buf.push(ch);
        } else if matches!(ch, ';' | '\n' | '|' | '&' | '(' | ')' | '`') {
            flush(&mut buf);
        } else {
            buf.push(ch);
        }
    }
    flush(&mut buf);
    segments
}

/// The command a segment really runs: `sudo env X=1 rm f` -> `rm`.
// ponytail: option VALUES are not skipped (`sudo -u bob rm` sees `bob`); the
// BLOCK_PATTERNS check still runs on the whole segment. Parse per-wrapper
// options if that gap matters.
fn real_command(segment: &str) -> &str {
    segment
        .split_whitespace()
        .find(|t| {
            !PREFIX_WORDS.contains(t)
                && !WRAPPERS.contains(t)
                && !t.contains('=')
                && !t.starts_with('-')
        })
        .unwrap_or("")
}

pub fn classify_segment(segment: &str) -> Result<(), String> {
    if let Some(block) = config::shell_read_only_block() {
        return Err(block);
    }
    let lower = segment.to_lowercase();
    if let Some(pattern) = config::BLOCK_PATTERNS
        .iter()
        .find(|p| lower.contains(&p.to_lowercase()))
    {
        return Err(format!("shell.blocked: {pattern}"));
    }
    let real = real_command(&lower);
    if config::DESTRUCTIVE.contains(&real) {
        return Err(format!("shell.destructive: {real}"));
    }
    Ok(())
}

pub fn validate_shell_command(cmd: &str) -> Result<(), String> {
    shell_segments(cmd)
        .iter()
        .try_for_each(|seg| classify_segment(seg))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basic_segments() {
        assert_eq!(
            shell_segments("ls; pwd | grep x"),
            vec!["ls", "pwd", "grep x"]
        );
    }

    #[test]
    fn quotes_protect_operators() {
        assert_eq!(shell_segments("echo 'a|b'; pwd"), vec!["echo 'a|b'", "pwd"]);
    }

    #[test]
    fn blocks_rm() {
        assert!(validate_shell_command("rm -rf /").is_err());
    }

    #[test]
    fn sees_through_wrappers() {
        assert!(validate_shell_command("sudo rm file").is_err());
        assert!(validate_shell_command("env LANG=C nohup dd if=/dev/zero").is_err());
        assert!(validate_shell_command("ls && sudo shred f").is_err());
    }

    #[test]
    fn allows_ls() {
        assert!(validate_shell_command("ls -la /tmp").is_ok());
        assert!(validate_shell_command("sudo apt list").is_ok());
    }
}
