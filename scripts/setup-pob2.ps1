#requires -Version 5.1
<#
.SYNOPSIS
  PoE2 Copilot — Headless PoB2 运行环境诊断/安装指引（非破坏性）。

.DESCRIPTION
  本脚本只做两件事：
    1. 只读诊断：探测 LuaJIT、PathOfBuilding-PoE2 数据目录与桥接脚本是否就绪；
    2. 在显式不带 -CheckOnly 且目标目录不存在时，按官方仓库指引执行 git clone。

  绝不覆盖任何已存在的目录/文件，绝不修改用户 PATH 或注册表。

.PARAMETER CheckOnly
  仅诊断并打印指引，不做任何写操作（CI / 首次排查推荐）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/setup-pob2.ps1 -CheckOnly
  powershell -ExecutionPolicy Bypass -File scripts/setup-pob2.ps1
#>
param(
  [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PobRepoUrl = "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2"
$VendorPob = Join-Path $RepoRoot "vendor/pob2"
$LuajitNames = @("luajit.exe", "luajit")

function Find-Luajit {
  if ($env:POE2_LUAJIT_PATH -and (Test-Path -LiteralPath $env:POE2_LUAJIT_PATH)) {
    return @{ Path = $env:POE2_LUAJIT_PATH; Source = "POE2_LUAJIT_PATH" }
  }
  foreach ($name in $LuajitNames) {
    $candidate = Join-Path $RepoRoot "vendor/luajit/$name"
    if (Test-Path -LiteralPath $candidate) { return @{ Path = $candidate; Source = "vendor/luajit" } }
    $candidate = Join-Path $RepoRoot "vendor/$name"
    if (Test-Path -LiteralPath $candidate) { return @{ Path = $candidate; Source = "vendor" } }
  }
  $onPath = Get-Command luajit -ErrorAction SilentlyContinue
  if ($onPath) { return @{ Path = $onPath.Source; Source = "PATH" } }
  return $null
}

function Find-PobDir {
  if ($env:POE2_POB_DIR -and (Test-Path -LiteralPath $env:POE2_POB_DIR)) {
    return @{ Path = $env:POE2_POB_DIR; Source = "POE2_POB_DIR" }
  }
  if (Test-Path -LiteralPath $VendorPob) {
    return @{ Path = $VendorPob; Source = "vendor/pob2" }
  }
  $common = @(
    (Join-Path $env:USERPROFILE "Documents/Path of Building PoE2"),
    (Join-Path $env:LOCALAPPDATA "Programs/Path of Building PoE2"),
    "C:\\Path of Building PoE2"
  )
  foreach ($candidate in $common) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
      return @{ Path = $candidate; Source = "常见安装位置" }
    }
  }
  return $null
}

$bridgeScript = Join-Path $RepoRoot "packages/pob-bridge/lua/headless_bridge.lua"
$luajit = Find-Luajit
$pobDir = Find-PobDir
$bridgeOk = Test-Path -LiteralPath $bridgeScript
$pobOk = $null -ne $pobDir -and (Test-Path -LiteralPath (Join-Path $pobDir.Path "src/HeadlessWrapper.lua"))
$engineReady = ($null -ne $luajit) -and $pobOk -and $bridgeOk

Write-Host "PoE2 Copilot — Headless PoB2 环境诊断" -ForegroundColor Cyan
Write-Host ""
Write-Host ("[1/3] LuaJIT        : " + $(if ($luajit) { "$($luajit.Path)  (来源: $($luajit.Source))" } else { "未找到" }))
Write-Host ("[2/3] PoB2 数据目录 : " + $(if ($pobOk) { "$($pobDir.Path)  (来源: $($pobDir.Source))" } elseif ($pobDir) { "$($pobDir.Path)  —— 缺少 src/HeadlessWrapper.lua" } else { "未找到" }))
Write-Host ("[3/3] 桥接脚本      : " + $(if ($bridgeOk) { $bridgeScript } else { "缺失：$bridgeScript" }))
Write-Host ""
Write-Host ("引擎就绪: " + $(if ($engineReady) { "是 —— sim_* 将返回 source=pob_engine 的精确结果" } else { "否 —— sim_* 会如实返回 ENGINE_UNAVAILABLE（不会伪造数值）" })) -ForegroundColor $(if ($engineReady) { "Green" } else { "Yellow" })

if (-not $engineReady) {
  Write-Host ""
  Write-Host "修复指引（不会自动修改你的系统）：" -ForegroundColor Cyan
  if ($null -eq $luajit) {
    Write-Host "  · LuaJIT: 下载并解压到 vendor/luajit/luajit.exe，或设置环境变量 POE2_LUAJIT_PATH"
    Write-Host "    下载地址: https://luajit.org/download.html"
  }
  if (-not $pobOk) {
    Write-Host "  · PoB2 数据目录: 克隆官方仓库到 vendor/pob2（或设置 POE2_POB_DIR 指向已有安装）"
    Write-Host "    git clone $PobRepoUrl vendor/pob2"
  }
  if (-not $bridgeOk) {
    Write-Host "  · 桥接脚本缺失，请确认仓库完整（packages/pob-bridge/lua/headless_bridge.lua）"
  }
}

if ($CheckOnly) {
  Write-Host ""
  Write-Host "-CheckOnly 模式：未执行任何写操作。" -ForegroundColor DarkGray
  if ($engineReady) { exit 0 } else { exit 1 }
}

if (-not $pobOk) {
  if (Test-Path -LiteralPath $VendorPob) {
    Write-Host ""
    Write-Host "vendor/pob2 已存在但内容不完整：为避免覆盖你的数据，脚本不会自动修复，请手动检查。" -ForegroundColor Yellow
  } else {
    $git = Get-Command git -ErrorAction SilentlyContinue
    if (-not $git) {
      Write-Host ""
      Write-Host "未找到 git，无法自动克隆；请手动执行：" -ForegroundColor Yellow
      Write-Host "  git clone $PobRepoUrl vendor/pob2"
    } else {
      Write-Host ""
      Write-Host "即将执行（非破坏性，目标目录不存在才会克隆）：" -ForegroundColor Cyan
      Write-Host "  git clone $PobRepoUrl vendor/pob2"
      & git clone $PobRepoUrl $VendorPob
      if ($LASTEXITCODE -ne 0) {
        Write-Host "克隆失败（可能离线/网络受限）。可稍后重试，或手动克隆到 vendor/pob2。" -ForegroundColor Yellow
      }
    }
  }
}

$pobDir = Find-PobDir
$pobOk = $null -ne $pobDir -and (Test-Path -LiteralPath (Join-Path $pobDir.Path "src/HeadlessWrapper.lua"))
$engineReady = ($null -ne $luajit) -and $pobOk -and $bridgeOk

Write-Host ""
if ($engineReady) {
  Write-Host "环境已就绪。验证命令：node packages/cli/dist/index.js system doctor --json" -ForegroundColor Green
  exit 0
}
Write-Host "环境仍未就绪（缺 LuaJIT 或 PoB2 安装）；请按上述指引补齐后重新运行 -CheckOnly 诊断。" -ForegroundColor Yellow
exit 1
