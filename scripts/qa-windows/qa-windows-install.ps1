param([switch]$MsiOnly)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REPOSITORY -ne 'fuysaal/fuyplex') { throw 'Disposable GitHub Windows runner only' }
$root=(Resolve-Path .).Path
$dist=Join-Path $root 'dist'
$proof=Join-Path $root 'qa-windows-proof'
New-Item -ItemType Directory -Path $proof -Force|Out-Null
$old=Join-Path $env:RUNNER_TEMP 'fuyplex-0.9.9-qa'
New-Item -ItemType Directory -Path $old -Force|Out-Null
$checks=@{}
function Download-Old([string]$name,[string]$sha){
 $dest=Join-Path $old $name
 Invoke-WebRequest -Uri "https://github.com/fuysaal/fuyplex/releases/download/v0.9.9/$name" -OutFile $dest
 if((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $sha){throw "Old release hash mismatch: $name"}
 return $dest
}
function Run-Installer([string]$exe,[string]$arguments,[string]$label){
 $p=Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
 if($p.ExitCode -ne 0){throw "$label exit $($p.ExitCode)"}
 Write-Host "$label exit 0"
}
function Assert-Payload([string]$exe){
 if(!(Test-Path -LiteralPath $exe)){throw "Installed executable missing: $exe"}
 $asar=Join-Path (Split-Path -Parent $exe) 'resources\app.asar'
 if(!(Test-Path -LiteralPath $asar)){throw 'Installed asar missing'}
 if((Get-FileHash -LiteralPath $asar).Hash -ne (Get-FileHash -LiteralPath "$dist\win-unpacked\resources\app.asar").Hash){throw 'Installed asar differs from build'}
 if((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath "$dist\win-unpacked\Fuyplex.exe").Hash){throw 'Installed executable differs from build'}
}
function Smoke([string]$exe,[string]$label){
 node (Join-Path $env:RUNNER_TEMP 'qa-windows-smoke.cjs') $exe $label
 if($LASTEXITCODE){throw "Runtime smoke failed: $label"}
}
$installer=New-Object -ComObject WindowsInstaller.Installer
function Msi-Property([string]$file,[string]$property){
 $d=$installer.OpenDatabase($file,0)
 $v=$d.OpenView("SELECT " + [char]96 + "Value"+[char]96+" FROM "+[char]96+"Property"+[char]96+" WHERE "+[char]96+"Property"+[char]96+" = '$property'")
 $null=$v.Execute()
 $r=$v.Fetch()
 if(!$r){throw "MSI property missing: $property"}
 $value=$r.StringData(1)
 $null=$v.Close()
 return [string]$value
}
function Msi-State([string]$code){return $installer.ProductState($code)}
# Old downloads are pinned to public GitHub release digests, not untrusted local files.
$newMsi=Join-Path $dist 'Fuyplex-0.9.10.msi'
$newSetup=Join-Path $dist 'Fuyplex-0.9.10-setup.exe'
$portable=Join-Path $dist 'Fuyplex-0.9.10.exe'
$code=$null;$oldCode=$null
try{
 $oldMsi=Download-Old 'Fuyplex-0.9.9.msi' '02ee1a0a687f03cd13440bf5afa6d2aaa3bed0d8ddf301fb92ee98c4045b7b70'
 $code=Msi-Property $newMsi ProductCode
 $oldCode=Msi-Property $oldMsi ProductCode
 $version=Msi-Property $newMsi ProductVersion
 Write-Host "MSI_PRODUCT_VERSION=$version"
 if($version -notmatch '^0\.9\.10(\.0)?$'){throw "Bad MSI ProductVersion: $version"}
 if((Msi-Property $newMsi UpgradeCode) -ne (Msi-Property $oldMsi UpgradeCode)){throw 'UpgradeCode changed'}
 if($oldCode -eq $code){throw 'ProductCode must change for major upgrade'}
 if((Msi-State $code) -eq 5 -or (Msi-State $oldCode) -eq 5){throw 'Runner has an unexpected pre-existing Fuyplex install'}
 $msiExe=Join-Path $env:ProgramFiles 'Fuyplex\Fuyplex.exe'
 Run-Installer "$env:SystemRoot\System32\msiexec.exe" ('/i "'+$newMsi+'" /qn /norestart /L*v "'+$proof+'\msi-clean.log"') 'MSI clean install'
 if((Msi-State $code) -ne 5){throw 'New MSI not registered'}
 Assert-Payload $msiExe
 Smoke $msiExe 'MSI-clean-installed'
 Run-Installer "$env:SystemRoot\System32\msiexec.exe" ('/x '+$code+' /qn /norestart /L*v "'+$proof+'\msi-uninstall.log"') 'MSI uninstall'
 if((Msi-State $code) -eq 5){throw 'MSI product still installed'}
 Run-Installer "$env:SystemRoot\System32\msiexec.exe" ('/i "'+$oldMsi+'" /qn /norestart /L*v "'+$proof+'\msi-old.log"') 'MSI old install'
 if((Msi-State $oldCode) -ne 5){throw 'Prior MSI not registered'}
 Run-Installer "$env:SystemRoot\System32\msiexec.exe" ('/i "'+$newMsi+'" /qn /norestart /L*v "'+$proof+'\msi-upgrade.log"') 'MSI upgrade'
 if((Msi-State $code) -ne 5 -or (Msi-State $oldCode) -eq 5){throw 'MSI upgrade registry proof failed'}
 Assert-Payload $msiExe
 Smoke $msiExe 'MSI-upgraded'
 $checks.msi=@{status='PASS';hash=(Get-FileHash -LiteralPath $newMsi).Hash;cleanInstall=$true;upgrade=$true}
} catch {
 $checks.msi=@{status='FAIL';error=$_.Exception.Message}
 Write-Warning "MSI validation failed: $($_.Exception.Message)"
} finally {
 foreach($item in @($code,$oldCode)){if($item -and (Msi-State $item) -eq 5){
   $cl=Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList "/x $item /qn /norestart" -Wait -PassThru -WindowStyle Hidden
   if($cl.ExitCode -ne 0){Write-Warning "Runner MSI cleanup exit $($cl.ExitCode)"}
 }}
}
if($MsiOnly){
 $checks | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$proof\installer-results.json"
 Get-Content -LiteralPath "$proof\installer-results.json"
 if($checks.msi.status -ne 'PASS'){throw 'MSI is excluded from candidate release'}
 $release=Join-Path $root 'qa-windows-artifacts'
 New-Item -ItemType Directory -Path $release -Force|Out-Null
 Copy-Item -LiteralPath $newMsi -Destination $release
 Get-ChildItem -LiteralPath $release -File|Get-FileHash -Algorithm SHA256|ForEach-Object{$_.Hash.ToLower()+'  '+[IO.Path]::GetFileName($_.Path)}|Set-Content -LiteralPath "$proof\SHA256SUMS-windows.txt"
 return
}
try{
 $oldSetup=Download-Old 'Fuyplex-0.9.9-setup.exe' '01580dc4cc9704ac8376df4a5f6c6351c4b70a596faee55a0a30aa5114c789b7'
 $nsisExe=Join-Path $env:LOCALAPPDATA 'Programs\Fuyplex\Fuyplex.exe'
 if(Test-Path -LiteralPath $nsisExe){throw 'Runner has unexpected existing NSIS installation'}
 Run-Installer $oldSetup '/S' 'NSIS 0.9.9 install'
 if(!(Test-Path -LiteralPath $nsisExe)){throw 'Old NSIS executable missing'}
 $profile=Join-Path $env:APPDATA 'Fuyplex'
 New-Item -ItemType Directory -Path $profile -Force|Out-Null
 $sentinel=Join-Path $profile 'qa-upgrade-sentinel.txt'
 $marker=[guid]::NewGuid().ToString()
 Set-Content -LiteralPath $sentinel -Value $marker -NoNewline
 Run-Installer $newSetup '/S' 'NSIS 0.9.10 upgrade'
 if((Get-Content -LiteralPath $sentinel -Raw) -ne $marker){throw 'NSIS upgrade changed profile marker'}
 Assert-Payload $nsisExe
 Smoke $nsisExe 'NSIS-upgraded'
 $checks.nsis=@{status='PASS';hash=(Get-FileHash -LiteralPath $newSetup).Hash;upgrade=$true;profilePreserved=$true}
}catch{
 $checks.nsis=@{status='FAIL';error=$_.Exception.Message}
 Write-Warning "NSIS validation failed: $($_.Exception.Message)"
}
try{
 Smoke $portable 'portable'
 $checks.portable=@{status='PASS';hash=(Get-FileHash -LiteralPath $portable).Hash}
}catch{
 $checks.portable=@{status='FAIL';error=$_.Exception.Message}
 Write-Warning "Portable validation failed: $($_.Exception.Message)"
}
$checks | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$proof\installer-results.json"
Get-Content -LiteralPath "$proof\installer-results.json"
$release=Join-Path $root 'qa-windows-artifacts'
New-Item -ItemType Directory -Path $release -Force|Out-Null
foreach($pair in @(@('msi',$newMsi),@('nsis',$newSetup),@('portable',$portable))){
 if($checks[$pair[0]].status -eq 'PASS'){Copy-Item -LiteralPath $pair[1] -Destination $release}
}
Get-ChildItem -LiteralPath $release -File|Get-FileHash -Algorithm SHA256|ForEach-Object{$_.Hash.ToLower()+'  '+[IO.Path]::GetFileName($_.Path)}|Set-Content -LiteralPath "$proof\SHA256SUMS-windows.txt"
if($checks.nsis.status -ne 'PASS' -or $checks.portable.status -ne 'PASS'){throw 'Required Windows distribution failed'}
if($checks.msi.status -ne 'PASS'){Write-Warning 'MSI is excluded from candidate release'}
