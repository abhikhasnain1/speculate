# Writes speculate-clean-install.wsb for Windows Sandbox: the installers folder read-only, a results folder writable,
# and run_in_sandbox.ps1 started at logon. Open the .wsb file to run the test; close the Sandbox window when
# results\progress.txt ends with DONE. Nothing on the host is changed apart from the results folder.
param(
  [Parameter(Mandatory)] [string]$Installers,   # folder with Speculate-Setup-<new>.exe (and Speculate-Setup-1.0.0.exe to test an upgrade)
  [Parameter(Mandatory)] [string]$Results,
  [string]$Config = (Join-Path $PSScriptRoot 'speculate-clean-install.wsb')
)
New-Item -ItemType Directory -Force $Results | Out-Null
$here = (Resolve-Path $PSScriptRoot).Path
$xml = @"
<Configuration>
  <Networking>Disable</Networking>
  <MemoryInMB>8192</MemoryInMB>
  <MappedFolders>
    <MappedFolder><HostFolder>$((Resolve-Path $Installers).Path)</HostFolder><SandboxFolder>C:\speculate-test\in</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$here</HostFolder><SandboxFolder>C:\speculate-test\script</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$((Resolve-Path $Results).Path)</HostFolder><SandboxFolder>C:\speculate-test\results</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\speculate-test\script\run_in_sandbox.ps1</Command>
  </LogonCommand>
</Configuration>
"@
Set-Content -Path $Config -Value $xml -Encoding utf8
"Wrote $Config"
