#requires -Version 7.0
[CmdletBinding()]
param([string]$OutputPath)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'Dots-Recovery.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'Dots-Diagnosis.psm1') -Force
$package=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if(-not $package) {throw 'OpenAI desktop package not installed.'}
$processes=@(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe'")
$ids=@($processes | ForEach-Object {$_.ProcessId})
$main=$processes | Where-Object {$_.ParentProcessId -notin $ids} | Sort-Object CreationDate | Select-Object -First 1
$logRoot=Join-Path $env:LOCALAPPDATA 'Codex\Logs'
$logs=@(Get-ChildItem -LiteralPath $logRoot -Filter '*.log' -File -Recurse -ErrorAction SilentlyContinue | Where-Object {$main -and $_.Name -match ('-'+$main.ProcessId+'-')} | Sort-Object LastWriteTime -Descending | Select-Object -First 8)
$events=[Collections.Generic.List[object]]::new()
foreach($file in $logs) {
    foreach($event in (Get-DotsConnectionEvents @(Get-Content -LiteralPath $file.FullName -Tail 6000 -ErrorAction SilentlyContinue) $file.FullName)) {$events.Add($event)}
}
foreach($file in $logs) {$file.Refresh()}
$logs=@($logs | Sort-Object LastWriteTime -Descending)
$summary=Get-DotsEventSummary $events.ToArray()
$recentReceipts=@()
$repairBase=Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\repairs'
$receiptFiles=@(Get-ChildItem -LiteralPath $repairBase -Directory -ErrorAction SilentlyContinue | ForEach-Object {Get-ChildItem -LiteralPath $_.FullName -Filter 'launch-observation-*.json' -File -ErrorAction SilentlyContinue} | Sort-Object LastWriteTime -Descending | Select-Object -First 3)
foreach($file in $receiptFiles) {
    try {
        $receipt=Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
        $recentReceipts+=[pscustomobject]@{File=$file.FullName;ModifiedAt=$file.LastWriteTime.ToString('o');Status=$receipt.Status;PID=$receipt.PID;DotsFixed=$receipt.DotsFixed}
    } catch {$recentReceipts+=[pscustomobject]@{File=$file.FullName;Status='UNREADABLE_RECEIPT'}}
}
$preflight=try {$app=Get-DotsApp;[ordered]@{Status='PASS';Compatibility=$app.Compatibility}} catch {[ordered]@{Status='FAIL';Reason=$_.Exception.Message}}
$source=Join-Path $package.InstallLocation 'app\resources\plugins\openai-bundled\plugins\codex-app-tools\.codex-plugin\plugin.json'
$probe=[ordered]@{Status='NOT_RUN';Reason='Node or current official plugin missing'}
$node=Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if($node -and (Test-Path -LiteralPath $source)) {
    $info=[Diagnostics.ProcessStartInfo]::new($node.Source)
    $info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardInput=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
    $info.ArgumentList.Add((Join-Path $PSScriptRoot 'copy-probe.cjs'));$info.ArgumentList.Add($source)
    $child=[Diagnostics.Process]::Start($info)
    try {
        $child.StandardInput.Close();$stdout=$child.StandardOutput.ReadToEndAsync();$stderr=$child.StandardError.ReadToEndAsync()
        if(-not $child.WaitForExit(15000)) {$child.Kill();$child.WaitForExit();$probe=[ordered]@{Status='NOT_RUN';Reason='Owned copy probe timed out; no app was stopped'}}
        elseif($child.ExitCode -eq 0) {$probe=[ordered]@{Status='COMPLETED';EncryptedSource=[bool]((Get-Item -LiteralPath $source).Attributes -band [IO.FileAttributes]::Encrypted);Result=($stdout.GetAwaiter().GetResult() | ConvertFrom-Json)}}
        else {$probe=[ordered]@{Status='FAIL';Reason='Copy probe did not complete; no connection verdict inferred'}}
    } finally {$child.Dispose()}
}
$report=[ordered]@{
    CheckedAt=[DateTimeOffset]::UtcNow.ToString('o')
    InstalledVersion=[string]$package.Version
    InstalledPath=$package.InstallLocation
    RunningMain=if($main) {[ordered]@{PID=$main.ProcessId;StartedAt=$main.CreationDate.ToString('o');Exe=$main.ExecutablePath;MatchesInstalledPackage=($main.ExecutablePath -eq (Join-Path $package.InstallLocation 'app\ChatGPT.exe'))}} else {$null}
    CapabilityPreflight=$preflight
    Transport=$summary
    Events=@($events.ToArray() | Sort-Object At | Select-Object -Last 6)
    RecentRecoveryReceipts=$recentReceipts
    NewestLog=if($logs.Count) {[ordered]@{Path=$logs[0].FullName;Bytes=$logs[0].Length;ModifiedAt=$logs[0].LastWriteTime.ToString('o')}} else {$null}
    CopyProbe=$probe
    ProcessStopped=$false
    ApplicationStarted=$false
    DotsUi='NOT_RUN'
    LocalTask='NOT_RUN'
}
$json=$report | ConvertTo-Json -Depth 10
if($OutputPath) {
    # Explicit report only. Refuse overwrites and skill-tree report generation.
    $full=[IO.Path]::GetFullPath($OutputPath)
    $skillRoots=@((Join-Path $env:USERPROFILE '.codex\skills'),(Join-Path $env:USERPROFILE '.agents\skills'))
    if($env:CODEX_HOME) {$skillRoots+=Join-Path $env:CODEX_HOME 'skills'}
    foreach($skillRoot in $skillRoots) {if($full.StartsWith(([IO.Path]::GetFullPath($skillRoot).TrimEnd('\')+'\'),[StringComparison]::OrdinalIgnoreCase)) {throw 'Choose an output path outside skill discovery roots.'}}
    $parent=[IO.Path]::GetDirectoryName($full)
    if(-not [IO.Directory]::Exists($parent)) {throw 'Report parent directory must already exist.'}
    $pins=New-DotsPins
    try {
        Protect-DotsDirectory $parent $pins
        $writer=[IO.FileStream]::new($full,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try {$bytes=[Text.Encoding]::UTF8.GetBytes($json);$writer.Write($bytes,0,$bytes.Length)} finally {$writer.Dispose()}
    } finally {Close-DotsPins $pins}
}
$json
