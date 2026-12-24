; electron-builder keeps a full copy of the setup (over 100 MB) in the user's local app data
; for electron-updater, which Fuyplex does not use. Remove it, also one of an older version.
!macro removeStoredSetup
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  Delete "$LOCALAPPDATA\fuyplex-updater\installer.exe"
  RMDir "$LOCALAPPDATA\fuyplex-updater"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

!macro customInstall
  !insertmacro removeStoredSetup
!macroend

!macro customUnInstall
  !insertmacro removeStoredSetup
!macroend
