; Added to the Windows installer that electron-builder makes.
!macro customInstall
  ; The installer keeps a copy of itself (120 MB) for automatic updates, which this app doesn't have.
  RMDir /r "$LOCALAPPDATA\satellite-tracker-updater"
!macroend
