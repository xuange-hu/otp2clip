' otp2clip UI hidden guard (auto-restart, self-locating node)
' v1.5.0: the old version pinned versions\22.22.2-6\node.exe, which no longer
' exists - this script silently failed to start the panel. Probe instead.
Option Explicit
Dim fso, sh, nodeExe, scriptPath, rootDir, versDir, ptr, cur, p, folder, f, e, out, oneLine

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.Environment("Process")("OTP2CLIP_UI_PORT") = "18787"

rootDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
scriptPath = rootDir & "\scripts\ui-standalone.mjs"

nodeExe = ""
p = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
If fso.FileExists(p) Then nodeExe = p
If nodeExe = "" Then
  p = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\nodejs\node.exe"
  If fso.FileExists(p) Then nodeExe = p
End If
If nodeExe = "" Then
  versDir = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.workbuddy\binaries\node\versions"
  ptr = versDir & "\current"
  If fso.FileExists(ptr) Then
    Set f = fso.OpenTextFile(ptr, 1)
    cur = Trim(f.ReadAll)
    f.Close
    If fso.FileExists(versDir & "\" & cur & "\node.exe") Then nodeExe = versDir & "\" & cur & "\node.exe"
  End If
  If nodeExe = "" And fso.FolderExists(versDir) Then
    For Each folder In fso.GetFolder(versDir).SubFolders
      If nodeExe = "" Then
        If fso.FileExists(folder.Path & "\node.exe") Then nodeExe = folder.Path & "\node.exe"
      End If
    Next
  End If
End If
If nodeExe = "" Then
  On Error Resume Next
  Set e = sh.Exec("cmd /c where node")
  out = e.StdOut.ReadAll
  On Error GoTo 0
  For Each oneLine In Split(out, vbCrLf)
    oneLine = Trim(oneLine)
    If nodeExe = "" Then
      If oneLine <> "" Then
        If fso.FileExists(oneLine) Then nodeExe = oneLine
      End If
    End If
  Next
End If

If nodeExe = "" Then
  MsgBox "otp2clip: no node.exe found, cannot start the control panel.", 48, "otp2clip"
  WScript.Quit 1
End If

Do
  sh.Run """" & nodeExe & """ """ & scriptPath & """", 0, True
  WScript.Sleep 3000
Loop