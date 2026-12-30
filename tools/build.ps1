$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$publish = Join-Path $root 'dist/native'
$zip = Join-Path $root 'dist/CatCursor-Windows-x64.zip'
& "$PSScriptRoot/build.cmd"
if ($LASTEXITCODE -ne 0) { throw 'Native build failed' }
# Regression gate: loops over all skins in coats[], so a newly added animal
# cannot pass CI if its render path skips pointer clearance/top-fence placement.
& "$PSScriptRoot/../tests/native/build_test.cmd"
if ($LASTEXITCODE -ne 0) { throw 'Placement regression test build failed' }
& "$PSScriptRoot/../tests/native/build/placement_test.exe"
if ($LASTEXITCODE -ne 0) { throw 'Placement regression test failed' }
Compress-Archive -LiteralPath "$publish/CatCursor.exe","$root/LICENSE","$root/NOTICE.md","$root/README.md","$root/README.en.md" -DestinationPath $zip -Force
$zipBytes = (Get-Item -LiteralPath $zip).Length
if ($zipBytes -gt 3800000) { throw "Release zip $zipBytes B exceeds 3.8 MB hard cap" }
if ($zipBytes -gt 3500000) { Write-Warning "Release zip $zipBytes B exceeds 3.5 MB target (hard cap 3.8 MB still satisfied)" }
& node "$PSScriptRoot/write-build-manifest.cjs"
if ($LASTEXITCODE -ne 0) { throw 'Build manifest generation failed' }
Get-FileHash -LiteralPath $zip -Algorithm SHA256
