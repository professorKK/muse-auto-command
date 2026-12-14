#Requires AutoHotkey v2.0
#SingleInstance Force
SetWorkingDir A_ScriptDir
CoordMode "Mouse", "Screen"  ; 全局屏幕坐标，拖动界面不影响记录和点击位置

iniFile := A_ScriptDir "\设置.ini"
intervalSec := 60
clickX := 0
clickY := 0
try intervalSec := Integer(IniRead(iniFile, "设置", "间隔秒数", "60"))
try clickX := Integer(IniRead(iniFile, "设置", "横坐标", "0"))
try clickY := Integer(IniRead(iniFile, "设置", "纵坐标", "0"))
if (intervalSec < 1)
    intervalSec := 60

running := false
busy := false
counting := false
countLeft := 0
totalMs := intervalSec * 1000
startTick := 0
nextTick := 0

myGui := Gui(, "定时点击 v3")
myGui.SetFont("s10", "Microsoft YaHei UI")
myGui.AddText("w330", "鼠标定期去指定位置点击")
coordText := myGui.AddText("w330", "")
recordBtn := myGui.AddButton("w330 h32", "记录坐标（点后倒数 5 秒自动记录）")
recordBtn.OnEvent("Click", RecordDelayed)
myGui.AddText("w120", "间隔（秒）：")
intervalEdit := myGui.AddEdit("x+8 yp-3 w110 Number", intervalSec)
myGui.AddUpDown("Range1-86400", intervalSec)
startBtn := myGui.AddButton("xm w160 h36", "开始")
startBtn.OnEvent("Click", StartClick)
stopBtn := myGui.AddButton("x+10 w160 h36 Disabled", "停止")
stopBtn.OnEvent("Click", (*) => StopClick("已停止"))
progressBar := myGui.AddProgress("xm w330 h20 Range0-100", 0)
nowText := myGui.AddText("w330", "当前时间：")
nextText := myGui.AddText("w330", "下次执行：未开始")
statusText := myGui.AddText("w330", "状态：等待开始，Esc 紧急停止")
exitBtn := myGui.AddButton("w330 h32", "退出")
exitBtn.OnEvent("Click", (*) => ExitApp())
myGui.OnEvent("Close", (*) => ExitApp())

UpdateCoordText()
myGui.Show("w370")
SetTimer Tick, 200

UpdateCoordText() {
    global coordText, clickX, clickY
    if (clickX = 0 && clickY = 0)
        coordText.Value := "点击坐标：未记录"
    else
        coordText.Value := "点击坐标：" clickX ", " clickY
}

SaveSettings() {
    global iniFile, intervalSec, clickX, clickY
    IniWrite intervalSec, iniFile, "设置", "间隔秒数"
    IniWrite clickX, iniFile, "设置", "横坐标"
    IniWrite clickY, iniFile, "设置", "纵坐标"
}

RecordDelayed(*) {
    global statusText, recordBtn, counting, countLeft
    if (counting)
        return
    counting := true
    countLeft := 5
    recordBtn.Enabled := false
    recordBtn.Text := "5 秒后记录，请把鼠标放到目标位置"
    statusText.Value := "状态：倒数 5，请把鼠标放到目标位置"
    SetTimer CountDown, 1000
}

CountDown() {
    global statusText, recordBtn, counting, countLeft
    countLeft -= 1
    if (countLeft > 0) {
        recordBtn.Text := countLeft " 秒后记录，请把鼠标放到目标位置"
        statusText.Value := "状态：倒数 " countLeft "，请把鼠标放到目标位置"
        return
    }
    SetTimer CountDown, 0
    counting := false
    recordBtn.Enabled := true
    recordBtn.Text := "记录坐标（点后倒数 5 秒自动记录）"
    RecordCoord()
}

RecordCoord(*) {
    global clickX, clickY, statusText
    MouseGetPos &mx, &my
    clickX := mx
    clickY := my
    UpdateCoordText()
    SaveSettings()
    statusText.Value := "状态：坐标已记录 " clickX ", " clickY
}

StartClick(*) {
    global running, intervalSec, intervalEdit, clickX, clickY, totalMs, startTick, nextTick
    global startBtn, stopBtn, statusText, progressBar
    if (running)
        return
    if (clickX = 0 && clickY = 0) {
        MsgBox "请先点「记录坐标」，倒数 5 秒内把鼠标放到目标位置。", "定时点击 v3"
        return
    }
    intervalSec := Integer(intervalEdit.Value)
    if (intervalSec < 1)
        intervalSec := 1
    intervalEdit.Value := intervalSec
    SaveSettings()
    totalMs := intervalSec * 1000
    startTick := A_TickCount
    nextTick := startTick + totalMs
    running := true
    startBtn.Enabled := false
    stopBtn.Enabled := true
    progressBar.Value := 0
    statusText.Value := "状态：运行中，每 " intervalSec " 秒点击一次"
}

StopClick(reason) {
    global running, startBtn, stopBtn, statusText, nextText, progressBar
    running := false
    startBtn.Enabled := true
    stopBtn.Enabled := false
    progressBar.Value := 0
    nextText.Value := "下次执行：未开始"
    statusText.Value := "状态：" reason
}

Tick() {
    global running, busy, nextTick, totalMs, startTick, clickX, clickY
    global nowText, nextText, statusText, progressBar
    nowText.Value := "当前时间：" FormatTime(A_Now, "yyyy-MM-dd HH:mm:ss")
    if (!running || busy)
        return
    remain := nextTick - A_TickCount
    if (remain <= 0) {
        busy := true
        Click clickX, clickY
        ; 点击后从现在重新计时，避免积压疯狂点击
        startTick := A_TickCount
        nextTick := startTick + totalMs
        remain := totalMs
        busy := false
        statusText.Value := "状态：已点击，等待下一次"
    }
    progressBar.Value := Round((totalMs - remain) / totalMs * 100)
    remainSec := Ceil(remain / 1000)
    nextText.Value := "下次执行：" FormatTime(DateAdd(A_Now, remainSec, "Seconds"), "HH:mm:ss") "（剩余 " remainSec " 秒）"
}

Esc::StopClick("已紧急停止")
