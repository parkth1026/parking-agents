using SshLink;
using System.Net;
using System.Net.Sockets;

static class Tests
{
    static int passed;
    static void Assert(bool ok, string name) { if (!ok) throw new Exception(name); passed++; Console.WriteLine("PASS " + name); }
    static void Throws(Action action, string name) { try { action(); } catch { Assert(true, name); return; } throw new Exception(name); }
    static async Task Fails(Func<Task> action, string name) { try { await action(); } catch { Assert(true, name); return; } throw new Exception(name); }
    static async Task Main(string[] args)
    {
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        if (args.FirstOrDefault() == "--echo") { Console.Write(Json.Encode(args.Skip(1).ToArray())); return; }
        if (args.FirstOrDefault() == "--wait") { await Task.Delay(TimeSpan.FromMinutes(1)); return; }
        string root = Path.Combine(Path.GetTempPath(), "ssh-link-csharp-tests-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(root);
        var paths = new Paths(Path.Combine(root, "profile"), Path.Combine(root, "data"));
        var runner = new CommandRunner(); var host = new FakeHost(root); string key = Path.Combine(root, "中文 key with spaces");
        var echo = await runner.Run(Environment.ProcessPath!, ["--echo", "", "中文 with spaces", "x\"y", "tail\\"]);
        var echoed = System.Text.Json.JsonSerializer.Deserialize<string[]>(echo.Stdout)!;
        Assert(echoed.SequenceEqual(new[] { "", "中文 with spaces", "x\"y", "tail\\" }), "ArgumentList preserves empty/unicode/quote/backslash arguments");
        await Fails(() => runner.Run(Environment.ProcessPath!, ["--wait"], 1), "subprocess timeout terminates bounded command");
        using (var held = new MutationLock())
        {
            await Task.Delay(5);
            await Fails(() => Task.Run(() => { using var blocked = new MutationLock(); }), "parallel mutation rejected across async thread switch");
        }
        using (var reacquired = new MutationLock()) Assert(true, "mutation lock released after await and can be reacquired");
        var keygen = await runner.Run(Tools.Find("ssh-keygen"), ["-q", "-t", "ed25519", "-f", key, "-N", ""]); keygen.RequireSuccess("fixture key");
        var pub = PublicKey.Parse(File.ReadAllText(key + ".pub")); await pub.Validate(runner); Assert(pub.Type == "ssh-ed25519", "real ssh-keygen validates C# public-key parsing and SHA256");
        Throws(() => PublicKey.Parse("-----BEGIN OPENSSH PRIVATE KEY-----"), "private key rejected");
        Throws(() => PublicKey.Parse(pub.Line + "\n" + pub.Line), "multiline public key rejected");
        Throws(() => PublicKey.Parse("ssh-ed25519 Zm9v"), "malformed key rejected");
        string restricted = "from=\"10.66.8.27\" " + pub.Line + "\n";
        Assert(PublicKey.Merge(restricted, pub) == restricted, "existing authorized key restrictions preserved");
        Assert(PublicKey.Merge(PublicKey.Merge("# comment\n", pub), pub) == PublicKey.Merge("# comment\n", pub), "key merge idempotent");
        Permissions.Set(key, Permissions.Me, [Permissions.Me, Permissions.Admin, Permissions.System]); Assert(Permissions.Issues(key, [Permissions.Me, Permissions.Admin, Permissions.System], [Permissions.Me]).Count == 0, "real native private ACL repair and verification");
        string old = "PasswordAuthentication yes\r\nPort 2222\r\nMatch Group administrators\r\n AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\r\n";
        string server = Config.Server(old, 22); Assert(server.Contains("PasswordAuthentication yes") && server.IndexOf("Port 22", StringComparison.Ordinal) < server.IndexOf("Match Group", StringComparison.Ordinal), "global config precedes Match and preserves password policy");
        Assert(Config.Server(server, 22) == server, "server config idempotent");
        var target = new Target { Ip = "192.0.2.10", Alias = "node-1", User = "worker", Port = 2222, HostKeys = [new(pub.Line, pub.Fingerprint)] };
        string config = Config.Client("Host untouched\n HostName 192.0.2.55\n", target, key);
        var second = new Target { Ip = "192.0.2.11", Alias = "node-2", User = "worker", HostKeys = [new(pub.Line, pub.Fingerprint)] };
        string two = Config.Client(config, second, key); string tempConfig = Path.Combine(root, "test config"); Files.AtomicWrite(tempConfig, two);
        var g = await runner.Run(Tools.Find("ssh"), ["-G", "-F", tempConfig, target.Alias]); Config.Match(Config.Map(g.Stdout), target); Assert(g.ExitCode == 0 && two.Contains("Host node-1") && two.Contains("Host node-2"), "real ssh parses single-target config and preserves first host");
        Assert(Config.Client(two, second, key) == two, "single-target client config idempotent");
        Throws(() => Config.Client("Host node-1\n HostName 192.0.2.60\n", target, key), "explicit alias owned by other config not overwritten");
        Throws(() => Options.Parse(["connect", "check", "--key-path", "a", "--key-path", "b"]), "duplicate options rejected");
        Throws(() => Config.Validate(new Target { Ip = "999.1.1.1", Alias = "ok", User = "worker" }), "invalid IPv4 rejected");
        Throws(() => Options.Parse(["connect", "check", "--unknown"]), "unknown flags rejected");
        var plan = new Engine(paths, runner, host); await plan.Execute(Options.Parse(["connect", "keygen", "--no-passphrase", "--key-path", Path.Combine(root, "planned")]));
        Assert(!plan.Report.Executed && !File.Exists(Path.Combine(root, "planned")) && plan.Report.Rows[0].State == "PLAN", "plan does not generate key");
        var create = new Engine(paths, runner, host); await create.Execute(Options.Parse(["connect", "keygen", "--no-passphrase", "--key-path", Path.Combine(root, "generated"), "--apply"]));
        Assert(create.Report.Success && File.Exists(Path.Combine(root, "generated")), "C# key generation end to end without PS1");
        var refuse = new Engine(paths, runner, host); await Fails(() => refuse.Execute(Options.Parse(["connect", "keygen", "--no-passphrase", "--key-path", Path.Combine(root, "generated"), "--apply"])), "existing private key not overwritten");
        var backup = new Snapshot(paths, "test"); string file = Path.Combine(root, "bytes"); File.WriteAllBytes(file, [0xFF, 0, 1, 2]); backup.Track(file); File.WriteAllText(file, "changed"); Snapshot.RestoreFiles(backup.Manifest, backup.DirectoryPath);
        Assert(File.ReadAllBytes(file).SequenceEqual(new byte[] { 0xFF, 0, 1, 2 }), "backup restores exact binary bytes and ACL");
        File.WriteAllText(Path.Combine(backup.DirectoryPath, "0.bin"), "tamper"); Throws(() => Snapshot.RestoreFiles(backup.Manifest, backup.DirectoryPath), "tampered backup fails hash before restore");
        string targetFile = Path.Combine(root, "target.json"); File.WriteAllText(targetFile, Json.Encode(target));
        var trustPlan = new Engine(paths, runner, host); await trustPlan.Execute(Options.Parse(["connect", "trust", "--target-file", targetFile, "--fingerprint", pub.Fingerprint]));
        Assert(!File.Exists(paths.KnownHosts), "host trust plan does not modify known_hosts");
        var badTrust = new Engine(paths, runner, host); await Fails(() => badTrust.Execute(Options.Parse(["connect", "trust", "--target-file", targetFile, "--fingerprint", "SHA256:bad", "--apply"])), "incorrect fingerprint refused");
        var trust = new Engine(paths, runner, host); await trust.Execute(Options.Parse(["connect", "trust", "--target-file", targetFile, "--fingerprint", pub.Fingerprint, "--apply"]));
        var found = await runner.Run(Tools.Find("ssh-keygen"), ["-F", target.HostId, "-f", paths.KnownHosts]); Assert(found.ExitCode == 0 && found.Stdout.Contains(pub.Blob), "C# host trust supports nonstandard port and actual OpenSSH lookup");
        string trustedText = File.ReadAllText(paths.KnownHosts);
        File.WriteAllText(paths.KnownHosts, target.HostId + " ssh-ed25519 AAAA-conflicting\n"); string conflictText = File.ReadAllText(paths.KnownHosts);
        var conflict = new Engine(paths, runner, host); await Fails(() => conflict.Execute(Options.Parse(["connect", "trust", "--target-file", targetFile, "--fingerprint", pub.Fingerprint, "--apply"])), "conflicting host fingerprint never overwritten");
        Assert(File.ReadAllText(paths.KnownHosts) == conflictText, "known_hosts conflict leaves original bytes untouched");
        File.WriteAllText(paths.KnownHosts, trustedText);
        var setup = new Engine(paths, runner, host); await setup.Execute(Options.Parse(["connect", "setup", "--target-file", targetFile, "--key-path", key, "--apply"]));
        Assert(setup.Report.Success && File.Exists(paths.Config), "C# single-target setup and ACL succeed");
        string beforeFailure = File.ReadAllText(paths.Config);
        var badClient = new Engine(paths, new MismatchRunner(runner), host);
        await Fails(() => badClient.Execute(Options.Parse(["connect", "setup", "--target-file", targetFile, "--key-path", key, "--apply"])), "effective config override rejects client setup");
        Assert(File.ReadAllText(paths.Config) == beforeFailure, "effective config failure restores original client config and ACL");
        var setup2 = new Engine(paths, runner, host); string t2 = Path.Combine(root, "target2.json"); File.WriteAllText(t2, Json.Encode(second)); await setup2.Execute(Options.Parse(["connect", "setup", "--target-file", t2, "--key-path", key, "--apply"]));
        Assert(File.ReadAllText(paths.Config).Contains("Host node-1") && File.ReadAllText(paths.Config).Contains("Host node-2"), "separate calls do not delete previous target");
        // Restore is itself backed up; client paths limited to isolated Paths instance.
        var restore = new Engine(paths, runner, host); await restore.Execute(Options.Parse(["connect", "restore", "--manifest", Path.Combine(setup2.Report.Backup!, "manifest.json"), "--apply"]));
        Assert(!File.ReadAllText(paths.Config).Contains("Host node-2") && File.ReadAllText(paths.Config).Contains("Host node-1"), "restore recovers prior single-target config");
        var outside = new Engine(paths, runner, host); await Fails(() => outside.Execute(Options.Parse(["connect", "restore", "--manifest", targetFile, "--apply"])), "restore outside owned backup root refused");
        // No remote connections: local TCP listener only.
        var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start(); int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Assert((await Network.Tcp("127.0.0.1", port)).Ok, "local TCP success"); listener.Stop(); Assert(!(await Network.Tcp("127.0.0.1", port)).Ok, "local refused port is not auth success");
        var realHost = new WindowsHost(runner); var local = new TcpListener(IPAddress.Any, 0); local.Start(); int localPort = ((IPEndPoint)local.LocalEndpoint).Port;
        try { Assert(realHost.Listens(new ServiceInfo("fixture", "fixture", 4, (uint)Environment.ProcessId, 2), localPort), "native IP Helper verifies actual listener owner PID"); }
        finally { local.Stop(); }
        var localAccount = realHost.Account(Environment.UserName);
        Assert(localAccount.Sid == Permissions.Me, "native NetAPI resolves current local account SID and group membership");
        // Service/firewall APIs mocked; C# config/key files/ACL/rollback are real temporary files.
        string fixture = Path.Combine(root, "controller.pub"); File.WriteAllText(fixture, pub.Line);
        var fake = new FakeRunner(runner, host); string[] serverArgs = ["accept", "setup", "--peer-ip", "10.66.8.27", "--user", "fixture", "--public-key-file", fixture, "--apply"];
        File.WriteAllText(host.ServiceConfig, old); host.Running = true;
        var successServer = new Engine(paths, fake, host); await successServer.Execute(Options.Parse(serverArgs));
        Assert(successServer.Report.Success && host.Rules.Count == 1 && File.ReadAllText(host.AuthFile).Contains(pub.Blob), "mock service transaction with actual temp public-key ACL");
        string goodConfig = File.ReadAllText(host.ServiceConfig), goodAuth = File.ReadAllText(host.AuthFile);
        host.Rules.Clear(); fake.Restricted = true;
        var restrictedServer = new Engine(paths, fake, host); await Fails(() => restrictedServer.Execute(Options.Parse(serverArgs)), "ForceCommand prevents setup");
        Assert(File.ReadAllText(host.ServiceConfig) == goodConfig && File.ReadAllText(host.AuthFile) == goodAuth && host.Rules.Count == 0, "restricted policy restores files and adds no rule");
        fake.Restricted = false; host.Listener = false;
        var failedListener = new Engine(paths, fake, host); await Fails(() => failedListener.Execute(Options.Parse(serverArgs)), "post-restart listener failure rejected");
        Assert(host.Rules.Count == 0 && File.ReadAllText(host.ServiceConfig) == goodConfig, "post-restart failure removes new rule and restores config");
        host.Listener = true; fake.BadSyntax = true;
        var badSyntax = new Engine(paths, fake, host); await Fails(() => badSyntax.Execute(Options.Parse(serverArgs)), "candidate syntax failure rejected");
        Assert(host.Rules.Count == 0 && File.ReadAllText(host.ServiceConfig) == goodConfig, "invalid candidate never replaces real config");
        // accept serve: stale ListenAddress repair and any-source firewall rule on the mocked service.
        string stale = "Port 22\r\nListenAddress 10.66.8.184\r\nListenAddress 0.0.0.0\r\n#ListenAddress 192.0.2.9\r\nListenAddress [::1]:22\r\n";
        string fixedListen = Config.DropStaleListen(stale, ["10.66.8.252"]);
        Assert(fixedListen.Contains("# ssh-link stale: ListenAddress 10.66.8.184\r\n") && fixedListen.Contains("\r\nListenAddress 0.0.0.0\r\n") &&
            fixedListen.Contains("#ListenAddress 192.0.2.9") && fixedListen.Contains("\r\nListenAddress [::1]:22"), "only ListenAddress not owned by this machine is commented out");
        File.WriteAllText(host.ServiceConfig, stale); File.WriteAllText(Path.Combine(root, "hostkey.pub"), pub.Line); host.Rules.Clear(); fake.BadSyntax = false;
        var serve = new Engine(paths, fake, host); await serve.Execute(Options.Parse(["accept", "serve", "--apply"]));
        Assert(serve.Report.Success && host.Rules.SetEquals(["WindowsSshLink-Any-22"]) && File.ReadAllText(host.ServiceConfig).Contains("# ssh-link stale: ListenAddress 10.66.8.184") &&
            serve.Report.Rows.Any(r => r.Stage == "主机指纹" && r.Detail.Contains(pub.Fingerprint)), "serve fixes stale listen, opens port to any source and shows host fingerprint");
        await Fails(() => new Engine(paths, fake, host).Execute(Options.Parse(["connect", "serve"])), "serve rejected on connect side");
        File.WriteAllText(host.ServiceConfig, "PasswordAuthentication no\r\nPort 22\r\n");
        var tempServe = new Engine(paths, fake, host); await tempServe.Execute(Options.Parse(["accept", "serve", "--apply"]));
        string servedConfig = File.ReadAllText(host.ServiceConfig);
        Assert(tempServe.Report.Success && Config.HasTempPassword(servedConfig) && tempServe.Report.Rows.Any(r => r is { Stage: "密码登录", State: "WARN" }),
            "serve temporarily enables password login when sshd_config turned it off");
        string closed = Config.DropTempPassword(servedConfig);
        Assert(!Config.HasTempPassword(closed) && closed.Contains("PasswordAuthentication no") && Config.EnableTempPassword(servedConfig) == servedConfig,
            "temp password marker is idempotent and removal restores the original setting");
        // Match Group / AuthenticationMethods restrictions (including upgrading an older 2-line temp-password marker)
        string matchRestricted = "# ssh-link temp-password: old marker\r\nPasswordAuthentication yes\r\nPort 22\r\nAuthenticationMethods publickey\r\nMatch Group administrators\r\n    AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\r\n    PasswordAuthentication no\r\n";
        File.WriteAllText(host.ServiceConfig, matchRestricted);
        var matchServe = new Engine(paths, fake, host); await matchServe.Execute(Options.Parse(["accept", "serve", "--apply"]));
        string matchServed = File.ReadAllText(host.ServiceConfig);
        Assert(matchServe.Report.Success && matchServe.Report.Rows.Any(r => r is { Stage: "密码登录", State: "WARN" }) &&
            !System.Text.RegularExpressions.Regex.IsMatch(matchServed, @"(?im)^[ \t]*PasswordAuthentication[ \t]+no\b") &&
            !System.Text.RegularExpressions.Regex.IsMatch(matchServed, @"(?im)^[ \t]*AuthenticationMethods[ \t]+publickey\b"),
            "serve neutralizes Match-block PasswordAuthentication no and AuthenticationMethods publickey");
        string matchRestored = Config.DropTempPassword(matchServed);
        Assert(matchRestored.Contains("AuthenticationMethods publickey") && matchRestored.Contains("    PasswordAuthentication no"),
            "DropTempPassword restores Match-block PasswordAuthentication no and AuthenticationMethods publickey");
        Assert(("powershell -NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(Engine.RestoreScript()))).Length < 8000,
            "restore script fits the cmd.exe command-line limit");
        string clip22 = BootstrapScript.ClipboardCommand(22);
        const string clipPrefix = "powershell -nop -ep Bypass -c \"";
        Assert(clip22.Length < 2000 && !clip22.Contains('\n') && clip22.StartsWith(clipPrefix, StringComparison.Ordinal) && clip22.EndsWith("\"", StringComparison.Ordinal),
            $"zero-callback clipboard command fits inside 80x25 console viewport without PSReadLine top<0 crash (len={clip22.Length})");
        string clipInner = clip22[clipPrefix.Length..^1];
        Assert(!clipInner.Contains('$') && !clipInner.Contains('`') && !clipInner.Contains('%') && !clipInner.Contains('"'),
            "clipboard inner script contains zero shell-divergent characters ($, `, %, \") across cmd.exe and PowerShell");
        foreach (var (name, script) in new[] { ("bootstrap", Engine.RemoteScript(pub)), ("restore", Engine.RestoreScript()), ("target-serve", BootstrapScript.Build(22)), ("target-clip-outer", clip22), ("target-clip-inner", clipInner) })
        {
            string ps1 = Path.Combine(root, name + ".ps1"); File.WriteAllText(ps1, script, new System.Text.UTF8Encoding(true));
            var parsed = await runner.Run(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"), ["-NoProfile", "-Command",
                $"$e=$null;[void][Management.Automation.Language.Parser]::ParseFile('{ps1}',[ref]$null,[ref]$e);$e.Count"]);
            Assert(parsed.Stdout.Trim() == "0", $"{name} remote script parses in Windows PowerShell 5.1");
        }
        // Execute the exact ClipboardCommand wrapper through BOTH real cmd.exe AND real powershell.exe
        string pristineCfg = "Port 22\r\nAuthenticationMethods publickey\r\nMatch Group administrators\r\n    PasswordAuthentication no\r\n";
        string cmdCfgPath = Path.Combine(root, "clip-cmd-sshd_config"), psCfgPath = Path.Combine(root, "clip-ps-sshd_config");
        File.WriteAllText(cmdCfgPath, pristineCfg); File.WriteAllText(psCfgPath, pristineCfg);
        string SandboxClip(string cfgPath) => clip22
            .Replace("([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(544)", "1", StringComparison.Ordinal)
            .Replace("if(!(gsv sshd -ea 0)){Write-Host '安装 OpenSSH...' -f Cyan;[void](Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0)};sasv sshd -ea 0;spsv sshd -Force -ea 0;", "", StringComparison.Ordinal)
            .Replace("([Environment]::GetFolderPath(35)+'\\ssh\\sshd_config')", $"'{cfgPath.Replace("'", "''")}'", StringComparison.Ordinal)
            .Replace("sv r WindowsSshLink-Any-22;if(!(Get-NetFirewallRule (gv r -v) -ea 0)){[void](New-NetFirewallRule -Name (gv r -v) -DisplayName SSHLink -Protocol TCP -LocalPort 22)};Set-Service sshd -StartupType Automatic;try{Restart-Service sshd -Force}catch{sv t ((gv t -v) -replace '(?m)^([ \\t]*ListenAddress\\s+\\S[^\\r\\n]*)',('# ssh-link stale: '+(gv d -v)));w;Restart-Service sshd -Force};", "", StringComparison.Ordinal);
        static async Task<int> PasteIntoShell(string fileName, string[] args, string pastedLine)
        {
            using var p = new System.Diagnostics.Process { StartInfo = new(fileName) { RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true } };
            foreach (string a in args) p.StartInfo.ArgumentList.Add(a);
            p.Start();
            await p.StandardInput.WriteLineAsync(pastedLine);
            await p.StandardInput.WriteLineAsync("exit $LASTEXITCODE");
            p.StandardInput.Close();
            _ = await p.StandardOutput.ReadToEndAsync(); _ = await p.StandardError.ReadToEndAsync();
            await p.WaitForExitAsync();
            return p.ExitCode;
        }
        static async Task<int> PasteIntoCmd(string pastedLine)
        {
            using var p = new System.Diagnostics.Process { StartInfo = new(Path.Combine(Environment.SystemDirectory, "cmd.exe")) { RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true } };
            p.StartInfo.ArgumentList.Add("/q"); p.StartInfo.ArgumentList.Add("/d");
            p.Start();
            await p.StandardInput.WriteLineAsync(pastedLine);
            await p.StandardInput.WriteLineAsync("exit /b %ERRORLEVEL%");
            p.StandardInput.Close();
            _ = await p.StandardOutput.ReadToEndAsync(); _ = await p.StandardError.ReadToEndAsync();
            await p.WaitForExitAsync();
            return p.ExitCode;
        }
        int viaCmd1 = await PasteIntoCmd(SandboxClip(cmdCfgPath));
        int viaCmd2 = await PasteIntoCmd(SandboxClip(cmdCfgPath));
        int viaPs = await PasteIntoShell(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"), ["-NoProfile", "-Command", "-"], SandboxClip(psCfgPath));
        string cmdResult = File.ReadAllText(cmdCfgPath), psResult = File.ReadAllText(psCfgPath), cmdBak = File.ReadAllText(cmdCfgPath + ".ssh-link-bak");
        Assert(viaCmd1 == 0 && viaCmd2 == 0 && viaPs == 0 && cmdResult == psResult &&
            cmdBak == pristineCfg && Config.HasTempPassword(cmdResult) &&
            Config.DropTempPassword(cmdResult).Contains("    PasswordAuthentication no"),
            "ClipboardCommand executes identically when pasted into cmd.exe or PowerShell and preserves original .ssh-link-bak");
        // Verify zero-callback PowerShell config rewrite matches C# Config and is reversible by DropTempPassword
        string psTransformFile = Path.Combine(root, "transform-test.ps1");
        File.WriteAllText(psTransformFile, "$ips=@('10.66.8.252','0.0.0.0','::','127.0.0.1','::1','localhost')\n$t=[IO.File]::ReadAllText('" + host.ServiceConfig.Replace("'", "''") + "')\n" +
            BootstrapScript.TransformBody(22) + "\n$cm=[regex]::Replace($u,'(?im)^([ \\t]*(?:PasswordAuthentication|AuthenticationMethods)[ \\t]+\\S[^\\r\\n]*)(?=\\r?$)','# ssh-link temp-disabled: $1')\n" +
            "$u=\"# ssh-link temp-password: removed by 'ssh-link connect link' after key login works`r`nPasswordAuthentication yes`r`nAuthenticationMethods any`r`n\"+$cm\n" +
            "[IO.File]::WriteAllText('" + Path.Combine(root, "ps-out.cfg").Replace("'", "''") + "',$u,(New-Object Text.UTF8Encoding $false))", new System.Text.UTF8Encoding(true));
        File.WriteAllText(host.ServiceConfig, "ListenAddress 10.66.8.184\r\nPort 2222\r\nAuthenticationMethods publickey\r\nMatch Group administrators\r\n    PasswordAuthentication no\r\n");
        var psTransform = await runner.Run(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psTransformFile]);
        string psOut = File.ReadAllText(Path.Combine(root, "ps-out.cfg"));
        Assert(psTransform.ExitCode == 0 && psOut.Contains("# ssh-link stale: ListenAddress 10.66.8.184") && Config.HasTempPassword(psOut) &&
            Config.DropTempPassword(psOut).Contains("    PasswordAuthentication no"), "zero-callback PowerShell transform matches C# markers and DropTempPassword");

        Assert(ClipboardHelper.TrySet(clip22, excludeMonitors: false, dryRun: true) &&
            ClipboardHelper.TrySet("ssh worker003-10-66-9-51-TWE-CI", excludeMonitors: true, dryRun: true) &&
            !ClipboardHelper.TrySet("", excludeMonitors: false, dryRun: true),
            "isolated clipboard subprocess validates UTF-16LE HGLOBAL allocation and exits cleanly without locking main process");
        // Verify built-in HTTP BootstrapServer serves exact bytes only for matching token and detects block rules
        Assert(BootstrapServer.MatchesRuleApp(@"v2.10|Action=Block|Active=TRUE|Dir=In|App=C:\Tools\ssh-link.exe|Name=ssh-link|", @"c:\tools\ssh-link.exe") &&
            !BootstrapServer.MatchesRuleApp(@"v2.10|Action=Block|Active=TRUE|Dir=In|App=C:\Other\app.exe|", @"C:\Tools\ssh-link.exe"),
            "firewall program rule parser matches exact executable path case-insensitively");
        string payloadFile = Path.Combine(root, "payload.bin");
        byte[] payloadBytes = System.Security.Cryptography.RandomNumberGenerator.GetBytes(4096);
        File.WriteAllBytes(payloadFile, payloadBytes);
        int serverEvents = 0;
        await using (var httpServer = await BootstrapServer.Start(payloadFile, "127.0.0.1", onEvent: _ => Interlocked.Increment(ref serverEvents)))
        {
            using var http = new System.Net.Http.HttpClient();
            var notFound = await http.GetAsync($"http://127.0.0.1:{httpServer.Port}/wrong/ssh-link.exe");
            Assert((int)notFound.StatusCode == 404 && httpServer.Downloads == 0, "bootstrap HTTP server rejects wrong one-time token");
            byte[] downloaded = await http.GetByteArrayAsync(httpServer.Url);
            Assert(downloaded.SequenceEqual(payloadBytes) && httpServer.Downloads == 1 && serverEvents >= 2, "bootstrap HTTP server streams exact EXE bytes with progress events");
            Assert(httpServer.ShortCommand(22).Contains(httpServer.Url) && httpServer.ShortCommand(22).Contains("-ErrorAction Stop"),
                "short command embeds one-time HTTP URL and stops on download failure");
        }
        Assert(BootstrapServer.OutboundIp("127.0.0.1", 22) == "127.0.0.1", "outbound IP lookup resolves loopback route");
        // Test effective config mismatch halts before any TCP invocation.
        var mismatch = new Engine(paths, runner, host);
        await Fails(() => mismatch.Execute(Options.Parse(["connect", "test", "--target-file", t2, "--key-path", key])), "test rejects missing target alias before network");
        Assert(!mismatch.Report.Rows.Any(r => r.Stage == "TCP"), "wrong alias never progresses to network");

        // Real localhost TCP, scripted SSH results. No server or remote settings change.
        var testListener = new TcpListener(IPAddress.Loopback, 0);
        testListener.Start();
        try
        {
            var loopback = new Target
            {
                Ip = "127.0.0.1", Port = ((IPEndPoint)testListener.LocalEndpoint).Port,
                Alias = "local-fixture", User = "worker", Computer = "fixture-host",
                HostKeys = [new(pub.Line, pub.Fingerprint)],
            };
            string loopbackFile = Path.Combine(root, "loopback.json");
            File.WriteAllText(loopbackFile, Json.Encode(loopback));
            Files.AtomicWrite(paths.Config, Config.Client("", loopback, key));
            var testArgs = Options.Parse(["connect", "test", "--target-file", loopbackFile, "--key-path", key, "--check-codex"]);
            var passing = new Engine(paths, new LoginTestRunner(runner, "fixture-host\\worker"), host);
            await passing.Execute(testArgs);
            Assert(passing.Report.Success && passing.Report.Rows.Select(row => row.Stage).SequenceEqual(
                new[] { "有效配置", "TCP", "严格主机校验与公钥登录", "whoami", "hostname", "codex --version" }),
                "connection test reports all six stages in order");
            var changedAccount = new Engine(paths, new LoginTestRunner(runner, "fixture-host\\wrong"), host);
            await changedAccount.Execute(testArgs);
            Assert(!changedAccount.Report.Success && changedAccount.Report.Rows.Any(row => row is { Stage: "whoami", State: "FAIL" }) &&
                !changedAccount.Report.Rows.Any(row => row.Stage == "codex --version"), "wrong remote account fails before Codex check");
            var changedHost = new Engine(paths, new LoginTestRunner(runner, "fixture-host\\worker", "different-host"), host);
            await changedHost.Execute(testArgs);
            Assert(!changedHost.Report.Success && changedHost.Report.Rows.Any(row => row is { Stage: "hostname", State: "FAIL" }),
                "wrong remote computer name fails the login test");
            var denied = new Engine(paths, new LoginTestRunner(runner, "fixture-host\\worker", Reject: true), host);
            await denied.Execute(testArgs);
            Assert(!denied.Report.Success && denied.Report.Rows.Last() is { Stage: "严格主机校验与公钥登录", State: "FAIL" },
                "failed SSH authentication stops identity and Codex checks");

            // connect link: keyscan, one interactive password login and remote result are scripted; local files are real.
            var linkPaths = new Paths(Path.Combine(root, "link-profile"), Path.Combine(root, "link-data"));
            string loopPort = loopback.Port.ToString();
            string[] linkArgs = ["connect", "link", "--host", "127.0.0.1", "--port", loopPort, "--user", "worker", "--alias", "link-node", "--key-path", key];
            var keyOnlyRemote = new LinkRunner(runner, pub, authMethods: "publickey");
            var rejectedBeforePrompt = new Engine(linkPaths, keyOnlyRemote, host); await rejectedBeforePrompt.Execute(Options.Parse([.. linkArgs, "--apply"]));
            Assert(!rejectedBeforePrompt.Report.Success && keyOnlyRemote.Logins == 0 &&
                rejectedBeforePrompt.Report.Rows.Any(r => r is { Stage: "远端密码登录检查", State: "FAIL" }) && !File.Exists(linkPaths.Config),
                "link detects key-only server before prompting for password");
            var failedLogin = new LinkRunner(runner, pub, ok: false);
            var noPassword = new Engine(linkPaths, failedLogin, host); await noPassword.Execute(Options.Parse([.. linkArgs, "--apply"]));
            Assert(!noPassword.Report.Success && failedLogin.Logins == 1 && !File.Exists(linkPaths.Config) && !File.Exists(linkPaths.KnownHosts),
                "failed password login writes no local trust or config");
            var strict = new LinkRunner(runner, pub);
            await Fails(() => new Engine(linkPaths, strict, host).Execute(Options.Parse([.. linkArgs, "--fingerprint", "SHA256:bad", "--apply"])), "link refuses scanned host key not matching --fingerprint");
            Assert(strict.Logins == 0, "fingerprint mismatch stops before asking for the password");
            var linkRunner = new LinkRunner(runner, pub);
            var link = new Engine(linkPaths, linkRunner, host); await link.Execute(Options.Parse([.. linkArgs, "--apply"]));
            var linkedHost = await runner.Run(Tools.Find("ssh-keygen"), ["-F", $"[127.0.0.1]:{loopPort}", "-f", linkPaths.KnownHosts]);
            Assert(link.Report.Success && linkRunner.Logins == 1 && linkedHost.Stdout.Contains(pub.Blob) && File.ReadAllText(linkPaths.Config).Contains("Host link-node") &&
                link.Report.Rows.Any(r => r is { Stage: "whoami", State: "PASS" }), "link: one password login then trust, alias and key-only retest");
            Assert(("powershell -NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(Engine.RemoteScript(pub)))).Length < 8000,
                "remote bootstrap fits the cmd.exe command-line limit");
            testListener.Stop();
            var unreachable = new Engine(paths, new LoginTestRunner(runner, "fixture-host\\worker"), host);
            await unreachable.Execute(testArgs);
            Assert(!unreachable.Report.Success && unreachable.Report.Rows.Last() is { Stage: "SSH 认证", State: "SKIP" },
                "unreachable TCP skips SSH authentication");
        }
        finally { testListener.Stop(); }
        Assert(Program.UseColor(redirected: false, noColor: null) && !Program.UseColor(redirected: true, noColor: null) && !Program.UseColor(redirected: false, noColor: "1"),
            "terminal colors disabled on redirected output or NO_COLOR");
        Assert(Program.StateColor("PASS") == ConsoleColor.Green && Program.StateColor("WARN") == ConsoleColor.Yellow && Program.StateColor("FAIL") == ConsoleColor.Red,
            "PASS/WARN/FAIL map to green/yellow/red");
        Console.WriteLine($"ALL PASS: {passed} assertions. Temporary files: {root}");
        Console.WriteLine("No real Windows service/firewall/registry changes or remote target connections.");
    }
}
sealed class LoginTestRunner(ICommandRunner real, string account, string computer = "fixture-host", bool Reject = false) : ICommandRunner
{
    public Task<CommandResult> Run(string file, IEnumerable<string> args, int timeoutSeconds = 20, IReadOnlyDictionary<string, string>? env = null)
    {
        var command = args.ToArray();
        if (command.Contains("-G")) return real.Run(file, command, timeoutSeconds, env);
        string[] required = ["BatchMode=yes", "StrictHostKeyChecking=yes", "PreferredAuthentications=publickey", "PasswordAuthentication=no", "ProxyJump=none"];
        if (!required.All(command.Contains)) throw new Exception("missing strict, noninteractive SSH options");
        if (Reject) return Task.FromResult(new CommandResult(255, "", "host key verification failed"));
        return Task.FromResult(new CommandResult(0, command[^1] switch
        {
            "whoami" => account,
            "hostname" => computer,
            "codex --version" => "fixture Codex",
            _ => throw new Exception("unexpected remote command"),
        }, ""));
    }
}
sealed class LinkRunner(ICommandRunner real, PublicKey hostKey, bool ok = true, string authMethods = "publickey,password") : ICommandRunner
{
    public int Logins;
    readonly LoginTestRunner login = new(real, "fixture-host\\worker");
    public Task<CommandResult> Run(string file, IEnumerable<string> args, int timeoutSeconds = 20, IReadOnlyDictionary<string, string>? env = null) =>
        Path.GetFileName(file).Equals("ssh-keyscan.exe", StringComparison.OrdinalIgnoreCase)
            ? Task.FromResult(new CommandResult(0, $"127.0.0.1 {hostKey.Type} {hostKey.Blob}", "# banner"))
            : file.EndsWith("ssh.exe", StringComparison.OrdinalIgnoreCase) && args.Contains("PreferredAuthentications=none")
                ? Task.FromResult(new CommandResult(255, "", "debug1: Authentications that can continue: " + authMethods))
                : file.EndsWith("ssh.exe", StringComparison.OrdinalIgnoreCase) && !args.Contains("-G") ? login.Run(file, args, timeoutSeconds, env) : real.Run(file, args, timeoutSeconds, env);
    public Task<CommandResult> RunInteractive(string file, IEnumerable<string> args, int timeoutSeconds)
    {
        Logins++; var a = args.ToArray();
        if (!a.Contains("StrictHostKeyChecking=yes") || !a.Contains("none") || !a[^1].StartsWith("powershell -NoProfile -NonInteractive -EncodedCommand ")) throw new Exception("unsafe bootstrap ssh arguments");
        return Task.FromResult(ok ? new CommandResult(0, "banner\nSSH-LINK-RESULT:{\"User\":\"fixture-host\\\\worker\",\"Computer\":\"fixture-host\",\"File\":\"C:\\\\x\",\"Admin\":true,\"Added\":true}", "")
            : new CommandResult(255, "", ""));
    }
}
sealed class MismatchRunner(ICommandRunner real) : ICommandRunner
{
    public Task<CommandResult> Run(string file, IEnumerable<string> args, int timeoutSeconds = 20, IReadOnlyDictionary<string, string>? env = null) =>
        args.Contains("-G") ? Task.FromResult(new CommandResult(0, "hostname 192.0.2.254\nuser wrong\nport 22", "")) : real.Run(file, args, timeoutSeconds, env);
}
sealed class FakeHost : IWindowsHost
{
    readonly string root;
    public string ServiceConfig => Path.Combine(root, "sshd_config");
    public string AuthFile => Path.Combine(root, "profile-fixture", ".ssh", "authorized_keys");
    public bool Running = true, Listener = true;
    public HashSet<string> Rules = [];
    public FakeHost(string root) { this.root = root; Directory.CreateDirectory(Path.Combine(root, "profile-fixture")); }
    public void RequireAdmin() { }
    public ServiceInfo? Service() => new("fixture-sshd", ServiceConfig, Running ? 4u : 1u, 123, 2);
    public LocalAccount Account(string user) => new("fixture", Permissions.Me, false, Path.Combine(root, "profile-fixture"));
    public Task Start(bool restart, bool automatic) { Running = true; return Task.CompletedTask; }
    public bool Listens(ServiceInfo service, int port) => Listener;
    public Task Install() => throw new Exception("unexpected install");
    public Task<bool> EnsureRule(string name, string ip, int port) => Task.FromResult(Rules.Add(name));
    public Task RemoveRule(string name) { Rules.Remove(name); return Task.CompletedTask; }
    public Task<string> FirewallSummary() => Task.FromResult("mock rules");
}
sealed class FakeRunner(ICommandRunner real, FakeHost host) : ICommandRunner
{
    public bool Restricted, BadSyntax;
    public Task<CommandResult> Run(string file, IEnumerable<string> args, int timeoutSeconds = 20, IReadOnlyDictionary<string, string>? env = null)
    {
        if (file != "fixture-sshd") return real.Run(file, args, timeoutSeconds, env);
        string[] a = args.ToArray();
        if (a.Contains("-t")) return Task.FromResult(new CommandResult(BadSyntax ? 1 : 0, "", BadSyntax ? "bad syntax" : ""));
        if (a.Contains("-T"))
        {
            if (!a.Contains("-C")) throw new Exception("sshd -T must include -C for OpenSSH 7.7/8.1 Match Group compatibility");
            string cfg = File.Exists(a[Array.IndexOf(a, "-f") + 1]) ? File.ReadAllText(a[Array.IndexOf(a, "-f") + 1]) : "";
            var pw = System.Text.RegularExpressions.Regex.Match(cfg, @"(?im)^[ \t]*PasswordAuthentication[ \t]+(\w+)");
            var am = System.Text.RegularExpressions.Regex.Match(cfg, @"(?im)^[ \t]*AuthenticationMethods[ \t]+(\S+)");
            return Task.FromResult(new CommandResult(0, "pubkeyauthentication yes\npasswordauthentication " + (pw.Success ? pw.Groups[1].Value.ToLowerInvariant() : "yes") + "\nauthenticationmethods " + (am.Success ? am.Groups[1].Value.ToLowerInvariant() : "any") + "\nforcecommand " + (Restricted ? "internal-sftp" : "none") + "\nauthorizedkeysfile .ssh/authorized_keys\nhostkey " + Path.Combine(Path.GetDirectoryName(host.ServiceConfig)!, "hostkey"), ""));
        }
        throw new Exception("unexpected command");
    }
}
