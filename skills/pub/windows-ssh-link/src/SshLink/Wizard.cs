using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;

namespace SshLink;

internal sealed class Wizard(Paths paths)
{
    static readonly string[] RoleOptions = ["从本机连接别人", "让别人连接本机", "退出"];
    readonly bool terminal = !Console.IsInputRedirected && !Console.IsOutputRedirected;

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

        Console.WriteLine("Windows SSH 连接向导");
        Console.WriteLine($"当前电脑：{Environment.MachineName}    当前账号：{WindowsIdentity.GetCurrent().Name}");
        try
        {
            var addresses = Network.LocalIps();
            Console.WriteLine($"本机 IPv4：{(addresses.Length == 0 ? "未发现" : string.Join(" / ", addresses))}");
        }
        catch (Exception ex) when (ex is System.Net.NetworkInformation.NetworkInformationException or UnauthorizedAccessException)
        {
            Console.WriteLine("当前权限无法自动读取本机 IP。");
        }
        Console.WriteLine("如果你在 RDM 的远程桌面里打开本工具，这里显示的是远程电脑。");

        try
        {
            while (true)
            {
                int role = Choose("这台电脑做什么？", RoleOptions);
                if (role == 2) break;
                try
                {
                    if (role == 0) await Connect();
                    else await Accept();
                }
                catch (Back) { Console.WriteLine("已返回。"); }
                catch (EndOfStreamException) { throw; }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or System.Text.Json.JsonException)
                {
                    Console.WriteLine($"这一步未完成：{ex.Message}");
                }
            }
        }
        catch (Back) { }
        catch (EndOfStreamException) { }
        Console.WriteLine("已退出向导。");
        return 0;
    }

    async Task Connect()
    {
        switch (Choose("从本机连接别人", ["准备公钥（首次使用）", "导入目标、配置并测试", "测试已配置的连接", "只检查本机", "启用密钥助手（仅需时）", "返回"]))
        {
            case 0: await PrepareKey(); break;
            case 1: await ConnectTarget(configure: true); break;
            case 2: await ConnectTarget(configure: false); break;
            case 3:
                var key = KeyPath(require: false);
                await Program.RunCommand(["connect", "check", "--key-path", key]);
                break;
            case 4:
                Permissions.RequireAdmin();
                if (await Apply(["connect", "agent"]))
                    Console.WriteLine("回到日常账号打开向导，选「准备公钥」加载密钥。");
                break;
        }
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
        Console.WriteLine("下一步：在目标电脑打开向导，选「让别人连接本机」。");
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
        int step = Choose("让别人连接本机", ["配置本机并导出连接文件", "只检查本机", "只导出连接文件", "返回"]);
        if (step == 3) return;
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
