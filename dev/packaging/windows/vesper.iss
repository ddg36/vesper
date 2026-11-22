; Vesper Windows installation (Inno Setup 6). Pi and Node.js must already
; be installed separately; this Setup never downloads or bundles either one.
; Evergreen WebView2 is installed offline only if Windows lacks it.
#ifndef Stage
  #error "Build with /DStage=<absolute staging directory>"
#endif
#ifndef AppVersion
  #error "Build with /DAppVersion=<semver>"
#endif
#ifndef OutputDir
  #error "Build with /DOutputDir=<absolute output directory>"
#endif

[Setup]
AppId={{B3F48EF6-1AB8-48E1-8C38-EAB668EBB4C9}
AppName=Vesper
AppVersion={#AppVersion}
AppVerName=Vesper {#AppVersion}
AppPublisher=Vesper
DefaultDirName={localappdata}\Programs\Vesper
DefaultGroupName=Vesper
OutputDir={#OutputDir}
OutputBaseFilename=Vesper-Setup-{#AppVersion}-x64
Compression=lzma2/fast
SolidCompression=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
DisableDirPage=no
DisableReadyPage=no
AlwaysShowDirOnReadyPage=yes
Uninstallable=yes
CreateUninstallRegKey=yes
UninstallFilesDir={app}
UninstallDisplayName=Vesper
UninstallDisplayIcon={app}\Vesper.exe
; The scoped transaction closes only this installation, before payload copying.
CloseApplications=no
RestartApplications=no
SetupLogging=yes
SetupMutex=Local\VesperUnifiedSetup
WizardStyle=modern

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Files]
Source: "{#Stage}\tools\stop-managed.ps1"; DestDir: "{tmp}"; DestName: "vesper-setup-maintenance.ps1"; Flags: dontcopy
Source: "{#Stage}\runtime\install-files.json"; DestDir: "{tmp}"; DestName: "vesper-setup-files.json"; Flags: dontcopy
Source: "{#Stage}\runtime\retired-files.json"; DestDir: "{tmp}"; DestName: "vesper-retired-files.json"; Flags: dontcopy
Source: "{#Stage}\Vesper.exe"; DestDir: "{app}"; Flags: ignoreversion
; App-local signed release CRT for Vesper, never an external Node installation.
Source: "{#Stage}\runtime\native\*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\tools\stop-managed.ps1"; DestDir: "{app}\tools"; Flags: ignoreversion
Source: "{#Stage}\tools\vesper-unified.ps1"; DestDir: "{app}\tools"; Flags: ignoreversion
Source: "{#Stage}\runtime\install-manifest.json"; DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "{#Stage}\runtime\install-files.json"; DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "{#Stage}\runtime\retired-files.json"; DestDir: "{app}\runtime"; Flags: ignoreversion
; A separate final block avoids extracting 205 MiB when WebView2 is present.
Source: "{#Stage}\runtime\webview2-installer.exe"; DestDir: "{tmp}"; Check: not WebView2Present; Flags: solidbreak deleteafterinstall

[Icons]
Name: "{group}\Vesper"; Filename: "{app}\Vesper.exe"
Name: "{group}\{cm:UninstallVesper}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Vesper"; Filename: "{app}\Vesper.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopShortcut}"; GroupDescription: "{cm:AdditionalShortcuts}"

[Run]
Filename: "{tmp}\webview2-installer.exe"; Parameters: "/silent /install"; StatusMsg: "{cm:PreparingWebView}"; Check: not WebView2Present; Flags: waituntilterminated
Filename: "{app}\Vesper.exe"; Description: "{cm:LaunchVesper}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Never wildcard the installation root. Full cleanup is explicitly selected.
Type: dirifempty; Name: "{app}"

[Code]
var
  MaintenanceStarted: Boolean;
  MaintenanceFinished: Boolean;
  RecoveryFailed: Boolean;
  CleanupFailed: Boolean;
  UninstallRegistrationFailed: Boolean;
  RemoveVesperData: Boolean;
  PortPage: TInputQueryWizardPage;
  PortWriteFailed: Boolean;
  RequirementsPage: TWizardPage;
  PiRequirementStatus: TNewStaticText;
  NodeRequirementStatus: TNewStaticText;
  RequirementsHint: TNewStaticText;
  RequirementsCheckButton: TNewButton;
  PiReady: Boolean;
  NodeReady: Boolean;
  PiFoundPath: String;
  NodeFoundPath: String;
  NodeFoundVersion: String;

function GetFileAttributesW(Name: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';

procedure CheckCleanupPath(Path: String);
var
  Parent: String;
  Attributes: Cardinal;
begin
  Path := RemoveBackslashUnlessRoot(ExpandFileName(Path));
  if Path = ExtractFileDrive(Path) + '\' then
    RaiseException(CustomMessage('UnsafeCleanupPath'));
  repeat
    Attributes := GetFileAttributesW(Path);
    if (Attributes <> $FFFFFFFF) and ((Attributes and $400) <> 0) then
      RaiseException(CustomMessage('UnsafeCleanupPath'));
    Parent := ExtractFileDir(Path);
    if (Parent = Path) or (Parent = '') then break;
    Path := Parent;
  until False;
end;

function VerifyUninstallerRegistration(): Boolean;
var
  KeyName, Location, Command, Uninstaller: String;
begin
  KeyName := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{B3F48EF6-1AB8-48E1-8C38-EAB668EBB4C9}_is1';
  Result := RegQueryStringValue(HKCU64, KeyName, 'InstallLocation', Location) and
    RegQueryStringValue(HKCU64, KeyName, 'UninstallString', Command);
  if not Result then exit;
  Uninstaller := RemoveQuotes(Command);
  Result := (CompareText(RemoveBackslashUnlessRoot(Location), ExpandConstant('{app}')) = 0) and
    (CompareText(ExtractFileDir(Uninstaller), ExpandConstant('{app}')) = 0) and
    (Pos('unins', Lowercase(ExtractFileName(Uninstaller))) = 1) and
    FileExists(Uninstaller) and FileExists(ChangeFileExt(Uninstaller, '.dat'));
  Log('Vesper uninstaller registration verified: ' + IntToStr(Ord(Result)));
end;

function RemoveAbandonedTestRegistration(): Boolean;
var
  KeyName, Location, Command: String;
begin
  Result := True;
  KeyName := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\VesperInstallerIsolatedTest_is1';
  if not RegKeyExists(HKCU64, KeyName) then exit;
  if RegQueryStringValue(HKCU64, KeyName, 'InstallLocation', Location) and
     RegQueryStringValue(HKCU64, KeyName, 'UninstallString', Command) and
     (CompareText(RemoveBackslashUnlessRoot(Location), 'C:\vs-lean-test\app') = 0) and
     (CompareText(RemoveQuotes(Command), 'C:\vs-lean-test\app\unins000.exe') = 0) and
     not DirExists('C:\vs-lean-test') then begin
    Result := RegDeleteKeyIncludingSubkeys(HKCU64, KeyName);
    Log('Abandoned Vesper test registration removed: ' + IntToStr(Ord(Result)));
  end;
end;

function InitializeUninstall(): Boolean;
var
  Choice, Index: Integer;
begin
  Result := True;
  RemoveVesperData := False;
  for Index := 1 to ParamCount do
    if CompareText(ParamStr(Index), '/REMOVEDATA') = 0 then RemoveVesperData := True;
  if not UninstallSilent then begin
    Choice := MsgBox(FmtMessage(CustomMessage('RemoveDataQuestion'), [
      ExpandConstant('{app}'), ExpandConstant('{localappdata}\vesper')]),
      mbConfirmation, MB_YESNOCANCEL or MB_DEFBUTTON2);
    Result := Choice <> IDCANCEL;
    RemoveVesperData := Choice = IDYES;
  end;
end;

procedure RemoveOwnedDirectory(Path: String);
begin
  // Validate the directory itself, not only its parent. A junction at the
  // cleanup root must never redirect recursive deletion outside Vesper.
  CheckCleanupPath(Path);
  if DirExists(Path) then
    if not DelTree(Path, True, True, True) then
      RaiseException(FmtMessage(CustomMessage('UninstallCleanupFailed'), [Path]));
end;

function IsLegacyUpgradeTempName(Name: String): Boolean;
var
  Suffix: String;
  Index: Integer;
begin
  Result := False;
  if Copy(Lowercase(Name), 1, 15) <> 'vesper-upgrade-' then exit;
  Suffix := Copy(Name, 16, Length(Name));
  if Length(Suffix) <> 3 then exit;
  for Index := 1 to 3 do
    if (Suffix[Index] < '0') or (Suffix[Index] > '9') then exit;
  Result := True;
end;

procedure RemoveKnownLegacyTempLogs();
var
  TempRoot, Folder, SetupLog, ResultFile: String;
  Entry: TFindRec;
begin
  // Early installer automation stored diagnostic logs outside the Vesper data
  // directory. Remove only the two exact log files of a recognized versioned
  // folder. Never recursively delete a generic Vesper* directory.
  TempRoot := GetEnv('TEMP');
  if not DirExists(TempRoot) then exit;
  if FindFirst(AddBackslash(TempRoot) + 'vesper-upgrade-*', Entry) then begin
    try
      repeat
        if IsLegacyUpgradeTempName(Entry.Name) then begin
          Folder := AddBackslash(TempRoot) + Entry.Name;
          if not DirExists(Folder) then continue;
          SetupLog := AddBackslash(Folder) + 'setup.log';
          ResultFile := AddBackslash(Folder) + 'result.json';
          if FileExists(SetupLog) and FileExists(ResultFile) then begin
            try
              CheckCleanupPath(Folder);
              DeleteFile(SetupLog);
              DeleteFile(ResultFile);
              RemoveDir(Folder);
            except
              Log('Skipped unsafe or locked legacy update logs: ' + Folder);
            end;
          end;
        end;
      until not FindNext(Entry);
    finally
      FindClose(Entry);
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Parameters, Backup: String;
  ExitCode: Integer;
begin
  if CurUninstallStep = usUninstall then begin
    if RemoveVesperData then begin
      CheckCleanupPath(ExpandConstant('{app}'));
      CheckCleanupPath(ExpandConstant('{localappdata}\vesper'));
      CheckCleanupPath(ExpandConstant('{localappdata}\com.vesper.app'));
      CheckCleanupPath(ExpandConstant('{userappdata}\vesper'));
    end;
    Parameters := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' +
      ExpandConstant('{app}\tools\stop-managed.ps1') + '" -InstallDir "' +
      ExpandConstant('{app}') + '" -Action Uninstall -StatePath "' +
      ExpandConstant('{tmp}\vesper-uninstall-state.json') + '"';
    if RemoveVesperData then Parameters := Parameters + ' -RemoveUserData';
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
        Parameters, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then begin
      SuppressibleMsgBox(CustomMessage('UninstallStopFailed'), mbError, MB_OK, IDOK);
      Abort;
    end;
  end;
  if (CurUninstallStep = usPostUninstall) and RemoveVesperData then begin
    RemoveOwnedDirectory(ExpandConstant('{app}\runtime'));
    RemoveOwnedDirectory(ExpandConstant('{app}\sidecars'));
    RemoveOwnedDirectory(ExpandConstant('{app}\tools'));
    Backup := ExpandConstant('{app}\Vesper.exe.pre-mcp-access.bak');
    if FileExists(Backup) then
      if not DeleteFile(Backup) then
        RaiseException(FmtMessage(CustomMessage('UninstallCleanupFailed'), [Backup]));
    RemoveOwnedDirectory(ExpandConstant('{localappdata}\vesper'));
    // Tauri/WebView2 stores cookies, IndexedDB, cache and service-worker data
    // separately from the Rust backend. Keep these on a normal uninstall;
    // remove them only after the user explicitly chooses full deletion.
    RemoveOwnedDirectory(ExpandConstant('{localappdata}\com.vesper.app'));
    RemoveOwnedDirectory(ExpandConstant('{userappdata}\vesper'));
    RemoveKnownLegacyTempLogs();
    // Remove only an empty root, after Inno removes its tracked files.
    RemoveDir(ExpandConstant('{app}'));
  end;
  if CurUninstallStep = usPostUninstall then begin
    // Maintenance state in the uninstaller's private Temp directory is no
    // longer needed after shutdown succeeded, including in keep-data mode.
    DeleteFile(ExpandConstant('{tmp}\vesper-uninstall-state.json'));
    DeleteFile(ExpandConstant('{tmp}\vesper-uninstall-state.json.log'));
  end;
end;

function RunMaintenance(Action: String; Verify: Boolean): Boolean;
var
  Parameters: String;
  ExitCode: Integer;
begin
  Parameters := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' +
    ExpandConstant('{tmp}\vesper-setup-maintenance.ps1') + '" -InstallDir "' +
    ExpandConstant('{app}') + '" -Action ' + Action;
  if Verify then Parameters := Parameters + ' -ExpectedVersion "{#AppVersion}"';
  if (Action = 'Prepare') or (Action = 'Clean') then Parameters := Parameters + ' -PayloadManifest "' +
    ExpandConstant('{tmp}\vesper-setup-files.json') + '"';
  if Action = 'Clean' then Parameters := Parameters + ' -RetiredManifest "' +
    ExpandConstant('{tmp}\vesper-retired-files.json') + '"';
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    Parameters, '', SW_HIDE, ewWaitUntilTerminated, ExitCode);
  Result := Result and (ExitCode = 0);
  Log('Vesper maintenance ' + Action + ': exit=' + IntToStr(ExitCode));
end;

function FindOnPath(FileName: String): String;
var
  Folders, Folder: String;
  Divider: Integer;
begin
  Result := '';
  Folders := GetEnv('PATH') + ';';
  while Folders <> '' do begin
    Divider := Pos(';', Folders);
    if Divider = 0 then break;
    Folder := Trim(Copy(Folders, 1, Divider - 1));
    Delete(Folders, 1, Divider);
    if Folder = '' then continue;
    if (Folder[1] = '"') and (Folder[Length(Folder)] = '"') then
      Folder := Copy(Folder, 2, Length(Folder) - 2);
    if FileExists(AddBackslash(Folder) + FileName) then begin
      Result := AddBackslash(Folder) + FileName;
      exit;
    end;
  end;
end;

function IsPrivatePiRuntime(Path: String): Boolean;
begin
  // Old Vesper releases embedded Node and Pi under runtime\pi.
  // Those files will disappear on upgrade, so never count them as prerequisites.
  Result := Pos('\runtime\pi\', Lowercase(Path)) > 0;
end;

function TestNodeCandidate(Path: String): Boolean;
var
  VersionMS, VersionLS: Cardinal;
  Major, Minor, Patch, ExitCode: Integer;
begin
  Result := False;
  if not FileExists(Path) or IsPrivatePiRuntime(Path) then exit;
  if CompareText(ExtractFileExt(Path), '.exe') <> 0 then exit;
  if not GetVersionNumbers(Path, VersionMS, VersionLS) then exit;
  Major := VersionMS shr 16;
  Minor := VersionMS and $FFFF;
  Patch := VersionLS shr 16;
  if NodeFoundPath = '' then begin
    NodeFoundPath := Path;
    NodeFoundVersion := IntToStr(Major) + '.' + IntToStr(Minor) + '.' + IntToStr(Patch);
  end;
  if (Major < 20) or ((Major = 20) and (Minor < 10)) then exit;
  if not Exec(Path, '--version', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then exit;
  if ExitCode <> 0 then exit;
  NodeFoundPath := Path;
  NodeFoundVersion := IntToStr(Major) + '.' + IntToStr(Minor) + '.' + IntToStr(Patch);
  Result := True;
end;

function FindExternalNode(): Boolean;
var
  Candidate: String;
begin
  NodeFoundPath := '';
  NodeFoundVersion := '';
  Result := False;
  Candidate := GetEnv('VESPER_NODE_BIN');
  if (Candidate <> '') and TestNodeCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := FindOnPath('node.exe');
  if (Candidate <> '') and TestNodeCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := ExpandConstant('{autopf}\nodejs\node.exe');
  if TestNodeCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := ExpandConstant('{localappdata}\pi-node\current\node.exe');
  if TestNodeCandidate(Candidate) then begin Result := True; exit; end;
end;

function TestPiCandidate(Path: String): Boolean;
var
  Extension, Executable, Arguments: String;
  ExitCode: Integer;
begin
  Result := False;
  if not FileExists(Path) or IsPrivatePiRuntime(Path) or not NodeReady then exit;
  Extension := Lowercase(ExtractFileExt(Path));
  if (Extension = '.cmd') or (Extension = '.bat') then begin
    Executable := ExpandConstant('{cmd}');
    Arguments := '/D /S /C ""' + Path + '" --version"';
  end else if Extension = '.js' then begin
    Executable := NodeFoundPath;
    Arguments := '"' + Path + '" --version';
  end else if Extension = '.exe' then begin
    Executable := Path;
    Arguments := '--version';
  end else exit;
  if not Exec(Executable, Arguments, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then exit;
  Result := ExitCode = 0;
  if Result then PiFoundPath := Path;
end;

function FindExternalPi(): Boolean;
var
  Candidate: String;
begin
  PiFoundPath := '';
  Result := False;
  Candidate := GetEnv('VESPER_PI_BIN');
  if (Candidate <> '') and TestPiCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := FindOnPath('pi.cmd');
  if (Candidate <> '') and TestPiCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := FindOnPath('pi.exe');
  if (Candidate <> '') and TestPiCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := ExpandConstant('{userappdata}\npm\pi.cmd');
  if TestPiCandidate(Candidate) then begin Result := True; exit; end;
  Candidate := ExpandConstant('{localappdata}\pi-node\current\pi.cmd');
  if TestPiCandidate(Candidate) then begin Result := True; exit; end;
  if GetEnv('USERPROFILE') <> '' then begin
    Candidate := AddBackslash(GetEnv('USERPROFILE')) + '.pi\agent\bin\pi.cmd';
    if TestPiCandidate(Candidate) then begin Result := True; exit; end;
  end;
end;

function CheckExternalRequirements(): Boolean;
begin
  // No installer files or maintenance operations are performed here.
  NodeReady := FindExternalNode();
  PiReady := FindExternalPi();
  Result := NodeReady and PiReady;
  Log('External prerequisites: node=' + IntToStr(Ord(NodeReady)) +
      ', pi=' + IntToStr(Ord(PiReady)));
end;

procedure RefreshRequirements();
var
  Ready: Boolean;
begin
  Ready := CheckExternalRequirements();
  if NodeReady then
    NodeRequirementStatus.Caption := CustomMessage('NodeCheckOK') + ' ' +
      NodeFoundVersion + #13#10 + NodeFoundPath
  else if NodeFoundVersion <> '' then
    NodeRequirementStatus.Caption := CustomMessage('NodeCheckOld') + ' ' +
      NodeFoundVersion + ' (' + NodeFoundPath + ')'
  else NodeRequirementStatus.Caption := CustomMessage('NodeCheckMissing');
  if PiReady then
    PiRequirementStatus.Caption := CustomMessage('PiCheckOK') + #13#10 + PiFoundPath
  else PiRequirementStatus.Caption := CustomMessage('PiCheckMissing');
  if Ready then
    RequirementsHint.Caption := CustomMessage('RequirementsReady')
  else RequirementsHint.Caption := CustomMessage('RequirementsBlocked');
  WizardForm.NextButton.Enabled := Ready;
end;

procedure RecheckRequirementsClick(Sender: TObject);
begin
  RefreshRequirements();
end;

function DataFolder(): String;
begin
  Result := GetEnv('VESPER_DATA_DIR');
  if Result = '' then Result := ExpandConstant('{localappdata}esper');
end;

function ExistingAppPort(): String;
var
  Raw: AnsiString;
  Colon, Port: Integer;
begin
  Result := '7785';
  if LoadStringFromFile(AddBackslash(DataFolder()) + 'app.addr', Raw) then begin
    Raw := Trim(Raw);
    Colon := Length(Raw);
    while (Colon > 0) and (Raw[Colon] <> ':') do Colon := Colon - 1;
    if Colon > 0 then Raw := Copy(Raw, Colon + 1, Length(Raw));
    Port := StrToIntDef(Raw, 0);
    if (Port > 1024) and (Port <= 65535) then Result := IntToStr(Port);
  end;
end;

function SelectedAppPort(): String;
begin
  if WizardSilent then Result := ExistingAppPort()
  else Result := Trim(PortPage.Values[0]);
end;

procedure SaveAppPort();
var
  Path: String;
begin
  Path := DataFolder();
  if not ForceDirectories(Path) then begin
    PortWriteFailed := True;
    exit;
  end;
  Path := AddBackslash(Path) + 'app.addr';
  // Keep manually selected loopback SocketAddr unchanged on repair/upgrade.
  if FileExists(Path) and (SelectedAppPort() = ExistingAppPort()) then exit;
  if not SaveStringToFile(Path, SelectedAppPort(), False) then PortWriteFailed := True;
end;

procedure InitializeWizard();
begin
  PortPage := CreateInputQueryPage(wpSelectDir,
    CustomMessage('AppPortPageTitle'), CustomMessage('AppPortPageDescription'),
    CustomMessage('AppPortPageHelp'));
  PortPage.Add(CustomMessage('AppPortLabel'), False);
  PortPage.Values[0] := ExistingAppPort();
  RequirementsPage := CreateCustomPage(PortPage.ID,
    CustomMessage('RequirementsPageTitle'), CustomMessage('RequirementsPageDescription'));
  NodeRequirementStatus := TNewStaticText.Create(RequirementsPage);
  NodeRequirementStatus.Parent := RequirementsPage.Surface;
  NodeRequirementStatus.Left := 0;
  NodeRequirementStatus.Top := ScaleY(8);
  NodeRequirementStatus.Width := RequirementsPage.SurfaceWidth;
  NodeRequirementStatus.Height := ScaleY(55);
  NodeRequirementStatus.AutoSize := False;
  NodeRequirementStatus.WordWrap := True;
  PiRequirementStatus := TNewStaticText.Create(RequirementsPage);
  PiRequirementStatus.Parent := RequirementsPage.Surface;
  PiRequirementStatus.Left := 0;
  PiRequirementStatus.Top := ScaleY(85);
  PiRequirementStatus.Width := RequirementsPage.SurfaceWidth;
  PiRequirementStatus.Height := ScaleY(55);
  PiRequirementStatus.AutoSize := False;
  PiRequirementStatus.WordWrap := True;
  RequirementsHint := TNewStaticText.Create(RequirementsPage);
  RequirementsHint.Parent := RequirementsPage.Surface;
  RequirementsHint.Left := 0;
  RequirementsHint.Top := ScaleY(160);
  RequirementsHint.Width := RequirementsPage.SurfaceWidth;
  RequirementsHint.Height := ScaleY(60);
  RequirementsHint.AutoSize := False;
  RequirementsHint.WordWrap := True;
  RequirementsCheckButton := TNewButton.Create(RequirementsPage);
  RequirementsCheckButton.Parent := RequirementsPage.Surface;
  RequirementsCheckButton.Left := 0;
  RequirementsCheckButton.Top := ScaleY(245);
  RequirementsCheckButton.Width := ScaleX(185);
  RequirementsCheckButton.Height := ScaleY(27);
  RequirementsCheckButton.Caption := CustomMessage('RecheckRequirements');
  RequirementsCheckButton.OnClick := @RecheckRequirementsClick;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = RequirementsPage.ID then RefreshRequirements();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = PortPage.ID then begin
    Result := (StrToIntDef(Trim(PortPage.Values[0]), 0) > 1024) and
              (StrToIntDef(Trim(PortPage.Values[0]), 0) <= 65535);
    if not Result then
      SuppressibleMsgBox(CustomMessage('AppPortInvalid'), mbError, MB_OK, IDOK);
  end;
  if CurPageID = RequirementsPage.ID then begin
    RefreshRequirements();
    Result := NodeReady and PiReady;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  // This guard also covers /SILENT and /VERYSILENT, where the wizard page
  // does not require a human to press Next. Reject before copying any file.
  if not CheckExternalRequirements() then begin
    if not NodeReady then Result := CustomMessage('MissingNodePrerequisite')
    else Result := CustomMessage('MissingPiPrerequisite');
    exit;
  end;
  // Windows cleanup tools can remove a protected temporary directory while
  // a setup wizard is open. Recreate it before extracting maintenance files.
  if not DirExists(ExpandConstant('{tmp}')) then
    if not ForceDirectories(ExpandConstant('{tmp}')) then begin
      Result := CustomMessage('MissingSetupTemp');
      exit;
    end;
  ExtractTemporaryFile('vesper-setup-maintenance.ps1');
  ExtractTemporaryFile('vesper-setup-files.json');
  ExtractTemporaryFile('vesper-retired-files.json');
  WizardForm.PreparingLabel.Caption := CustomMessage('StoppingVesper');
  MaintenanceStarted := True;
  MaintenanceFinished := False;
  if not RunMaintenance('Prepare', False) then begin
    Result := CustomMessage('StopFailed');
    MaintenanceFinished := RunMaintenance('Restore', False);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and MaintenanceStarted then begin
    // Persist before Restore starts Vesper on the selected app port.
    SaveAppPort();
    if PortWriteFailed then
      SuppressibleMsgBox(CustomMessage('AppPortWriteFailed'), mbError, MB_OK, IDOK);
    CleanupFailed := not RunMaintenance('Clean', False);
    MaintenanceFinished := RunMaintenance('Restore', True);
    UninstallRegistrationFailed := not VerifyUninstallerRegistration();
    if not RemoveAbandonedTestRegistration() then UninstallRegistrationFailed := True;
    if UninstallRegistrationFailed then
      SuppressibleMsgBox(CustomMessage('UninstallRegistrationFailed'), mbError, MB_OK, IDOK);
    if CleanupFailed then
      SuppressibleMsgBox(CustomMessage('CleanupFailed'), mbError, MB_OK, IDOK);
    if not MaintenanceFinished then begin
      RecoveryFailed := True;
      SuppressibleMsgBox(CustomMessage('RecoveryFailed'), mbError, MB_OK, IDOK);
    end;
  end;
end;

procedure DeinitializeSetup();
begin
  if MaintenanceStarted and not MaintenanceFinished then
    if not RunMaintenance('Restore', False) then
      Log(CustomMessage('RecoveryFailed'));
end;

function GetCustomSetupExitCode(): Integer;
begin
  Result := 0;
  if CleanupFailed then Result := 11;
  if RecoveryFailed then Result := 10;
  if UninstallRegistrationFailed then Result := 12;
  if PortWriteFailed then Result := 13;
end;

function WebView2Present(): Boolean;
var
  Version: String;
  KeyName: String;
begin
  KeyName := 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKCU, KeyName, 'pv', Version) and
             (Version <> '') and (Version <> '0.0.0.0')) or
            (RegQueryStringValue(HKLM32, KeyName, 'pv', Version) and
             (Version <> '') and (Version <> '0.0.0.0'));
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo,
  MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Operation, DataPath, WebViewStatus: String;
begin
  if FileExists(AddBackslash(WizardDirValue()) + 'Vesper.exe') then
    Operation := CustomMessage('RepairOperation')
  else Operation := CustomMessage('InstallOperation');
  DataPath := GetEnv('VESPER_DATA_DIR');
  if DataPath = '' then DataPath := ExpandConstant('{localappdata}\vesper');
  if WebView2Present() then WebViewStatus := CustomMessage('WebViewReuse')
  else WebViewStatus := CustomMessage('WebViewInstall');
  Result := Operation + NewLine + NewLine + MemoDirInfo + NewLine + NewLine +
    CustomMessage('IncludedComponents') + NewLine +
    Space + FmtMessage(CustomMessage('CoreComponent'), ['{#AppVersion}']) + NewLine +
    Space + CustomMessage('AuroraComponent') + NewLine +
    Space + CustomMessage('UninstallerComponent') + NewLine +
    Space + WebViewStatus + NewLine + NewLine +
    CustomMessage('ExternalPrerequisites') + NewLine +
    Space + CustomMessage('PiPrerequisite') + NewLine +
    Space + CustomMessage('NodePrerequisite') + NewLine + NewLine +
    CustomMessage('UserDataFolder') + NewLine + Space + DataPath + NewLine +
    Space + CustomMessage('DataPreserved') + NewLine +
    Space + CustomMessage('AppPortSummary') + ' ' + SelectedAppPort() + NewLine + NewLine +
    CustomMessage('BrowserPairing') + NewLine +
    CustomMessage('TunnelComponent') + NewLine +
    CustomMessage('ModelConfiguration');
  if MemoTasksInfo <> '' then Result := Result + NewLine + NewLine + MemoTasksInfo;
end;

[CustomMessages]
AppPortPageTitle=Application HTTP port
es.AppPortPageTitle=Puerto HTTP de la aplicación
AppPortPageDescription=Choose where the Vesper window and local API listen
es.AppPortPageDescription=Elige el puerto de la interfaz y API local de Vesper
AppPortPageHelp=Default: 7785. Use 1025-65535. The MCP port is separate.
es.AppPortPageHelp=Predeterminado: 7785. Usa 1025-65535. El MCP tiene un puerto aparte.
AppPortLabel=Application port:
es.AppPortLabel=Puerto de la aplicación:
AppPortInvalid=Choose a port between 1025 and 65535.
es.AppPortInvalid=Elige un puerto entre 1025 y 65535.
AppPortSummary=App HTTP port:
es.AppPortSummary=Puerto HTTP de la app:
AppPortWriteFailed=Could not save the application port. Check the Vesper data folder permissions.
es.AppPortWriteFailed=No se pudo guardar el puerto. Comprueba los permisos de los datos de Vesper.
DesktopShortcut=Create a desktop shortcut
es.DesktopShortcut=Crear un acceso directo en el escritorio
AdditionalShortcuts=Additional shortcuts:
es.AdditionalShortcuts=Accesos directos adicionales:
PreparingWebView=Preparing Microsoft WebView2...
es.PreparingWebView=Preparando Microsoft WebView2...
LaunchVesper=Start Vesper in the notification area
es.LaunchVesper=Iniciar Vesper en el área de notificación
RepairOperation=Update or repair Vesper in the selected folder
es.RepairOperation=Actualizar o reparar Vesper en la carpeta seleccionada
InstallOperation=Install Vesper in the selected folder
es.InstallOperation=Instalar Vesper en la carpeta seleccionada
IncludedComponents=Included components (installed together):
es.IncludedComponents=Componentes incluidos (se instalan juntos):
CoreComponent=Vesper %1: desktop app, interface and SQLite support
es.CoreComponent=Vesper %1: aplicación de escritorio, interfaz y soporte SQLite
AuroraComponent=Native Rust MCP server and Aurora Hub bridge, with MCP initially off
es.AuroraComponent=Servidor MCP nativo en Rust y puente Aurora Hub, con MCP apagado por defecto
ExternalPrerequisites=Required separately (never included or modified by Setup):
es.ExternalPrerequisites=Requisitos externos (nunca incluidos ni modificados por el instalador):
PiPrerequisite=Pi coding agent must already be installed
es.PiPrerequisite=El agente Pi debe estar instalado previamente
NodePrerequisite=Node.js 20.10+ must already be installed
es.NodePrerequisite=Node.js 20.10+ debe estar instalado previamente
RequirementsPageTitle=Check requirements
es.RequirementsPageTitle=Comprobar requisitos
RequirementsPageDescription=Vesper needs external Pi and Node.js before installation
es.RequirementsPageDescription=Vesper necesita Pi y Node.js externos antes de instalarse
NodeCheckOK=[OK] Node.js detected:
es.NodeCheckOK=[CORRECTO] Node.js detectado:
NodeCheckOld=[MISSING] Node.js 20.10+ required. Found outdated version:
es.NodeCheckOld=[FALTA] Se requiere Node.js 20.10+. Versión antigua detectada:
NodeCheckMissing=[MISSING] Node.js 20.10+ not found. Install from nodejs.org.
es.NodeCheckMissing=[FALTA] No se detectó Node.js 20.10+. Instálalo desde nodejs.org.
PiCheckOK=[OK] Pi coding agent detected:
es.PiCheckOK=[CORRECTO] Agente Pi detectado:
PiCheckMissing=[MISSING] Pi coding agent not found or cannot run.%nInstall separately: npm install -g @earendil-works/pi-coding-agent
es.PiCheckMissing=[FALTA] Pi no está instalado o no puede ejecutarse.%nInstálalo por separado: npm install -g @earendil-works/pi-coding-agent
RequirementsReady=All requirements passed. You can proceed without installing anything else.
es.RequirementsReady=Todos los requisitos están correctos. Puedes continuar sin instalar nada adicional.
RequirementsBlocked=Installation is BLOCKED. Install the missing tools separately, then click Check again. Restart Setup if Windows PATH was recently changed.
es.RequirementsBlocked=Instalación BLOQUEADA. Instala los requisitos faltantes por separado y pulsa Comprobar otra vez. Reinicia el instalador si cambió PATH.
RecheckRequirements=Check again
es.RecheckRequirements=Comprobar otra vez
MissingPiPrerequisite=Pi coding agent is required before installing Vesper. Install Pi separately, then restart this Setup. Vesper does not include or install Pi.
es.MissingPiPrerequisite=Debes instalar el agente Pi por separado antes de instalar Vesper. Instala Pi y vuelve a ejecutar este instalador. Vesper no incluye ni instala Pi.
MissingNodePrerequisite=Node.js 20.10+ is required before installing Vesper. Install Node.js separately, then restart this Setup.
es.MissingNodePrerequisite=Debes instalar Node.js 20.10+ por separado antes de instalar Vesper. Instala Node.js y vuelve a ejecutar este instalador.
MissingSetupTemp=Windows removed Setup's temporary folder. Close Setup and run the installer again.
es.MissingSetupTemp=Windows eliminó la carpeta temporal del instalador. Ciérralo y vuelve a ejecutarlo.
TunnelComponent=Optional ngrok connection from Settings, using your installed ngrok agent
es.TunnelComponent=Conexión opcional con ngrok desde Ajustes usando el agente instalado por el usuario
UninstallerComponent=Uninstaller in the application folder and Start menu shortcuts
es.UninstallerComponent=Desinstalador en la carpeta del programa y accesos en el menú Inicio
WebViewReuse=Microsoft WebView2: already present; reuse the installed runtime
es.WebViewReuse=Microsoft WebView2: ya está disponible; se reutiliza el entorno instalado
WebViewInstall=Microsoft WebView2: install the bundled Microsoft runtime
es.WebViewInstall=Microsoft WebView2: se instalará el entorno de Microsoft incluido
UserDataFolder=User data (separate from the program):
es.UserDataFolder=Datos del usuario (separados del programa):
DataPreserved=Existing profiles, chats, settings and credentials are preserved.
es.DataPreserved=Se conservan los perfiles, chats, configuración y credenciales existentes.
BrowserPairing=Aurora Hub is available separately for Chrome and Edge.
es.BrowserPairing=Aurora Hub se descarga por separado para Chrome y Edge.
ModelConfiguration=Your model/provider and public tunnel need your own configuration. WSL is not required.
es.ModelConfiguration=El modelo/proveedor y el túnel público requieren tu configuración. No se necesita WSL.
UninstallVesper=Uninstall Vesper
es.UninstallVesper=Desinstalar Vesper
RemoveDataQuestion=Delete ALL Vesper data and caches?%n%nYes: permanently delete the remaining runtime files in %1, %2 (profiles, chats, settings, credentials), the Vesper WebView2 profile (cookies, cache, IndexedDB), and old Vesper roaming data.%n%nNo: uninstall only the program and retain personal data, browser cache and login state.%n%nOwned startup tasks are removed in both modes. Unrelated applications, downloaded installers, external folders, browser profiles outside Vesper and standalone Pi/Node are never removed.%n%nCancel: keep Vesper installed.
es.RemoveDataQuestion=¿Eliminar TODOS los datos y cachés de Vesper?%n%nSí: borrar definitivamente los archivos restantes en %1, %2 (perfiles, chats, configuración y credenciales), el perfil WebView2 propio de Vesper (cookies, caché, IndexedDB) y los datos antiguos de Vesper en Roaming.%n%nNo: desinstalar solo el programa y conservar datos personales, caché e inicio de sesión.%n%nLas tareas de inicio de Vesper se eliminan en ambos casos. No se tocan otras aplicaciones, instaladores descargados, carpetas externas, perfiles de otros navegadores ni Pi/Node independientes.%n%nCancelar: mantener Vesper instalado.
UninstallCleanupFailed=Some Vesper files could not be removed: %1. Close programs using this path and remove the remaining files.
es.UninstallCleanupFailed=No se pudieron eliminar algunos archivos de Vesper: %1. Cierra los programas que usan esa ruta y elimina los archivos restantes.
UnsafeCleanupPath=Full cleanup stopped because its folder is a drive root or has a linked parent. Your data was preserved.
es.UnsafeCleanupPath=La limpieza completa se detuvo porque la carpeta es una raíz de unidad o tiene una carpeta superior enlazada. Se conservaron tus datos.
UninstallStopFailed=Uninstall stopped before removing program files because Vesper or its startup entries could not be removed. See the uninstall log in the Windows temporary folder.
es.UninstallStopFailed=La desinstalación se detuvo antes de borrar el programa porque no se pudo detener Vesper o quitar sus arranques automáticos. Revisa el registro de desinstalación en la carpeta temporal de Windows.
UninstallRegistrationFailed=Setup could not verify its uninstaller in the installation folder or remove the obsolete test entry. Run this Setup again to repair the installation.
es.UninstallRegistrationFailed=No se pudo verificar el desinstalador en la carpeta de instalación o quitar la entrada obsoleta de pruebas. Ejecuta este instalador de nuevo para reparar la instalación.
CleanupFailed=Vesper was updated, but some obsolete package files could not be removed. See the maintenance log for the remaining paths.
StoppingVesper=Stopping Vesper and its managed components before updating...
StopFailed=Setup stopped before replacing files because Vesper could not release all installation files. See the recovery result in your Vesper data folder under maintenance.
RecoveryFailed=The files were installed, but Vesper recovery or health verification failed. See the update log in your Vesper data folder under maintenance and run tools\stop-managed.ps1 -InstallDir "<installation folder>" -Action Restore.
