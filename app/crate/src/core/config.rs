// Shell guard rails (ported from Aurora runtime_config.py): destructive
// commands, blocked patterns, read-only mode and output clipping.

pub const DESTRUCTIVE: &[&str] = &[
    "rm", "dd", "mkfs", "shred", "wipefs", "fdisk", "rmdir", "del", "rd", "diskpart", "cipher",
    "sfc",
];

pub const BLOCK_PATTERNS: &[&str] = &[
    "rm -rf",
    "rm -fr",
    "chmod -R",
    "chown -R",
    ":(){",
    "curl | bash",
    "wget | bash",
    "del /s",
    "rmdir /s",
    "rd /s",
    "format c:",
    "format d:",
    "cipher /w",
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
