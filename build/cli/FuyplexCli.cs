// Tiny Windows console launcher. No shell evaluation; binary stdout/stderr preserved.
// Installed as bin\fuyplex.exe next to the parent graphical executable.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

internal static class FuyplexCli
{
    // Microsoft's argv quoting rules, including backslashes immediately before quotes.
    static string Quote(string value)
    {
        StringBuilder b = new StringBuilder();
        b.Append('"');
        int slashes = 0;
        foreach (char ch in value)
        {
            if (ch == '\\') { slashes++; continue; }
            if (ch == '"') { b.Append('\\', slashes * 2 + 1); b.Append('"'); }
            else { b.Append('\\', slashes); b.Append(ch); }
            slashes = 0;
        }
        b.Append('\\', slashes * 2);
        b.Append('"');
        return b.ToString();
    }

    static int Main(string[] args)
    {
        try
        {
            string bin = AppDomain.CurrentDomain.BaseDirectory;
            string root = Path.GetFullPath(Path.Combine(bin, ".."));
            string exe = Path.Combine(root, "Fuyplex.exe");
            string entry = Path.Combine(root, "resources", "app.asar", "out", "main", "cliEntry.js");
            if (!File.Exists(exe)) {
                Console.Error.WriteLine("Fuyplex CLI: application not found beside this launcher.");
                return 125;
            }
            StringBuilder opts = new StringBuilder(Quote(entry));
            foreach (string arg in args) { opts.Append(' '); opts.Append(Quote(arg)); }
            ProcessStartInfo info = new ProcessStartInfo(exe, opts.ToString());
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            using (Process child = Process.Start(info))
            {
                Task output = child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
                Task error = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                child.WaitForExit();
                Task.WaitAll(output, error);
                return child.ExitCode;
            }
        }
        catch {
            Console.Error.WriteLine("Fuyplex CLI: unable to start local client.");
            return 125;
        }
    }
}
