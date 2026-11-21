fn main() {
    #[cfg(all(target_os = "windows", feature = "desktop"))]
    tauri_build::build();
}
