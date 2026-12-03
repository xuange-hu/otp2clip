' otp2clip UI hidden guard (auto-restart)
Set sh = CreateObject("WScript.Shell")
sh.Environment("Process")("OTP2CLIP_UI_PORT") = "18787"
Do
  sh.Run """C:\Users\juji9\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"" ""C:\Users\juji9\otp2clip\scripts\ui-standalone.mjs""", 0, True
  WScript.Sleep 3000
Loop
