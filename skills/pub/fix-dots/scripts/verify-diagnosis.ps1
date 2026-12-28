#requires -Version 7.0
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'Dots-Diagnosis.psm1') -Force
$at=[DateTimeOffset]'2026-11-22T02:00:00Z'
$failure='2026-11-22T01:59:00Z warning [tpp-local-executor] Local Work executor startup failed errorCode=UNKNOWN errorMessage="copyfile source -> target" errorStack=private-stack'
$events=@(Get-DotsConnectionEvents @($failure))
$summary=Get-DotsEventSummary $events $at
if($summary.LatestKnownState -ne 'STARTUP_COPY_FAILED' -or $summary.Freshness -ne 'RECENT' -or $summary.LatestEvent.Message -match 'private-stack') {throw 'Copy-failure classification or stack filtering failed'}
if((Get-DotsEventSummary $events $at.AddHours(1)).Freshness -ne 'STALE') {throw 'Old failure misrepresented as live evidence'}
$ready='2026-11-22T01:59:30Z info [tpp-local-executor] Local Work executor connected to rendezvous attempt=2'
$events=@(Get-DotsConnectionEvents @($failure,$ready))
$summary=Get-DotsEventSummary $events $at
if($summary.LatestKnownState -ne 'CONNECTED' -or $summary.DotsAccess -ne 'NOT_RUN') {throw 'Connection incorrectly implies Dots grant'}
$down='2026-11-22T01:59:45Z warning [tpp-local-executor] Local Work executor rendezvous unavailable reason=read_error'
if((Get-DotsEventSummary @(Get-DotsConnectionEvents @($ready,$down)) $at).LatestKnownState -ne 'DISCONNECTED') {throw 'New disconnect ignored'}
$fake='2026-11-22T01:59:59Z info [host-app-server-manager] text="[tpp-local-executor] Local Work executor connected to rendezvous"'
if(@(Get-DotsConnectionEvents @($fake)).Count) {throw 'Conversation content treated as connection evidence'}
if((Get-DotsEventSummary @() $at).LatestKnownState -ne 'NO_EVIDENCE') {throw 'Missing evidence treated as healthy'}
[pscustomobject]@{CopyFailure='PASS';Freshness='PASS';ConnectionNotGrant='PASS';Disconnect='PASS';ComponentFilter='PASS';NoEvidence='PASS'} | ConvertTo-Json
