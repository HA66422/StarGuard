using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

/* 极速环道 · 启动器
 * 用一个独立的浏览器配置文件以「应用窗口」模式打开本目录下的 index.html。
 * 这样圈速/幽灵车记录能长期保存在 %LOCALAPPDATA%\ApexCircuit 里。
 */
static class Launcher
{
    static readonly string[] ChromePaths = {
        @"C:\Program Files\Google\Chrome\Application\chrome.exe",
        @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    };

    static string LogPath;

    static string[] LogCandidates()
    {
        string exeDir = AppDomain.CurrentDomain.BaseDirectory;
        return new[] {
            Path.Combine(exeDir, "launcher.log"),
            Path.Combine(Path.GetTempPath(), "apex_launcher.log"),
        };
    }

    static void Log(string msg)
    {
        string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + msg + "\r\n";
        if (LogPath != null)
        {
            try { File.AppendAllText(LogPath, line); return; } catch { }
        }
        foreach (string cand in LogCandidates())
        {
            try { File.AppendAllText(cand, line); LogPath = cand; return; }
            catch { }
        }
    }

    [STAThread]
    static void Main()
    {
        try
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string index = Path.Combine(dir, "index.html");
            if (!File.Exists(index))
            {
                // 启动器可能放在 launcher\ 子目录里
                index = Path.Combine(Path.GetFullPath(Path.Combine(dir, "..")), "index.html");
            }
            if (!File.Exists(index))
            {
                Log("FAIL index.html not found; base=" + dir);
                MessageBox.Show("找不到 index.html。\n请把启动器放在游戏目录里再运行。",
                    "极速环道", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string url = new Uri(index).AbsoluteUri;
            string profileRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ApexCircuit");
            Directory.CreateDirectory(profileRoot);
            string profile = Path.Combine(profileRoot, "browser");

            string browser = null;
            foreach (string p in ChromePaths)
                if (File.Exists(p)) { browser = p; break; }
            if (browser == null) browser = FindFromRegistry();
            Log("base=" + dir + " url=" + url + " browser=" + (browser ?? "(default)"));

            if (browser != null)
            {
                var psi = new ProcessStartInfo(browser);
                psi.Arguments =
                    "--app=\"" + url + "\"" +
                    " --window-size=1320,812" +
                    " --user-data-dir=\"" + profile + "\"" +
                    " --allow-file-access-from-files" +
                    " --autoplay-policy=no-user-gesture-required" +
                    " --no-first-run --no-default-browser-check" +
                    " --disable-features=Translate,MediaRouter" +
                    " --disable-background-timer-throttling" +
                    " --disable-renderer-backgrounding";
                psi.UseShellExecute = false;
                if (Environment.GetEnvironmentVariable("APEX_DRYRUN") == "1")
                {
                    Log("DRYRUN args: " + psi.Arguments);
                    return;
                }
                Process proc = Process.Start(psi);
                Log("started pid=" + (proc == null ? -1 : proc.Id));
            }
            else
            {
                // 没有 Chrome/Edge 就用默认浏览器打开（会带地址栏，但能玩）
                Log("no chrome/edge, falling back to default browser");
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
        }
        catch (Exception ex)
        {
            Log("EXCEPTION " + ex.GetType().Name + ": " + ex.Message);
            MessageBox.Show("启动失败：" + ex.Message, "极速环道",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    static string FindFromRegistry()
    {
        string[] probes = {
            @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
            @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe",
        };
        foreach (string probe in probes)
        {
            foreach (Microsoft.Win32.RegistryKey root in new[] {
                Microsoft.Win32.Registry.LocalMachine, Microsoft.Win32.Registry.CurrentUser })
            {
                try
                {
                    using (var k = root.OpenSubKey(probe))
                    {
                        if (k == null) continue;
                        string v = k.GetValue(null) as string;
                        if (!string.IsNullOrEmpty(v) && File.Exists(v)) return v;
                    }
                }
                catch { }
            }
        }
        return null;
    }
}
