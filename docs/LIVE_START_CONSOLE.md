# Windows live startup console

The normal daily path uses backend 7785 and Vite 1420. The
live-start-console.ps1 entrypoint checks listener identity and HTTP health,
reuses healthy services, starts only missing services through their existing
scheduled controllers, and opens the UI after both are healthy. An occupied
unexpected port or unhealthy existing owner is not killed. Closing the
monitor (Ctrl+C) does not stop backend, watcher or Vite; the independent
controller still owns process replacement and rollback. Logs remain on disk
in tmp/live-web and are followed in the foreground console.

Use dev/start.bat (normal visible console) or
dev/scripts/launch-live-web.ps1 -Action Start. The local launcher defaults
to Start and routes ordinary Start to live-start-console.ps1, even when the
old shortcut passes -PreferHotpatch. Explicit -RepairHotpatch retains the
existing supervised compiler path. No automatic compiler promotion on
ordinary startup: failed compiler health checks had held the hidden
controller for roughly twelve minutes while both web services were healthy.
Explicit Activate, Refresh and Restore retain their existing paths.
-NoBrowser -NoWatch is suitable for a noninteractive warm startup check.

Local integration note: launch-live-web.ps1 and live-web.ps1 were already
untracked before this work. They were edited locally without staging their
preexisting contents. The former delegates ordinary Start as described;
the latter accepts -NoBrowser and skips its own browser open on Start.
The committed console and BAT use the existing live-development scripts;
this is not a standalone distribution or a release. Legacy WSL opt-in and
old Windows preview fallback remain available if the live controller is absent.

Verification on 2026-12-07: parsed the three PowerShell files; exercised
the live launcher with its historical shortcut flags and without arguments
(other than test flags); exercised dev/start.bat --no-browser. Vite PID
4408 and backend PID 1628 remained unchanged, /health returned ok
(version 0.7.26, schema 45). No services restarted; no new compiler
promotion or database migration requested. Cold and partial-start paths
and interactive window appearance not tested by terminating live services.
