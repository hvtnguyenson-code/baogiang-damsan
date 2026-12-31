[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-f]{40}$')][string]$ReleaseSha,
  [Parameter(Mandatory = $true)][ValidateScript({ [IO.Path]::IsPathRooted($_) })][string]$Root,
  [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$SourceArchive,
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$ExpectedSha256,
  [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$NpmExe,
  [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$NpxExe,
  [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$NodeExe,
  [Parameter(Mandatory = $true)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$EnvFile,
  [Parameter(Mandatory = $true)][ValidateScript({ [IO.Path]::IsPathRooted($_) })][string]$StartupWrapper,
  [Parameter(Mandatory = $true)][ValidateScript({ [IO.Path]::IsPathRooted($_) })][string]$ExpectedEntryPoint,
  [Parameter(Mandatory = $true)][ValidatePattern('^https://baogiang\.dtnt-damsan\.edu\.vn$')][string]$ExpectedBaseUrl,
  [Parameter(Mandatory = $true)][ValidateSet('scheduled-task','service')][string]$ServiceKind,
  [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$ServiceName
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'deployment-common.ps1')
$identity = Read-DeploymentIdentity -Root $Root -ServiceKind $ServiceKind -ServiceName $ServiceName -EnvFile $EnvFile -StartupWrapper $StartupWrapper -ExpectedEntryPoint $ExpectedEntryPoint -NodeExe $NodeExe
$canonicalRoot = $identity.canonicalRoot
Assert-ExecutableContract @{ NpmExe = $NpmExe; NpxExe = $NpxExe; NodeExe = $NodeExe }
$actual = (Get-FileHash -LiteralPath $SourceArchive -Algorithm SHA256).Hash
if ($actual -ne $ExpectedSha256.ToUpperInvariant()) { throw 'Release archive checksum mismatch.' }
$release = Assert-ExactChildPath $canonicalRoot "releases\$ReleaseSha"
$staging = Assert-ExactChildPath $canonicalRoot "staging\$ReleaseSha"
Assert-ExistingDirectory (Join-Path $canonicalRoot 'releases') | Out-Null
Assert-ExistingDirectory (Join-Path $canonicalRoot 'staging') | Out-Null
if (Test-Path -LiteralPath $release) { throw "Release already exists: $ReleaseSha" }
if (Test-Path -LiteralPath $staging) { throw 'Staging directory already exists; operator must inspect it before retry.' }
$pushed = $false
try {
  New-Item -ItemType Directory -Path $staging | Out-Null
  Expand-Archive -LiteralPath $SourceArchive -DestinationPath $staging -Force
  if (-not (Test-Path (Join-Path $staging 'package-lock.json'))) { throw 'package-lock.json is missing from release package.' }
  Push-Location $staging; $pushed = $true
  Invoke-NativeChecked $NpmExe @('ci') 'npm ci'
  $bcryptSmoke = "const bcrypt = require('bcryptjs'); if (!bcrypt || typeof bcrypt.hash !== 'function') process.exit(1);"
  Invoke-NativeChecked $NodeExe @('-e',$bcryptSmoke) 'bcryptjs runtime smoke check'
  Invoke-NativeChecked $NpxExe @('prisma','generate','--schema',(Join-Path $staging 'prisma\schema.prisma')) 'prisma generate'
  Invoke-NativeChecked $NpmExe @('run','build') 'npm run build'
  if (-not (Test-Path (Join-Path $staging 'apps\api\dist\index.js'))) { throw 'API startup entry point is missing after build.' }
  $legacyEntry = Join-Path $staging 'apps\api\dist\apps\api\src\main.js'
  if (-not (Test-Path -LiteralPath $legacyEntry -PathType Leaf)) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $legacyEntry) -Force | Out-Null
    [IO.File]::WriteAllText($legacyEntry, "require('../../../index.js');`n", [Text.UTF8Encoding]::new($false))
  }
  if (-not (Test-Path (Join-Path $staging 'apps\web\dist') -PathType Container)) { throw 'Frontend static root is missing after build.' }
} finally { if ($pushed) { Pop-Location } }
Move-Item -LiteralPath $staging -Destination $release
# Windows moves preserve the staging ACL instead of inheriting the releases ACL.
# The privileged deploy worker can read the moved files, but the dedicated
# bg_api task account cannot start Node until Read & Execute is propagated.
if ($identity.marker.service.kind -cne 'scheduled-task' -or
    $identity.marker.service.account -cne 'bg_api') {
  throw 'RELEASE_RUNTIME_ACL_ACCOUNT_MISMATCH'
}
$runtimeAccount = "$env:COMPUTERNAME\bg_api"
$runtimeAcl = Get-Acl -LiteralPath $release -ErrorAction Stop
if ($runtimeAcl.AreAccessRulesProtected) {
  throw 'RELEASE_RUNTIME_ACL_INHERITANCE_BLOCKED'
}
$inheritFlags = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
                [Security.AccessControl.InheritanceFlags]::ObjectInherit
$rxRule = New-Object Security.AccessControl.FileSystemAccessRule(
  $runtimeAccount, 'ReadAndExecute', $inheritFlags,
  [Security.AccessControl.PropagationFlags]::None, 'Allow'
)
$runtimeAcl.AddAccessRule($rxRule)
Set-Acl -LiteralPath $release -AclObject $runtimeAcl -ErrorAction Stop
# Verify inheritance on both executable application code and an internal package.
foreach ($required in @(
  'apps\api\dist\index.js',
  'apps\web\dist\index.html'
)) {
  $runtimeFileAcl = Get-Acl -LiteralPath (Join-Path $release $required) -ErrorAction Stop
  $rx = @($runtimeFileAcl.Access | Where-Object {
    $_.IdentityReference -eq $runtimeAccount -and
    $_.AccessControlType -eq 'Allow' -and
    ($_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadAndExecute) -eq
      [Security.AccessControl.FileSystemRights]::ReadAndExecute
  })
  if ($rx.Count -lt 1) { throw "RELEASE_RUNTIME_ACL_NOT_PROPAGATED: $required" }
}
# npm workspaces creates absolute Windows junctions pointing at the staging tree.
# After the atomic move, rebind only reviewed in-release workspace targets.
$workspaces = [ordered]@{
  api = 'apps\api'
  web = 'apps\web'
}
foreach ($workspace in $workspaces.Keys) {
  $link = Join-Path $release "node_modules\@baogiang\$workspace"
  $item = Get-Item -LiteralPath $link -Force -ErrorAction Stop
  $expectedStagingTarget = Join-Path $staging $workspaces[$workspace]
  $newTarget = Join-Path $release $workspaces[$workspace]
  if ($item.LinkType -cne 'Junction' -or [string]$item.Target -cne $expectedStagingTarget) {
    throw "Workspace junction mismatch after release move: $workspace"
  }
  if (-not (Test-Path -LiteralPath $newTarget -PathType Container)) {
    throw "Workspace release target missing: $workspace"
  }
  [IO.Directory]::Delete($link, $false)
  New-Item -ItemType Junction -Path $link -Target $newTarget -ErrorAction Stop | Out-Null
  $rebound = Get-Item -LiteralPath $link -Force -ErrorAction Stop
  if ($rebound.LinkType -cne 'Junction' -or [string]$rebound.Target -cne $newTarget) {
    throw "Workspace junction relink verification failed: $workspace"
  }
}
Push-Location $release
try {
  $workspaceSmoke = "for(const name of ['@baogiang/api/package.json','@baogiang/web/package.json']) require.resolve(name);"
  Invoke-NativeChecked $NodeExe @('-e', $workspaceSmoke) 'release workspace module resolution'
} finally {
  Pop-Location
}
