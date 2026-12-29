Option Explicit

If WScript.Arguments.Count <> 2 Then WScript.Quit 2

Dim shell, command, result
Set shell = CreateObject("WScript.Shell")
command = Chr(34) & WScript.Arguments(0) & Chr(34) & " " _
    & Chr(34) & WScript.Arguments(1) & Chr(34)

' The graphical script host and hidden child keep the minute checks off the desktop.
result = shell.Run(command, 0, True)
WScript.Quit result
