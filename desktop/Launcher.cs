using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
[assembly: AssemblyTitle("CADFlow")]
[assembly: AssemblyProduct("CADFlow Desktop")]

static class Launcher {
    static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "CADFlow", "Desktop", Build.Version);
    static readonly string Program = Path.Combine(Folder, "CADFlow.Windows.exe");
    static void Extract() {
        using (var mutex = new Mutex(false, @"Local\CADFlow.Extract." + Build.Version)) {
            try { mutex.WaitOne(); } catch(AbandonedMutexException) {}
            try {
                if (File.Exists(Program)) return;
                string temp = Folder + "." + Guid.NewGuid().ToString("N");
                Directory.CreateDirectory(temp);
                using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("cadflow.zip"))
                using (var archive = new ZipArchive(data,ZipArchiveMode.Read)) {
                    archive.ExtractToDirectory(temp);
                }
                Directory.Move(temp,Folder);
            } finally { mutex.ReleaseMutex(); }
        }
    }
    static void Run() {
        var info = new ProcessStartInfo(Program) { UseShellExecute=false, WorkingDirectory=Folder };
        Environment.ExitCode = UpdateLaunch.StartWorkspace(info, Application.ExecutablePath);
    }
    static void Error(Exception ex) {
        Environment.ExitCode = UpdateLaunch.Failed;
        if (UpdateLaunch.EventName != null) return;
        MessageBox.Show("无法启动 CADFlow。\n" + ex.Message,"CADFlow",MessageBoxButtons.OK,MessageBoxIcon.Error);
    }
    [STAThread] static void Main() {
        try {
            if (File.Exists(Program)) { Run(); return; }
            Application.EnableVisualStyles();
            var form = new Form {
                Text="CADFlow", Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath),
                ClientSize=new Size(430,128), StartPosition=FormStartPosition.CenterScreen,
                FormBorderStyle=FormBorderStyle.FixedDialog, ControlBox=false,
                BackColor=Color.FromArgb(14,27,46), ForeColor=Color.White
            };
            form.Controls.Add(new Label { Text="CADFlow    正在准备本机转换环境…", Dock=DockStyle.Fill,
                TextAlign=ContentAlignment.MiddleCenter, Font=new Font("Microsoft YaHei UI",13) });
            form.Controls.Add(new ProgressBar { Dock=DockStyle.Bottom,Height=6,Style=ProgressBarStyle.Marquee });
            form.Shown += async delegate {
                try { await Task.Run((Action)Extract); Run(); }
                catch(Exception ex) { Error(ex); }
                finally { form.Close(); }
            };
            Application.Run(form);
        } catch(Exception ex) { Error(ex); }
    }
}
