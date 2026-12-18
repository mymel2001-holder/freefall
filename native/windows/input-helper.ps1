# Freefall Windows input helper. Same JSON-lines protocol as the macOS helper.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy, mouseData; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool GetClipCursor(out RECT r);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void Mouse(uint flags, int data) {
    var i = new INPUT[1]; i[0].type = 0; i[0].u.mi.dwFlags = flags; i[0].u.mi.mouseData = data;
    if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) != 1) throw new Exception("Windows blocked the input (elevated window?)");
  }
  public static void Key(ushort vk, ushort scan, uint flags) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.wVk = vk; i[0].u.ki.wScan = scan; i[0].u.ki.dwFlags = flags;
    if (SendInput(1, i, Marshal.SizeOf(typeof(INPUT))) != 1) throw new Exception("Windows blocked the input (elevated window?)");
  }
}
'@
[void][Win]::SetProcessDPIAware()

$vk = @{ enter=13; tab=9; space=32; backspace=8; delete=46; escape=27; up=38; down=40; left=37; right=39; home=36; end=35
  pageup=33; pagedown=34; '-'=189; '='=187; '['=219; ']'=221; '\'=220; ';'=186; "'"=222; ','=188; '.'=190; '/'=191; '`'=192 }
foreach ($c in [char[]]'abcdefghijklmnopqrstuvwxyz0123456789') { $vk["$c"] = [int][char]::ToUpper($c) }
1..12 | ForEach-Object { $vk["f$_"] = 111 + $_ }
$mods = @{ cmd=91; ctrl=17; alt=18; shift=16 }
$buttons = @{ left=@(2,4); right=@(8,16); middle=@(32,64) }

function Position { $p = New-Object Win+POINT; [void][Win]::GetCursorPos([ref]$p); @{ x=$p.X; y=$p.Y } }
function Glide($x, $y, $ms) {
  $s = Position; $n = [Math]::Max(1, [int]($ms / 10))
  for ($i = 1; $i -le $n; $i++) {
    $t = $i / $n
    [void][Win]::SetCursorPos([int]($s.x + ($x - $s.x) * $t), [int]($s.y + ($y - $s.y) * $t)); Start-Sleep -Milliseconds 10
  }
  [void][Win]::SetCursorPos([int]$x, [int]$y)
  $e = Position
  if ([Math]::Abs($e.x - $x) -gt 4 -or [Math]::Abs($e.y - $y) -gt 4) { throw 'pointer_confined: The pointer did not reach the target' }
}
function PressKey($name, $modifiers) {
  if (-not $vk.ContainsKey($name)) { throw "Unsupported key: $name" }
  $held = @()
  try {
    foreach ($m in $modifiers) { [Win]::Key($mods[$m], 0, 0); $held += $mods[$m] }
    [Win]::Key($vk[$name], 0, 0); [Win]::Key($vk[$name], 0, 2)
  } finally { foreach ($h in $held) { [Win]::Key($h, 0, 2) } }
}
function State {
  $s = Position
  $clip = New-Object Win+RECT; [void][Win]::GetClipCursor([ref]$clip)
  $vw = [Win]::GetSystemMetrics(78); $vh = [Win]::GetSystemMetrics(79)
  $s.clipped = (($clip.Right - $clip.Left) -lt $vw -or ($clip.Bottom - $clip.Top) -lt $vh)
  $processId = [uint32]0; [void][Win]::GetWindowThreadProcessId([Win]::GetForegroundWindow(), [ref]$processId)
  $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
  if ($process) { $s.app = $process.ProcessName; $s.pid = [int]$processId }
  try {
    Add-Type -AssemblyName UIAutomationClient
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    $s.secureInput = [bool]$el.Current.IsPassword
    $s.focused = @{ role = $el.Current.ControlType.ProgrammaticName; subrole = ''; pid = $el.Current.ProcessId }
  } catch { }
  $s
}

while (($line = [Console]::In.ReadLine()) -ne $null) {
  $r = $null
  try {
    $r = $line | ConvertFrom-Json
    $result = @{}
    switch ($r.op) {
      'state' { $result = State }
      'move' { Glide $r.x $r.y $r.durationMs; $result = Position }
      'click' {
        Glide $r.x $r.y $r.durationMs
        $b = $buttons[$r.button]
        for ($i = 0; $i -lt [Math]::Min([int]$r.count, 3); $i++) { [Win]::Mouse($b[0], 0); Start-Sleep -Milliseconds 25; [Win]::Mouse($b[1], 0); Start-Sleep -Milliseconds 60 }
        $result = Position
      }
      'drag' {
        Glide $r.x $r.y $r.durationMs
        [Win]::Mouse(2, 0)
        try { Start-Sleep -Milliseconds 150; Glide $r.toX $r.toY ([Math]::Max([int]$r.durationMs, 400)); [Win]::Mouse(1, 0); Start-Sleep -Milliseconds 150 }
        finally { [Win]::Mouse(4, 0) }
        $result = Position
      }
      'scroll' {
        Glide $r.x $r.y $r.durationMs
        if ($r.dy) { [Win]::Mouse(0x800, [int](-$r.dy * 1.2)) }
        if ($r.dx) { [Win]::Mouse(0x1000, [int]($r.dx * 1.2)) }
        $result = Position
      }
      'key' { PressKey $r.key $r.modifiers }
      'type' {
        foreach ($ch in ($r.text -replace "`r`n", "`n").ToCharArray()) {
          if ($ch -eq "`n") { PressKey 'enter' @('shift') }
          elseif ($ch -eq "`t") { PressKey 'tab' @() }
          else { [Win]::Key(0, [uint16]$ch, 4); [Win]::Key(0, [uint16]$ch, 6) }
          Start-Sleep -Milliseconds 4
        }
      }
      'release_all' { [Win]::Mouse(4, 0); foreach ($m in $mods.Values) { [Win]::Key($m, 0, 2) } }
      default { throw 'Unknown operation' }
    }
    $result.id = $r.id; $result.ok = $true
    [Console]::WriteLine(($result | ConvertTo-Json -Compress -Depth 4))
  } catch {
    $code = 'failed'; $message = $_.Exception.Message
    if ($message -like 'pointer_confined*') { $code = 'pointer_confined' }
    [Console]::WriteLine((@{ id = $r.id; ok = $false; code = $code; error = $message } | ConvertTo-Json -Compress))
  }
}
