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
$output = Join-Path $outputDirectory 'HelpGojoUpdater.exe'
$iconPath = Join-Path $outputDirectory 'HelpGojo.ico'
$source = Join-Path $PSScriptRoot 'Program.cs'

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HelpGojoIconNative {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DestroyIcon(IntPtr handle);
}
'@

$bitmap = [System.Drawing.Bitmap]::new(32, 32)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$background = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(31, 41, 71))
$foreground = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
$font = [System.Drawing.Font]::new('Segoe UI', 12, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$format = [System.Drawing.StringFormat]::new()
$iconHandle = [IntPtr]::Zero
try {
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $graphics.FillEllipse($background, 1, 1, 30, 30)
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
    $graphics.DrawString(
        'HG',
        $font,
        $foreground,
        [System.Drawing.RectangleF]::new(1, 1, 30, 30),
        $format
    )
    $iconHandle = $bitmap.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($iconHandle)
    $iconFile = [System.IO.File]::Create($iconPath)
    try {
        $icon.Save($iconFile)
    }
    finally {
        $iconFile.Dispose()
    }
}
finally {
    if ($iconHandle -ne [IntPtr]::Zero) {
        [HelpGojoIconNative]::DestroyIcon($iconHandle) | Out-Null
    }
    $format.Dispose()
    $font.Dispose()
    $foreground.Dispose()
    $background.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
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
