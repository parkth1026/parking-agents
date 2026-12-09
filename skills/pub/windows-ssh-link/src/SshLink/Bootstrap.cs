using Microsoft.Win32;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace SshLink;

public static class ClipboardHelper
{
    const uint CfUnicodeText = 13;
    const uint Ghnd = 0x0042; // GMEM_MOVEABLE | GMEM_ZEROINIT
    static readonly IntPtr HwndMessage = new(-3);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowExW(uint exStyle, string className, string windowName, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool OpenClipboard(IntPtr newOwner);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool CloseClipboard();
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetClipboardData(uint format, IntPtr mem);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint RegisterClipboardFormatW(string format);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GlobalAlloc(uint flags, nuint bytes);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GlobalLock(IntPtr mem);
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool GlobalUnlock(IntPtr mem);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GlobalFree(IntPtr mem);

    // Executes clipboard mutation strictly out-of-process with a hard 1.2s kill timeout so the interactive ssh-link.exe
    // process never becomes a Win32 GUI thread and can never leave OpenClipboard locked even if a remote-desktop viewer
    // (such as RDM / RDP CLIPRDR) hangs responding to WM_DESTROYCLIPBOARD.
    public static bool TrySet(string text, bool excludeMonitors = false, bool dryRun = false)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrEmpty(text)) return false;
        try
        {
            var (fileName, prefixArgs) = ResolveSelfLaunch();
            if (string.IsNullOrEmpty(fileName)) return false;
            var info = new ProcessStartInfo(fileName)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            foreach (string a in prefixArgs) info.ArgumentList.Add(a);
            info.ArgumentList.Add("__internal-set-clipboard");
            if (excludeMonitors) info.ArgumentList.Add("--local-only");
            if (dryRun) info.ArgumentList.Add("--dry-run");

            using var proc = Process.Start(info);
            if (proc == null) return false;
            byte[] payload = Files.Utf8.GetBytes(text);
            proc.StandardInput.BaseStream.Write(payload, 0, payload.Length);
            proc.StandardInput.Close();
            if (!proc.WaitForExit(1200))
            {
                try { proc.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                return false;
            }
            return proc.ExitCode == 0;
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return false;
        }
    }

