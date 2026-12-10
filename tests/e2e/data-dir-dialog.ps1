# 数据目录演练助手：读取纸间的原生阻塞提示，或按下其中一个按钮。
# 只给测试用——产品代码里没有这个口子；任务对话框的按钮在 UIA 里是 Pane，不提供调用模式，所以按坐标点。
param([switch]$List, [string]$Press)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, IntPtr dwExtraInfo); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);' -Name M -Namespace Win

$T = [System.Windows.Automation.AutomationElement]
$cond = New-Object System.Windows.Automation.PropertyCondition($T::NameProperty, '纸间')
$win = $T::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if ($null -eq $win) { 'NO_DIALOG'; exit 0 }
# 对话框可能不在前台：先置顶，否则按坐标点会落到别的窗口上。
[Win.M]::SetWindowPos([IntPtr]$win.Current.NativeWindowHandle, [IntPtr]::new(-1), 0, 0, 0, 0, 0x0003) | Out-Null
Start-Sleep -Milliseconds 300

if ($List) {
  $items = @()
  foreach ($e in $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    $items += [pscustomobject]@{ type = $e.Current.ControlType.ProgrammaticName; name = $e.Current.Name }
  }
  [pscustomobject]@{ title = $win.Current.Name; items = $items } | ConvertTo-Json -Compress -Depth 4
  exit 0
}

$target = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($T::NameProperty, $Press)))
if ($null -eq $target) { 'NO_BUTTON'; exit 0 }
$r = $target.Current.BoundingRectangle
if ($r.Width -le 0) { 'NO_RECT'; exit 0 }
$saved = [System.Windows.Forms.Cursor]::Position
[Win.M]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null
Start-Sleep -Milliseconds 120
[Win.M]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
[Win.M]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
Start-Sleep -Milliseconds 120
[System.Windows.Forms.Cursor]::Position = $saved
'CLICKED'
