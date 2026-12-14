Unicode true

!include "wails_tools.nsh"
!include "MUI2.nsh"
!include "FileFunc.nsh"

Name "${INFO_PRODUCTNAME}"
OutFile "..\..\bin\APW-Setup-${INFO_PRODUCTVERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${INFO_PRODUCTNAME}"
InstallDirRegKey HKCU "Software\${INFO_COMPANYNAME}\${INFO_PRODUCTNAME}" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

!define MUI_ICON "..\icon.ico"
!define MUI_UNICON "..\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT_EXECUTABLE}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

!define APW_PS_PREFIX `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command`

!macro apw.ensureStoppedBody PREFIX
    StrCmp "$INSTDIR" "" ${PREFIX}_done
    DetailPrint "Checking for running APW processes in $INSTDIR..."
    Push "$INSTDIR"
    System::Call 'kernel32::SetEnvironmentVariable(t "APW_NSIS_INSTDIR", t s)'

    nsExec::Exec `${APW_PS_PREFIX} "$$ProgressPreference='SilentlyContinue';$$ErrorActionPreference='Stop';$$d=[IO.Path]::GetFullPath($$env:APW_NSIS_INSTDIR);$$t=@('APW.exe','apwd.exe','bin\apw.exe','bin\apwd.exe'|%{Join-Path $$d $$_});$$f=@(Get-CimInstance Win32_Process -Filter 'Name=''APW.exe'' OR Name=''apwd.exe'' OR Name=''apw.exe'''|?{$$_.ExecutablePath -and $$(try{$$t -contains [IO.Path]::GetFullPath(($$_.ExecutablePath -replace '^\\\\\?\\',''))}catch{0})});if($$f.Count -gt 0){exit 10}"`
    Pop $0
    StrCmp $0 "10" 0 ${PREFIX}_clear_env

    IfSilent ${PREFIX}_close
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "APW is running (desktop app or background daemon). Setup will close it to continue. Running tasks will stop and can be resumed later." /SD IDOK IDOK ${PREFIX}_close
        System::Call 'kernel32::SetEnvironmentVariable(t "APW_NSIS_INSTDIR", t "")'
        DetailPrint "Aborted by user while APW was running."
        Abort

${PREFIX}_close:
    DetailPrint "Closing running APW processes in $INSTDIR..."
    nsExec::Exec `${APW_PS_PREFIX} "$$ProgressPreference='SilentlyContinue';$$d=[IO.Path]::GetFullPath($$env:APW_NSIS_INSTDIR);$$t=@('APW.exe','apwd.exe','bin\apw.exe','bin\apwd.exe'|%{Join-Path $$d $$_});function q{Get-CimInstance Win32_Process -Filter 'Name=''APW.exe'' OR Name=''apwd.exe'' OR Name=''apw.exe''' -EA 0|?{$$_.ExecutablePath -and $$(try{$$t -contains [IO.Path]::GetFullPath(($$_.ExecutablePath -replace '^\\\\\?\\',''))}catch{0})}};$$p=@(q);if(-not $$p){exit 0};$$g=0;foreach($$c in $$p){if($$c.Name -ieq 'APW.exe'){$$x=Get-Process -Id $$c.ProcessId -EA 0;if($$x -and $$x.MainWindowHandle -ne 0 -and $$x.CloseMainWindow()){$$g=1}}};if($$g){$$dl=[DateTime]::UtcNow.AddSeconds(5);while([DateTime]::UtcNow -lt $$dl){Start-Sleep -Milliseconds 200;$$p=@(q);if(-not $$p){exit 0};if(-not ($$p|?{$$_.Name -ieq 'APW.exe'})){break}}};if(@(q).Count -eq 0){exit 0};exit 10"`
    Pop $0
    StrCmp $0 "0" ${PREFIX}_clear_env

    nsExec::Exec `${APW_PS_PREFIX} "$$ProgressPreference='SilentlyContinue';$$ErrorActionPreference='Stop';$$d=[IO.Path]::GetFullPath($$env:APW_NSIS_INSTDIR);$$t=@('APW.exe','apwd.exe','bin\apw.exe','bin\apwd.exe'|%{Join-Path $$d $$_});function q{Get-CimInstance Win32_Process -Filter 'Name=''APW.exe'' OR Name=''apwd.exe'' OR Name=''apw.exe'''|?{$$_.ExecutablePath -and $$(try{$$t -contains [IO.Path]::GetFullPath(($$_.ExecutablePath -replace '^\\\\\?\\',''))}catch{0})}};foreach($$c in @(q)){$$i=[int]$$c.ProcessId;try{Stop-Process -Id $$i -Force -EA Stop}catch{try{& taskkill.exe /F /PID $$i 2>$$null|Out-Null}catch{}}};$$dl=[DateTime]::UtcNow.AddSeconds(5);do{$$r=@(q);if(-not $$r){exit 0};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $$dl);exit 1"`
    Pop $0
    StrCmp $0 "0" ${PREFIX}_clear_env

    IfSilent ${PREFIX}_failed
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "APW is still running in $INSTDIR and could not be closed automatically. Close it manually and click Retry, or Cancel to abort." /SD IDCANCEL IDRETRY ${PREFIX}_close
${PREFIX}_failed:
        System::Call 'kernel32::SetEnvironmentVariable(t "APW_NSIS_INSTDIR", t "")'
        DetailPrint "Could not stop all running APW processes in $INSTDIR."
        Abort

