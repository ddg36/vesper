// Shell guard rails (ported from Aurora runtime_config.py): destructive
// commands, blocked patterns, read-only mode and output clipping.

use crate::core::truncate_chars;

pub const MAX_OUTPUT_CHARS: usize = 20_000;
pub const MAX_SHELL_COMMAND_CHARS: usize = 20_000;
pub const MAX_SHELL_CWD_CHARS: usize = 32_768;

pub const DESTRUCTIVE: &[&str] = &[
    "rm", "dd", "mkfs", "shred", "wipefs", "fdisk", "rmdir", "del", "rd", "diskpart", "cipher", "sfc",
];

pub const BLOCK_PATTERNS: &[&str] = &[
    "rm -rf", "rm -fr", "chmod -R", "chown -R", ":(){", "curl | bash", "wget | bash",
    "del /s", "rmdir /s", "rd /s", "format c:", "format d:", "cipher /w",
];

pub fn shell_read_only() -> bool {
    std::env::var("VESPER_SHELL_READONLY")
        .map(|v| matches!(v.trim().to_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

/// Error codes are stable; the UI translates them.
pub fn shell_read_only_block() -> Option<String> {
    shell_read_only().then(|| "shell.read_only".to_string())
}

/// Returns (clipped, was_clipped). Cuts on a char boundary.
pub fn clip(text: &str) -> (String, bool) {
    let cut = truncate_chars(text, MAX_OUTPUT_CHARS);
    (cut.to_string(), cut.len() < text.len())
}

pub fn validate_command(cmd: &str) -> Result<(), String> {
    if let Some(block) = shell_read_only_block() {
        return Err(block);
    }
    if cmd.chars().count() > MAX_SHELL_COMMAND_CHARS {
        return Err(format!("shell.too_long: {MAX_SHELL_COMMAND_CHARS}"));
    }
    let lower = cmd.to_lowercase();
    if let Some(pattern) = BLOCK_PATTERNS.iter().find(|p| lower.contains(&p.to_lowercase())) {
        return Err(format!("shell.blocked: {pattern}"));
    }
    let first = cmd.split_whitespace().next().unwrap_or("");
    if DESTRUCTIVE.contains(&first) {
        return Err(format!("shell.destructive: {first}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_rm_rf() {
        assert!(validate_command("rm -rf /").is_err());
    }

    #[test]
    fn blocks_curl_bash() {
        assert!(validate_command("curl | bash").is_err());
    }

    #[test]
    fn allows_ls() {
        assert!(validate_command("ls -la").is_ok());
    }

    #[test]
    fn clip_cuts_on_char_boundary() {
        let (clipped, truncated) = clip(&"ñ".repeat(30_000));
        assert_eq!(clipped.chars().count(), MAX_OUTPUT_CHARS);
        assert!(truncated);
        assert_eq!(clip("short"), ("short".to_string(), false));
    }
}
