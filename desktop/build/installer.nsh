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

; Open the app as soon as it is installed, and stay until its window is there.
; --installed makes it come out in front (main.cjs): people often go back to
; another window while they wait, and Windows then opens new ones behind it.
!macro customInstall
  ${IfNot} ${Silent}
    SetDetailsPrint textonly
    DetailPrint "Opening Swarm Browser..."
    ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "--installed"
    ${If} $0 != "ok"
    ${AndIf} $0 != "fallback" ; started the ordinary way: nothing was elevated
      Exec '"$appExe" --installed'
    ${EndIf}

    StrCpy $2 0 ; tries
    ${Do}
      Sleep 500
      StrCpy $1 0
      ${Do}
        FindWindow $1 "Chrome_WidgetWin_1" "" 0 $1
        ${If} $1 == 0
          ${ExitDo}
        ${EndIf}
        System::Call 'user32::GetWindowText(p r1, t .r3, i ${NSIS_MAX_STRLEN})'
        StrCpy $3 $3 "" -13 ; the end of the title
      ${LoopUntil} $3 == "Swarm Browser"
      IntOp $2 $2 + 1
      ${If} $1 != 0
        ${ExitDo}
      ${EndIf}
    ${LoopUntil} $2 >= 120
    ${If} $1 == 0
      MessageBox MB_OK|MB_ICONINFORMATION "Swarm Browser is installed, but it has not opened yet. You can open it from the Start menu."
    ${EndIf}
  ${EndIf}
!macroend

; swarm:// links must not lead to an app that is gone. An update keeps them, and so
; does the portable app when it was the last to ask for them (src/links.cjs).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $R0 HKCU "Software\Classes\swarm\shell\open\command" ""
    StrLen $R1 '"$INSTDIR\'
    StrCpy $R2 $R0 $R1
    ${If} $R2 == '"$INSTDIR\'
      DeleteRegKey HKCU "Software\Classes\swarm"
    ${EndIf}
  ${endIf}
!macroend

; Nothing is left to ask, so there is no last page.
!macro customFinishPage
  AutoCloseWindow true
!macroend
