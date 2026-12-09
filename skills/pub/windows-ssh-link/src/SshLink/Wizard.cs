using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text.RegularExpressions;

namespace SshLink;

internal sealed class Wizard(Paths paths)
{
    readonly bool terminal = !Console.IsInputRedirected && !Console.IsOutputRedirected;
    bool Color => Program.UseColor(Console.IsOutputRedirected, Environment.GetEnvironmentVariable("NO_COLOR"));

    void Say(ConsoleColor? color, string text, bool newline = true) => Program.WriteColored(Console.Out, Color, color, text, newline);

    public async Task<int> Run()
    {
        if (!OperatingSystem.IsWindows() || !Environment.Is64BitProcess)
        {
            Console.Error.WriteLine("需要 64 位 Windows。");
            return 1;
        }

        if (terminal)
        {
            try { Console.Title = "Windows SSH 连接向导"; }
            catch (IOException) { }
        }

        Say(ConsoleColor.Cyan, "============================================================");
        Say(ConsoleColor.Cyan, "  Windows SSH 连接向导 — 极简一键配对");
        Console.WriteLine($"  当前电脑：{Environment.MachineName}    当前账号：{WindowsIdentity.GetCurrent().Name}");
        try
        {
            var addresses = Network.LocalIps();
            Console.WriteLine($"  本机 IPv4：{(addresses.Length == 0 ? "未发现" : string.Join(" / ", addresses))}");
        }
        catch (Exception ex) when (ex is System.Net.NetworkInformation.NetworkInformationException or UnauthorizedAccessException)
        {
            Console.WriteLine("  当前权限无法自动读取本机 IP。");
        }
        Say(ConsoleColor.Cyan, "============================================================");

        bool firstRound = true;
        try
        {
            while (true)
            {
                Console.WriteLine();
                if (firstRound)
                    Console.WriteLine("直接输入目标电脑 IP 开始配对（支持 IP 或 IP:端口；输入 m 进入进阶菜单，输入 q 退出）");
                else
                    Console.WriteLine("继续配对下一台电脑？直接输入新目标 IP（直接回车或输入 q 退出，输入 m 进入进阶菜单）");

                Console.Write("【第 1/3 步】目标电脑 IP：");
                string? raw = Console.ReadLine();
                if (raw == null) break;
                string token = raw.Trim();
                if (token.Length == 0 && !firstRound) break;
                if (token.Equals("q", StringComparison.OrdinalIgnoreCase) || token.Equals("quit", StringComparison.OrdinalIgnoreCase) || token.Equals("exit", StringComparison.OrdinalIgnoreCase))
                    break;
                if (token.Equals("m", StringComparison.OrdinalIgnoreCase) || token.Equals("menu", StringComparison.OrdinalIgnoreCase))
                {
                    firstRound = false;
                    if (await AdvancedMenu()) break;
                    continue;
                }
                if (!TryParseEndpoint(token, out string ip, out int port, out string? endpointError))
                {
                    Say(ConsoleColor.Yellow, $"输入无效：{endpointError}");
                    continue;
                }

                firstRound = false;
                try
                {
                    await GuidedPair(ip, port);
                }
                catch (Back) { Console.WriteLine("已返回。"); }
                catch (EndOfStreamException) { throw; }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or System.Text.Json.JsonException)
                {
                    Say(ConsoleColor.Red, $"这一步未完成：{ex.Message}");
                }
            }
        }
        catch (Back) { }
        catch (EndOfStreamException) { }
        Console.WriteLine("已退出向导。");
        return 0;
    }

    static bool TryParseEndpoint(string input, out string ip, out int port, out string? error)
    {
        ip = "";
        port = 22;
        error = null;
        if (string.IsNullOrWhiteSpace(input))
        {
            error = "请输入目标电脑 IPv4 地址（或输入 m 进入进阶菜单，q 退出）。";
            return false;
        }
        string candidateIp = input;
        int colon = input.IndexOf(':', StringComparison.Ordinal);
        if (colon >= 0)
        {
            candidateIp = input[..colon];
            string portPart = input[(colon + 1)..];
            if (!int.TryParse(portPart, NumberStyles.None, CultureInfo.InvariantCulture, out port) || port is < 1 or > 65535)
            {
                error = "端口必须在 1–65535 之间（例如 10.66.8.252:22）。";
                return false;
            }
        }
        if (!Network.IsV4(candidateIp))
        {
            error = "请输入有效的 IPv4 地址（例如 10.66.8.252）。";
            return false;
        }
        if (Network.LocalIps().Contains(candidateIp))
        {
            error = "不能填写当前这台电脑自己的 IP，请填写要连接的目标电脑 IP。";
            return false;
        }
        ip = candidateIp;
        return true;
    }

    async Task GuidedPair(string ip, int port)
    {
        string portText = port.ToString(CultureInfo.InvariantCulture);
        string user = Read("目标电脑上的 Windows 账号（例如 admin / Administrator）",
            validate: u => Regex.IsMatch(u, @"^[\p{L}\p{N}_.@\\-]+$"));
        string defaultAlias = "win-" + ip.Replace('.', '-');
        string existingConfig = File.Exists(paths.Config) ? File.ReadAllText(paths.Config) : "";
        string alias = Read("以后用来连接的简短别名", defaultAlias, a =>
        {
            if (!Regex.IsMatch(a, @"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$")) return false;
            try
            {
                _ = Config.Client(existingConfig, new Target { Ip = ip, User = user, Port = port, Alias = a }, paths.DefaultKey);
                return true;
            }
            catch (InvalidDataException ex)
            {
                Say(ConsoleColor.Yellow, $"该别名不可用：{ex.Message}");
                return false;
            }
        });

        var runner = new CommandRunner();
        var host = new WindowsHost(runner);
        var probeEngine = new Engine(paths, runner, host);

        Say(ConsoleColor.Cyan, $"\n正在探测目标电脑 {ip}:{portText} 的 SSH 服务状态...");
        var (ready, reason) = await CheckTargetReady(probeEngine, ip, port, user);
        if (ready)
        {
            Say(ConsoleColor.Green, $"✓ 目标电脑 {ip}:{portText} SSH 服务已开启且允许密码登录，自动跳过第 2 步！");
        }
        else
        {
            Say(ConsoleColor.Yellow, $"当前状态：{reason}");
            if (!await WaitTargetBootstrap(probeEngine, host, ip, port, user, alias))
                return;
        }

        while (true)
        {
            Console.WriteLine();
            Say(ConsoleColor.Cyan, $"【第 3/3 步】输入一次 {user}@{ip} 的密码，自动完成免密配对");
            int code = await Program.RunCommand(["connect", "link", "--host", ip, "--user", user, "--alias", alias, "--port", portText, "--key-path", paths.DefaultKey, "--apply"]);
            if (code == 0)
            {
                if (terminal && ClipboardHelper.TrySet($"ssh {alias}", excludeMonitors: true))
                    Say(ConsoleColor.Green, $"  ✓ 已将免密连接命令 `ssh {alias}` 写入剪贴板（已开启本地防同步保护，避免远程桌面接管锁死剪贴板）。");
                return;
            }
            if (!terminal) return;
            string retry = Read("未配对成功。输入 R 重新输入密码重试，或输入 / 返回", "/");
            if (!retry.Equals("R", StringComparison.OrdinalIgnoreCase)) return;
        }
    }

    static async Task<(bool Ready, string Reason)> CheckTargetReady(Engine engine, string ip, int port, string user)
    {
        var tcp = await Network.Tcp(ip, port);
        if (!tcp.Ok) return (false, $"目标电脑 {ip}:{port.ToString(CultureInfo.InvariantCulture)} 尚未开启 SSH 服务（端口未监听或防火墙未放行）。");
        string? methods = await engine.ProbeAuthMethods(ip, port, user);
        if (methods == null)
            return (false, $"目标电脑 {ip}:{port.ToString(CultureInfo.InvariantCulture)} 端口已连通但未响应 SSH 协议握手（服务尚未就绪或连接被本机代理拦截）。");
        if (!Engine.SupportsPassword(methods))
            return (false, $"目标电脑 SSH 正在运行，但当前关闭了密码登录（仅允许：{methods}），需在目标机临时放开一次。");
        return (true, methods);
    }

    async Task<bool> WaitTargetBootstrap(Engine engine, IWindowsHost host, string ip, int port, string user, string alias)
    {
        string exePath = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "ssh-link.exe");
        string bindIp = BootstrapServer.OutboundIp(ip, port);
        BootstrapServer? server = null;
        string activeCommand;
        bool copiedBootstrap = false;

        void OnServerEvent(string kind)
        {
            Console.WriteLine();
            if (kind == "started") Say(ConsoleColor.Cyan, $"  → 已收到目标机 {ip} 的下载请求，正在传输 ssh-link.exe...");
            else if (kind == "completed") Say(ConsoleColor.Green, "  ✓ ssh-link.exe 传输完成！正在等待目标机启动 SSH 服务...");
        }

        try
        {
            bool blockedByFirewall = BootstrapServer.HasInboundBlockRule(exePath);
            if (Permissions.Elevated && !blockedByFirewall && File.Exists(exePath))
            {
                server = await BootstrapServer.Start(exePath, bindIp, host, OnServerEvent);
                activeCommand = server.ShortCommand(port);
                copiedBootstrap |= PrintStep2Box(ip, activeCommand, isHttp: true, server.FirewallOpened);
            }
            else
            {
                activeCommand = BootstrapScript.ClipboardCommand(port);
                copiedBootstrap |= PrintStep2Box(ip, activeCommand, isHttp: false, firewallOpened: false);
                if (Permissions.Elevated && blockedByFirewall)
                    Say(ConsoleColor.Yellow, "  （注：检测到本机 Windows 防火墙存在 ssh-link.exe 入站拦截规则，已自动改用 100% 免防火墙的零回连剪贴板模式）");
            }

            if (!terminal)
            {
                _ = Read("在目标电脑运行完上面的命令后，按回车继续检测（输入 / 取消）", "ok");
                var (ok, detail) = await CheckTargetReady(engine, ip, port, user);
                if (!ok) Say(ConsoleColor.Red, "仍未就绪：" + detail);
                return ok;
            }

            var nextProbe = DateTime.UtcNow.AddMilliseconds(1500);
            while (true)
            {
                while (Console.KeyAvailable)
                {
                    var key = Console.ReadKey(intercept: true);
                    if (key.Key == ConsoleKey.Escape || key.KeyChar == '/')
                    {
                        Console.WriteLine();
                        if (copiedBootstrap) _ = ClipboardHelper.TrySet($"ssh {alias}", excludeMonitors: true);
                        throw new Back();
                    }
                    if (key.Key == ConsoleKey.Enter)
                    {
                        Console.WriteLine();
                        Say(ConsoleColor.Cyan, $"正在立即检测 {ip}:{port.ToString(CultureInfo.InvariantCulture)}...");
                        var (ok, detail) = await CheckTargetReady(engine, ip, port, user);
                        if (ok)
                        {
                            if (copiedBootstrap) _ = ClipboardHelper.TrySet($"ssh {alias}", excludeMonitors: true);
                            Say(ConsoleColor.Green, $"✓ 目标电脑 {ip}:{port.ToString(CultureInfo.InvariantCulture)} SSH 服务已就绪（开放认证：{detail}）！");
                            return true;
                        }
                        Say(ConsoleColor.Yellow, $"尚未就绪：{detail}");
                        Say(ConsoleColor.Cyan, "继续自动等待中（目标机跑完会自动跳下一步；也可按回车再次检测，Esc 返回）...");
                        nextProbe = DateTime.UtcNow.AddMilliseconds(1500);
                    }
                    else if (key.Key == ConsoleKey.C)
                    {
                        bool copied = ClipboardHelper.TrySet(activeCommand);
                        copiedBootstrap |= copied;
                        Say(copied ? ConsoleColor.Green : ConsoleColor.Yellow,
                            copied ? "  ✓ 已重新复制启动命令到剪贴板。" : "  无法写入剪贴板，请按 [P] 在屏幕打印后手动复制。");
                    }
                    else if (key.Key == ConsoleKey.P)
                    {
                        Console.WriteLine("\n--- 请复制下方整行命令到目标电脑【管理员 PowerShell / CMD】执行 ---");
                        Console.WriteLine(activeCommand);
                        Console.WriteLine("-------------------------------------------------------------------");
                    }
                    else if (key.Key == ConsoleKey.S && server == null && File.Exists(exePath))
                    {
                        if (BootstrapServer.HasInboundBlockRule(exePath))
                        {
                            Say(ConsoleColor.Yellow, "  ! 无法启用本机 HTTP 下载：检测到本机 Windows 防火墙存在针对 ssh-link.exe 的入站拦截（Block）规则，目标机连回本机会报“无法连接到远程服务器”。");
                            Say(ConsoleColor.Green, "  → 请直接去目标机按 Ctrl+V / 右键粘贴当前已在剪贴板里的零回连命令（无需连回本机，100% 不受防火墙影响）；或在系统「允许应用通过防火墙」放行 ssh-link 公用网络后再以管理员运行。");
                        }
                        else if (!Permissions.Elevated)
                        {
                            Say(ConsoleColor.Yellow, "  ! 短命令 HTTP 模式需右键「以管理员身份运行」ssh-link.exe 才能在本机防火墙临时放行下载端口。");
                            Say(ConsoleColor.Green, "  → 普通双击无需切换！当前剪贴板里已经是完整的零回连启动命令，直接去目标机管理员窗口 Ctrl+V / 右键粘贴回车即可。");
                        }
                        else
                        {
                            server = await BootstrapServer.Start(exePath, bindIp, host, OnServerEvent);
                            activeCommand = server.ShortCommand(port);
                            copiedBootstrap |= PrintStep2Box(ip, activeCommand, isHttp: true, server.FirewallOpened);
                        }
                    }
                    else if (key.Key == ConsoleKey.B && server != null)
                    {
                        await server.DisposeAsync();
                        server = null;
                        activeCommand = BootstrapScript.ClipboardCommand(port);
                        copiedBootstrap |= PrintStep2Box(ip, activeCommand, isHttp: false, firewallOpened: false);
                    }
                }

                if (DateTime.UtcNow >= nextProbe)
                {
                    var (ok, detail) = await CheckTargetReady(engine, ip, port, user);
                    if (ok)
                    {
                        if (copiedBootstrap) _ = ClipboardHelper.TrySet($"ssh {alias}", excludeMonitors: true);
                        Console.WriteLine();
                        Say(ConsoleColor.Green, $"✓ 已自动检测到目标电脑 {ip}:{port.ToString(CultureInfo.InvariantCulture)} SSH 服务就绪（开放认证：{detail}）！");
                        return true;
                    }
                    nextProbe = DateTime.UtcNow.AddMilliseconds(1500);
                }

                await Task.Delay(120);
            }
        }
        finally
        {
            if (server != null) await server.DisposeAsync();
        }
    }

    bool PrintStep2Box(string ip, string command, bool isHttp, bool firewallOpened)
    {
        bool copied = terminal && ClipboardHelper.TrySet(command);
        Console.WriteLine();
        Say(ConsoleColor.Cyan, "------------------------------------------------------------");
        Say(ConsoleColor.Cyan, $"【第 2/3 步】去目标电脑（{ip}）粘贴一行命令启动 SSH 服务");
        if (copied)
            Say(ConsoleColor.Green, $"  ✓ 命令已自动复制到本机剪贴板！（当前模式：{(isHttp ? "本机临时 HTTP 短命令下载" : "零回连自包含脚本，无视本机防火墙与单向网络")}）");
        else
            Say(ConsoleColor.Yellow, "  ! 自动写入剪贴板失败，请手动复制下方命令（或按 P 打印完整命令）。");

        if (isHttp)
        {
            if (!firewallOpened)
                Say(ConsoleColor.Yellow, "  ! 注意：未获管理员授权放行本机防火墙；若目标机下载超时，请按 [B] 切回零回连剪贴板模式。");
            Console.WriteLine("  1. 打开目标电脑（如 RDM 远程桌面），以【管理员身份】打开 PowerShell 或 CMD");
            Console.WriteLine("  2. 直接右键粘贴（或复制下方短命令）并按回车：");
            Say(ConsoleColor.Cyan, "     " + command);
        }
        else
        {
            Console.WriteLine("  1. 打开目标电脑（如 RDM 远程桌面），以【管理员身份】打开 PowerShell 或 CMD");
            Say(ConsoleColor.Green, "  2. 无需看到短命令，直接在管理员 PowerShell 或 CMD 里按 Ctrl+V（或右键粘贴）并按【回车】即可！");
            if (!copied) Console.WriteLine("     " + command);
        }

        Console.WriteLine("  ----------------------------------------------------------");
        Say(ConsoleColor.Cyan, "  · 本机正在后台每 1.5 秒自动检测，目标机一跑完这里会自动跳到第 3 步输密码！");
        Console.WriteLine("  · 按 [回车] 我搞定了，立即检测      · 按 [C] 重新复制命令      · 按 [P] 屏幕展开完整命令");
        if (isHttp)
            Console.WriteLine("  · 按 [B] 切换为零回连剪贴板模式（跨 VPN/NAT 或下载不通时用） · 按 [Esc] 返回");
        else if (Permissions.Elevated)
            Console.WriteLine("  · 按 [S] 切换为本机 HTTP 短命令下载模式                      · 按 [Esc] 返回");
        else
            Console.WriteLine("  · 按 [Esc] 返回重新输入 IP");
        Say(ConsoleColor.Cyan, "------------------------------------------------------------");
        return copied;
    }

    async Task<bool> AdvancedMenu()
    {
        while (true)
        {
            int role = Choose("进阶工具箱 — 这台电脑做什么？", ["从本机连接别人（进阶/检查/测试）", "让别人连接本机（启动服务/检查/导出）", "返回一键配对引导", "退出向导"]);
            if (role == 2) return false;
            if (role == 3) return true;
            try
            {
                if (role == 0) await Connect();
                else await Accept();
            }
            catch (Back) { Console.WriteLine("已返回。"); }
            catch (EndOfStreamException) { throw; }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or System.Text.Json.JsonException)
            {
                Say(ConsoleColor.Red, $"这一步未完成：{ex.Message}");
            }
        }
    }

    async Task Connect()
    {
        switch (Choose("从本机连接别人", ["用账号密码一键打通（无引导直连）", "准备公钥（进阶）", "导入目标文件、配置并测试（进阶）", "测试已配置的连接", "只检查本机", "启用密钥助手（仅需时）", "返回"]))
        {
            case 0: await LinkWithPassword(); break;
            case 1: await PrepareKey(); break;
            case 2: await ConnectTarget(configure: true); break;
            case 3: await ConnectTarget(configure: false); break;
            case 4:
                var key = KeyPath(require: false);
                await Program.RunCommand(["connect", "check", "--key-path", key]);
                break;
            case 5:
                Permissions.RequireAdmin();
                if (await Apply(["connect", "agent"]))
                    Console.WriteLine("回到日常账号打开向导，选「准备公钥」加载密钥。");
                break;
        }
    }

    async Task LinkWithPassword()
    {
        string ip = Read("目标电脑 IP", validate: ip => Network.IsV4(ip) && !Network.LocalIps().Contains(ip));
        string user = Read("目标电脑上的 Windows 账号（例如 admin）");
        string alias = Read("以后用来连接的别名", "win-" + ip.Replace('.', '-'), a => Regex.IsMatch(a, @"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$"));
        string port = ReadPort();
        string key = paths.DefaultKey;
        Console.WriteLine("目标电脑需先由管理员运行一次：ssh-link.exe accept serve --apply");
        await Apply(["connect", "link", "--host", ip, "--user", user, "--alias", alias, "--port", port, "--key-path", key]);
    }

    async Task PrepareKey()
    {
        var existing = KeyCandidates();
        string key = existing.Length == 0 ? paths.DefaultKey : KeyPath(require: true);
        if (await Program.RunCommand(["connect", "check", "--key-path", key]) != 0) return;

        if (!File.Exists(key))
        {
            if (File.Exists(key + ".pub")) throw new IOException("发现同名公钥但没有私钥，请先找回密钥或移走旧公钥。");
            if (!terminal) throw new InvalidOperationException("请直接打开 EXE，在本机窗口内交互创建密钥。");
            int mode = Choose("创建专用密钥", ["设口令保护（推荐）", "无口令（需要无人值守时）", "返回"]);
            if (mode == 2) return;
            if (mode == 1)
            {
                Console.WriteLine("无口令私钥只能依赖本机权限保护，请仅在确认需要无人值守时使用。");
                if (!await Apply(["connect", "keygen", "--key-path", key, "--no-passphrase"])) return;
            }
            else
            {
                using var mutationLock = new MutationLock();
                Files.NoLinks(key);
                Directory.CreateDirectory(paths.SshDir);
                if (File.Exists(key) || File.Exists(key + ".pub")) throw new IOException("密钥已存在，停止以免覆盖。");
                Console.WriteLine("接下来由 OpenSSH 提示两次，请输入非空保护口令。");
                if (await InteractiveSsh("ssh-keygen", ["-t", "ed25519", "-f", key]) != 0) return;
                Permissions.Set(key, Permissions.Me, [Permissions.Me, Permissions.Admin, Permissions.System]);
            }
            if (await Program.RunCommand(["connect", "check", "--key-path", key]) != 0) return;
        }

        var pub = PublicKey.Parse(File.ReadAllText(key + ".pub"));
        await pub.Validate(new CommandRunner());
        Console.WriteLine($"只把这个公钥交给目标电脑：{key}.pub");
        Console.WriteLine("下一步：在目标电脑打开向导，选「进阶菜单 → 让别人连接本机」。");
        if (terminal)
        {
            int step = Choose("本机的密钥需要口令时，可加载到 Windows 密钥助手",
                ["加载密钥（由 OpenSSH 询问口令）", "打开公钥所在文件夹", "返回"]);
            if (step == 1)
            {
                var open = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"));
                open.ArgumentList.Add("/select," + key + ".pub");
                using var explorer = Process.Start(open);
            }
            if (step == 0 && await InteractiveSsh("ssh-add", [key]) != 0)
                Console.WriteLine("如果提示密钥助手未启动，在本机管理员窗口选择「启用密钥助手」，再回来加载。");
        }
    }

    async Task ConnectTarget(bool configure)
    {
        string targetFile = PickFile("目标电脑导出的连接文件", "*.json");
        var target = Config.Load(targetFile);
        Console.WriteLine($"目标：{target.Computer} / {target.User}@{target.Ip}:{target.Port}（{target.Alias}）");
        string key = KeyPath(require: true);
        if (await Program.RunCommand(["connect", "check", "--key-path", key]) != 0) return;

        if (configure)
        {
            Console.WriteLine("请从目标电脑的屏幕或可信渠道核对完整 SHA256 指纹。");
            Console.WriteLine("在目标电脑完成向导时会显示它，也可请操作人通过可信渠道转述。");
            string fingerprint = Read("粘贴完整指纹");
            if (!target.HostKeys.Any(k => k.Fingerprint == fingerprint))
                throw new ArgumentException("指纹与导入文件不一致，请重新核对目标电脑。");
            string[] trust = ["connect", "trust", "--target-file", targetFile, "--fingerprint", fingerprint];
            string[] setup = ["connect", "setup", "--target-file", targetFile, "--key-path", key];
            if (await Program.RunCommand(trust) != 2 || await Program.RunCommand(setup) != 2 ||
                !Confirm("信任这台电脑、保存连接并立即测试？")) return;
            if (await Program.RunCommand([.. trust, "--apply"]) != 0 ||
                await Program.RunCommand([.. setup, "--apply"]) != 0) return;
        }
        List<string> test = ["connect", "test", "--target-file", targetFile, "--key-path", key];
        if (!configure)
        {
            int choice = Choose("测试项目", ["开始 SSH 测试", "开始 SSH 测试并检查远端 Codex", "返回"]);
            if (choice == 2) return;
            if (choice == 1) test.Add("--check-codex");
        }
        int result = await Program.RunCommand([.. test]);
        Console.WriteLine(result == 0 ? "测试完成，所有运行的项目均已通过。" : "测试有未通过的项目，请查看上方第一个失败项。");
    }

    async Task Accept()
    {
        int choice = Choose("让别人连接本机", ["一键启动 SSH 服务（推荐）", "配置本机并导出连接文件（进阶）", "只检查本机", "只导出连接文件", "返回"]);
        if (choice == 4) return;
        if (choice == 0)
        {
            Permissions.RequireAdmin();
            await Apply(["accept", "serve", "--port", ReadPort()]);
            return;
        }
        int step = choice - 1;
        if (step != 1) Permissions.RequireAdmin();
        if (step == 1 && Choose("检查范围", ["检查服务与端口", "同时检查登录账号和公钥"]) == 0)
        {
            await Program.RunCommand(["accept", "check", "--port", ReadPort()]);
            return;
        }

        string peer = Read("输入发起连接的电脑 IP", validate: ip => Network.IsV4(ip) && !Network.LocalIps().Contains(ip));
        string current = WindowsIdentity.GetCurrent().Name;
        string? defaultAccount = current.StartsWith(Environment.MachineName + "\\", StringComparison.OrdinalIgnoreCase)
            ? current.Split('\\')[1] : null;
        string account = Read("别人要登录的本机 Windows 账号（请核对，尤其是用其他账号提权时）", defaultAccount);
        string port = ReadPort();
        string[] common = ["--peer-ip", peer, "--user", account, "--port", port];

        if (step != 2)
        {
            string pub = PickFile("发起端复制过来的公钥", "*.pub");
            string[] input = [.. common, "--public-key-file", pub];
            int checkedResult = await Program.RunCommand(["accept", "check", .. input]);
            if (step == 1) return;
            if (checkedResult != 0) Console.WriteLine("首次配置时，服务或授权公钥尚未就绪会出现在检查结果中。");
            if (!await Apply(["accept", "setup", .. input])) return;
            if (await Program.RunCommand(["accept", "check", .. input]) != 0) return;
        }

        var addresses = Network.LocalIps();
        if (addresses.Length == 0) throw new IOException("未检测到本机 IPv4。");
        string local = addresses.Length == 1 ? addresses[0] : addresses[Choose("选择供对方连接的本机 IP", addresses)];
        var name = "win-" + local.Replace('.', '-');
        string root = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        string folder = Directory.Exists(desktop) ? desktop : root;
        string targetFile = Path.Combine(folder, $"{name}-{DateTime.Now:yyyyMMdd-HHmmss}.json");
        Console.WriteLine($"导出：{account}@{local}:{port} → {targetFile}");
        if (!Confirm("保存连接文件？")) return;
        if (await Program.RunCommand(["accept", "export", .. common, "--local-ip", local, "--alias", name, "--out-file", targetFile]) == 0)
            Console.WriteLine("下一步：把连接文件交给发起端，并通过可信渠道在本机核对上面显示的完整 SHA256 指纹。");
    }

    static string ReadPort() => Read("SSH 端口", "22", value => int.TryParse(value, out int port) && port is >= 1 and <= 65535);

    string[] KeyCandidates() => Directory.Exists(paths.SshDir)
        ? Directory.EnumerateFiles(paths.SshDir, "*.pub")
            .Select(p => p[..^4]).Where(File.Exists)
            .OrderBy(p => !p.Equals(paths.DefaultKey, StringComparison.OrdinalIgnoreCase)).ThenBy(p => p).ToArray()
        : [];

    string KeyPath(bool require)
    {
        var keys = KeyCandidates();
        if (keys.Length == 0)
        {
            if (require && !File.Exists(paths.DefaultKey))
                throw new FileNotFoundException("找不到本机密钥。请先选择「准备公钥」。");
            return paths.DefaultKey;
        }
        if (keys.Length == 1) return keys[0];
        return keys[Choose("选择本机用来登录的密钥", keys.Select(p => Path.GetFileName(p)).ToArray())];
    }

    string PickFile(string label, string pattern)
    {
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string[] folders = [Environment.CurrentDirectory, Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Path.Combine(profile, "Downloads")];
        var candidates = folders.Where(Directory.Exists)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .SelectMany(folder => Directory.EnumerateFiles(folder, pattern))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(File.GetLastWriteTimeUtc)
            .Take(40)
            .Where(path => IsHandoffFile(path, pattern))
            .Take(6).ToArray();
        if (terminal)
        {
            int selection = Choose(label, [.. candidates.Select(Path.GetFileName).Select(name => name!), "浏览文件…", "粘贴文件路径", "返回"]);
            if (selection == candidates.Length + 2) throw new Back();
            if (selection < candidates.Length) return candidates[selection];
            if (selection == candidates.Length)
            {
                try { return Browse(label, pattern) ?? throw new Back(); }
                catch (IOException ex) { Console.WriteLine(ex.Message); }
            }
        }

        Console.WriteLine($"{label}（{pattern}）");
        for (int i = 0; i < candidates.Length; i++) Console.WriteLine($"  {i + 1}. {candidates[i]}");
        while (true)
        {
            var answer = Read("选编号，或拖入文件后回车", candidates.Length == 1 ? "1" : null).Trim('"');
            if (int.TryParse(answer, out int index) && index > 0 && index <= candidates.Length) return candidates[index - 1];
            if (File.Exists(answer) && Path.GetExtension(answer).Equals(pattern[1..], StringComparison.OrdinalIgnoreCase))
                return Path.GetFullPath(answer);
            Console.WriteLine($"找不到对应的 {pattern} 文件，请重试。");
        }
    }

    static bool IsHandoffFile(string path, string pattern)
    {
        try
        {
            if (pattern == "*.json") _ = Config.Load(path);
            else
            {
                if (new FileInfo(path).Length > 16384) return false;
                _ = PublicKey.Parse(File.ReadAllText(path));
            }
            return true;
        }
        catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            return false;
        }
    }

    static string? Browse(string label, string pattern)
    {
        const int maxPath = 32768;
        var path = Marshal.AllocHGlobal(maxPath * sizeof(char));
        var filter = Marshal.StringToHGlobalUni($"所需文件 ({pattern})\0{pattern}\0\0");
        var title = Marshal.StringToHGlobalUni(label);
        try
        {
            Marshal.WriteInt16(path, 0);
            var options = new OpenFileOptions
            {
                Size = Marshal.SizeOf<OpenFileOptions>(),
                Owner = GetConsoleWindow(),
                Filter = filter,
                FilterIndex = 1,
                File = path,
                MaxFile = maxPath,
                Title = title,
                Flags = 0x80000 | 0x1000 | 0x800 | 0x8, // Explorer、文件和目录存在、保持当前目录
            };
            if (!GetOpenFileName(ref options))
            {
                int error = CommDlgExtendedError();
                if (error != 0) throw new IOException($"无法打开选文件窗口（错误代码 {error}）。");
                return null;
            }
            string selected = Marshal.PtrToStringUni(path) ?? "";
            if (!Path.GetExtension(selected).Equals(pattern[1..], StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException($"请选择 {pattern} 文件。");
            return selected;
        }
        finally
        {
            Marshal.FreeHGlobal(title);
            Marshal.FreeHGlobal(filter);
            Marshal.FreeHGlobal(path);
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct OpenFileOptions
    {
        public int Size;
        public IntPtr Owner, Instance;
        public IntPtr Filter;
        public IntPtr CustomFilter;
        public int MaxCustomFilter, FilterIndex;
        public IntPtr File;
        public int MaxFile;
        public IntPtr FileTitle;
        public int MaxFileTitle;
        public IntPtr InitialDir;
        public IntPtr Title;
        public int Flags;
        public short FileOffset, ExtensionOffset;
        public IntPtr DefaultExtension, CustomData, Hook, Template, Reserved;
        public int ReservedValue, ExFlags;
    }

    [DllImport("kernel32.dll")]
    static extern IntPtr GetConsoleWindow();
    [DllImport("comdlg32.dll", EntryPoint = "GetOpenFileNameW", ExactSpelling = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool GetOpenFileName(ref OpenFileOptions options);
    [DllImport("comdlg32.dll")]
    static extern int CommDlgExtendedError();

    static async Task<int> InteractiveSsh(string tool, string[] args)
    {
        var info = new ProcessStartInfo(Tools.Find(tool)) { UseShellExecute = false };
        foreach (var arg in args) info.ArgumentList.Add(arg);
        using var process = Process.Start(info) ?? throw new IOException($"无法启动 {tool}。");
        await process.WaitForExitAsync();
        return process.ExitCode;
    }

    static async Task<bool> Apply(string[] args)
    {
        if (await Program.RunCommand(args) != 2 || !Confirm("执行上面的配置计划？")) return false;
        return await Program.RunCommand([.. args, "--apply"]) == 0;
    }

    static bool Confirm(string label)
    {
        while (true)
        {
            string choice = Read($"{label} 输入 Y 确认，回车取消", "N");
            if (choice.Equals("Y", StringComparison.OrdinalIgnoreCase)) return true;
            if (choice.Equals("N", StringComparison.OrdinalIgnoreCase))
            {
                Console.WriteLine("已取消。");
                return false;
            }
            Console.WriteLine("请输入 Y 或 N。");
        }
    }

    int Choose(string title, string[] names)
    {
        Console.WriteLine($"\n{title}");
        for (int i = 0; i < names.Length; i++) Console.WriteLine($"  {i + 1}. {names[i]}");
        if (terminal && names.Length <= 9)
        {
            int selected = 0;
            Console.WriteLine("↑↓ 选择 · 回车确定 · 数字直达 · Esc 返回");
            while (true)
            {
                Console.Write($"\r  当前选择：{selected + 1}. {names[selected]}                ");
                var key = Console.ReadKey(intercept: true);
                if (key.Key == ConsoleKey.UpArrow) { selected = (selected + names.Length - 1) % names.Length; continue; }
                if (key.Key == ConsoleKey.DownArrow) { selected = (selected + 1) % names.Length; continue; }
                if (key.Key == ConsoleKey.Escape) { Console.WriteLine(); throw new Back(); }
                int number = key.KeyChar - '1';
                if (key.Key != ConsoleKey.Enter && (number < 0 || number >= names.Length)) continue;
                Console.WriteLine();
                return key.Key == ConsoleKey.Enter ? selected : number;
            }
        }
        while (true)
        {
            var answer = Read($"选择 [1-{names.Length}]", "1");
            if (int.TryParse(answer, out int selected) && selected >= 1 && selected <= names.Length) return selected - 1;
            Console.WriteLine("无效选择，请输入菜单编号。");
        }
    }

    static string Read(string label, string? fallback = null, Func<string, bool>? validate = null)
    {
        while (true)
        {
            Console.Write($"{label}{(fallback is null ? "" : $" [回车={fallback}]")}：");
            var input = (Console.ReadLine() ?? throw new EndOfStreamException()).Trim();
            if (input == "/") throw new Back();
            string value = input.Length == 0 ? fallback ?? "" : input;
            if (value.Length > 0 && (validate == null || validate(value))) return value;
            Console.WriteLine("输入无效，请重试（输入 / 返回）。");
        }
    }

    sealed class Back : Exception;
}
