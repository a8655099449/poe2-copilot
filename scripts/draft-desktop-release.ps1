#requires -Version 7.4
param([switch]$UnsignedPreview, [switch]$RequireSignature)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($UnsignedPreview -and $RequireSignature) { throw '未签名预览和签名选项不能同时启用。' }

function Get-ReleaseToken {
  param([string]$TargetRepository)

  if ($env:GITHUB_ACTIONS -eq 'true' -and $env:GITHUB_TOKEN -and
      $TargetRepository -ieq $env:GITHUB_REPOSITORY) {
    $token = ConvertTo-SecureString $env:GITHUB_TOKEN -AsPlainText -Force
    Remove-Item Env:GITHUB_TOKEN
    return @{ Token = $token; IsActionsToken = $true }
  }
  if ($env:RELEASES_TOKEN) {
    $token = ConvertTo-SecureString $env:RELEASES_TOKEN -AsPlainText -Force
    Remove-Item Env:RELEASES_TOKEN
    return @{ Token = $token; IsActionsToken = $false }
  }
  if ($env:GITHUB_TOKEN) {
    $token = ConvertTo-SecureString $env:GITHUB_TOKEN -AsPlainText -Force
    Remove-Item Env:GITHUB_TOKEN
    return @{ Token = $token; IsActionsToken = ($env:GITHUB_ACTIONS -eq 'true') }
  }
  if ($env:GITHUB_ACTIONS -eq 'true') {
    throw '请为当前工作流授予 contents: write 权限（GITHUB_TOKEN）或配置允许写入发行仓库的 RELEASES_TOKEN。'
  }

  $origin = git remote get-url origin
  $account = ([uri]$origin).UserInfo
  $query = "protocol=https`nhost=github.com`n"
  if ($account -match '^[A-Za-z0-9-]+$') {
    $query += "username=$account`n"
  }
  $env:GIT_TERMINAL_PROMPT = '0'
  $env:GCM_INTERACTIVE = 'never'
  $credentials = @("$query`n" | git credential fill 2>$null)
  $password = $credentials | Where-Object { $_.StartsWith('password=') } | Select-Object -First 1
  if (!$password) { throw '本机 Git Credential Manager 没有可用的 GitHub 凭证。' }
  return @{
    Token = ConvertTo-SecureString $password.Substring('password='.Length) -AsPlainText -Force
    IsActionsToken = $false
  }
}

function Invoke-GitHub {
  param(
    [string]$Uri,
    [string]$Method = 'Get',
    [hashtable]$Data,
    [string]$File
  )
  $options = @{
    Uri = $Uri
    Method = $Method
    Authentication = 'Bearer'
    Token = $releaseToken
    Headers = @{
      Accept = 'application/vnd.github+json'
      'X-GitHub-Api-Version' = '2022-11-28'
      'User-Agent' = 'PoE2-Copilot-release'
    }
    TimeoutSec = 600
  }
  if ($File) {
    $options.InFile = $File
    $options.ContentType = 'application/octet-stream'
  } elseif ($Data) {
    $options.Body = $Data | ConvertTo-Json -Compress
    $options.ContentType = 'application/json; charset=utf-8'
  }
  for ($attempt = 1; ; $attempt++) {
    try {
      $response = Invoke-RestMethod @options
      return $response
    }
    catch {
      $status = [int]$_.Exception.Response.StatusCode
      if ($Method -ne 'Get' -or $attempt -ge 3 -or ($status -and $status -notin 408,500,502,503,504)) { throw }
      Start-Sleep -Seconds $attempt
    }
  }
}