${PREFIX}_clear_env:
    System::Call 'kernel32::SetEnvironmentVariable(t "APW_NSIS_INSTDIR", t "")'
${PREFIX}_done:
!macroend

Function EnsureAPWStopped
    !insertmacro apw.ensureStoppedBody "inst"
FunctionEnd

Function un.EnsureAPWStopped
    !insertmacro apw.ensureStoppedBody "uninst"
FunctionEnd

!insertmacro GetParameters
!insertmacro GetOptions

Section "APW Desktop & Core CLI (required)" SecCore
    SectionIn RO
    !insertmacro wails.setShellContext
    !insertmacro wails.checkArchitecture
    Call EnsureAPWStopped

    SetOutPath "$INSTDIR"
    !insertmacro wails.files

    WriteRegStr HKCU "Software\${INFO_COMPANYNAME}\${INFO_PRODUCTNAME}" "InstallDir" "$INSTDIR"

    CreateDirectory "$SMPROGRAMS\${INFO_PRODUCTNAME}"
    CreateShortcut "$SMPROGRAMS\${INFO_PRODUCTNAME}\${INFO_PRODUCTNAME}.lnk" "$INSTDIR\${PRODUCT_EXECUTABLE}" "" "$INSTDIR\${PRODUCT_EXECUTABLE}" 0
    CreateShortcut "$SMPROGRAMS\${INFO_PRODUCTNAME}\Uninstall ${INFO_PRODUCTNAME}.lnk" "$INSTDIR\uninstall.exe"

    !insertmacro wails.writeUninstaller

    ClearErrors
    ${GetParameters} $0
    ${GetOptions} $0 "/RELAUNCH" $1
    IfErrors sec_core_done
        Exec '"$INSTDIR\${PRODUCT_EXECUTABLE}"'
sec_core_done:
SectionEnd

Section /o "Add to User PATH (optional)" SecPath
    ; Never read or write PATH with NSIS string functions: they stop at 1024 characters and
    ; return "" for a longer PATH, which would replace the whole user PATH. apw.exe edits the
    ; registry value in full, keeps its type, and changes nothing when it cannot read it.
    nsExec::ExecToLog '"$INSTDIR\bin\apw.exe" path add "$INSTDIR\bin"'
    Pop $0
    StrCmp $0 "0" path_done
        MessageBox MB_ICONEXCLAMATION|MB_OK "APW could not add $INSTDIR\bin to your PATH (exit $0). Your PATH was not changed; add the folder yourself if you need the CLI in a terminal."
path_done:
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
    !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "Installs APW.exe (native Windows Desktop shell), bin\apw.exe (CLI), and apwd.exe (background daemon) with a Start Menu shortcut and uninstaller."
    !insertmacro MUI_DESCRIPTION_TEXT ${SecPath} "Optionally adds the APW CLI folder ($INSTDIR\bin) to your user PATH so apw and apwd can be run from any terminal."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
    !insertmacro wails.setShellContext
    Call un.EnsureAPWStopped

    ; Remove only this folder from the user PATH (a no-op when it was never added).
    nsExec::ExecToLog '"$INSTDIR\bin\apw.exe" path remove "$INSTDIR\bin"'
    Pop $0

    RMDir /r "$AppData\${PRODUCT_EXECUTABLE}"
    Delete "$INSTDIR\${PRODUCT_EXECUTABLE}"
    Delete "$INSTDIR\apwd.exe"
    Delete "$INSTDIR\apw.example.json"
    Delete "$INSTDIR\bin\apw.exe"
    Delete "$INSTDIR\bin\apwd.exe"
    RMDir "$INSTDIR\bin"

    Delete "$SMPROGRAMS\${INFO_PRODUCTNAME}\${INFO_PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${INFO_PRODUCTNAME}\Uninstall ${INFO_PRODUCTNAME}.lnk"
    RMDir "$SMPROGRAMS\${INFO_PRODUCTNAME}"
    Delete "$DESKTOP\${INFO_PRODUCTNAME}.lnk"

    !insertmacro wails.deleteUninstaller
    DeleteRegKey HKCU "Software\${INFO_COMPANYNAME}\${INFO_PRODUCTNAME}"
    RMDir "$INSTDIR"
SectionEnd
