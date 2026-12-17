<#
  Looks at and moves the window of one running SSHTermaq (found by its exe path), for ../backdrop.mjs and ../focus.mjs (Windows).
  Commands run in order, separated by commas: place, minimize, maximize, restore, capture:<png>, menu:<altspace|taskbar>,
  syscommand:<hex>, away (to a window of this script and back, as with Alt+Tab; away:<x>;<y> comes back with a click there), type:<text> (real key strokes, only
  while the app is in front). Each prints one line of JSON. Only the window's own area of the screen is captured.
#>
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Do)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing @'
using System; using System.Runtime.InteropServices;
public static class StWin {
  public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  // Windows lets only the program in front hand over the front: join its input queue for the moment of the switch.
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out System.Drawing.Point p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  public static void Click(int x, int y) {
    System.Drawing.Point was; GetCursorPos(out was);
    SetCursorPos(x, y); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(150); SetCursorPos(was.X, was.Y);
  }
  public static bool Switch(IntPtr h) {
    uint pid, front = GetWindowThreadProcessId(GetForegroundWindow(), out pid), me = GetCurrentThreadId();
    bool on = front != me && AttachThreadInput(me, front, true);
    BringWindowToTop(h); SetForegroundWindow(h);
    if (on) AttachThreadInput(me, front, false);
    return GetForegroundWindow() == h;
  }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetStyle(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowExW(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("dwmapi.dll", EntryPoint="DwmGetWindowAttribute")] public static extern int DwmGetInt(IntPtr h, int a, out int r, int s);
}
'@
[void][StWin]::SetProcessDPIAware()
$p = Get-Process SSHTermaq | Where-Object { $_.Path -eq $Exe -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { throw "no window of $Exe" }
$h = $p.MainWindowHandle

function Test-Menu {
  $m = [IntPtr]::Zero
  while (($m = [StWin]::FindWindowExW([IntPtr]::Zero, $m, '#32768', $null)) -ne [IntPtr]::Zero) {
    $owner = [uint32]0
    [void][StWin]::GetWindowThreadProcessId($m, [ref]$owner)
    if ($owner -eq $p.Id -and [StWin]::IsWindowVisible($m)) { return $true }
  }
  $false
}

foreach ($step in $Do -split ',') {
  $what, $arg = $step -split ':', 2
  $out = [ordered]@{ step = $what }
  switch ($what) {
    'place' { [void][StWin]::ShowWindow($h, 9); [void][StWin]::SetWindowPos($h, [IntPtr](-1), 200, 120, 1200, 760, 0x40); [void][StWin]::SetForegroundWindow($h) }
    'minimize' { [void][StWin]::ShowWindow($h, 6) }
    'maximize' { [void][StWin]::ShowWindow($h, 3) }
    'restore' { [void][StWin]::ShowWindow($h, 9); for ($i = 0; $i -lt 10 -and -not [StWin]::Switch($h); $i++) { Start-Sleep -Milliseconds 100 } }
    'syscommand' { [void][StWin]::PostMessageW($h, 0x112, [IntPtr][Convert]::ToInt32($arg, 16), [IntPtr]::Zero) }
    'away' {
      $form = New-Object System.Windows.Forms.Form -Property @{ Text = 'SSHTermaq focus check'; Width = 320; Height = 120; TopMost = $true }
      $form.Show(); $form.Activate()
      [void][StWin]::Switch($form.Handle)
      1..10 | ForEach-Object { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }
      $out.left = [StWin]::GetForegroundWindow() -eq $form.Handle
      if ($arg) {
        # Back with a click at this place of the window (pixels from its top left corner: x;y).
        $r = New-Object StWin+RECT; [void][StWin]::DwmGetWindowAttribute($h, 9, [ref]$r, 16)
        $x, $y = $arg -split ';'
        [StWin]::Click($r.L + [int]$x, $r.T + [int]$y)
      } else { $out.back = [StWin]::Switch($h) }
      Start-Sleep -Milliseconds 400
      $form.Close()
    }
    'type' {
      $out.typed = [StWin]::GetForegroundWindow() -eq $h
      if ($out.typed) { [System.Windows.Forms.SendKeys]::SendWait($arg) }
    }
    'menu' {
      # What Windows sends for Alt+Space, and the taskbar for its window menu; then WM_CANCELMODE closes it.
      if ($arg -eq 'altspace') { [void][StWin]::PostMessageW($h, 0x112, [IntPtr]0xF100, [IntPtr]0x20) }
      else { [void][StWin]::PostMessageW($h, 0x313, [IntPtr]::Zero, [IntPtr](300 -bor (300 -shl 16))) }
      Start-Sleep -Milliseconds 600
      $out.menu = Test-Menu
      [void][StWin]::PostMessageW($h, 0x1F, [IntPtr]::Zero, [IntPtr]::Zero)
    }
  }
  Start-Sleep -Milliseconds 700
  if ($what -eq 'capture') {
    $r = New-Object StWin+RECT
    [void][StWin]::DwmGetWindowAttribute($h, 9, [ref]$r, 16)
    $b = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.CopyFromScreen($r.L, $r.T, 0, 0, $b.Size)
    # Brightness (0..255) along a free column of the sidebar and a free stretch of the title bar.
    $bright = { param($x, $y) $c = $b.GetPixel($x, $y); [int](0.2126 * $c.R + 0.7152 * $c.G + 0.0722 * $c.B) }
    $side = 1..8 | ForEach-Object { & $bright 240 ([int]($b.Height * (0.45 + 0.05 * $_))) }
    $title = 1..8 | ForEach-Object { & $bright ([int]($b.Width * (0.3 + 0.05 * $_))) 8 }
    $out.sidebar = @($side | Measure-Object -Minimum -Maximum | ForEach-Object { [int]$_.Minimum; [int]$_.Maximum })
    $out.titlebar = @($title | Measure-Object -Minimum -Maximum | ForEach-Object { [int]$_.Minimum; [int]$_.Maximum })
    $b.Save($arg); $g.Dispose(); $b.Dispose()
  }
  $v = 0
  [void][StWin]::DwmGetInt($h, 20, [ref]$v, 4); $out.dark = $v -ne 0
  $v = 0
  [void][StWin]::DwmGetInt($h, 38, [ref]$v, 4); $out.backdrop = $v
  $out.sysmenu = ([StWin]::GetStyle($h, -16).ToInt64() -band 0x80000L) -ne 0
  $out.maximized = [StWin]::IsZoomed($h); $out.minimized = [StWin]::IsIconic($h)
  $out.foreground = [StWin]::GetForegroundWindow() -eq $h
  $out | ConvertTo-Json -Compress
}