function Assert-Asset {
  param($Asset, [System.IO.FileInfo]$File, [string]$Digest)

  if ($Asset.state -ne 'uploaded' -or $Asset.size -ne $File.Length -or
      $Asset.digest -cne "sha256:$Digest") {
    throw "GitHub 附件校验失败，保留草稿。请检查 $($File.Name)。"
  }
}

Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
$manifest = Get-Content -LiteralPath 'apps/desktop/package.json' -Raw | ConvertFrom-Json
$version = $manifest.version
$repository = $manifest.poe2ReleaseRepository
$tag = "v$version"
if ($version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$' -or
    ($env:GITHUB_REF -like 'refs/tags/*' -and $env:GITHUB_REF -cne "refs/tags/$tag")) {
  throw "桌面版本必须为 x.y.z，Git 标签必须与桌面版本一致。"
}
if ($repository -notmatch '^[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+$') {
  throw '请在桌面包清单指定合法的公开发行仓库（owner/repo）。'
}
$notesPath = "docs/releases/$version.md"
if (!(Test-Path -LiteralPath $notesPath -PathType Leaf) -or
    [string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $notesPath -Raw))) {
  throw "缺少版本更新说明 $notesPath。"
}
$source = git rev-parse HEAD
$sourceDescription = '`{0}`' -f $source
if (git status --porcelain) { $sourceDescription += '，构建包含未提交改动' }

$tokenInfo = Get-ReleaseToken -TargetRepository $repository
$releaseToken = $tokenInfo.Token
$api = "https://api.github.com/repos/$repository"
$repo = Invoke-GitHub $api
if ($repo.full_name -ine $repository -or $repo.private -ne $false) {
  throw '发行仓库必须公开可读。'
}
if (!$tokenInfo.IsActionsToken -and $null -ne $repo.permissions -and $repo.permissions.push -ne $true) {
  throw '当前 GitHub 凭证缺少发行仓库写入权限。'
}
$draft = $null
for ($page = 1; ; $page++) {
  $releases = @(Invoke-GitHub "$api/releases?per_page=100&page=$page")
  $matching = @($releases | Where-Object tag_name -CEQ $tag)
  if ($matching.Count -gt 0) {
    if ($matching.Count -ne 1 -or ($draft -and $draft.id -ne $matching[0].id)) {
      throw "发现多个 $tag 发行记录。"
    }
    $draft = $matching[0]
  }
  if ($releases.Count -lt 100) { break }
}
if ($draft -and !$draft.draft) { throw "$tag 已发布。$($draft.html_url)" }
if ($draft -and $draft.prerelease -ne $UnsignedPreview.IsPresent) {
  throw "$tag 已有不同类型的草稿。$($draft.html_url)"
}

if (!$draft) {
  $packOptions = if ($RequireSignature) { @('--require-signature') } else { @() }
  pnpm pack:desktop @packOptions
  pnpm typecheck
  pnpm lint
  pnpm test --maxWorkers 1
}