    static (string FileName, string[] PrefixArgs) ResolveSelfLaunch()
    {
        var selfAsm = typeof(ClipboardHelper).Assembly;
        var entryAsm = System.Reflection.Assembly.GetEntryAssembly();
        string? processPath = Environment.ProcessPath;
        string baseDir = AppContext.BaseDirectory;
        string siblingDll = Path.Combine(baseDir, "ssh-link.dll");

        if (entryAsm == selfAsm && !string.IsNullOrEmpty(processPath))
        {
            if (Path.GetFileNameWithoutExtension(processPath).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
                return File.Exists(siblingDll) ? (processPath, [siblingDll]) : ("", []);
            return (processPath, []);
        }

        string siblingExe = Path.Combine(baseDir, "ssh-link.exe");
        if (File.Exists(siblingExe)) return (siblingExe, []);
        if (File.Exists(siblingDll))
        {
            string? rc = Directory.EnumerateFiles(baseDir, "*.runtimeconfig.json").FirstOrDefault();
            if (!string.IsNullOrEmpty(rc)) return ("dotnet", ["exec", "--runtimeconfig", rc, siblingDll]);
        }
        return ("", []);
    }

    internal static async Task<int> RunSubprocessEntry(string[] subArgs)
    {
        if (!OperatingSystem.IsWindows()) return 2;
        bool excludeMonitors = subArgs.Contains("--local-only", StringComparer.Ordinal);
        bool dryRun = subArgs.Contains("--dry-run", StringComparer.Ordinal);
        using var reader = new StreamReader(Console.OpenStandardInput(), Files.Utf8);
        string text = await reader.ReadToEndAsync();
        if (string.IsNullOrEmpty(text) || text.Length > 65536) return 2;

        if (dryRun)
        {
            IntPtr probeText = AllocUnicodeText(text);
            IntPtr probeFlag = AllocDword(0);
            if (probeText == IntPtr.Zero || probeFlag == IntPtr.Zero)
            {
                if (probeText != IntPtr.Zero) _ = GlobalFree(probeText);
                if (probeFlag != IntPtr.Zero) _ = GlobalFree(probeFlag);
                return 2;
            }
            try
            {
                IntPtr ptr = GlobalLock(probeText);
                string? roundTrip = ptr == IntPtr.Zero ? null : Marshal.PtrToStringUni(ptr);
                if (ptr != IntPtr.Zero) _ = GlobalUnlock(probeText);
                if (roundTrip != text) return 2;
            }
            finally
            {
                _ = GlobalFree(probeText);
                _ = GlobalFree(probeFlag);
            }
            Console.Out.Write($"OK:{text.Length}:{(excludeMonitors ? "local" : "sync")}");
            return 0;
        }

        bool ok = false;
        var sta = new Thread(() => ok = WriteToWin32Clipboard(text, excludeMonitors)) { IsBackground = true };
        sta.SetApartmentState(ApartmentState.STA);
        sta.Start();
        return sta.Join(1000) && ok ? 0 : 2;
    }

    static IntPtr AllocUnicodeText(string text)
    {
        IntPtr mem = GlobalAlloc(Ghnd, (nuint)((text.Length + 1) * sizeof(char)));
        if (mem == IntPtr.Zero) return IntPtr.Zero;
        IntPtr locked = GlobalLock(mem);
        if (locked == IntPtr.Zero) { _ = GlobalFree(mem); return IntPtr.Zero; }
        try { Marshal.Copy(text.ToCharArray(), 0, locked, text.Length); }
        finally { _ = GlobalUnlock(mem); }
        return mem;
    }

    static IntPtr AllocDword(int value)
    {
        IntPtr mem = GlobalAlloc(Ghnd, sizeof(uint));
        if (mem == IntPtr.Zero) return IntPtr.Zero;
        IntPtr locked = GlobalLock(mem);
        if (locked == IntPtr.Zero) { _ = GlobalFree(mem); return IntPtr.Zero; }
        try { Marshal.WriteInt32(locked, value); }
        finally { _ = GlobalUnlock(mem); }
        return mem;
    }

    static bool SetOwnedData(uint format, IntPtr mem)
    {
        if (format == 0 || mem == IntPtr.Zero)
        {
            if (mem != IntPtr.Zero) _ = GlobalFree(mem);
            return false;
        }
        if (SetClipboardData(format, mem) != IntPtr.Zero) return true;
        _ = GlobalFree(mem);
        return false;
    }

    static bool WriteToWin32Clipboard(string text, bool excludeMonitors)
    {
        IntPtr hwnd = CreateWindowExW(0, "STATIC", "", 0, 0, 0, 0, 0, HwndMessage, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (hwnd == IntPtr.Zero) return false;
        try
        {
            for (int attempt = 0; attempt < 12; attempt++)
            {
                if (OpenClipboard(hwnd))
                {
                    try
                    {
                        if (!EmptyClipboard()) return false;
                        if (!SetOwnedData(CfUnicodeText, AllocUnicodeText(text))) return false;
                        // Prevent Windows Clipboard History (cbdhsvc) and Cloud Sync from re-opening/archiving transient commands.
                        _ = SetOwnedData(RegisterClipboardFormatW("CanIncludeInClipboardHistory"), AllocDword(0));
                        _ = SetOwnedData(RegisterClipboardFormatW("CanUploadToCloudClipboard"), AllocDword(0));
                        // When excludeMonitors is set (post-pairing / cancel cleanup), tell RDP CLIPRDR, GameViewer, and other
                        // background clipboard sync engines NOT to re-wrap or broadcast this entry, breaking delayed-render loops.
                        if (excludeMonitors)
                            _ = SetOwnedData(RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing"), AllocDword(0));
                        return true;
                    }
                    finally { _ = CloseClipboard(); }
                }
                Thread.Sleep(35);
            }
            return false;
        }
        finally
        {
            _ = DestroyWindow(hwnd);
        }
    }
}

public static class BootstrapScript
{
    public static string TransformBody(int port)
    {
        string p = port.ToString(CultureInfo.InvariantCulture);
        return """
            $t=[regex]::Replace($t,'(?im)^([ \t]*ListenAddress[ \t]+(\S+)[ \t]*)(?=\r?$)',{param($m)$a=$m.Groups[2].Value -replace '^\[([^\]]+)\].*|^([^:]+):\d+$','$1$2';if($ips -contains $a){$m.Value}else{'# ssh-link stale: '+$m.Groups[1].Value.Trim()}})
            $had=$t -match '(?m)^# ssh-link temp-(?:password|disabled):'
            $t=[regex]::Replace($t,'(?m)^# ssh-link temp-password:.*\r?\n[ \t]*PasswordAuthentication[ \t]+yes[ \t]*(?:\r?\n[ \t]*AuthenticationMethods[ \t]+any[ \t]*)?(\r?\n|$)','')
            $t=[regex]::Replace($t,'(?m)^# ssh-link temp-disabled: ([^\r\n]*)(?=\r?$)','$1')
            $t=[regex]::Replace($t,'(?ms)^# BEGIN WINDOWS-SSH-(LINK|WIZARD)\r?\n.*?^# END WINDOWS-SSH-\1\r?\n?','')
            $m=$false;$ls=foreach($l in ($t -split "\r?\n")){if($l -match '^\s*Match\s'){$m=$true};if(!$m -and $l -match '^\s*(Port|PubkeyAuthentication)\s'){'# ssh-link previous: '+$l}else{$l}}
            $u="# BEGIN WINDOWS-SSH-LINK`r`nPort @PORT@`r`nPubkeyAuthentication yes`r`n# END WINDOWS-SSH-LINK`r`n"+($ls -join "`r`n")
            """.Replace("@PORT@", p, StringComparison.Ordinal);
    }

    public static string Build(int port)
    {
        if (port is < 1 or > 65535) throw new ArgumentOutOfRangeException(nameof(port));
        string p = port.ToString(CultureInfo.InvariantCulture);
        return ("""
            $ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
            if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(544)){Write-Host '【失败】请以管理员身份打开窗口再粘贴运行！' -f Red;exit 1}
            if(!(Get-Service sshd -ea 0)){Write-Host '正在安装 OpenSSH...' -f Cyan;Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0|Out-Null}
            $s=(gcim Win32_Service -Filter "Name='sshd'").PathName;$e=if($s[0] -eq '"'){($s -split '"')[1]}else{($s -split ' ')[0]}
            $c="$env:ProgramData\ssh\sshd_config";if($s -match '\s-f\s+"?([^"\s]+)'){ $c=$Matches[1] }
            if(!(Test-Path $c) -or !(Test-Path "$env:ProgramData\ssh\ssh_host_ed25519_key")){Start-Service sshd -ea 0;Stop-Service sshd -Force -ea 0}
            cp $c "$c.ssh-link-bak-$(Get-Date -f yyyyMMddHHmmss)" -Force
            $ips=@(Get-NetIPAddress -AddressFamily IPv4 -ea 0|% IPAddress)+'0.0.0.0'+'::'+'127.0.0.1'+'::1'+'localhost'
            $t=[IO.File]::ReadAllText($c)
            """ + "\n" + TransformBody(port) + "\n" + """
            $u8=[Text.UTF8Encoding]::new($false);$k="$c.chk";[IO.File]::WriteAllText($k,$u,$u8)
            $ef=& $e -T -f $k -C "user=$env:USERNAME,host=h,addr=127.0.0.1";if($LASTEXITCODE){rm $k -Force;throw 'sshd 配置校验失败'}
            if($had -or ($ef -match '^(passwordauthentication no|authenticationmethods (?!any$))') -or ($u -match '(?im)^[ \t]*(PasswordAuthentication[ \t]+no\b|AuthenticationMethods[ \t]+(?!any(?:\s|#|\r?$))\S)')){
            $u="# ssh-link temp-password: auto`r`nPasswordAuthentication yes`r`nAuthenticationMethods any`r`n"+[regex]::Replace($u,'(?im)^([ \t]*(?:PasswordAuthentication|AuthenticationMethods)[ \t]+\S[^\r\n]*)(?=\r?$)','# ssh-link temp-disabled: $1')
            [IO.File]::WriteAllText($k,$u,$u8);& $e -t -f $k;if($LASTEXITCODE){rm $k -Force;throw 'sshd 校验失败'}}
            rm $k -Force;[IO.File]::WriteAllText($c,$u,$u8)
            $r='WindowsSshLink-Any-@PORT@';if(!(Get-NetFirewallRule -Name $r -ea 0)){New-NetFirewallRule -Name $r -DisplayName $r -Direction Inbound -Action Allow -Protocol TCP -LocalPort @PORT@|Out-Null}
            Set-Service sshd -StartupType Automatic;Restart-Service sshd -Force
            Write-Host "`n【目标端服务已就绪】请切回原电脑输入密码完成配对！" -f Green
            """).Replace("@PORT@", p, StringComparison.Ordinal).Replace("\r\n", "\n", StringComparison.Ordinal);
    }

    // Dual-shell (cmd.exe + Windows PowerShell 5.1 + pwsh 7) single-line command (< 1900 chars).
    // Contains zero '$', zero '`', zero '%', and zero inner '"' inside -Command "..." so cmd.exe and PowerShell
    // pass the exact same script text byte-for-byte, and pasting never triggers Win10 PSReadLine top<0 crash.
    public static string ClipboardCommand(int port)
    {
        if (port is < 1 or > 65535) throw new ArgumentOutOfRangeException(nameof(port));
        string p = port.ToString(CultureInfo.InvariantCulture);
        return "powershell -nop -ep Bypass -c \"" +
            "sv ErrorActionPreference Stop;" +
            "if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(544)){Write-Host '请用管理员 CMD 或 PowerShell 运行！' -f Red;exit 1};" +
            "if(!(gsv sshd -ea 0)){Write-Host '安装 OpenSSH...' -f Cyan;[void](Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0)};" +
            "sasv sshd -ea 0;spsv sshd -Force -ea 0;" +
            "sv n ([Environment]::NewLine);sv d ([string][char]36+'1');" +
            "sv c ([Environment]::GetFolderPath(35)+'\\ssh\\sshd_config');" +
            "function w{[IO.File]::WriteAllText((gv c -v),(gv t -v),[Text.UTF8Encoding]::new(0))};" +
            "if(!(Test-Path ((gv c -v)+'.ssh-link-bak'))){cp (gv c -v) ((gv c -v)+'.ssh-link-bak')};" +
            "sv t ([IO.File]::ReadAllText((gv c -v)));" +
            "sv h ((gv t -v) -match '(?m)^# ssh-link temp-(password|disabled):');" +
            "sv t (((gv t -v) -replace '(?m)^# ssh-link temp-password:.*\\r?\\n[ \\t]*PasswordAuthentication.*(\\r?\\n[ \\t]*AuthenticationMethods.*)?(\\r?\\n|\\z)|^# BEGIN WINDOWS-SSH-(LINK|WIZARD)\\r?\\n[\\s\\S]*?^# END WINDOWS-SSH-\\3\\r?\\n?','') -replace '(?m)^# ssh-link temp-disabled: ','');" +
            $"sv t (('# BEGIN WINDOWS-SSH-LINK','Port {p}','PubkeyAuthentication yes','# END WINDOWS-SSH-LINK',(gv t -v)) -join (gv n -v));" +
            "if((gv h -v) -or ((gv t -v) -match '(?m)^[ \\t]*(PasswordAuthentication\\s+no\\b|AuthenticationMethods\\s+(?!any\\b)\\S)')){" +
            "sv t (('# ssh-link temp-password: auto','PasswordAuthentication yes','AuthenticationMethods any',((gv t -v) -replace '(?m)^([ \\t]*(PasswordAuthentication|AuthenticationMethods)\\s+\\S[^\\r\\n]*)',('# ssh-link temp-disabled: '+(gv d -v)))) -join (gv n -v))};" +
            $"w;sv r WindowsSshLink-Any-{p};if(!(Get-NetFirewallRule (gv r -v) -ea 0)){{[void](New-NetFirewallRule -Name (gv r -v) -DisplayName SSHLink -Protocol TCP -LocalPort {p})}};" +
            "Set-Service sshd -StartupType Automatic;" +
            "try{Restart-Service sshd -Force}catch{sv t ((gv t -v) -replace '(?m)^([ \\t]*ListenAddress\\s+\\S[^\\r\\n]*)',('# ssh-link stale: '+(gv d -v)));w;Restart-Service sshd -Force};" +
            "Write-Host '【目标端服务已就绪】请切回原电脑输入密码！' -f Green\"";
    }
}

public sealed class BootstrapServer : IAsyncDisposable
{
    readonly TcpListener listener;
    readonly CancellationTokenSource cts = new();
    readonly Task acceptTask;
    readonly string filePath;
    readonly IWindowsHost? host;
    readonly string? createdRule;
    public string BindIp { get; }
    public int Port { get; }
    public string Token { get; }
    public bool FirewallOpened { get; }
    public int Downloads => Volatile.Read(ref downloads);
    int downloads;

    BootstrapServer(TcpListener listener, string filePath, string bindIp, int port, string token, IWindowsHost? host, string? createdRule, bool firewallOpened, Action<string>? onEvent)
    {
        this.listener = listener;
        this.filePath = filePath;
        BindIp = bindIp;
        Port = port;
        Token = token;
        this.host = host;
        this.createdRule = createdRule;
        FirewallOpened = firewallOpened;
        acceptTask = AcceptLoop(onEvent);
    }

    public string Url => $"http://{BindIp}:{Port.ToString(CultureInfo.InvariantCulture)}/{Token}/ssh-link.exe";

    public string ShortCommand(int sshPort)
    {
        string portArg = sshPort == 22 ? "" : $" --port {sshPort.ToString(CultureInfo.InvariantCulture)}";
        return $"powershell -NoProfile -Command \"Invoke-WebRequest -Uri '{Url}' -OutFile ([IO.Path]::Combine([IO.Path]::GetTempPath(),'ssh-link.exe')) -UseBasicParsing -ErrorAction Stop; & ([IO.Path]::Combine([IO.Path]::GetTempPath(),'ssh-link.exe')) accept serve{portArg} --apply\"";
    }

    public static string OutboundIp(string targetIp, int targetPort)
    {
        try
        {
            using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
            socket.Connect(IPAddress.Parse(targetIp), targetPort);
            if (socket.LocalEndPoint is IPEndPoint ep && ep.Address.AddressFamily == AddressFamily.InterNetwork)
                return ep.Address.ToString();
        }
        catch (SocketException) { }
        return Network.LocalIps().FirstOrDefault() ?? "127.0.0.1";
    }

    // Read-only check: returns true if Windows Firewall has an active inbound Block rule targeting this executable.
    public static bool HasInboundBlockRule(string exePath)
    {
        if (!OperatingSystem.IsWindows() || string.IsNullOrWhiteSpace(exePath)) return false;
        string normalized = Path.GetFullPath(exePath);
        using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules");
        if (key == null) return false;
        foreach (string name in key.GetValueNames())
        {
            if (key.GetValue(name) is not string rule) continue;
            if (!rule.Contains("Action=Block|", StringComparison.OrdinalIgnoreCase) ||
                !rule.Contains("Active=TRUE|", StringComparison.OrdinalIgnoreCase) ||
                !rule.Contains("Dir=In|", StringComparison.OrdinalIgnoreCase)) continue;
            if (MatchesRuleApp(rule, normalized)) return true;
        }
        return false;
    }

    public static bool MatchesRuleApp(string ruleValue, string fullExePath)
    {
        foreach (string segment in ruleValue.Split('|'))
        {
            if (!segment.StartsWith("App=", StringComparison.OrdinalIgnoreCase)) continue;
            string app = Environment.ExpandEnvironmentVariables(segment[4..].Trim());
            if (app.Equals(fullExePath, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    static int ReserveLoopbackPort()
    {
        using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        socket.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        return ((IPEndPoint)socket.LocalEndPoint!).Port;
    }

    public static async Task<BootstrapServer> Start(string filePath, string bindIp, IWindowsHost? host = null, Action<string>? onEvent = null)
    {
        if (!File.Exists(filePath)) throw new FileNotFoundException("找不到本机 ssh-link.exe。", filePath);
        string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        int port = ReserveLoopbackPort();
        string? createdRule = null;
        bool firewallOpened = false;
        TcpListener? listener = null;
        try
        {
            if (host != null && Permissions.Elevated && bindIp != "127.0.0.1")
            {
                string rule = RuleNames.ForHttp("Any", port);
                if (await host.EnsureRule(rule, "Any", port)) createdRule = rule;
                firewallOpened = true;
            }
            listener = new TcpListener(IPAddress.Parse(bindIp), port);
            listener.Start();
            return new BootstrapServer(listener, filePath, bindIp, port, token, host, createdRule, firewallOpened, onEvent);
        }
        catch
        {
            listener?.Stop();
            if (createdRule != null && host != null) { try { await host.RemoveRule(createdRule); } catch (InvalidOperationException) { } }
            throw;
        }
    }

    async Task AcceptLoop(Action<string>? onEvent)
    {
        string expectedPath = "/" + Token + "/ssh-link.exe";
        while (!cts.IsCancellationRequested)
        {
            TcpClient client;
            try { client = await listener.AcceptTcpClientAsync(cts.Token); }
            catch (OperationCanceledException) { break; }
            catch (ObjectDisposedException) { break; }
            catch (SocketException) { break; }
            _ = Task.Run(() => HandleClient(client, expectedPath, onEvent));
        }
    }

    async Task HandleClient(TcpClient client, string expectedPath, Action<string>? onEvent)
    {
        using (client)
        {
            try
            {
                await using var stream = client.GetStream();
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cts.Token);
                timeout.CancelAfter(TimeSpan.FromSeconds(10));
                byte[] buf = new byte[2048];
                int total = 0;
                while (total < buf.Length)
                {
                    int n = await stream.ReadAsync(buf.AsMemory(total, buf.Length - total), timeout.Token);
                    if (n == 0) return;
                    total += n;
                    if (Encoding.ASCII.GetString(buf, 0, total).Contains("\r\n", StringComparison.Ordinal)) break;
                }
                string firstLine = Encoding.ASCII.GetString(buf, 0, total).Split("\r\n")[0];
                string[] parts = firstLine.Split(' ');
                if (parts.Length < 2 || parts[0] is not ("GET" or "HEAD") || !parts[1].Equals(expectedPath, StringComparison.Ordinal))
                {
                    await WriteHeader(stream, "404 Not Found", 0);
                    return;
                }
                onEvent?.Invoke("started");
                await using var file = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, useAsync: true);
                await WriteHeader(stream, "200 OK", file.Length);
                if (parts[0] == "GET") await file.CopyToAsync(stream, 65536, cts.Token);
                await stream.FlushAsync(cts.Token);
                Interlocked.Increment(ref downloads);
                onEvent?.Invoke("completed");
            }
            catch (IOException) { }
            catch (SocketException) { }
            catch (OperationCanceledException) { }
        }
    }

    static async Task WriteHeader(NetworkStream stream, string status, long length)
    {
        string header = $"HTTP/1.1 {status}\r\nContent-Type: application/octet-stream\r\nContent-Length: {length.ToString(CultureInfo.InvariantCulture)}\r\nConnection: close\r\n\r\n";
        byte[] bytes = Encoding.ASCII.GetBytes(header);
        await stream.WriteAsync(bytes);
    }

    public async ValueTask DisposeAsync()
    {
        await cts.CancelAsync();
        listener.Stop();
        try { await acceptTask; } catch (OperationCanceledException) { }
        cts.Dispose();
        if (createdRule != null && host != null)
        {
            try { await host.RemoveRule(createdRule); } catch (InvalidOperationException) { }
        }
    }
}
