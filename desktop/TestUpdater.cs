// Offline fixtures live in a temporary directory, never in the installed app.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

#if FIXTURE
[assembly: AssemblyProduct("CADFlow Desktop")]
[assembly: AssemblyInformationalVersion("1.10.0")]
class Fixture {
    static int Main(string[] args) {
        string exe = Assembly.GetExecutingAssembly().Location;
        if (args.Length == 0)
            return UpdateLaunch.StartWorkspace(new ProcessStartInfo(exe, "workspace") { UseShellExecute=false }, exe);
        if (Environment.GetEnvironmentVariable(UpdateLaunch.PathKey) != exe ||
            Environment.GetEnvironmentVariable(UpdateLaunch.HashKey) != UpdateLaunch.Digest(exe)) return 1;
        UpdateLaunch.ClearEnvironment();
        if (!File.Exists("fail")) UpdateLaunch.Ready();
        return 0;
    }
}
#else
[assembly: AssemblyProduct("CADFlow Desktop")]
[assembly: AssemblyInformationalVersion("1.9.9")]
class TestUpdater {
    static void Check(bool ok) { if (!ok) throw new Exception("Update check failed"); }
    static void Reject(Action action) {
        try { action(); }
        catch (InvalidDataException) { return; }
        throw new Exception("Bad update accepted");
    }

    static void Main() {
        foreach (string ext in new[] {".dxf", ".dwg", ".json", ".csv"}) {
            string name = "测试 图纸,修订 & 2" + ext.ToUpperInvariant();
            string path = Path.GetFullPath(name);
            File.WriteAllText(path, "fixture");
            var export = new SavedExport(path, ext);
            Check(export.Name == name);
            Check(!SavedExport.Matches(path + ".exe", ext));
            Check(!SavedExport.Matches(path + ".exe", ".exe"));
            Check(export.Command("export:open:" + path) == null);
            Check(export.Command("export:open:" + new SavedExport(path, ext).Id) == null);
            var open = export.Command("export:open:" + export.Id);
            Check(open.UseShellExecute && open.FileName == path && open.Verb == "open");
            var folder = export.Command("export:folder:" + export.Id);
            Check(!folder.UseShellExecute && Path.GetFileName(folder.FileName) == "explorer.exe");
            Check(folder.Arguments == "/select,\"" + path + "\"");
            File.Delete(path);
            try { export.Command("export:open:" + export.Id); throw new Exception("Missing file accepted"); }
            catch (FileNotFoundException) {}
        }
        Console.WriteLine("Saved export actions OK");
        var file = Path.GetFullPath("图纸 工具.exe");
        File.Copy(Assembly.GetExecutingAssembly().Location, file);
        string old = UpdateLaunch.Digest(file), hash = UpdateLaunch.Digest("fixture.exe");
        byte[] bytes = File.ReadAllBytes("fixture.exe");
        var version = "1.10.0";
        var data = @"{""tag_name"":""v1.10.0"",""prerelease"":false,""draft"":false,""assets"":[
            {""name"":""CADFlow.exe"",""state"":""uploaded"",""size"":" + bytes.Length +
            @",""digest"":""sha256:" + hash + @"""},
            {""name"":""SHA256SUMS.txt"",""state"":""uploaded"",""size"":2},
            {""name"":""CADFlow-Windows-x64.zip"",""state"":""uploaded"",""size"":2}]}";
        using (var update = new Updater(file, old, "1.9.9")) {
            var asset = update.Parse(data, version);
            foreach (var bad in new[] {data.Replace("false","true"), data.Replace("uploaded","pending"),
                    data.Replace(hash,"bad"), data.Replace("CADFlow.exe","other.exe")})
                Reject(() => update.Parse(bad, version));
            foreach (var bad in new[] {"1.9.9","1.8.0","1.010.0","1.10.0-beta","1.10.0/x","1.10.65535"})
                Reject(() => update.Parse(data.Replace(version,bad), bad));
            Reject(() => update.Parse(data, "1.11.0"));
            foreach (var url in new[] {"http://github.com", "https://github.com.example.org", "https://github.com:8080", "https://user@github.com"})
                Check(!Updater.Allowed(new Uri(url)));
            Check(Updater.Allowed(new Uri("https://release-assets.githubusercontent.com/a")));

            Action stage = () => update.Stage(version, asset, new MemoryStream(bytes), CancellationToken.None, n => {});
            asset.size++;
            Reject(stage);
            asset.size--;
            bytes[0] ^= 1;
            Reject(stage);
            bytes[0] ^= 1;
            Reject(() => update.Stage("1.10.1", asset, new MemoryStream(bytes), CancellationToken.None, n => {}));
            try {
                update.Stage(version, asset, new MemoryStream(bytes), new CancellationToken(true), n => {});
                throw new Exception("Cancelled download accepted");
            } catch (OperationCanceledException) {}
            Check(Directory.GetFiles(".", "*.part").Length == 0);
            stage();
            File.AppendAllText(Directory.GetFiles(".", "*.part")[0], "changed");
            Reject(update.Install);
            Check(UpdateLaunch.Digest(file) == old);
            stage();
            File.AppendAllText(file, "changed");
            Reject(update.Install);
            File.Copy(Assembly.GetExecutingAssembly().Location, file, true);

            stage();
            update.Install();
            Check(UpdateLaunch.Digest(file) == hash && UpdateLaunch.Digest(file+".v1.9.9.bak") == old);
            Check(update.Restart() == null);
            update.Rollback();
            File.WriteAllText("fail", "");
            stage();
            update.Install();
            Check(update.Restart().Contains("已恢复旧版") && UpdateLaunch.Digest(file) == old);
        }
        Check(Directory.GetFiles(".", "*.part").Length == 0);
        Console.WriteLine("Desktop update, restart and rollback OK");
    }
}
#endif
