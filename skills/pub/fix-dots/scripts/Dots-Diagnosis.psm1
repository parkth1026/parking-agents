Set-StrictMode -Version Latest
function Get-DotsConnectionEvents([string[]]$Lines,[string]$File='') {
    foreach($line in $Lines) {
        $match=[regex]::Match($line,'^(?<at>\d{4}-\d{2}-\d{2}T\S+)\s+(?:info|warning|error)\s+\[tpp-local-executor\]\s+(?<message>Local Work executor (?:startup failed|process failed|exited|rendezvous unavailable|connected to rendezvous)(?:\s.*|$))')
        if(-not $match.Success) {continue}
        $at=[DateTimeOffset]::Parse($match.Groups['at'].Value,[Globalization.CultureInfo]::InvariantCulture)
        $message=($match.Groups['message'].Value -split ' errorStack=')[0]
        $message=$message -replace '(?i)(Bearer\s+)[^\s",;]+','$1<REDACTED>' -replace '(?i)([?&](?:token|signature|auth)=)[^&"\s]+','$1<REDACTED>'
        if($message.Length -gt 1800) {$message=$message.Substring(0,1800)+' [truncated]'}
        $kind=if($message.StartsWith('Local Work executor connected to rendezvous')) {'CONNECTED'} elseif($message -match '^Local Work executor startup failed.*copyfile') {'STARTUP_COPY_FAILED'} elseif($message.StartsWith('Local Work executor startup failed')) {'STARTUP_FAILED'} elseif($message.StartsWith('Local Work executor rendezvous unavailable')) {'DISCONNECTED'} else {'PROCESS_FAILED_OR_EXITED'}
        [pscustomobject]@{At=$at.ToUniversalTime().ToString('o');Kind=$kind;Message=$message;File=$File}
    }
}
function Get-DotsEventSummary([object[]]$Events,[DateTimeOffset]$Now=[DateTimeOffset]::UtcNow) {
    $ordered=@($Events | Sort-Object { [DateTimeOffset]::Parse($_.At) })
    if(-not $ordered.Count) {return [pscustomobject]@{LatestKnownState='NO_EVIDENCE';Freshness='MISSING';AgeSeconds=$null;LatestEvent=$null;DotsAccess='NOT_RUN'}}
    $last=$ordered[-1];$age=[Math]::Max(0,($Now-[DateTimeOffset]::Parse($last.At)).TotalSeconds)
    [pscustomobject]@{LatestKnownState=$last.Kind;Freshness=if($age -gt 300) {'STALE'} else {'RECENT'};AgeSeconds=[Math]::Round($age);LatestEvent=$last;DotsAccess='NOT_RUN'}
}
Export-ModuleMember -Function Get-DotsConnectionEvents,Get-DotsEventSummary
