#requires -Version 7.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

# Read-only: resolve the actual package volume, not just its C: compatibility link.
$packages = @(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending)
if (-not $packages.Count) { throw 'Official package not found.' }
$app = $packages[0]
if ($app.PackageFamilyName -ne 'OpenAI.Codex_2p2nqsd0c76g0') { throw 'Unexpected package family.' }
$exe = Join-Path $app.InstallLocation 'app\ChatGPT.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $exe
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'OpenAI OpCo') {
    throw 'Official executable signature verification failed.'
}
$directory = Get-Item -LiteralPath $app.InstallLocation -Force
$physicalRoot = $directory.FullName
if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    # .NET ResolveLinkTarget requests rights denied on this WindowsApps link.
    # PowerShell reads its reparse target without changing the ACL.
    $targets = @($directory.Target)
    if ($targets.Count -ne 1 -or -not [IO.Path]::IsPathFullyQualified($targets[0])) {
        throw 'Cannot resolve a single absolute package root target.'
    }
    $physicalRoot = [IO.Path]::GetFullPath($targets[0])
    $physicalDirectory = Get-Item -LiteralPath $physicalRoot -Force
    if ($physicalDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Nested package root link requires separate inspection.'
    }
}
$volumes = @(Get-AppxVolume)
$memberships = @(foreach ($volume in $volumes) {
    if ($volume.IsOffline) { continue }
    $matches = @(Get-AppxPackage -Volume $volume -Name OpenAI.Codex |
        Where-Object { $_.PackageFullName -eq $app.PackageFullName })
    if ($matches.Count) {
        [pscustomobject]@{Name=$volume.Name; PackageStorePath=$volume.PackageStorePath; IsSystemVolume=$volume.IsSystemVolume}
    }
})
$systemVolumes = @($volumes | Where-Object { $_.IsSystemVolume -and -not $_.IsOffline })
if ($systemVolumes.Count -ne 1) { throw 'Expected one online system package volume.' }
$relative = 'app\resources\plugins\openai-bundled\plugins\codex-app-tools\.codex-plugin\plugin.json'
$source = Join-Path $app.InstallLocation $relative
$physicalSource = Join-Path $physicalRoot $relative
$sourceHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
$physicalHash = (Get-FileHash -LiteralPath $physicalSource -Algorithm SHA256).Hash
if ($sourceHash -ne $physicalHash) { throw 'Logical and resolved source hashes differ.' }
$sourceInfo = Get-Item -LiteralPath $source -Force
$isNonSystem = $memberships.Count -eq 1 -and -not $memberships[0].IsSystemVolume
[pscustomobject]@{
    CheckedAt=[DateTimeOffset]::Now.ToString('o')
    AppVersion=[string]$app.Version
    PackageFullName=$app.PackageFullName
    Signature='Valid OpenAI'
    LogicalInstallRoot=$app.InstallLocation
    PackageRootLinkType=$directory.LinkType
    PhysicalInstallRoot=$physicalRoot
    RegisteredVolumes=$memberships
    SystemPackageVolume=[pscustomobject]@{Name=$systemVolumes[0].Name; PackageStorePath=$systemVolumes[0].PackageStorePath}
    SourceAttributes=[string]$sourceInfo.Attributes
    SourceEncrypted=[bool]($sourceInfo.Attributes -band [IO.FileAttributes]::Encrypted)
    LogicalPhysicalHashEqual=$true
    Candidate=if ($memberships.Count -ne 1) {'UNKNOWN_AMBIGUOUS_VOLUME_MEMBERSHIP'} elseif ($isNonSystem) {'WINDOWS_MANAGED_MOVE_TO_SYSTEM_VOLUME_NOT_APPLIED'} else {'NO_NON_SYSTEM_VOLUME_MOVE_IDENTIFIED'}
    ApplicationStarted=$false
    ApplicationStopped=$false
    DeploymentChanged=$false
} | ConvertTo-Json -Depth 5
