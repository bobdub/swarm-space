; Included by electron-builder in the Swarm Browser Windows installer.

; Always install for the current user, so no administrator rights are needed.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Uninstalling removes the whole install folder. The user's identity keys live
; in $APPDATA\Swarm Browser, so an install inside $APPDATA goes to the usual folder.
!macro customPageAfterChangeDir
  Page custom keepOutOfAppData

  Function keepOutOfAppData
    StrLen $R0 "$APPDATA"
    StrCpy $R1 "$INSTDIR" $R0
    ${If} $R1 == "$APPDATA"
      StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_FILENAME}"
      MessageBox MB_OK|MB_ICONINFORMATION "Swarm Browser keeps your data in that folder, so the app will be installed in $INSTDIR instead."
    ${EndIf}
    ; Nothing to show: go straight on to the installation.
    Abort
  FunctionEnd
!macroend
