; HealthLine branded installer. electron-builder.yml points nsis.include here; the art (installerSidebar.bmp,
; uninstallerSidebar.bmp, installerHeader.bmp) is drawn by tools/installer-art.mjs.
; Included before the template's pages, so the defines below win over its defaults.

; Ink header and welcome/finish pages with light text (src/renderer/src/styles/tokens.css --header, --on-header).
!ifndef MUI_BGCOLOR
  !define MUI_BGCOLOR "151922"
!endif
!ifndef MUI_TEXTCOLOR
  !define MUI_TEXTCOLOR "F3F4F0"
!endif

; Always install for the current user: no "for me / all users" page.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The template shows no welcome page unless this macro exists.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to HealthLine"
  !define MUI_WELCOMEPAGE_TEXT "HealthLine keeps your lab reports and blood test results on this computer, and shows how each result changes over time.$\r$\n$\r$\nSetup takes about a minute. You don't need to close any other programs."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Remove HealthLine"
  !define MUI_WELCOMEPAGE_TEXT "This removes the HealthLine program from your computer.$\r$\n$\r$\nYour records stay on this computer, so they are still there if you install HealthLine again."
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

; Replaces the template's finish page, so StartApp is copied from electron-builder's assistedInstaller.nsh.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_TITLE "HealthLine is ready"
  !define MUI_FINISHPAGE_TEXT "HealthLine is installed. Open it and add your first lab report."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_RUN_TEXT "Open HealthLine"
  !insertmacro MUI_PAGE_FINISH
!macroend
