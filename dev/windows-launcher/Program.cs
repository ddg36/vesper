using System.Diagnostics;
using System.Drawing;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VesperDev;

// Isolated preview launcher. Uses Helium/Chromium in --app mode, without Edge.
// Legacy Linux/WSL preview: an opt-in WSL snapshot listens on :7781.
// It must never wake Debian by default on Windows; the supported native
// desktop release is Rust + Tauri, built by tools/windows.ps1.
internal static class Program
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(3) };
    private const string Ui = "http://127.0.0.1:7781/";
    private const string Api = "http://127.0.0.1:7781/health";

    [STAThread]
    private static int Main(string[] args)
    {
        // Safe, headless smoke test: checks the local services and the browser
        // executable; it never opens a window or starts/restarts the backend.
        if (args.Contains("--check"))
            return Ready().GetAwaiter().GetResult() && BrowserExecutable() is not null ? 0 : 1;
        if (args.Contains("--browser-check"))
            return BrowserExecutable() is not null ? 0 : 1;
        if (args.Contains("--snapshot-check"))
        {
            var dir = FindRoot();
            return dir != null
                && File.Exists(Path.Combine(dir, "tmp", "dev-runtime", "windows-preview", "vesper"))
                && File.Exists(Path.Combine(dir, "tmp", "dev-runtime", "windows-preview", "ui", "index.html")) ? 0 : 1;
        }
        if (args.Contains("--stop-preview"))
        {
            var dir = FindRoot();
            return dir is null ? 1 : RunPreviewScript(dir, "stop").GetAwaiter().GetResult();
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new VesperWindow(FindRoot()));
        return 0;
    }

    private static string? FindRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory);
             dir != null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "dev", "start.bat")))
                return dir.FullName;
        }
        return null;
    }

    private static async Task<bool> Ready()
    {
        try
        {
            using var api = await Http.GetAsync(Api);
            if (!api.IsSuccessStatusCode) return false;
            using var ui = await Http.GetAsync(Ui);
            return ui.IsSuccessStatusCode;
        }
        catch (HttpRequestException) { return false; }
        catch (TaskCanceledException) { return false; }
    }

    private static string? BrowserExecutable()
    {
        var configured = Environment.GetEnvironmentVariable("VESPER_BROWSER_BIN");
        if (ValidBrowser(configured)) return configured;

        // The user's default HTTP handler is authoritative. Its command is
        // read from the registry; never invoke the command string via cmd.exe.
        using var userChoice = Registry.CurrentUser.OpenSubKey(
            @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice");
        var progId = userChoice?.GetValue("ProgId") as string;
        if (!string.IsNullOrWhiteSpace(progId))
        {
            using var command = Registry.ClassesRoot.OpenSubKey($@"{progId}\shell\open\command");
            var executable = ExecutableFromCommand(command?.GetValue(null) as string);
            if (ValidBrowser(executable)) return executable;
        }

        // Registered browsers, when the default browser isn't app-mode capable.
        foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using var installed = root.OpenSubKey(@"SOFTWARE\Clients\StartMenuInternet");
            foreach (var keyName in installed?.GetSubKeyNames() ?? [])
            {
                using var command = installed!.OpenSubKey($@"{keyName}\shell\open\command");
                var executable = ExecutableFromCommand(command?.GetValue(null) as string);
                if (ValidBrowser(executable)) return executable;
            }
        }
        return null;
    }

    private static string? ExecutableFromCommand(string? command)
    {
        if (string.IsNullOrWhiteSpace(command)) return null;
        var match = Regex.Match(command, "^\\s*\"(?<path>[^\"]+\\.exe)\"", RegexOptions.IgnoreCase);
        if (!match.Success)
            match = Regex.Match(command, @"^\s*(?<path>.*?\.exe)(?:\s|$)", RegexOptions.IgnoreCase);
        return match.Success ? Environment.ExpandEnvironmentVariables(match.Groups["path"].Value) : null;
    }

    private static bool ValidBrowser(string? executable)
    {
        if (string.IsNullOrWhiteSpace(executable) || !File.Exists(executable)) return false;
        var name = Path.GetFileName(executable).ToLowerInvariant();
        // msedge.exe deliberately excluded: never trigger Edge/WebView2 here.
        return name is "chrome.exe" or "brave.exe" or "chromium.exe"
            or "helium.exe" or "vivaldi.exe" or "opera.exe";
    }

    private static void OpenApp(string executable, string root)
    {
        // The isolated browser profile prevents cookies, sessions and local
        // storage of the preview from mixing with the development instance.
        var profile = Path.Combine(root, "users", "previews", "windows", "browser-profile");
        Directory.CreateDirectory(profile);
        var process = Process.Start(new ProcessStartInfo
        {
            FileName = executable,
            Arguments = $"--user-data-dir=\"{profile}\" --app={Ui} --window-size=1280,760 --no-first-run",
            WorkingDirectory = Path.GetDirectoryName(executable)!,
            UseShellExecute = false,
            CreateNoWindow = true,
        });
        if (process is null) throw new InvalidOperationException("No se pudo iniciar el navegador.");
    }

    private static void OpenDefaultBrowser()
    {
        Process.Start(new ProcessStartInfo(Ui) { UseShellExecute = true });
    }

    private static async Task<int> RunPreviewScript(string root, string action)
    {
        // Historical Linux development mode, not the Windows-native runtime.
        // Keep this path for future Linux work but never auto-start WSL.
        if (Environment.GetEnvironmentVariable("VESPER_ENABLE_LINUX_WSL") != "1")
            throw new InvalidOperationException(
                "Legacy Linux/WSL preview disabled. Use native Vesper.exe or opt in with VESPER_ENABLE_LINUX_WSL=1.");
        var run = new ProcessStartInfo
        {
            FileName = "wsl.exe",
            WorkingDirectory = root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            RedirectStandardOutput = true,
        };
        run.ArgumentList.Add("-d");
        run.ArgumentList.Add("Debian");
        run.ArgumentList.Add("--");
        run.ArgumentList.Add("bash");
        run.ArgumentList.Add("./dev/windows-launcher/run-preview.sh");
        run.ArgumentList.Add(action);
        using var process = Process.Start(run) ?? throw new InvalidOperationException("WSL no pudo iniciar la vista previa.");
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();
        if (process.ExitCode != 0)
            throw new InvalidOperationException("Error del backend aislado: " + (await stderr).Trim());
        _ = await stdout;
        return process.ExitCode;
    }

    private sealed class VesperWindow : Form
    {
        private readonly string? _root;
        private readonly Label _status = new()
        {
            Dock = DockStyle.Fill,
            Text = "Iniciando Vesper...",
            ForeColor = Color.FromArgb(220, 230, 241),
            BackColor = Color.FromArgb(23, 30, 42),
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font("Segoe UI", 12),
        };
        private readonly Button _browserButton = new()
        {
            Text = "Abrir en navegador predeterminado",
            Dock = DockStyle.Bottom,
            Height = 42,
            Visible = false,
        };

        public VesperWindow(string? root)
        {
            _root = root;
            Text = "Vesper — Vista previa aislada (sin Edge)";
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(520, 240);
            Size = new Size(740, 330);
            BackColor = Color.FromArgb(23, 30, 42);
            Controls.Add(_status);
            Controls.Add(_browserButton);
            _browserButton.Click += (_, _) =>
            {
                try { OpenDefaultBrowser(); Close(); }
                catch (Exception e) { Fail(e.Message); }
            };
            Shown += async (_, _) => await StartAsync();
        }

        private async Task StartAsync()
        {
            try
            {
                if (_root is null)
                {
                    Fail("La versión aislada necesita su carpeta de Vesper. No se utilizará :7780.");
                    return;
                }
                _status.Text = "Iniciando vista previa en :7781 (sin tocar :7780)...";
                await RunPreviewScript(_root, "start");
                if (IsDisposed) return;
                if (!await Ready())
                {
                    Fail("La vista previa no responde en :7781. Revisa users/previews/windows/logs/backend.log.");
                    return;
                }

                var browser = BrowserExecutable();
                if (browser is null)
                {
                    // Not a Chromium-family default: opening the system's
                    // default browser still never requires WebView2/Edge runtime.
                    OpenDefaultBrowser();
                }
                else OpenApp(browser, _root);

                Close();
            }
            catch (Exception e) { Fail("No se pudo abrir Vesper: " + e.Message); }
        }

        private void Fail(string message)
        {
            if (IsDisposed) return;
            _status.Text = message;
            _browserButton.Visible = true;
        }
    }
}
