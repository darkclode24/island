$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $repoRoot 'native\IslandHelper.cs'
$outputPath = Join-Path $repoRoot 'src\island-helper.exe'

if (-not (Test-Path $sourcePath)) {
    throw "Source file not found: $sourcePath"
}

$frameworkCandidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319')
)

$frameworkDir = $frameworkCandidates | Where-Object { Test-Path (Join-Path $_ 'csc.exe') } | Select-Object -First 1
if (-not $frameworkDir) {
    throw 'Could not locate .NET Framework 4.x csc.exe compiler.'
}

$csc = Join-Path $frameworkDir 'csc.exe'
$winMetadataDir = Join-Path $env:WINDIR 'System32\WinMetadata'

if (-not (Test-Path $winMetadataDir)) {
    throw "WinMetadata directory not found: $winMetadataDir"
}

$requiredRefs = @(
    (Join-Path $frameworkDir 'System.Runtime.WindowsRuntime.dll'),
    (Join-Path $frameworkDir 'System.Runtime.InteropServices.WindowsRuntime.dll'),
    (Join-Path $frameworkDir 'System.Drawing.dll'),
    (Join-Path $winMetadataDir 'Windows.Foundation.winmd'),
    (Join-Path $winMetadataDir 'Windows.Media.winmd'),
    (Join-Path $winMetadataDir 'Windows.Storage.winmd')
)

foreach ($ref in $requiredRefs) {
    if (-not (Test-Path $ref)) {
        throw "Required reference not found: $ref"
    }
}

$optionalRefs = @(
    (Join-Path $frameworkDir 'Facades\System.Runtime.dll'),
    (Join-Path $frameworkDir 'Facades\System.Threading.Tasks.dll'),
    (Join-Path $frameworkDir 'System.Runtime.dll')
)

$refs = @($requiredRefs)
foreach ($opt in $optionalRefs) {
    if (Test-Path $opt) {
        $refs += $opt
    }
}

$outputDir = Split-Path -Parent $outputPath
if (-not (Test-Path $outputDir)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$cscArgs = @(
    '/nologo',
    '/target:exe',
    '/optimize+',
    '/platform:anycpu',
    '/warn:4',
    "/out:$outputPath"
)
foreach ($ref in $refs) {
    $cscArgs += "/r:$ref"
}
$cscArgs += $sourcePath

Write-Host "Compiling IslandHelper.cs with $csc ..."
& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$info = Get-Item $outputPath
Write-Host ("Built {0} ({1:N0} bytes)" -f $info.FullName, $info.Length)
