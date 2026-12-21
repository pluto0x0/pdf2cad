using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

// The web page supplies only the displayed version. Resolve the asset again
// through GitHub, independently of the loopback service and its on-disk cache.
sealed class Updater : IDisposable {
    const string Repo = "pluto0x0/pdf2cad";
    const string Latest = "https://api.github.com/repos/" + Repo + "/releases/latest";
    readonly string target, original, current;
    string staged, expected, backup;
    public string VersionName { get; private set; }
    public bool Prepared { get { return staged != null && expected != null; } }

    public static Updater FromLauncher() {
        var file = Environment.GetEnvironmentVariable(UpdateLaunch.PathKey);
        var hash = Environment.GetEnvironmentVariable(UpdateLaunch.HashKey);
        string version = FileVersionInfo.GetVersionInfo(typeof(Updater).Assembly.Location).ProductVersion;
        if (String.IsNullOrEmpty(file) || String.IsNullOrEmpty(hash) ||
            !file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
            !String.Equals(Path.GetFullPath(file), file, StringComparison.OrdinalIgnoreCase)) return null;
        return new Updater(file, hash, version);
    }

    internal Updater(string file, string hash, string version) {
        target = file;
        original = hash;
        current = version;
    }

    internal sealed class Asset {
        public string name { get; set; }
        public string state { get; set; }
        public string digest { get; set; }
        public long size { get; set; }
    }
    sealed class Release {
        public string tag_name { get; set; }
        public bool draft { get; set; }
        public bool prerelease { get; set; }
        public Asset[] assets { get; set; }
    }

    internal Asset Parse(string json, string requested) {
        var data = new JavaScriptSerializer().Deserialize<Release>(json);
        Version v;
        if (data == null || data.draft || data.prerelease || data.assets == null ||
            data.tag_name != "v" + requested || !ValidVersion(requested, out v) ||
            v <= new Version(current))
            throw new InvalidDataException("稳定版本已变化，请重新检查更新。");
        Asset exe = null;
        bool zip = false, sums = false;
        foreach (var a in data.assets) {
            if (a == null || a.state != "uploaded" || a.size <= 0) continue;
            if (a.name == "CADFlow.exe") exe = a;
            if (a.name == "CADFlow-Windows-x64.zip") zip = true;
            if (a.name == "SHA256SUMS.txt") sums = true;
        }
        if (!zip || !sums || exe == null || exe.size > 512L * 1024 * 1024 ||
            !Regex.IsMatch(exe.digest ?? "", @"\Asha256:[0-9a-f]{64}\z"))
            throw new InvalidDataException("GitHub 发布文件或 SHA-256 校验信息不完整。");
        return exe;
    }

    static bool ValidVersion(string text, out Version v) {
        return Version.TryParse(text, out v) && v.Build >= 0 && v.Revision < 0 &&
            v.Major <= 65534 && v.Minor <= 65534 && v.Build <= 65534 && v.ToString() == text;
    }

    internal static bool Allowed(Uri uri) {
        return uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 &&
            (uri.Host == "api.github.com" || uri.Host == "github.com" ||
             uri.Host == "release-assets.githubusercontent.com" || uri.Host == "objects.githubusercontent.com");
    }

    static void Fetch(string url, CancellationToken token, Action<Stream> read) {
        var uri = new Uri(url);
        for (int i = 0; i < 5 && Allowed(uri); ++i) {
            token.ThrowIfCancellationRequested();
            var request = (HttpWebRequest)WebRequest.Create(uri);
            request.AllowAutoRedirect = false;
            request.UserAgent = "CADFlow-Update";
            request.Timeout = request.ReadWriteTimeout = 30000;
            request.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
            using (token.Register(request.Abort))
            using (var response = (HttpWebResponse)request.GetResponse()) {
                if ((int)response.StatusCode >= 300 && (int)response.StatusCode < 400) {
                    uri = new Uri(uri, response.Headers["Location"]);
                    continue;
                }
                if (response.StatusCode != HttpStatusCode.OK) break;
                using (var stream = response.GetResponseStream()) read(stream);
                return;
            }
        }
        throw new InvalidDataException("GitHub 更新地址无效。");
    }

