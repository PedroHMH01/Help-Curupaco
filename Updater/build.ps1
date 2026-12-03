$ErrorActionPreference = 'Stop'

$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $compiler)) {
    throw 'O compilador C# do .NET Framework não foi encontrado.'
}

$outputDirectory = Join-Path $PSScriptRoot '..\dist'
$outputDirectory = [System.IO.Path]::GetFullPath($outputDirectory)
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
$output = Join-Path $outputDirectory 'HelpGojoUpdater-NovoIcone.exe'
$iconPath = Join-Path $PSScriptRoot 'HelpGojo.ico'
$source = Join-Path $PSScriptRoot 'Program.cs'

if (-not (Test-Path -LiteralPath $iconPath -PathType Leaf)) {
    throw "O arquivo do ícone não foi encontrado: $iconPath"
}

$references = @(
    'System.dll',
    'System.Core.dll',
    'System.Drawing.dll',
    'System.Net.Http.dll',
    'System.IO.Compression.dll',
    'System.IO.Compression.FileSystem.dll',
    'System.Web.Extensions.dll',
    'System.Windows.Forms.dll'
) -join ','

& $compiler /nologo /target:winexe /platform:anycpu /optimize+ "/out:$output" "/win32icon:$iconPath" "/reference:$references" $source
if ($LASTEXITCODE -ne 0) {
    throw "A compilação do HelpGojoUpdater falhou (código $LASTEXITCODE)."
}

Write-Output "Executável criado: $output"
