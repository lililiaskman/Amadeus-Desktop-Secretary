$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$client = Join-Path $root 'electron'
$exe = Join-Path $client 'node_modules\electron\dist\electron.exe'
foreach ($file in @($exe, "$client\dist\main\index.js", "$client\dist\renderer\index.html", "$root\.venv\Scripts\python.exe")) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Missing $file. Complete Windows setup and run npm run build in electron first."
    }
}

# Keep the script readable by Windows PowerShell 5.1 even in an ANSI code page.
$title = 'Amadeus ' + [string]::new([char[]](0x684C, 0x9762, 0x79D8, 0x4E66))
$link = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) "$title.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $exe
$shortcut.Arguments = '"' + $client + '" --desktop-secretary --wallpaper'
$shortcut.WorkingDirectory = $client
$shortcut.Description = $title
$shortcut.IconLocation = "$root\assets\icons\app\app_icon.ico,0"
$shortcut.WindowStyle = 1
$shortcut.Save()
Write-Output $link
