using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.RegularExpressions;
using System.Threading;

// Only this small network supervisor and the VPN core need administrator rights.
// The invitation is passed over a per-launch, user-only pipe, never in arguments.
class LanHost {
    static string Dir = AppDomain.CurrentDomain.BaseDirectory;
    static bool Admin() {
        return new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);
    }
    static bool Matches(string file, string digest) {
        using (var hash = SHA256.Create())
        using (var input = File.OpenRead(Path.Combine(Dir, file)))
            return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "") == digest;
    }
    static int Run(TextReader input) {
        var spec = input.ReadLine();
        if (spec == null || !Regex.IsMatch(spec, @"^[0-9a-f]{32} [12]$")) return 2;
        if (!Matches("easytier-core.exe","DA7EB2D24B5416F3D3407636949E964A0750E3F9DC53A828CB6799A57EAD445D")
         || !Matches("Packet.dll","C7C03A87EAC7243CCBE331554624B18803010B740E311FC8CFDDB573096EACAC")
         || !Matches("wintun.dll","E5DA8447DC2C320EDC0FC52FA01885C103DE8C118481F683643CACC3220DAFCE")) return 3;
        string key = spec.Substring(0,32);
        string digest;
        using(var sha = SHA256.Create()) digest = BitConverter.ToString(sha.ComputeHash(System.Text.Encoding.ASCII.GetBytes(key))).Replace("-","").ToLowerInvariant();
        string role = spec.Substring(33);
        string address = "10." + (160 + Convert.ToInt32(digest.Substring(0,2),16)%64) + "." + Convert.ToInt32(digest.Substring(2,2),16) + "." + role;
        var options = new ProcessStartInfo(Path.Combine(Dir, "easytier-core.exe"),
            "--network-name xf-" + digest.Substring(0,20) + " --ipv4 " + address + "/30 --hostname XinFang-" + role +
            " --dev-name XinFang --instance-name XinFang --rpc-portal 127.0.0.1:28763 --no-listener --bind-device false --disable-ipv6 true --peers tcp://public.easytier.top:11010 --relay-network-whitelist");
        options.WorkingDirectory = Dir;
        options.UseShellExecute = false;
        options.CreateNoWindow = true;
        options.RedirectStandardOutput = options.RedirectStandardError = true;
        foreach(string name in Environment.GetEnvironmentVariables().Keys)
            if(name.StartsWith("ET_",StringComparison.OrdinalIgnoreCase)) options.EnvironmentVariables.Remove(name);
        options.EnvironmentVariables["ET_NETWORK_SECRET"] = key;
        using(var child = Process.Start(options)) {
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            try {
                var stop = System.Threading.Tasks.Task.Run(() => input.ReadLine());
                while(!child.WaitForExit(250)) if(stop.IsCompleted) return 0;
                return 4;
            } finally {
                if (!child.HasExited) { child.Kill(); child.WaitForExit(3000); }
            }
        }
    }
    static int Main(string[] args) {
        try {
            if(args.Length == 1 && Regex.IsMatch(args[0], "^xf-[a-f0-9]{32}$") && Admin()) {
                using(var client = new NamedPipeClientStream(".",args[0],PipeDirection.In,PipeOptions.Asynchronous,TokenImpersonationLevel.Identification)) {
                    client.Connect(10000);
                    using(var reader = new StreamReader(client)) return Run(reader);
                }
            }
            if(args.Length != 0) return 2;
            if(Admin()) return Run(new StreamReader(Console.OpenStandardInput()));
            var name = "xf-" + Guid.NewGuid().ToString("N");
            var acl = new PipeSecurity();
            acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
            using(var pipe = new NamedPipeServerStream(name,PipeDirection.Out,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,4096,4096,acl))
            using(var elevated = Process.Start(new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,name){Verb="runas",UseShellExecute=true})) {
                var wait = pipe.BeginWaitForConnection(null,null);
                if(!wait.AsyncWaitHandle.WaitOne(12000)) return 5;
                pipe.EndWaitForConnection(wait);
                using(var writer = new StreamWriter(pipe)) {
                    writer.AutoFlush = true;
                    writer.WriteLine(Console.ReadLine());
                    var stop = System.Threading.Tasks.Task.Run(() => Console.ReadLine());
                    while(!elevated.WaitForExit(250)) if(stop.IsCompleted) { writer.WriteLine("stop"); break; }
                    return elevated.WaitForExit(5000) ? elevated.ExitCode : 5;
                }
            }
        } catch(System.ComponentModel.Win32Exception e) { return e.NativeErrorCode == 1223 ? 6 : 7; }
          catch { return 8; }
    }
}
