param(
    [ValidateSet('Preview','Stable')][string]$Channel='Preview',
    [string]$Version='0.15.0-beta.2',
    [string]$OutputDirectory='artifacts/installer',
    [string]$Notes='docs/RELEASE-NOTES-0.15.0-beta.2.md',
    [string]$PayloadDirectory='artifacts/shared-app',
    [string]$ApprovedPayloadSha256
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

function Get-PayloadHash([string]$Path) {
    $full=[IO.Path]::GetFullPath($Path)
    $lines=Get-ChildItem -LiteralPath $full -Recurse -File | Sort-Object FullName | ForEach-Object {
        '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(),
        [IO.Path]::GetRelativePath($full,$_.FullName).Replace([char]92,[char]47)
    }
    $nl=[string][char]10
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($lines -join $nl) + $nl))).ToLowerInvariant()
}

Push-Location $root
try {
    $preview=$Channel -eq 'Preview'
    if($preview -and $Version -notmatch '^\d+\.\d+\.\d+-beta\.[1-9]\d*$'){throw 'Preview version must have a -beta.N suffix'}
    if(!$preview -and ($Version -notmatch '^\d+\.\d+\.\d+$' -or $ApprovedPayloadSha256 -notmatch '^[a-f0-9]{64}$')){
        throw 'Stable packaging requires the reviewed candidate payload hash'
    }
    if((dotnet --version).Trim() -ne '10.0.403'){throw 'SDK 10.0.403 required'}
    if(!(Test-Path -LiteralPath (Join-Path $PayloadDirectory 'VoiceBridge.dll'))){
        if(!$preview){throw 'Provide the already tested Windows payload'}
        dotnet restore VoiceBridge.sln --locked-mode
        dotnet publish src/VoiceBridge.App/VoiceBridge.App.csproj -c Release -r win-x64 --self-contained true --no-restore -o $PayloadDirectory
    }
    $runtime=Get-Content (Join-Path $PayloadDirectory 'VoiceBridge.runtimeconfig.json') -Raw|ConvertFrom-Json
    if(!$runtime.runtimeOptions.includedFrameworks -or @($runtime.runtimeOptions.includedFrameworks|Where-Object {$_.version -ne '10.0.14'}).Count){throw 'Runtime must be 10.0.14'}
    if(Test-Path -LiteralPath (Join-Path $PayloadDirectory 'voicebridge-preview.channel')){throw 'The shared payload must be channel-neutral'}
    $actualVersion=[Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path (Join-Path $PayloadDirectory 'VoiceBridge.dll')).Path).FileVersion
    $expectedVersion=($Version -replace '-beta\.\d+$','')+'.0'
    if($actualVersion -ne $expectedVersion){throw 'Compiled version and package version differ'}
    $payloadHash=Get-PayloadHash $PayloadDirectory
    if(!$preview -and $payloadHash -ne $ApprovedPayloadSha256){throw 'The approved application payload hash differs'}

    $packageId=if($preview){'VoiceBridge.Desktop.Preview'}else{'VoiceBridge.Desktop'}
    $updateChannel=if($preview){'win-x64-preview'}else{'win-x64'}
    $title=if($preview){'VoiceBridge 测试版'}else{'VoiceBridge'}
    $work=Join-Path (Join-Path $root 'artifacts') ('package-'+[Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($work)|Out-Null
    Copy-Item -Path (Join-Path $PayloadDirectory '*') -Destination $work -Recurse
    if($preview){[IO.File]::WriteAllText((Join-Path $work 'voicebridge-preview.channel'),$Version,[Text.Encoding]::ASCII)}
    if(!(Test-Path -LiteralPath 'artifacts/tools/vpk.exe')){dotnet tool install vpk --version 1.2.161 --tool-path artifacts/tools}
    & artifacts/tools/vpk.exe pack --packId $packageId --packVersion $Version --packDir $work --mainExe VoiceBridge.exe --channel $updateChannel --runtime win-x64 --packTitle $title --icon src/VoiceBridge.App/Assets/voicebridge.ico --shortcuts Desktop,StartMenuRoot --delta BestSize --releaseNotes $Notes --outputDir $OutputDirectory
    @{version=$Version;channel=$Channel;payloadSha256=$payloadHash;packageId=$packageId;sourceCommit=$(if ($env:GITHUB_SHA) {$env:GITHUB_SHA} else {'workspace'})} |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'build-manifest.json') -Encoding utf8NoBOM
} finally {Pop-Location}
