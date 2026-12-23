param(
  [ValidateSet('Open', 'NewKey', 'SaveKey', 'Backup', 'Verify', 'Restore', 'Migrate', 'Status', 'Schedule')]
  [string]$Command = 'Open',
  [string]$File,
  [string]$Destination,
  [string]$Profile = (Join-Path $env:LOCALAPPDATA 'OrcaFinancas'),
  [ValidatePattern('^([01][0-9]|2[0-3]):[0-5][0-9]$')]
  [string]$DailyAt = '19:00',
  [switch]$Replace,
  [switch]$PromptKey,
  [switch]$NoBrowser,
  [ValidateRange(0,65535)]
  [int]$Port = 0
)
$ErrorActionPreference = 'Stop'
$Profile = [IO.Path]::GetFullPath($Profile)
if ([Uri]::new($Profile).IsUnc -or [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Profile)).DriveType -eq 'Network') {
  throw 'O perfil SQLite precisa estar em disco local.'
}
$node = Join-Path $PSScriptRoot 'node.exe'
$maintenance = Join-Path $PSScriptRoot 'scripts/desktop/maintenance.mjs'
$keyFile = Join-Path $Profile 'recovery.dpapi'
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $profileId = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Profile.TrimEnd('\').ToUpperInvariant()))).Replace('-', '')
} finally { $sha.Dispose() }

function Read-RecoveryKey {
  $secret = Read-Host 'Chave de recuperacao (64 caracteres hexadecimais)' -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try {
    $encoded = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    if ($encoded -notmatch '^[0-9a-fA-F]{64}$') { throw 'Chave de recuperacao invalida.' }
    return $encoded
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $secret.Dispose()
  }
}

function Invoke-Maintenance([string]$operation, [string]$argument, [switch]$WithKey) {
  $arguments = @($maintenance, $operation, $Profile)
  if ($argument) { $arguments += $argument }
  if ($Replace) { $arguments += '--replace' }
  if ($WithKey) {
    Add-Type -AssemblyName System.Security
    if ($PromptKey -or $operation -in @('verify', 'restore')) {
      $inputKey = Read-RecoveryKey
    } else {
      if (!(Test-Path -LiteralPath $keyFile -PathType Leaf)) { throw 'Use SaveKey ou Backup -PromptKey.' }
      $inputKey = [Text.Encoding]::ASCII.GetString([Security.Cryptography.ProtectedData]::Unprotect(
        [IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser'
      ))
    }
    $inputKey | & $node @arguments
  } else {
    & $node @arguments
  }
  if ($LASTEXITCODE -ne 0) { throw "Operacao $operation falhou." }
}

function Get-ItemPath([string]$value) {
  if (!$value) { throw 'Informe o caminho para esta operacao.' }
  return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($value)
}

function Enter-ProfileMutex([string]$suffix) {
  $lock = [Threading.Mutex]::new($false, "Global\OrcaFinancas-$profileId-$suffix")
  try {
    if (!$lock.WaitOne(0)) { throw 'Outra operacao esta usando este perfil.' }
  } catch [Threading.AbandonedMutexException] {
    return $lock
  } catch {
    $lock.Dispose()
    throw
  }
  return $lock
}

$openLock = $null
$maintenanceLock = $null
try {
  if ($Command -in @('Open', 'Restore', 'Migrate')) { $openLock = Enter-ProfileMutex 'open' }
  if ($Command -in @('Backup', 'Restore', 'Migrate')) { $maintenanceLock = Enter-ProfileMutex 'maintenance' }
  switch ($Command) {
    'Open' {
      Push-Location $PSScriptRoot
      $previousNoBrowser = $env:FINANCE_DESKTOP_NO_BROWSER
      try {
        if ($NoBrowser) { $env:FINANCE_DESKTOP_NO_BROWSER = '1' }
        & $node 'scripts/desktop/launch.mjs' $Profile $Port
        if ($LASTEXITCODE -ne 0) { throw 'Falha no servidor local.' }
      } finally {
        $env:FINANCE_DESKTOP_NO_BROWSER = $previousNoBrowser
        Pop-Location
      }
    }
    'NewKey' { Invoke-Maintenance 'key' }
    'SaveKey' {
      Add-Type -AssemblyName System.Security
      $key = [Text.Encoding]::ASCII.GetBytes((Read-RecoveryKey))
      $protected = [Security.Cryptography.ProtectedData]::Protect($key, $null, 'CurrentUser')
      [Array]::Clear($key, 0, $key.Length)
      [IO.Directory]::CreateDirectory($Profile) | Out-Null
      # Encrypted bytes only. CreateNew preserves a previously configured key.
      $stream = [IO.File]::Open($keyFile, 'CreateNew')
      try {
        $stream.Write($protected, 0, $protected.Length)
        $stream.Flush($true)
      } finally { $stream.Dispose() }
    }
    'Backup' { Invoke-Maintenance 'backup' (Get-ItemPath $Destination) -WithKey }
    'Verify' { Invoke-Maintenance 'verify' (Get-ItemPath $File) -WithKey }
    'Restore' { Invoke-Maintenance 'restore' (Get-ItemPath $File) -WithKey }
    'Migrate' { Invoke-Maintenance 'migrate' (Get-ItemPath $File) }
    'Status' { Invoke-Maintenance 'status' }
    'Schedule' {
      if (!(Test-Path -LiteralPath $keyFile -PathType Leaf)) { throw 'Configure a chave com SaveKey.' }
      $directory = Get-ItemPath $Destination
      if (!(Test-Path -LiteralPath $directory -PathType Container)) { throw 'A pasta de backup deve existir.' }
      $scriptPath = $PSCommandPath.Replace("'", "''")
      $quotedProfile = $Profile.Replace("'", "''")
      $quotedDestination = $directory.Replace("'", "''")
      $taskCommand = "& '$scriptPath' Backup -Profile '$quotedProfile' -Destination '$quotedDestination'"
      $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($taskCommand))
      $action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe') -Argument "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -EncodedCommand $encoded"
      $trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::ParseExact($DailyAt, 'HH:mm', [cultureinfo]::InvariantCulture))
      $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
      $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      Register-ScheduledTask -TaskName ("OrcaFinancasBackup-" + $profileId.Substring(0, 20)) -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
    }
  }
} finally {
  foreach ($lock in @($maintenanceLock, $openLock)) {
    if ($lock) {
      $lock.ReleaseMutex()
      $lock.Dispose()
    }
  }
}
