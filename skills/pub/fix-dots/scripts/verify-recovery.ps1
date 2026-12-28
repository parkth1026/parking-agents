#requires -Version 7.0
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$modulePath=Join-Path $root 'Dots-Recovery.psm1'
$entryPath=Join-Path $root 'Start-ChatGPT-Dots-Repaired.ps1'
$module=Import-Module $modulePath -Force -PassThru
$testBase=Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\repairs'
$testRoot=[IO.Path]::GetFullPath((Join-Path $testBase ('test-dots-'+[guid]::NewGuid().ToString('N'))))
if(-not $testRoot.StartsWith(([IO.Path]::GetFullPath($testBase).TrimEnd('\')+'\test-dots-'),[StringComparison]::OrdinalIgnoreCase)) {throw 'Unsafe test directory'}
$null=[IO.Directory]::CreateDirectory($testRoot)
$results=[Collections.Generic.List[object]]::new()
$existing=@(Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id,StartTime)
function Passed([string]$Name) {$results.Add([pscustomobject]@{Check=$Name;Status='PASS'})}
function Rejects([string]$Name,[scriptblock]$Body) {
    $rejected=$false
    try {$result=& $Body; if($result -and $result.PSObject.Properties['Pins']) {Close-DotsPins $result.Pins}} catch {$rejected=$true}
    if(-not $rejected) {throw "Expected rejection: $Name"}
    Passed $Name
}
function Clear-TestTree([string]$Path) {
    $full=[IO.Path]::GetFullPath($Path)
    if($full -ne $testRoot -and -not $full.StartsWith($testRoot+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Cleanup escaped owned fixture'}
    $item=Get-Item -LiteralPath $full -Force
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        if($item.PSIsContainer) {[IO.Directory]::Delete($full)} else {[IO.File]::Delete($full)}
    } elseif($item.PSIsContainer) {
        foreach($child in (Get-ChildItem -LiteralPath $full -Force)) {Clear-TestTree $child.FullName}
        [IO.Directory]::Delete($full)
    } else {[IO.File]::Delete($full)}
}
try {
    $capabilityFixture='function choose(a){let t=a?.env??process.env;return t.CODEX_ELECTRON_BUNDLED_PLUGINS_RESOURCES_PATH?.trim()||a?.resourcesPath||process.resourcesPath}async function load({useWsl:a,resourcesPath:b=process.resourcesPath}){return pick({resourcesPath:choose({resourcesPath:b})})}async readCapabilityRoots(){let p=await load({useWsl:!1,resourcesPath:q});await fs().cp(p.cwd,e,{recursive:!0});const path="executor-plugins";}'
    if(-not (Test-DotsOverrideCode $capabilityFixture).Supported) {throw 'Compatible capability fixture rejected'}
    if(-not (Test-DotsOverrideCode ($capabilityFixture.Replace('choose','rX').Replace('load(','rY('))).Supported) {throw 'Renamed implementation rejected'}
    if((Test-DotsOverrideCode 'const text="CODEX_ELECTRON_BUNDLED_PLUGINS_RESOURCES_PATH";').Supported) {throw 'Unconnected mention was treated as capability'}
    if((Test-DotsOverrideCode ($capabilityFixture.Replace('p.cwd','different.cwd'))).Supported) {throw 'Broken executor source chain accepted'}
    Passed 'Version-independent capability chain; renamed symbols accepted, missing/broken chain rejected'
    $tokens=$null;$parseErrors=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile($entryPath,[ref]$tokens,[ref]$parseErrors)
    if($parseErrors.Count) {throw 'Launcher syntax failure'}
    $guard=$ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Assert-DotsAppClosed'},$true)
    $write=$ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'New-DotsGeneration'},$true)
    if($guard.Extent.StartOffset -ge $write.Extent.StartOffset) {throw 'Guard is after resource preparation'}
    Passed 'Launch guard precedes any generation write (AST; launch branch not invoked)'
    Rejects 'Running instance with unknown executable path is not ignored' {
        & $module {
            function script:Get-CimInstance {param($Filter) @([pscustomobject]@{Name='ChatGPT.exe';ExecutablePath=$null})}
            try {Assert-DotsAppClosed} finally {Remove-Item Function:Get-CimInstance}
        }
    }
    $source=Join-Path $testRoot 'official-fixture'
    $null=[IO.Directory]::CreateDirectory((Join-Path $source 'empty-directory'))
    [IO.File]::WriteAllText((Join-Path $source 'server.mjs'),'fixture official bytes')
    [IO.File]::WriteAllBytes((Join-Path $source 'binary.dat'),[byte[]]@(0,1,2,255))
    $app=[pscustomobject]@{Version='fixture-1';Bundle=$source}
    $repair=Join-Path $testRoot 'repair'
    $first=New-DotsGeneration $app $repair
    $firstHash=(Get-FileHash -LiteralPath (Join-Path $first.Resources 'plugins\openai-bundled\server.mjs')).Hash
    $second=New-DotsGeneration $app $repair
    if($first.Generation -eq $second.Generation -or (Get-FileHash -LiteralPath (Join-Path $first.Resources 'plugins\openai-bundled\server.mjs')).Hash -ne $firstHash) {throw 'Prepared generation was reused or changed'}
    Passed 'Fresh generation; previous generation unchanged'
    if(-not (Test-Path -LiteralPath (Join-Path $first.Resources 'plugins\openai-bundled\empty-directory') -PathType Container)) {throw 'Empty directory omitted'}
    Passed 'Empty directories preserved'
    $validated=Assert-DotsGeneration $app $first.Generation $repair
    try {
        $copyTarget=Join-Path $testRoot 'native-copy'
        & (Get-Command node.exe -ErrorAction Stop).Source -e 'const fs=require("fs"),p=require("path");fs.cpSync(process.argv[1],process.argv[2],{recursive:true});fs.writeFileSync(p.join(process.argv[2],"server.mjs"),"executor can rewrite copied files");fs.writeFileSync(p.join(process.argv[2],"new-file"),"executor can create files");' (Join-Path $first.Resources 'plugins\openai-bundled') $copyTarget
        if($LASTEXITCODE -ne 0) {throw 'Native copy or copied destination write failed'}
        Passed 'Native copy works under pins; directory protection does not make executor destination unwritable'
        Rejects 'Pinned resource cannot be overwritten' {[IO.File]::WriteAllText((Join-Path $first.Resources 'plugins\openai-bundled\server.mjs'),'changed')}
        Rejects 'Pinned generation cannot be renamed' {[IO.Directory]::Move($first.Generation,$first.Generation+'-moved')}
        Rejects 'New child file cannot be inserted while validated' {[IO.File]::WriteAllText((Join-Path $first.Resources 'unverified-file'),'unexpected')}
        Rejects 'New child directory cannot be inserted while validated' {$null=[IO.Directory]::CreateDirectory((Join-Path $first.Resources 'unverified-directory'))}
    } finally {Close-DotsPins $validated.Pins}
    Set-DotsDirectoryCreationBlocked $first.Resources $false
    $extra=Join-Path $first.Resources 'extra-instruction.txt';[IO.File]::WriteAllText($extra,'unexpected')
    Set-DotsDirectoryCreationBlocked $first.Resources
    Rejects 'Extra file anywhere in overridden resources is rejected' {Assert-DotsGeneration $app $first.Generation $repair}
    [IO.File]::Delete($extra)
    Set-DotsDirectoryCreationBlocked $first.Resources $false
    $extraDir=Join-Path $first.Resources 'extra-empty';$null=[IO.Directory]::CreateDirectory($extraDir)
    Set-DotsDirectoryCreationBlocked $first.Resources
    Rejects 'Extra empty directory is rejected' {Assert-DotsGeneration $app $first.Generation $repair}
    [IO.Directory]::Delete($extraDir)
    $data=Join-Path $first.Resources 'plugins\openai-bundled\server.mjs';[IO.File]::WriteAllText($data,'tampered')
    Rejects 'Changed official bytes are rejected' {Assert-DotsGeneration $app $first.Generation $repair}
    [IO.File]::WriteAllText($data,'fixture official bytes')
    Set-DotsDirectoryCreationBlocked (Join-Path $first.Resources 'plugins\openai-bundled') $false
    $binary=Join-Path $first.Resources 'plugins\openai-bundled\binary.dat';[IO.File]::Delete($binary)
    Rejects 'Missing official file is rejected' {Assert-DotsGeneration $app $first.Generation $repair}
    [IO.File]::WriteAllBytes($binary,[byte[]]@(0,1,2,255))
    Set-DotsDirectoryCreationBlocked (Join-Path $first.Resources 'plugins\openai-bundled')
    $outside=Join-Path $testRoot 'outside';$null=[IO.Directory]::CreateDirectory($outside)
    $sentinel=Join-Path $outside 'sentinel';[IO.File]::WriteAllText($sentinel,'unchanged')
    $linked=Join-Path $testRoot 'linked-repair';$null=New-Item -ItemType Junction -Path $linked -Target $outside
    Rejects 'Junction in target ancestry is rejected before copying' {New-DotsGeneration $app $linked}
    if([IO.File]::ReadAllText($sentinel) -ne 'unchanged' -or @(Get-ChildItem -LiteralPath $outside).Count -ne 1) {throw 'Junction destination was modified'}
    [IO.Directory]::Delete($linked)
    Set-DotsDirectoryCreationBlocked $first.Resources $false
    $innerLink=Join-Path $first.Resources 'unexpected-link';$null=New-Item -ItemType Junction -Path $innerLink -Target $outside
    Set-DotsDirectoryCreationBlocked $first.Resources
    Rejects 'Junction inside prepared resources is rejected' {Assert-DotsGeneration $app $first.Generation $repair}
    [IO.Directory]::Delete($innerLink)
    Rejects 'Generation outside the repair root is rejected' {Assert-DotsGeneration $app $second.Generation (Join-Path $testRoot 'other-root')}
    $plain=Get-DotsExecutorEvidence @('2026-11-14T00:00:00Z info [host-app-server-manager] text="[tpp-local-executor] Local Work executor connected to rendezvous"')
    if($plain.RendezvousConnectedSeen) {throw 'Conversation text falsely passed as connection evidence'}
    $ready=Get-DotsExecutorEvidence @('2026-11-14T00:00:00Z info [tpp-local-executor] Local Work executor connected to rendezvous attempt=1')
    $failed=Get-DotsExecutorEvidence @('2026-11-14T00:00:00Z warning [tpp-local-executor] Local Work executor startup failed errorCode=UNKNOWN')
    if(-not $ready.RendezvousConnectedSeen -or -not $failed.FailureSeen -or $ready.DotsUi -ne 'NOT_RUN' -or $ready.SourceOverrideActuallyObserved -ne 'NOT_RUN') {throw 'Evidence classification failed'}
    Passed 'Synthetic ready/failure logs classified; UI/source adoption remain NOT_RUN'
    $log=Join-Path $testRoot 'partial.log'
    [IO.File]::WriteAllText($log,'2026-11-14T00:00:00Z info [tpp-local-executor] Local Work executor connected to rendez')
    $chunk=Read-DotsLogChunk $log 0
    if($chunk.Offset -ne 0 -or $chunk.Lines.Count -ne 0) {throw 'Partial event was consumed'}
    [IO.File]::AppendAllText($log,"vous attempt=1`n")
    $chunk=Read-DotsLogChunk $log $chunk.Offset
    if(-not (Get-DotsExecutorEvidence $chunk.Lines).RendezvousConnectedSeen) {throw 'Completed partial event was lost'}
    if((Read-DotsLogChunk $log $chunk.Offset).Lines.Count) {throw 'Log event was emitted twice'}
    Passed 'EOF half-line retained, completed event read once'
    $cmd=[IO.File]::ReadAllText((Join-Path $root 'Start-ChatGPT-Dots-Repaired.cmd'))
    if($cmd -notmatch '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo' -or $cmd -notmatch 'exit /b %DOTS_EXIT%') {throw 'Unpinned interpreter or lost exit code'}
    Passed 'CMD pins interpreter and preserves status (static; CMD not executed)'
    foreach($original in $existing) {if((Get-Process -Id $original.Id).StartTime -ne $original.StartTime) {throw 'Existing app changed'}}
    Passed 'Existing app processes unchanged; no startup command executed'
    ConvertTo-Json -InputObject $results.ToArray() -Depth 4
} finally {Clear-TestTree $testRoot}
