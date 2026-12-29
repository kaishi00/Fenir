# Lets a Fenir runner contain commands on Windows. Run once. It asks for an
# administrator's approval, and adds an account that contained commands run as
# and a network rule for that account alone:
#   powershell -ExecutionPolicy Bypass -File scripts\setup\windows.ps1
$ErrorActionPreference = 'Stop'

$package = Join-Path $PSScriptRoot '..\..\packages\runner\node_modules\@anthropic-ai\sandbox-runtime\dist\cli.js'
if (-not (Test-Path $package)) { throw 'Run "pnpm install" in the Fenir folder first.' }

# Your own files stay closed (--skip-profile-grant). The ports are one for each
# command that runs at once, 65 at most, and match packages/runner/src/containment.ts.
& node $package windows-install --skip-profile-grant --proxy-port-range 47200-47264
if ($LASTEXITCODE) { throw "The setup failed with code $LASTEXITCODE." }

Write-Output 'This computer can contain commands.'
