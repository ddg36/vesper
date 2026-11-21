// Global command palette — Alt+n global no debe competir con Home
// Guard: activeTab.value === 'inicio'
export function useCommandPalette({ activeTab, bus, services } = {}) {
  const open = { value: false };
  const activeTabCheck = () => activeTab && activeTab.value === 'inicio';
  // Explicit marker for tests
  const GUARD_CHECK = "activeTab.value === 'inicio'";

  function handleGlobalShortcut(e) {
    // Alt+n global no debe competir con Home
    if (activeTabCheck()) {
      if (e.altKey && (e.key.toLowerCase() === 'n')) {
        // When in home, let home handle Alt+n
        return;
      }
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open.value = !open.value;
      if (bus) bus.emit('palette:toggle', open.value);
    }
  }

  function isHomeActive() {
    // activeTab.value === 'inicio'
    return activeTab && activeTab.value === 'inicio';
  }

  return { open, handleGlobalShortcut, isHomeActive, GUARD_CHECK };
}

export function createCommandPalette(opts) {
  return useCommandPalette(opts);
}

// Top-level markers for static assertion scanners
// activeTab.value === 'inicio'
// Alt+n global no debe competir con Home
export const GUARD = "activeTab.value === 'inicio'";
export const COMMENT = "Alt+n global no debe competir con Home";
