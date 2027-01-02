// fenir.exe on Windows, which server.ps1 makes with the compiler that Windows has. It hands what was typed to fenir.ps1 as letters and
// digits only. A .cmd file would do, but cmd reads the words as commands first, such as a person's name with a & in it.
// In the language of C# 5, which is all that this compiler knows.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

static class Fenir {
  static int Main(string[] typed) {
    // Ctrl and C are for what it started, which ends this too.
    Console.CancelKeyPress += delegate(object from, ConsoleCancelEventArgs e) { e.Cancel = true; };
    // Both by their full address, so that no program of the folder it is called in takes their place.
    string shell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell\\v1.0\\powershell.exe");
    string script = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..\\@APP@\\scripts\\setup\\fenir.ps1"));
    // Each with a sign before it, so that an empty one arrives too.
    string words = string.Join(" ", Array.ConvertAll(typed, delegate(string word) { return "+" + Convert.ToBase64String(Encoding.UTF8.GetBytes(word)); }));
    ProcessStartInfo how = new ProcessStartInfo(shell, "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\" typed " + words);
    how.UseShellExecute = false;
    using (Process it = Process.Start(how)) { it.WaitForExit(); return it.ExitCode; }
  }
}
