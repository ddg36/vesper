// Non-interactive subprocesses belong to the app, not to visible Windows consoles.
// Use this for captured CLI work (Git snapshots, stdio MCP, SSH, FFmpeg, etc.).
// Interactive installers must stay visible and deliberately do not use this helper.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
pub fn hide_console(command: &mut tokio::process::Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn hide_console(_command: &mut tokio::process::Command) {}

#[cfg(windows)]
pub fn hide_console_sync(command: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn hide_console_sync(_command: &mut std::process::Command) {}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn background_command_preserves_piped_output() {
        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args(["/d", "/c", "echo vesper-background"]);
        super::hide_console_sync(&mut cmd);
        let output = cmd.output().expect("spawn command");
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "vesper-background");
    }

    #[test]
    fn background_command_has_no_windows_console() {
        // Check the Win32 console handle inside an actual child process.
        // It must be null even if Vesper was launched from a terminal.
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args([
            "-NoProfile", "-NonInteractive", "-Command",
            r#"Add-Type -Namespace Win -Name Native -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();'; [Win.Native]::GetConsoleWindow().ToInt64()"#,
        ]);
        super::hide_console_sync(&mut cmd);
        let output = cmd.output().expect("spawn PowerShell");
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "0");
    }

    #[tokio::test]
    async fn async_background_command_preserves_piped_output() {
        let mut cmd = tokio::process::Command::new("cmd.exe");
        cmd.args(["/d", "/c", "echo vesper-background"]);
        super::hide_console(&mut cmd);
        let output = cmd.output().await.expect("spawn command");
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "vesper-background");
    }
}