$folder = if ($RequireSignature) { 'signed-installers' } else { 'installers' }
$filename = "PoE2-Copilot-Setup-$version-x64.exe"
$installer = Get-Item -LiteralPath "apps/desktop/release/$folder/$filename"
$bundle = Get-Item -LiteralPath "apps/desktop/release/$folder/PoE2-Copilot-Update-$version-x64.zip"
$bundleDigest = (Get-FileHash -LiteralPath $bundle.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$title = "PoE2 Copilot $tag"
$notes = ((Get-Content -LiteralPath $notesPath -Raw) -split '(?m)^### 安装包校验[^\n]*', 2)[0].TrimEnd()
if ($RequireSignature) {
  $digest = & (Join-Path $PSScriptRoot 'verify-windows-signature.ps1') `
    -Path $installer.FullName -ExpectedPublisher $env:POE2_SIGNING_PUBLISHER
} else {
  if ((Get-AuthenticodeSignature -LiteralPath $installer.FullName).Status -ne 'NotSigned') {
    throw '安装包的签名状态不符合未签名发版要求。'
  }
  $notice = '> **未签名安装包。** 安装时可能出现 Windows SmartScreen 提示。'
  if ($UnsignedPreview) {
    $title += '（未签名预览版）'
    $notice += ' 此预览版不进入正式更新源。'
  }
  $notes = "$notice`n`n$notes"
  $digest = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
}

$checksumPath = "$($installer.FullName).sha256"
$releaseNotesPath = Join-Path $installer.DirectoryName "PoE2-Copilot-$tag-release-notes.md"
$verificationNotes = @'
### 安装包校验

- 文件 `{0}`（{1} 字节）
- SHA-256 `{2}`
- 源码提交 {3}
- 后台更新包 `{4}`（{5} 字节），SHA-256 `{6}`
'@
$notes += "`n`n" + ($verificationNotes -f $filename, $installer.Length, $digest, $sourceDescription, $bundle.Name, $bundle.Length, $bundleDigest) + "`n"
[IO.File]::WriteAllText($checksumPath, "$digest  $filename`n")
[IO.File]::WriteAllText($releaseNotesPath, $notes)

if (!$draft) {
  $draft = Invoke-GitHub "$api/releases" -Method Post -Data @{
    tag_name = $tag
    target_commitish = $repo.default_branch
    name = $title
    body = $notes
    draft = $true
    prerelease = $UnsignedPreview.IsPresent
    make_latest = 'false'
  }
} elseif ($draft.body.Trim() -cne $notes.Trim() -or $draft.name -cne $title) {
  throw "本地更新说明或打包产物与已有草稿不一致，保留当前附件。$($draft.html_url)"
} else {
  Write-Host "复用已通过质量检查的打包产物，补齐 $tag 草稿附件。"
}
if (!$draft.draft) { throw 'GitHub 未返回预期的草稿状态。' }
$upload = ($draft.upload_url -split '\{', 2)[0]
if ($upload -cne "https://uploads.github.com/repos/$repository/releases/$($draft.id)/assets") {
  throw 'GitHub 草稿返回了非预期的上传地址。'
}
$remoteAssets = @(Invoke-GitHub "$api/releases/$($draft.id)/assets")
foreach ($path in @($installer.FullName, $checksumPath, $releaseNotesPath, $bundle.FullName)) {
  $localFile = Get-Item -LiteralPath $path
  $localDigest = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($path -eq $installer.FullName -and $localDigest -cne $digest) {
    throw '安装包在校验后发生变化。'
  }
  if ($path -eq $bundle.FullName -and $localDigest -cne $bundleDigest) {
    throw '后台更新包在校验后发生变化。'
  }
  for ($attempt = 1; ; $attempt++) {
    $asset = $remoteAssets | Where-Object name -CEQ $localFile.Name | Select-Object -First 1
    if ($asset.state -ceq 'starter' -and !$asset.digest) {
      $currentDraft = Invoke-GitHub "$api/releases/$($draft.id)"
      if (!$currentDraft.draft) { throw "$tag 已发布。$($currentDraft.html_url)" }
      $incomplete = Invoke-GitHub "$api/releases/assets/$($asset.id)"
      if ($incomplete.state -ceq 'starter' -and !$incomplete.digest) {
        [void](Invoke-GitHub "$api/releases/assets/$($incomplete.id)" -Method Delete)
        $asset = $null
      } else { $asset = $incomplete }
    }
    if (!$asset) {
      Write-Host "上传 $($localFile.Name)"
      $name = [uri]::EscapeDataString($localFile.Name)
      try { $asset = Invoke-GitHub "${upload}?name=$name" -Method Post -File $localFile.FullName }
      catch {
        $status = [int]$_.Exception.Response.StatusCode
        if ($attempt -ge 3 -or ($status -and $status -notin 408,500,502,503,504)) { throw }
        Write-Warning "上传中断，检查 GitHub 上的 $($localFile.Name) 后重试。"
        Start-Sleep -Seconds $attempt
        $remoteAssets = @(Invoke-GitHub "$api/releases/$($draft.id)/assets")
        continue
      }
    }
    Assert-Asset $asset $localFile $localDigest
    break
  }
}

Write-Host "草稿地址 $($draft.html_url)"
Write-Host "SHA-256 $digest"
if (!$UnsignedPreview) {
  Write-Host '提示：在 GitHub 审核并点击 Publish release 时，请勾选 "Set as the latest release"，客户端检查更新才能识别到此正式版。'
}
if ($env:GITHUB_STEP_SUMMARY) {
  $latestHint = if ($UnsignedPreview) {
    '预览版发布时保持 `Set as a pre-release` 勾选，不要设为 Latest。'
  } else {
    '**发布正式版前请确认勾选 `Set as the latest release`**，否则客户端 `/releases/latest` 检查更新不会切换到新版本。'
  }
  @"
## PoE2 Copilot $tag 发版草稿

[打开 GitHub 草稿审核]($($draft.html_url))

- SHA-256: ``$digest``
- 发布提醒: $latestHint
"@ >> $env:GITHUB_STEP_SUMMARY
}
