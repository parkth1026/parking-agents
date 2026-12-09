using System.Text;

namespace SshLink;

public static class Program
{
    const string Help = """
        ssh-link 2.1 — Windows SSH 单连接工具（C# 核心）
        双击或不带参数直接进入极简 3 步配对引导（填 IP → 目标机粘贴自动生成的启动命令 → 输一次密码自动打通），也可运行 ssh-link wizard。
        ssh-link <connect|accept> <action> [options]

        推荐两步（全程只输一次密码）：
        accept serve [--port 22] [--peer-ip IP]      目标端管理员：安装/启动系统 sshd，修复失效 ListenAddress
        connect link --host IP --user NAME [--alias NAME] [--fingerprint SHA256:...]
                                              发起端：密码登录一次，写入公钥/known_hosts/config 并免密复测

        进阶（不允许密码登录时，手工交接公钥与目标文件）：
        connect check                         检查本机客户端/密钥 ACL
        connect keygen --no-passphrase         计划创建专用无口令密钥
        connect agent                         计划启用 agent；用户自行 ssh-add
        accept check --peer-ip IP --user NAME  检查本机服务与目标账号
        accept setup --peer-ip IP --user NAME --public-key-file controller.pub
        accept export --peer-ip IP --user NAME --local-ip IP --alias NAME --out-file target.json
        connect trust --target-file target.json --fingerprint SHA256:完整指纹
        connect setup --target-file target.json
        connect test --target-file target.json [--check-codex]
        <role> restore --manifest <本机备份manifest.json>

        --apply             执行变更；serve/link/setup/trust/keygen/agent/restore 默认仅计划
        --key-path PATH     发起端私钥；默认当前用户 .ssh/id_ed25519_ssh_link（link 缺失时自动创建无口令密钥）
        --port 22           SSH 端口；connect setup/test 从目标 JSON 读取
        --json              结构化输出，SchemaVersion=2
        --report-file PATH  新建诊断报告，不覆盖已有文件
        --help / --version

        accept 在被连接电脑运行，--user 是该电脑的本地账号。
        connect 在发起端运行。每次一个目标，私钥不传出，主机校验不关闭。
        退出码：0=无FAIL；1=失败；2=仅计划，未执行。WARN/UNKNOWN 仍需核实。
        此 EXE 不需要附带 PS1 或预装 .NET；少数系统防火墙操作调用系统 PowerShell。
        """;
    public static async Task<int> Main(string[] args)
    {
        if (args is ["__internal-set-clipboard", ..]) return await ClipboardHelper.RunSubprocessEntry(args[1..]);
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 0 || args is ["wizard"]) return await new Wizard(Paths.Current).Run();
        if (args is ["--help"] or ["help"]) { Console.WriteLine(Help); return 0; }
        if (args is ["--version"]) { Console.WriteLine("ssh-link 2.1.0"); return 0; }
        return await RunCommand(args);
    }
    internal static async Task<int> RunCommand(string[] args)
    {
        Report report = new(); Options? options = null;
        try
        {
            options = Options.Parse(args);
            if (!OperatingSystem.IsWindows() || !Environment.Is64BitProcess) throw new PlatformNotSupportedException("需要 64 位 Windows。");
            if (options.Has("report-file"))
            {
                string path = Path.GetFullPath(options.Get("report-file")); Files.NoLinks(path);
                if (File.Exists(path)) throw new IOException("报告文件已存在，不覆盖；请选择新文件名。");
                if (!Directory.Exists(Path.GetDirectoryName(path))) throw new DirectoryNotFoundException("报告父目录不存在。");
            }
            var runner = new CommandRunner(); var engine = new Engine(Paths.Current, runner, new WindowsHost(runner)); report = engine.Report;
            try { await engine.Execute(options); }
            catch (Exception ex) { report.Add("操作错误", "FAIL", ex.Message, "按首个失败层级处理；详见 Skill 的 troubleshooting.md。若已开始变更，核对 Backup 和回退结果。"); }
        }
        catch (Exception ex) { report.Add("参数/环境错误", "FAIL", ex.Message); }
        if (options?.Has("report-file") == true)
        {
            try { Files.CreateNew(options.Get("report-file"), Json.Encode(report)); }
            catch (Exception ex) { report.Add("保存报告", "FAIL", ex.Message); }
        }
        if (args.Contains("--json", StringComparer.Ordinal)) Console.WriteLine(Json.Encode(report));
        else
        {
            Console.WriteLine($"{report.Machine} / {report.User} / {report.Role} {report.Action}");
            foreach (var row in report.Rows) PrintRow(row);
            if (report.Backup != null) Console.WriteLine("备份：" + report.Backup);
            if (report.Meta.TryGetValue("PublicKey", out var pub)) Console.WriteLine("仅把此公钥交给目标端：" + pub);
            if (report.Meta.TryGetValue("ExportFile", out var path)) Console.WriteLine("目标信息：" + path);
            PrintSummaryBanner(report);
        }
        return !report.Success ? 1 : report.Rows.Any(r => r.State == "PLAN") ? 2 : 0;
    }
    public static bool UseColor(bool redirected, string? noColor) => !redirected && string.IsNullOrEmpty(noColor);
    public static ConsoleColor? StateColor(string state) => state switch
    {
        "PASS" => ConsoleColor.Green,
        "WARN" => ConsoleColor.Yellow,
        "FAIL" => ConsoleColor.Red,
        "PLAN" or "INFO" => ConsoleColor.Cyan,
        "SKIP" or "UNKNOWN" => ConsoleColor.DarkYellow,
        _ => null,
    };
    internal static void WriteColored(TextWriter writer, bool enabled, ConsoleColor? color, string text, bool newline = true)
    {
        if (!enabled || color == null) { if (newline) writer.WriteLine(text); else writer.Write(text); return; }
        var previous = Console.ForegroundColor;
        try { Console.ForegroundColor = color.Value; if (newline) writer.WriteLine(text); else writer.Write(text); }
        finally { Console.ForegroundColor = previous; }
    }
    static void PrintRow(Finding row)
    {
        bool color = UseColor(Console.IsOutputRedirected, Environment.GetEnvironmentVariable("NO_COLOR"));
        var c = StateColor(row.State);
        if (row.State is "FAIL" or "WARN")
        {
            WriteColored(Console.Out, color, c, $"[{row.State}] {row.Stage}：{row.Detail}");
            if (row.Remedy != null) WriteColored(Console.Out, color, c, "  建议：" + row.Remedy);
            return;
        }
        WriteColored(Console.Out, color, c, $"[{row.State}]", newline: false);
        Console.WriteLine($" {row.Stage}：{row.Detail}");
        if (row.Remedy != null) Console.WriteLine("  建议：" + row.Remedy);
    }
    static void PrintSummaryBanner(Report report)
    {
        bool color = UseColor(Console.IsOutputRedirected, Environment.GetEnvironmentVariable("NO_COLOR"));
        if (!report.Success)
        {
            var fail = report.Rows.First(r => r.State == "FAIL");
            WriteColored(Console.Out, color, ConsoleColor.Red, "============================================================");
            WriteColored(Console.Out, color, ConsoleColor.Red, $"【失败 / 未完成】卡在阶段：{fail.Stage}");
            WriteColored(Console.Out, color, ConsoleColor.Red, $"  明确原因：{fail.Detail}");
            if (fail.Remedy != null) WriteColored(Console.Out, color, ConsoleColor.Red, $"  处理建议：{fail.Remedy}");
            WriteColored(Console.Out, color, ConsoleColor.Red, "============================================================");
            return;
        }
        if (!report.Executed) return;
        if (report.Role == "connect" && report.Action is "link" or "test")
        {
            var whoami = report.Rows.FirstOrDefault(r => r is { Stage: "whoami", State: "PASS" });
            var host = report.Rows.FirstOrDefault(r => r is { Stage: "hostname", State: "PASS" });
            var cfg = report.Rows.FirstOrDefault(r => r is { Stage: "有效配置", State: "PASS" });
            var closePw = report.Rows.FirstOrDefault(r => r.Stage == "关闭临时密码登录");
            if (whoami != null)
            {
                bool hasWarn = closePw is { State: "WARN" };
                WriteColored(Console.Out, color, ConsoleColor.Green, "============================================================");
                WriteColored(Console.Out, color, ConsoleColor.Green, "【已打通 / 实锤免密验证通过】");
                if (report.Meta.TryGetValue("Alias", out var alias))
                    WriteColored(Console.Out, color, ConsoleColor.Green, $"  连接命令 ：ssh {alias}");
                WriteColored(Console.Out, color, ConsoleColor.Green, $"  实测主机 ：{host?.Detail ?? "已验证"}（{cfg?.Detail ?? ""}）");
                WriteColored(Console.Out, color, ConsoleColor.Green, $"  实测身份 ：{whoami.Detail.Trim()}（严格主机指纹 + 纯公钥无密码登录实测通过）");
                if (closePw != null)
                    WriteColored(Console.Out, color, hasWarn ? ConsoleColor.Yellow : ConsoleColor.Green, $"  安全收尾 ：[{closePw.State}] {closePw.Detail}");
                WriteColored(Console.Out, color, ConsoleColor.Green, "============================================================");
            }
        }
        else if (report.Role == "accept" && report.Action == "serve" && report.Meta.TryGetValue("NextCommand", out var next))
        {
            WriteColored(Console.Out, color, ConsoleColor.Green, "============================================================");
            WriteColored(Console.Out, color, ConsoleColor.Green, "【目标端服务已就绪】");
            WriteColored(Console.Out, color, ConsoleColor.Green, $"  下一步（回发起端运行）：{next}");
            WriteColored(Console.Out, color, ConsoleColor.Green, "============================================================");
        }
    }
}