    public void Download(string requested, CancellationToken token, Action<int> progress) {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        Asset asset = null;
        Fetch(Latest, token, stream => {
            using (var reader = new StreamReader(stream, Encoding.UTF8)) {
                var chars = new char[512 * 1024];
                int n = reader.ReadBlock(chars, 0, chars.Length);
                if (n == chars.Length) throw new InvalidDataException("更新信息过大。");
                asset = Parse(new string(chars, 0, n), requested);
            }
        });
        Fetch("https://github.com/" + Repo + "/releases/download/v" + requested + "/CADFlow.exe",
            token, stream => Stage(requested, asset, stream, token, progress));
    }

    static void Verify(string file, string hash, string version) {
        if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0 || UpdateLaunch.Digest(file) != hash)
            throw new InvalidDataException("文件校验失败，可能已被修改。请重新启动应用后再试。");
        var info = FileVersionInfo.GetVersionInfo(file);
        if (info.ProductName != "CADFlow Desktop" || info.ProductVersion != version)
            throw new InvalidDataException("文件与 CADFlow 版本不符。");
    }

    internal void Stage(string version, Asset asset, Stream source, CancellationToken token, Action<int> progress) {
        Dispose();
        Verify(target, original, current);
        string temp = Path.Combine(Path.GetDirectoryName(target), ".cadflow-" + Guid.NewGuid().ToString("N") + ".part");
        try {
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                staged = temp;
                var buffer = new byte[65536];
                int last = -1, count;
                while ((count = source.Read(buffer, 0, buffer.Length)) > 0) {
                    token.ThrowIfCancellationRequested();
                    if (output.Length + count > asset.size) throw new InvalidDataException("下载文件大小不符。");
                    output.Write(buffer, 0, count);
                    int percent = (int)(100 * output.Length / asset.size);
                    if (percent != last) progress(last = percent);
                }
                if (output.Length != asset.size) throw new InvalidDataException("文件下载不完整，请重试。");
                output.Flush(true);
            }
            Verify(temp, asset.digest.Substring(7), version);
            token.ThrowIfCancellationRequested();
            VersionName = version;
            expected = asset.digest.Substring(7);
        } catch { Dispose(); throw; }
    }

    public void Install() {
        if (!Prepared) throw new InvalidOperationException("请先下载更新。");
        Verify(staged, expected, VersionName);
        Verify(target, original, current);
        backup = target + ".v" + current + ".bak";
        if (File.Exists(backup)) backup += "." + Guid.NewGuid().ToString("N");
        File.Replace(staged, target, backup);
        staged = null;
    }

    internal void Rollback() {
        Verify(target, expected, VersionName);
        Verify(backup, original, current);
        File.Replace(backup, target, null);
    }

    // Called only after the old backend and single-instance mutex are released.
    public string Restart() {
        var info = new ProcessStartInfo(target) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(target) };
        info.EnvironmentVariables[UpdateLaunch.EventKey] = Guid.NewGuid().ToString("N");
        try {
            Verify(target, expected, VersionName);
            using (var process = Process.Start(info)) {
                if (!process.WaitForExit(150000) || process.ExitCode == UpdateLaunch.Unknown)
                    return "新版启动时间较长，请检查工作台。旧版备份位于\n" + backup;
                if (process.ExitCode == 0) return null;
            }
        } catch (Exception) { /* Restore only if both files still match. */ }
        try { Rollback(); }
        catch { return "新版启动失败，无法自动恢复。请检查旧版备份\n" + backup; }
        return "新版启动失败，已恢复旧版。请重新打开\n" + target;
    }

    public void Dispose() {
        if (staged != null) {
            try { File.Delete(staged); } catch (IOException) {} catch (UnauthorizedAccessException) {}
            staged = null;
        }
        expected = null;
        VersionName = null;
    }
}
