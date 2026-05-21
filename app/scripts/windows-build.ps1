param(
  [Parameter(Position = 0)]
  [string]$Action = "help",

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ExtraArgs
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$CargoExe = "C:\Users\Administrator\.cargo\bin\cargo.exe"
$CargoBin = Split-Path -Parent $CargoExe
$CargoManifest = Join-Path $ProjectRoot "src-tauri\Cargo.toml"
$WindowsCliPackage = Join-Path $ProjectRoot "node_modules\@tauri-apps\cli-win32-x64-msvc"

function Show-Usage {
  Write-Host "Windows bridge commands:"
  Write-Host "  npm run bridge:windows:install"
  Write-Host "  npm run bridge:windows:cargo:check"
  Write-Host "  npm run bridge:windows:tauri:dev"
  Write-Host "  npm run bridge:windows:tauri:build"
}

function Invoke-Step {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,

    [Parameter()]
    [string[]]$Arguments = @()
  )

  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}

function Ensure-Cargo {
  if (-not (Test-Path $CargoExe)) {
    throw "未找到 Windows Rust 工具链：$CargoExe"
  }

  $env:CARGO = $CargoExe
  if (-not ($env:Path.Split(";") -contains $CargoBin)) {
    $env:Path = "$CargoBin;$env:Path"
  }
}

function Ensure-WindowsNodeModules {
  if (-not (Test-Path $WindowsCliPackage)) {
    Write-Host "Windows 侧 Tauri CLI 缺失，正在执行 Windows npm install ..."
    Invoke-Step -FilePath "npm.cmd" -Arguments @("install")
  }
}

# Hydrate Tauri signing env vars from Windows User-scope registry.
# When the bridge spawns powershell.exe from WSL, the child inherits the WSL
# env block and does NOT auto-read Windows User scope, so we copy them in here.
function Hydrate-TauriSigningEnv {
  $names = @("TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD")
  foreach ($name in $names) {
    $current = [Environment]::GetEnvironmentVariable($name, "Process")
    if ([string]::IsNullOrEmpty($current)) {
      $userValue = [Environment]::GetEnvironmentVariable($name, "User")
      if (-not [string]::IsNullOrEmpty($userValue)) {
        [Environment]::SetEnvironmentVariable($name, $userValue, "Process")
      }
    }
  }
}

function Invoke-BridgeAction {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name
  )

  switch ($Name) {
    "install" {
      Invoke-Step -FilePath "npm.cmd" -Arguments @("install")
    }
    "cargo-check" {
      $CargoArgs = @("check", "--manifest-path", $CargoManifest) + $ExtraArgs
      Invoke-Step -FilePath $CargoExe -Arguments $CargoArgs
    }
    "tauri-dev" {
      Ensure-WindowsNodeModules
      $TauriDevArgs = @("exec", "tauri", "--", "dev") + $ExtraArgs
      Invoke-Step -FilePath "npm.cmd" -Arguments $TauriDevArgs
    }
    "tauri-build" {
      Ensure-WindowsNodeModules
      Hydrate-TauriSigningEnv
      $TauriBuildArgs = @("exec", "tauri", "--", "build") + $ExtraArgs
      Invoke-Step -FilePath "npm.cmd" -Arguments $TauriBuildArgs

      # productName is now "maotouying" (ASCII), so this rename step is a
      # no-op on current branches. Retained to keep historical branches whose
      # productName is still the Chinese "榛果" buildable.
      # See app/scripts/rename-bundles.mjs.
      $RenameScript = Join-Path $ProjectRoot "scripts\rename-bundles.mjs"
      Invoke-Step -FilePath "node.exe" -Arguments @($RenameScript)
    }
    "help" {
      Show-Usage
    }
    default {
      throw "不支持的 bridge action：$Name"
    }
  }
}

Set-Location $ProjectRoot
Ensure-Cargo
Invoke-BridgeAction -Name $Action
