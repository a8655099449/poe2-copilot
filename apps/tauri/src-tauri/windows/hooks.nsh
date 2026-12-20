!macro NSIS_HOOK_PREINSTALL
  ; 覆盖安装前先结束旧进程（含子进程），避免常驻托盘导致 EXE 被占用
  nsExec::ExecToStack 'cmd.exe /c taskkill /F /IM "${MAINBINARYNAME}.exe" /T >nul 2>&1'
  Pop $0
  Pop $1
  nsExec::ExecToStack 'cmd.exe /c taskkill /F /IM "${PRODUCTNAME}.exe" /T >nul 2>&1'
  Pop $0
  Pop $1
!macroend
