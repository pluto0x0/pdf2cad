using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading;

// Shared by the self-extracting EXE and its workspace. Only an update launch
// stays alive until the new workspace acknowledges that the UI is running.
static class UpdateLaunch {
    public const string PathKey = "CADFLOW_LAUNCHER";
    public const string HashKey = "CADFLOW_LAUNCHER_SHA256";
    public const string EventKey = "CADFLOW_UPDATE_ID";
    public const int Failed = 41, Unknown = 42;
    public static readonly string EventName;
    static UpdateLaunch() { EventName = ReadEvent(); }

    public static void ClearEnvironment() {
        foreach (var key in new[] { PathKey, HashKey, EventKey })
            Environment.SetEnvironmentVariable(key, null);
    }

    static string ReadEvent() {
        Guid id;
        return Guid.TryParseExact(Environment.GetEnvironmentVariable(EventKey), "N", out id)
            ? @"Local\CADFlow.Ready." + id.ToString("N") : null;
    }

    public static string Digest(string file) {
        using (var input = File.OpenRead(file))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    public static int StartWorkspace(ProcessStartInfo info, string launcher) {
        info.EnvironmentVariables[PathKey] = launcher;
        info.EnvironmentVariables[HashKey] = Digest(launcher);
        if (EventName == null) {
            Process.Start(info).Dispose();
            return 0;
        }
        using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, EventName))
        using (var process = Process.Start(info)) {
            var timer = Stopwatch.StartNew();
            while (!ready.WaitOne(200)) {
                if (process.HasExited) return ready.WaitOne(0) ? 0 :
                    process.ExitCode == Unknown ? Unknown : Failed;
                if (timer.Elapsed.TotalSeconds >= 90) return Unknown;
            }
            return 0;
        }
    }

    public static void Ready() {
        if (EventName == null) return;
        EventWaitHandle signal;
        if (EventWaitHandle.TryOpenExisting(EventName, out signal))
            using (signal) signal.Set();
    }
}
