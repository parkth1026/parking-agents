#requires -Version 7.0
[CmdletBinding()]
param([switch]$Launch,[string]$ValidateGeneration,[switch]$PreflightOnly,[string]$RepairRoot = (Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\repairs\dots'))
$ErrorActionPreference='Stop'
$hostSignature=Get-AuthenticodeSignature -LiteralPath ([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName)
if($hostSignature.Status -ne 'Valid' -or $hostSignature.SignerCertificate.Subject -notmatch 'Microsoft Corporation') {throw 'PowerShell host signature verification failed.'}
Import-Module (Join-Path $PSScriptRoot 'Dots-Recovery.psm1') -Force
try {
    if(($Launch -and $PreflightOnly) -or ($PreflightOnly -and $ValidateGeneration)) {throw 'Choose one mode: launch, validation-only or preflight-only.'}
    $RepairRoot=[IO.Path]::GetFullPath($RepairRoot).TrimEnd('\')
    $skillRoots=@((Join-Path $env:USERPROFILE '.codex\skills'),(Join-Path $env:USERPROFILE '.agents\skills'))
    if($env:CODEX_HOME) {$skillRoots+=Join-Path $env:CODEX_HOME 'skills'}
    foreach($skillRoot in $skillRoots) {
        $skillRoot=[IO.Path]::GetFullPath($skillRoot).TrimEnd('\')
        if($RepairRoot -eq $skillRoot -or $RepairRoot.StartsWith($skillRoot+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Recovery artifacts must be outside skill discovery roots.'}
    }
    # This branch must precede all generation creation or receipt writes.
    if($Launch) {Assert-DotsAppClosed}
    if($Launch -and $ValidateGeneration) {throw 'Launch and validation-only modes cannot be combined.'}
    $app=Get-DotsApp
    if($PreflightOnly) {
        [pscustomobject]@{Status='CAPABILITY_PREFLIGHT_PASS_NOT_LAUNCHED';AppVersion=$app.Version;Exe=$app.Exe;Resources=$app.Resources;Compatibility=$app.Compatibility;StartupCommandExecuted=$false;DotsFixed='NOT_VERIFIED'} | ConvertTo-Json -Depth 5
        exit 0
    }
    if($ValidateGeneration) {
        $validated=Assert-DotsGeneration $app $ValidateGeneration $RepairRoot
        try {[pscustomobject]@{Status='FILES_VALIDATED_ONLY';Resources=$validated.Resources;VerifiedFiles=$validated.VerifiedFiles;DotsUi='NOT_RUN'} | ConvertTo-Json}
        finally {Close-DotsPins $validated.Pins}
        exit 0
    }
    $prepared=New-DotsGeneration $app $RepairRoot
    $prepared | ConvertTo-Json
    if(-not $Launch) {exit 0}
    $validated=Assert-DotsGeneration $app $prepared.Generation $RepairRoot
    try {
        Assert-DotsAppClosed
        $logRoot=Join-Path $env:LOCALAPPDATA 'Codex\Logs'
        $offsets=@{}
        foreach($file in (Get-ChildItem -LiteralPath $logRoot -Filter '*.log' -Recurse -File -ErrorAction SilentlyContinue)) {$offsets[$file.FullName]=$file.Length}
        # Explicit child environment; never modify Process/User/Machine env.
        $start=[Diagnostics.ProcessStartInfo]::new($app.Exe)
        $start.UseShellExecute=$false;$start.WorkingDirectory=Split-Path $app.Exe
        $start.Environment['CODEX_ELECTRON_BUNDLED_PLUGINS_RESOURCES_PATH']=$validated.Resources
        $process=[Diagnostics.Process]::Start($start)
        try {
            $observed=[Collections.Generic.List[string]]::new();$timer=[Diagnostics.Stopwatch]::StartNew()
            while($timer.Elapsed.TotalSeconds -lt 30) {
                foreach($file in (Get-ChildItem -LiteralPath $logRoot -Filter '*.log' -Recurse -File -ErrorAction SilentlyContinue | Where-Object {$_.Name -match ('-'+$process.Id+'-')} | Sort-Object LastWriteTime -Descending | Select-Object -First 8)) {
                    $offset=if($offsets.ContainsKey($file.FullName)) {[long]$offsets[$file.FullName]} else {0L}
                    if($file.Length -le $offset) {continue}
                    $chunk=Read-DotsLogChunk $file.FullName $offset
                    foreach($line in $chunk.Lines) {if($line -match '^\d{4}-.*\[tpp-local-executor\]') {$observed.Add($line)}}
                    $offsets[$file.FullName]=$chunk.Offset
                }
                $evidence=Get-DotsExecutorEvidence $observed.ToArray()
                if($evidence.FailureSeen -or $evidence.RendezvousConnectedSeen -or $process.HasExited) {break}
                Start-Sleep -Milliseconds 500
            }
            $evidence=Get-DotsExecutorEvidence $observed.ToArray()
            $status=if($process.HasExited) {'LAUNCHED_PROCESS_EXITED_NOT_VERIFIED'} elseif($evidence.FailureSeen) {'STARTUP_ERROR_OBSERVED'} elseif($evidence.RendezvousConnectedSeen) {'EXECUTOR_CONNECTED_UI_NOT_VERIFIED'} else {'START_REQUESTED_NO_CONNECTION_EVIDENCE'}
            $receipt=[ordered]@{Status=$status;PID=$process.Id;ProcessExited=$process.HasExited;ExpectedResources=$validated.Resources;Evidence=$evidence;DotsFixed='NOT_VERIFIED'}
            # Save outside the resource generation, never patch its contents.
            $receiptPath=Join-Path $RepairRoot ('launch-observation-'+[guid]::NewGuid().ToString('N')+'.json')
            $receipt.ReceiptPath=$receiptPath
            $bytes=[Text.Encoding]::UTF8.GetBytes(($receipt | ConvertTo-Json -Depth 6))
            $writer=[IO.FileStream]::new($receiptPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
            try {$writer.Write($bytes,0,$bytes.Length);$writer.Flush($true)} finally {$writer.Dispose()}
            $receipt | ConvertTo-Json -Depth 6
            Write-Host 'Dots is NOT marked fixed. Verify the computer status, access grant and a harmless local task in the app.' -ForegroundColor Yellow
            exit 2
        } finally {$process.Dispose()} # Never stop the app, even after errors.
    } finally {Close-DotsPins $validated.Pins}
} catch {[Console]::Error.WriteLine('Dots recovery: '+$_.Exception.Message);exit 1}
