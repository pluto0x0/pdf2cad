using System;
using System.Diagnostics;
using System.IO;

// The WebView can refer only to the latest successful save, never supply a path.
sealed class SavedExport {
    readonly string path;
    internal readonly string Id = Guid.NewGuid().ToString("N");
    internal string Name { get { return Path.GetFileName(path); } }

    internal static bool Allowed(string ext) {
        return ext == ".dxf" || ext == ".dwg" || ext == ".json" || ext == ".csv";
    }
    internal static bool Matches(string file, string ext) {
        return Allowed(ext) && Path.IsPathRooted(file) &&
            String.Equals(Path.GetExtension(file), ext, StringComparison.OrdinalIgnoreCase);
    }
    internal SavedExport(string file, string ext) {
        if (!Matches(file, ext) || !File.Exists(file))
            throw new IOException("未找到已导出的文件。");
        path = file;
    }
    internal ProcessStartInfo Command(string message) {
        bool folder = message == "export:folder:" + Id;
        if (!folder && message != "export:open:" + Id) return null;
        if (!File.Exists(path)) throw new FileNotFoundException();
        if (folder)
            return new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                "explorer.exe"), "/select,\"" + path + "\"") { UseShellExecute = false };
        return new ProcessStartInfo(path) { UseShellExecute = true, Verb = "open" };
    }
}
