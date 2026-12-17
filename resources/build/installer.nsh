; v0.54.0 (ADR 0076): « Ranger dans ToolBox » (right click of the Explorer and
; « Envoyer vers », v0.47.0 to v0.53.x, for the module Fichiers) is gone. The
; installer (an update included) and the uninstaller remove what the earlier
; versions added, per user (HKCU): only these ToolBox entries. The SAME names
; as electron/shell-integration.ts, which also removes them at each start.
; Checked by the Windows CI (scripts/uninstall-keeps-data.ps1).

!macro toolboxRemoveShellMenu
  DeleteRegKey HKCU "Software\Classes\*\shell\ToolBox.Ranger"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\ToolBox.Ranger"
  Delete "$APPDATA\Microsoft\Windows\SendTo\Ranger dans ToolBox.lnk"
  DeleteRegValue HKCU "Software\ToolBox" "ShellMenu"
  DeleteRegKey /ifempty HKCU "Software\ToolBox"
!macroend

!macro customInstall
  !insertmacro toolboxRemoveShellMenu
!macroend

!macro customUnInstall
  !insertmacro toolboxRemoveShellMenu
!macroend
