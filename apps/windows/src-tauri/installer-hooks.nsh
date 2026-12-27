; Until 0.9.62 the app had another name. The installer finds an installation by the
; name of the app, so without this an update would put a second app beside the first.

!define FORMERNAME "Video Library Manager"
!define FORMERUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${FORMERNAME}"

; Where the app is installed under its former name, or empty
Var FormerDir
; The folder that the installer made before it knew about the other one
Var UnusedDir

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $FormerDir HKCU "${FORMERUNINSTKEY}" "UninstallString"
  ${If} $FormerDir != ""
    ; It is the quoted path of the uninstaller.
    StrCpy $FormerDir $FormerDir -1 1
    ${GetParent} $FormerDir $FormerDir
    ${If} ${FileExists} "$FormerDir\${MAINBINARYNAME}.exe"
      ; It stays in its folder, so that starting with Windows and pinned icons keep working.
      StrCpy $UnusedDir $INSTDIR
      StrCpy $INSTDIR $FormerDir
      SetOutPath $INSTDIR
      ; Only removes an empty folder.
      RMDir $UnusedDir
    ${Else}
      StrCpy $FormerDir ""
    ${EndIf}
  ${EndIf}
!macroend

; An update makes no shortcuts, so one that the person deleted stays away.
!macro RenameShortcut folder
  !insertmacro IsShortcutTarget "${folder}\${FORMERNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $ShortcutTargetMatches
  ${If} $ShortcutTargetMatches = 1
    ${If} ${FileExists} "${folder}\${PRODUCTNAME}.lnk"
      Delete "${folder}\${FORMERNAME}.lnk"
    ${Else}
      Rename "${folder}\${FORMERNAME}.lnk" "${folder}\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

; Last, so that an installation that stops halfway is still found the next time.
!macro NSIS_HOOK_POSTINSTALL
  ${If} $FormerDir != ""
    !insertmacro RenameShortcut "$SMPROGRAMS"
    !insertmacro RenameShortcut "$DESKTOP"
    DeleteRegKey HKCU "${FORMERUNINSTKEY}"
    DeleteRegKey HKCU "${MANUKEY}\${FORMERNAME}"
  ${EndIf}
!macroend

; autostart.rs still uses the former name; the installer only removes the current one.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${FORMERNAME}"
  ${EndIf}
!macroend
