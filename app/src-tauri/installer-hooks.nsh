; Custom NSIS install hooks for maotouying.
;
; We deliberately keep `productName` ASCII so the installer file name and
; install directory stay ASCII (`maotouying_*.exe`, `Programs\maotouying\`),
; but the user-facing icon label and Apps & features entry should display
; the Chinese product name. This hook renames the auto-created shortcuts
; and overwrites the uninstall registry DisplayName after install, and
; reverses the shortcut rename before uninstall so the default cleanup
; logic can still find them.

!define DISPLAY_NAME "猫头鹰法律助手"

!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\$AppStartMenuFolder\${DISPLAY_NAME}.lnk"
    Rename "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$SMPROGRAMS\$AppStartMenuFolder\${DISPLAY_NAME}.lnk"
  ${EndIf}

  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${DISPLAY_NAME}.lnk"
    Rename "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$SMPROGRAMS\${DISPLAY_NAME}.lnk"
  ${EndIf}

  ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    Delete "$DESKTOP\${DISPLAY_NAME}.lnk"
    Rename "$DESKTOP\${PRODUCTNAME}.lnk" "$DESKTOP\${DISPLAY_NAME}.lnk"
  ${EndIf}

  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${DISPLAY_NAME}"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} ${FileExists} "$SMPROGRAMS\$AppStartMenuFolder\${DISPLAY_NAME}.lnk"
    Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    Rename "$SMPROGRAMS\$AppStartMenuFolder\${DISPLAY_NAME}.lnk" "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  ${EndIf}

  ${If} ${FileExists} "$SMPROGRAMS\${DISPLAY_NAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Rename "$SMPROGRAMS\${DISPLAY_NAME}.lnk" "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}

  ${If} ${FileExists} "$DESKTOP\${DISPLAY_NAME}.lnk"
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    Rename "$DESKTOP\${DISPLAY_NAME}.lnk" "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend
