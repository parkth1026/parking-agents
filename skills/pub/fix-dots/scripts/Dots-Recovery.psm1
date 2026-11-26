#requires -Version 7.0
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'

# Pin directory identities without granting DELETE sharing. The open-reparse
# flag lets us reject the link itself rather than following it to a new target.
if (-not ('DotsRecovery.DirectoryPin' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace DotsRecovery {
  public static class DirectoryPin {
    [StructLayout(LayoutKind.Sequential)] struct TagInfo { public uint Attributes; public uint Tag; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle handle,int infoClass,out TagInfo info,uint size);
    public static SafeFileHandle Open(string path) {
      var h=CreateFileW(path,0x80,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
      if(h.IsInvalid) { h.Dispose(); throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot pin directory: "+path); }
      TagInfo info;
      if(!GetFileInformationByHandleEx(h,9,out info,8)) { int e=Marshal.GetLastWin32Error(); h.Dispose(); throw new Win32Exception(e); }
      if((info.Attributes & 0x400)!=0 || (info.Attributes & 0x10)==0) { h.Dispose(); throw new InvalidOperationException("Not a plain directory: "+path); }
      return h;
    }
    public static SafeFileHandle OpenFile(string path) {
      var h=CreateFileW(path,0x80000080,1,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
      if(h.IsInvalid) { int e=Marshal.GetLastWin32Error(); h.Dispose(); throw new Win32Exception(e,"Cannot pin file: "+path); }
      TagInfo info;
      if(!GetFileInformationByHandleEx(h,9,out info,8)) { int e=Marshal.GetLastWin32Error(); h.Dispose(); throw new Win32Exception(e); }
      if((info.Attributes & 0x410)!=0) { h.Dispose(); throw new InvalidOperationException("Not a plain file: "+path); }
      return h;
    }
  }
}
'@
}

function New-DotsPins {
    @{Handles=[Collections.Generic.List[IDisposable]]::new();Paths=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)}
}
function Close-DotsPins($Pins) {
    for($i=$Pins.Handles.Count-1;$i -ge 0;$i--) { $Pins.Handles[$i].Dispose() }
}
function Protect-DotsDirectory([string]$Path,$Pins) {
    $full=[IO.Path]::GetFullPath($Path)
    $parent=[IO.Path]::GetDirectoryName($full.TrimEnd('\'))
    if($parent -and $parent -ne $full) { Protect-DotsDirectory $parent $Pins }
    if(-not $Pins.Paths.Contains($full)) {
        $handle=[DotsRecovery.DirectoryPin]::Open($full)
        $Pins.Handles.Add($handle); $null=$Pins.Paths.Add($full)
    }
}
function New-DotsDirectory([string]$Path,$Pins) {
    $full=[IO.Path]::GetFullPath($Path)
    $parent=[IO.Path]::GetDirectoryName($full.TrimEnd('\'))
    if($parent -and -not [IO.Directory]::Exists($parent)) { New-DotsDirectory $parent $Pins }
    if($parent) { Protect-DotsDirectory $parent $Pins }
    if(-not [IO.Directory]::Exists($full)) { $null=[IO.Directory]::CreateDirectory($full) }
    Protect-DotsDirectory $full $Pins
}
function Get-DotsTree([string]$Root,[switch]$RejectEncrypted) {
    $rootItem=Get-Item -LiteralPath $Root -Force
    if(($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $rootItem.PSIsContainer) { throw "Not a plain source/tree root: $Root" }
    $files=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
    $directories=[Collections.Generic.List[string]]::new()
    $queue=[Collections.Generic.Queue[string]]::new();$queue.Enqueue($rootItem.FullName)
    while($queue.Count) {
        $directory=$queue.Dequeue()
        foreach($item in (Get-ChildItem -LiteralPath $directory -Force)) {
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse point rejected: $($item.FullName)" }
            if($RejectEncrypted -and ($item.Attributes -band [IO.FileAttributes]::Encrypted)) { throw "Encrypted destination rejected: $($item.FullName)" }
            $relative=[IO.Path]::GetRelativePath($rootItem.FullName,$item.FullName)
            if($item.PSIsContainer) { $directories.Add($relative);$queue.Enqueue($item.FullName) }
            else { $files.Add($relative,(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash) }
        }
    }
    @{Files=$files;Directories=@($directories.ToArray() | Sort-Object)}
}
function Assert-DotsTreesEqual($Expected,$Actual) {
    if($Expected.Files.Count -ne $Actual.Files.Count) { throw 'File set differs (extra or missing destination files).' }
    if(($Expected.Directories -join "`n") -cne ($Actual.Directories -join "`n")) { throw 'Directory set differs (including empty directories).' }
    foreach($name in $Expected.Files.Keys) {
        if(-not $Actual.Files.ContainsKey($name) -or $Actual.Files[$name] -cne $Expected.Files[$name]) { throw "Missing or changed file: $name" }
    }
}
function Set-DotsDirectoryCreationBlocked([string]$Path,[bool]$Blocked=$true) {
    # Only new mirror directories are changed, never global/app permissions.
    # Directory-only: not inherited by files, so CopyFile cannot propagate a
    # deny-write file ACL into executor-plugins (which must rewrite .mcp.json).
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $rights=[Security.AccessControl.FileSystemRights]::CreateFiles -bor [Security.AccessControl.FileSystemRights]::CreateDirectories
    $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,$rights,[Security.AccessControl.InheritanceFlags]::None,[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Deny)
    $acl=Get-Acl -LiteralPath $Path
    $acl.RemoveAccessRuleSpecific($rule)
    if($Blocked) {$acl.AddAccessRule($rule)}
    Set-Acl -LiteralPath $Path -AclObject $acl
}
function Assert-DotsDirectoryCreationBlocked([string]$Path) {
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $rights=[Security.AccessControl.FileSystemRights]::CreateFiles -bor [Security.AccessControl.FileSystemRights]::CreateDirectories
    $rules=(Get-Acl -LiteralPath $Path).GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier])
    if(-not ($rules | Where-Object {$_.IdentityReference.Value -eq $sid -and $_.AccessControlType -eq 'Deny' -and ($_.FileSystemRights -band $rights) -eq $rights -and $_.InheritanceFlags -eq 'None'})) {throw "Mirror directory permits new children: $Path"}
}
function Assert-DotsAppClosed {
    # Do not filter unknown executable paths out: inability to inspect is not
    # evidence that a running ChatGPT instance is safe to ignore.
    $apps=@(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe'")
    if($apps.Count) { throw 'BLOCKED: ChatGPT is running. Finish tasks and quit normally. No process was stopped.' }
}
function Test-DotsOverrideCode([string]$Code) {
    # Capability detection, not version/hash allowlisting. Resolve minified
    # names from the installed code and check the actual executor copy chain.
    $resolvers=[regex]::Matches($Code,'function\s+(?<name>[$\w]+)\([^)]*\)\{[^{}]{0,700}CODEX_ELECTRON_BUNDLED_PLUGINS_RESOURCES_PATH[^{}]{0,700}\}')
    foreach($resolver in $resolvers) {
        if($resolver.Value -notmatch 'process\.env' -or $resolver.Value -notmatch 'process\.resourcesPath') {continue}
        foreach($loader in [regex]::Matches($Code,'async\s+function\s+(?<name>[$\w]+)\(\{useWsl:[^)]*resourcesPath:[^)]*\)')) {
            $loaderText=$Code.Substring($loader.Index,[Math]::Min(2200,$Code.Length-$loader.Index))
            if($loaderText -notmatch ('resourcesPath:\s*'+[regex]::Escape($resolver.Groups['name'].Value)+'\(\{resourcesPath:')) {continue}
            $executor=[regex]::Match($Code,'async\s+readCapabilityRoots\(\)\{')
            if(-not $executor.Success) {continue}
            $body=$Code.Substring($executor.Index,[Math]::Min(2600,$Code.Length-$executor.Index))
            $plugin=[regex]::Match($body,'(?:let|const)\s+(?<name>[$\w]+)\s*=\s*await\s+'+[regex]::Escape($loader.Groups['name'].Value)+'\(\{useWsl:[^}]+\}\)')
            if($plugin.Success -and $body.Contains('executor-plugins') -and
               $body -match ('\.cp\(\s*'+[regex]::Escape($plugin.Groups['name'].Value)+'\.cwd\s*,[^;]{0,150}recursive:\s*!0')) {
                return [pscustomobject]@{Supported=$true;Resolver=$resolver.Groups['name'].Value;Loader=$loader.Groups['name'].Value;Scope='environment override -> plugin loader -> executor recursive copy'}
            }
        }
    }
    [pscustomobject]@{Supported=$false;Resolver=$null;Loader=$null;Scope='Required resource override/executor copy chain was not found'}
}
function Get-DotsOverrideSupport([string]$Resources) {
    $path=Join-Path $Resources 'app.asar'
    $stream=[IO.FileStream]::new($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        $header=[byte[]]::new(16);$stream.ReadExactly($header,0,16)
        $headerSize=[BitConverter]::ToUInt32($header,4);$jsonSize=[BitConverter]::ToUInt32($header,12)
        if($jsonSize -lt 2 -or $jsonSize -gt 67108864 -or $headerSize -lt $jsonSize+8 -or $headerSize+8 -gt $stream.Length) {throw 'Unrecognized app.asar header; no workaround was applied.'}
        $bytes=[byte[]]::new($jsonSize);$stream.ReadExactly($bytes,0,$bytes.Length)
        $tree=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json -AsHashtable -Depth 100
        $build=$tree['files']['.vite']['files']['build']['files']
        foreach($name in $build.Keys) {
            $entry=$build[$name]
            if(-not $name.EndsWith('.js') -or $entry.ContainsKey('unpacked') -and $entry['unpacked'] -or -not $entry.ContainsKey('offset')) {continue}
            $size=[long]$entry['size'];$offset=8L+$headerSize+[long]::Parse([string]$entry['offset'])
            if($size -lt 1 -or $size -gt 67108864 -or $offset -lt 0 -or $offset+$size -gt $stream.Length) {throw 'Invalid bundled code entry; no workaround was applied.'}
            $null=$stream.Seek($offset,[IO.SeekOrigin]::Begin);$content=[byte[]]::new([int]$size);$stream.ReadExactly($content,0,$content.Length)
            $code=[Text.Encoding]::UTF8.GetString($content)
            if(-not $code.Contains('CODEX_ELECTRON_BUNDLED_PLUGINS_RESOURCES_PATH')) {continue}
            $support=Test-DotsOverrideCode $code
            if($support.Supported) {return [pscustomobject]@{Supported=$true;Member=('.vite/build/'+$name);MemberSha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($content));Chain=$support.Scope}}
        }
        throw 'This installed app does not expose the required resource override/executor copy chain. No resources were changed and no app was started.'
    } finally {$stream.Dispose()}
}
function Get-DotsApp {
    $app=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
    if(-not $app -or $app.PackageFamilyName -ne 'OpenAI.Codex_2p2nqsd0c76g0') { throw 'Official package not found.' }
    $exe=Join-Path $app.InstallLocation 'app\ChatGPT.exe'
    $signature=Get-AuthenticodeSignature -LiteralPath $exe
    if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'OpenAI OpCo') { throw 'Official app signature verification failed.' }
    $resources=Join-Path $app.InstallLocation 'app\resources'
    $support=Get-DotsOverrideSupport $resources
    $bundle=Join-Path $resources 'plugins\openai-bundled'
    $manifest=Get-Content -LiteralPath (Join-Path $bundle '.agents\plugins\marketplace.json') -Raw | ConvertFrom-Json
    if($manifest.name -ne 'openai-bundled') { throw 'Unexpected marketplace identity.' }
    foreach($required in @('.bundle-id','plugins\codex-app-tools\.codex-plugin\plugin.json','plugins\codex-app-tools\.mcp.json','plugins\codex-app-tools\server.mjs','plugins\codex-app-tools\scripts\launch_codex_app_tools_mcp.cmd')) {
        if(-not (Test-Path -LiteralPath (Join-Path $bundle $required) -PathType Leaf)) { throw "Missing required official resource: $required" }
    }
    [pscustomobject]@{Version=[string]$app.Version;Exe=$exe;Bundle=$bundle;Resources=$resources;Compatibility=$support}
}
function New-DotsGeneration($App,[string]$RepairRoot) {
    $pins=New-DotsPins
    try {
        # Never patch a previously prepared or running generation in place.
        New-DotsDirectory $RepairRoot $pins
        $generations=Join-Path $RepairRoot 'generations'; New-DotsDirectory $generations $pins
        $generation=Join-Path $generations ($App.Version+'-'+[guid]::NewGuid().ToString('N'))
        if(Test-Path -LiteralPath $generation) { throw 'Fresh generation path unexpectedly exists.' }
        New-DotsDirectory $generation $pins
        $resources=Join-Path $generation 'resources'
        $bundle=Join-Path $resources 'plugins\openai-bundled'
        New-DotsDirectory $bundle $pins
        $expected=Get-DotsTree $App.Bundle
        foreach($directory in $expected.Directories) { New-DotsDirectory (Join-Path $bundle $directory) $pins }
        foreach($name in $expected.Files.Keys) {
            $source=Join-Path $App.Bundle $name; $target=Join-Path $bundle $name
            Protect-DotsDirectory ([IO.Path]::GetDirectoryName($target)) $pins
            # CREATE_NEW rejects pre-existing files/links; it never overwrites
            # a target that an earlier run or concurrent process supplied.
            $sourceStream=[IO.FileStream]::new($source,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
            try {
                $output=[IO.FileStream]::new($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
                try { $sourceStream.CopyTo($output);$output.Flush($true) } finally { $output.Dispose() }
            } finally { $sourceStream.Dispose() }
        }
        Assert-DotsTreesEqual $expected (Get-DotsTree $bundle -RejectEncrypted)
        # Also forbid extra files/markets elsewhere in the overridden root.
        $resourceTree=Get-DotsTree $resources -RejectEncrypted
        $expectedResourceFiles=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach($name in $expected.Files.Keys) { $expectedResourceFiles.Add(('plugins\openai-bundled\'+$name),$expected.Files[$name]) }
        $expectedResourceDirectories=@('plugins','plugins\openai-bundled')+@($expected.Directories | ForEach-Object {'plugins\openai-bundled\'+$_})
        Assert-DotsTreesEqual @{Files=$expectedResourceFiles;Directories=@($expectedResourceDirectories | Sort-Object)} $resourceTree
        $receipt=[ordered]@{SchemaVersion=2;Status='PREPARED_NOT_LAUNCHED';AppVersion=$App.Version;Generation=$generation;Resources=$resources;Source=$App.Bundle;VerifiedFiles=$expected.Files.Count;VerifiedDirectories=$expected.Directories.Count;DirectoryProtection='deny current SID create-child on new resource directories only';GlobalSecurityPolicyChanged=$false;ExecutorConnection='NOT_RUN';DotsUi='NOT_RUN';LocalTask='NOT_RUN'}
        $json=[Text.Encoding]::UTF8.GetBytes(($receipt | ConvertTo-Json -Depth 5))
        $receiptPath=Join-Path $generation 'prepare.json'
        foreach($directory in @($resources)+@($resourceTree.Directories | ForEach-Object {Join-Path $resources $_})) {
            Set-DotsDirectoryCreationBlocked $directory
            Assert-DotsDirectoryCreationBlocked $directory
        }
        # Publish the prepared marker last. Interrupted copies/protection setup
        # must not leave behind a receipt claiming that preparation succeeded.
        $writer=[IO.FileStream]::new($receiptPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try { $writer.Write($json,0,$json.Length);$writer.Flush($true) } finally {$writer.Dispose()}
        [pscustomobject]$receipt
    } finally { Close-DotsPins $pins }
}
function Assert-DotsGeneration($App,[string]$Generation,[string]$RepairRoot) {
    $generation=[IO.Path]::GetFullPath($Generation)
    $parent=[IO.Path]::GetFullPath((Join-Path $RepairRoot 'generations')).TrimEnd('\')+'\'
    if(-not $generation.StartsWith($parent,[StringComparison]::OrdinalIgnoreCase) -or
       [IO.Path]::GetDirectoryName($generation).TrimEnd('\') -ne $parent.TrimEnd('\')) { throw 'Generation must be an immediate child of this repair root.' }
    $pins=New-DotsPins
    try {
        Protect-DotsDirectory $generation $pins
        $receiptPath=Join-Path $generation 'prepare.json'
        $receiptItem=Get-Item -LiteralPath $receiptPath -Force
        if($receiptItem.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Receipt link rejected.'}
        $receipt=Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
        $resources=Join-Path $generation 'resources'
        if($receipt.SchemaVersion -ne 2 -or $receipt.AppVersion -ne $App.Version -or
           $receipt.Resources -ne $resources -or $receipt.Generation -ne $generation) { throw 'Generation receipt identity mismatch.' }
        $expected=Get-DotsTree $App.Bundle
        $files=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach($name in $expected.Files.Keys) {$files.Add(('plugins\openai-bundled\'+$name),$expected.Files[$name])}
        $directories=@('plugins','plugins\openai-bundled')+@($expected.Directories | ForEach-Object {'plugins\openai-bundled\'+$_})
        # Pin all destination directories before validation and keep them pinned
        # until the caller is done. Files are read-only verified, never repaired.
        $tree=Get-DotsTree $resources -RejectEncrypted
        Protect-DotsDirectory $resources $pins
        foreach($directory in $tree.Directories) {Protect-DotsDirectory (Join-Path $resources $directory) $pins}
        Assert-DotsTreesEqual @{Files=$files;Directories=@($directories | Sort-Object)} (Get-DotsTree $resources -RejectEncrypted)
        foreach($directory in @($resources)+@($tree.Directories | ForEach-Object {Join-Path $resources $_})) {Assert-DotsDirectoryCreationBlocked $directory}
        # Keep each verified source-to-be open without write/delete sharing.
        # This closes the validate-to-launch replacement window for file links
        # and prevents in-place mutation while launch evidence is collected.
        foreach($name in $files.Keys) {
            $handle=[DotsRecovery.DirectoryPin]::OpenFile((Join-Path $resources $name))
            try {$stream=[IO.FileStream]::new($handle,[IO.FileAccess]::Read)} catch {$handle.Dispose();throw}
            $pins.Handles.Add($stream)
            $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))
            if($digest -cne $files[$name]) {throw "Pinned file hash mismatch: $name"}
        }
        [pscustomobject]@{Resources=$resources;Pins=$pins;VerifiedFiles=$files.Count}
    } catch {Close-DotsPins $pins;throw}
}
function Get-DotsExecutorEvidence([string[]]$Lines) {
    $prefix='^\d{4}-\d{2}-\d{2}T\S+\s+(?:info|warning|error)\s+\[tpp-local-executor\]\s+'
    $relevant=@($Lines | Where-Object {$_ -match $prefix})
    [pscustomobject]@{
        FailureSeen=[bool]($relevant | Where-Object {$_ -match ($prefix+'Local Work executor (?:startup failed|process failed|exited|rendezvous unavailable)(?:\s|$)')})
        RendezvousConnectedSeen=[bool]($relevant | Where-Object {$_ -match ($prefix+'Local Work executor connected to rendezvous(?:\s|$)')})
        DotsUi='NOT_RUN';LocalTask='NOT_RUN';SourceOverrideActuallyObserved='NOT_RUN'
    }
}
function Read-DotsLogChunk([string]$Path,[long]$Offset) {
    $stream=[IO.FileStream]::new($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
    try {
        if($stream.Length -lt $Offset) {throw 'Observed log was truncated; connection evidence is incomplete.'}
        $null=$stream.Seek($Offset,[IO.SeekOrigin]::Begin)
        $size=[int][Math]::Min(1048576,$stream.Length-$Offset)
        $buffer=[byte[]]::new($size);$read=0
        while($read -lt $size) {$count=$stream.Read($buffer,$read,$size-$read);if($count -eq 0) {break};$read+=$count}
        $lastNewline=-1
        for($index=$read-1;$index -ge 0;$index--) {if($buffer[$index] -eq 10) {$lastNewline=$index;break}}
        if($lastNewline -lt 0) {
            if($read -eq 1048576) {throw 'Log line exceeds the observation limit; no connection verdict was issued.'}
            return [pscustomobject]@{Offset=$Offset;Lines=@()}
        }
        $text=[Text.Encoding]::UTF8.GetString($buffer,0,$lastNewline+1)
        # Leave the unfinished tail on disk for the next poll; do not consume
        # half an event or split UTF-8 bytes across independently decoded reads.
        [pscustomobject]@{Offset=($Offset+$lastNewline+1);Lines=@(($text.TrimEnd("`n") -split "`n") | ForEach-Object {$_.TrimEnd("`r")})}
    } finally {$stream.Dispose()}
}
Export-ModuleMember -Function *-Dots*
