using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("CADFlow")]
[assembly: AssemblyProduct("CADFlow")]

sealed class Workspace : Form {
    readonly WebView2 view = new WebView2();
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CADFlow");
    readonly Label loading = new Label();
    Process backend;
    string origin;
    bool closing, closeAfterDownload;
    int saving;
    SavedExport lastExport;
    readonly Updater updater = Updater.FromLauncher();
    CancellationTokenSource downloading;
    bool installed;
    bool ready, flushed;
    TaskCompletionSource<bool> pendingFlush;
    readonly System.Web.Script.Serialization.JavaScriptSerializer json = new System.Web.Script.Serialization.JavaScriptSerializer();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")]
    static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr wparam, IntPtr lparam);
    static readonly int ActivateMessage = RegisterWindowMessage("CADFlow.ShowWorkspace.1");
    [STAThread] static void Main() {
        Workspace window;
        bool first;
        using (var mutex = new Mutex(true, @"Local\CADFlow.WebView2.1", out first)) {
            if (!first) {
                PostMessage(new IntPtr(0xffff), ActivateMessage, IntPtr.Zero, IntPtr.Zero);
                if (UpdateLaunch.EventName != null) Environment.ExitCode = UpdateLaunch.Unknown;
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            window = new Workspace();
            Application.Run(window);
            mutex.ReleaseMutex();
        }
        if (window.installed) {
            var error = window.updater.Restart();
            if (error != null) MessageBox.Show(error, "CADFlow 更新", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        } else if (window.updater != null) window.updater.Dispose();
    }
    protected override void WndProc(ref Message message) {
        if (message.Msg == ActivateMessage) {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
        }
        base.WndProc(ref message);
    }
    Workspace() {
        UpdateLaunch.ClearEnvironment();
        Text = "CADFlow 2.2.1  ·  图纸转 CAD";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        var area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(area.Width, 1380), Math.Min(area.Height, 900));
        MinimumSize = new Size(Math.Min(960,area.Width), Math.Min(620,area.Height));
        BackColor = Color.FromArgb(14,27,46);
        loading.ForeColor = Color.White;
        loading.Font = new Font("Microsoft YaHei UI", 15);
        loading.TextAlign = ContentAlignment.MiddleCenter;
        loading.Text = "CADFlow     正在启动本机工作台…";
        loading.Dock = DockStyle.Fill;
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        Controls.Add(loading);
        Controls.Add(view);
        loading.BringToFront();
        Shown += Start;
    }
    async Task<string> StartBackend() {
        var info = new ProcessStartInfo(Path.Combine(root, "runtime", "python.exe"), "-B host.py");
        info.WorkingDirectory = Path.Combine(root, "app");
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
        info.EnvironmentVariables["CADFLOW_DESKTOP_HOME"] = home;
        backend = Process.Start(info);
        backend.BeginErrorReadLine();
        var process = backend;
        var ready = Task.Run(async delegate {
            string line;
            while ((line = await process.StandardOutput.ReadLineAsync()) != null) {
                int port;
                if (line.StartsWith("CADFLOW_PORT=") && int.TryParse(line.Substring(13), out port) && port > 0 && port < 65536)
                    return "http://127.0.0.1:" + port;
            }
            throw new IOException("本机转换服务启动失败。请检查程序文件是否完整。");
        });
        if (await Task.WhenAny(ready,Task.Delay(45000)) != ready)
            throw new TimeoutException("本机转换服务启动超时。");
        string address = await ready;
        if (!closing) {
            process.Exited += delegate {
                if (!closing && IsHandleCreated) BeginInvoke((Action)delegate {
                    if (!closing) MessageBox.Show(this, "转换服务已停止，请重新启动 CADFlow。", "CADFlow");
                });
            };
            process.EnableRaisingEvents = true;
        }
        return address;
    }
    void OpenExternal(string target) {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch { MessageBox.Show(this, "无法打开系统浏览器，请检查默认浏览器设置。", "CADFlow"); }
    }
    async void Start(object sender, EventArgs args) {
        try {
            Directory.CreateDirectory(home);
            var backendTask = StartBackend();
            var env = await CoreWebView2Environment.CreateAsync(null,Path.Combine(home,"WebView2"));
            if (closing) return;
            await view.EnsureCoreWebView2Async(env);
            origin = await backendTask;
            if (closing) return;
            var web = view.CoreWebView2;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.NavigationStarting += (s,e) => {
                if (e.Uri != origin + "/" && !e.Uri.StartsWith("blob:" + origin + "/")) e.Cancel = true;
            };
            web.NewWindowRequested += (s,e) => {
                e.Handled = true;
                if (e.Uri == "https://chatgpt.com/settings/usage" ||
                    System.Text.RegularExpressions.Regex.IsMatch(e.Uri,
                      @"\Ahttps://github\.com/pluto0x0/pdf2cad/releases/(latest|tag/v[0-9]+\.[0-9]+\.[0-9]+|download/v[0-9]+\.[0-9]+\.[0-9]+/CADFlow(\.exe|-Windows-x64\.zip))\z"))
                    OpenExternal(e.Uri);
            };
            web.WebMessageReceived += (s,e) => {
                if (e.Source != origin + "/") return;
                string url;
                try { url = e.TryGetWebMessageAsString(); } catch { return; }
                if (url == "cadflow:ready") {
                    if (!ready) { ready = true; UpdateLaunch.Ready(); }
                    if (updater != null && downloading == null && updater.Prepared)
                        UpdateStatus("ready", updater.VersionName);
                    return;
                }
                if (url == "projects:saved" || url == "projects:failed") {
                    if (pendingFlush != null) pendingFlush.TrySetResult(url == "projects:saved");
                    return;
                }
                if (url.StartsWith("export:")) { OpenExport(url); return; }
                if (updater != null && url.StartsWith("update:")) { UpdateCommand(url); return; }
                if (System.Text.RegularExpressions.Regex.IsMatch(url,
                    "^" + System.Text.RegularExpressions.Regex.Escape(origin) + @"/auth/start\?ticket=[A-Za-z0-9_-]{32}$"))
                    OpenExternal(url);
            };
            web.DownloadStarting += SaveFile;
            web.DocumentTitleChanged += (s,e) => {
                Text = web.DocumentTitle.StartsWith("CADFlow") ? web.DocumentTitle : "CADFlow  ·  " + web.DocumentTitle;
            };
            web.NavigationCompleted += (s,e) => {
                if (e.IsSuccess) { loading.Hide(); view.Focus(); }
                else if (!ready && UpdateLaunch.EventName != null) BeginInvoke((Action)Close);
                else if (web.Source != origin + "/") loading.Text = "无法打开工作台，请重启 CADFlow。";
            };
            await web.AddScriptToExecuteOnDocumentCreatedAsync("window.cadflowDesktop=true;" +
                (updater == null ? "" : "window.cadflowUpdater=true;"));
            web.Navigate(origin + "/");
        } catch (WebView2RuntimeNotFoundException) {
            if (closing) return;
            if (MessageBox.Show(this,"需要 Microsoft Edge WebView2 运行时。现在打开微软官方下载页吗？",
                "CADFlow",MessageBoxButtons.YesNo) == DialogResult.Yes)
                OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/#download-section");
            Close();
        } catch(Exception ex) {
            if (closing) return;
            if (UpdateLaunch.EventName == null)
                MessageBox.Show(this,ex.Message,"CADFlow 启动失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
            Close();
        }
    }
    void UpdateStatus(string phase, string version, int percent = 0, string error = "") {
        if (!closing && !installed && !closeAfterDownload && view.CoreWebView2.Source == origin + "/")
            view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { type="update", phase, version, percent, error }));
    }
    async void UpdateCommand(string message) {
        if (closing || installed || closeAfterDownload) return;
        if (message == "update:cancel") {
            if (downloading != null) downloading.Cancel();
            else { updater.Dispose(); UpdateStatus("idle", ""); }
            return;
        }
        if (downloading != null) return;
        var match = System.Text.RegularExpressions.Regex.Match(message,
            @"\Aupdate:(download|install):([0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5})\z");
        if (!match.Success) return;
        var version = match.Groups[2].Value;
        try {
            if (match.Groups[1].Value == "install") {
                if (!updater.Prepared || updater.VersionName != version)
                    throw new InvalidDataException("更新尚未准备好，请重新下载。");
                if (saving > 0) {
                    UpdateStatus("ready", version, 100, "正在保存文件，请完成后再重启。");
                    return;
                }
                updater.Install();
                installed = true;
                BeginInvoke((Action)Close);
                return;
            }
            updater.Dispose();
            var cancel = downloading = new CancellationTokenSource();
            var progress = new Progress<int>(n => {
                if (downloading == cancel) UpdateStatus("downloading", version, n);
            });
            await Task.Run(() => updater.Download(version, cancel.Token, ((IProgress<int>)progress).Report));
            cancel.Token.ThrowIfCancellationRequested();
            UpdateStatus("ready", version, 100);
        } catch (Exception ex) {
            updater.Dispose();
            if (downloading != null && downloading.IsCancellationRequested) UpdateStatus("idle", "");
            else {
                string error = ex is InvalidDataException ? ex.Message :
                    ex is System.Net.WebException ? "无法从 GitHub 下载更新，请检查网络连接后重试。" :
                    ex is IOException || ex is UnauthorizedAccessException ?
                    "无法写入更新，请确认原 EXE 仍在、文件夹可写且磁盘空间充足。" :
                    "更新未完成，请稍后重试。";
                UpdateStatus("error", version, 0, error);
            }
        } finally {
            if (downloading != null) { downloading.Dispose(); downloading = null; }
            if (closeAfterDownload) Close();
        }
    }
    async void FlushAndClose() {
        pendingFlush = new TaskCompletionSource<bool>();
        var saved = pendingFlush.Task;
        bool ok = false;
        try {
            await view.CoreWebView2.ExecuteScriptAsync("void saveBeforeClose()");
            ok = await Task.WhenAny(saved,Task.Delay(25000)) == saved && await saved;
        } catch (Exception) {}
        if (closing) return;
        if (ok || MessageBox.Show(this, "无法确认项目已保存。仍要退出吗？", "CADFlow",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes) {
            flushed = true;
            BeginInvoke((Action)Close);
        } else {
            pendingFlush = null;
            if (view.CoreWebView2 != null) await view.CoreWebView2.ExecuteScriptAsync("lock('')");
        }
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        if (downloading != null && e.CloseReason == CloseReason.UserClosing) {
            e.Cancel = true;
            closeAfterDownload = true;
            downloading.Cancel();
        } else if (ready && !flushed && e.CloseReason == CloseReason.UserClosing &&
                   backend != null && !backend.HasExited && view.CoreWebView2.Source == origin + "/") {
            e.Cancel = true;
            if (pendingFlush == null) FlushAndClose();
        }
        base.OnFormClosing(e);
    }
    void ExportStatus(string error = "") {
        if (!closing && view.CoreWebView2.Source == origin + "/")
            view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {
                type="export", error, id=lastExport == null ? "" : lastExport.Id,
                name=lastExport == null ? "" : lastExport.Name
            }));
    }
    void OpenExport(string message) {
        if (closing || lastExport == null) return;
        try {
            var command = lastExport.Command(message);
            if (command != null) {
                using (Process.Start(command)) {}
            }
        } catch (FileNotFoundException) {
            lastExport = null;
            ExportStatus("文件已被移动或删除，请重新导出。");
        } catch (Exception) {
            ExportStatus("无法打开，请检查文件权限或系统默认应用。");
        }
    }
    void SaveFile(object sender, CoreWebView2DownloadStartingEventArgs e) {
        var operation = e.DownloadOperation;
        string ext = Path.GetExtension(e.ResultFilePath).ToLowerInvariant();
        if (!operation.Uri.StartsWith("blob:" + origin + "/") || !SavedExport.Allowed(ext)) {
            e.Cancel = true;
            return;
        }
        var defer = e.GetDeferral();
        e.Handled = true;
        BeginInvoke((Action)delegate {
            try {
                using (var dialog = new SaveFileDialog()) {
                    dialog.FileName = Path.GetFileName(e.ResultFilePath);
                    dialog.Filter = ext.Substring(1).ToUpperInvariant() + " 文件|*" + ext;
                    dialog.DefaultExt = ext.Substring(1);
                    dialog.OverwritePrompt = true;
                    dialog.RestoreDirectory = true;
                    if (dialog.ShowDialog(this) != DialogResult.OK) { e.Cancel = true; return; }
                    if (!SavedExport.Matches(dialog.FileName, ext)) {
                        e.Cancel = true;
                        ExportStatus("保存时请保留 " + ext + " 扩展名。");
                        return;
                    }
                    e.ResultFilePath = dialog.FileName;
                    saving++;
                    bool finished = false;
                    operation.StateChanged += (s,a) => {
                        if (finished || operation.State == CoreWebView2DownloadState.InProgress) return;
                        finished = true;
                        saving--;
                        if (closing) return;
                        if (operation.State == CoreWebView2DownloadState.Completed) {
                            try {
                                lastExport = new SavedExport(operation.ResultFilePath, ext);
                                ExportStatus();
                            } catch (IOException ex) {
                                ExportStatus(ex.Message);
                            }
                        } else ExportStatus("保存失败，请检查目标路径或磁盘空间。");
                    };
                }
            } catch { e.Cancel = true; ExportStatus("无法保存，请检查目标路径。"); }
            finally { defer.Complete(); }
        });
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        closing = true;
        view.Dispose();
        if (backend != null) {
            try {
                backend.StandardInput.Close();
                backend.WaitForExit(2000);
            } catch (InvalidOperationException) {}
            backend.Dispose();
        }
        base.OnFormClosed(e);
    }
}
