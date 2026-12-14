#Requires AutoHotkey v2.0
#SingleInstance Ignore
SetWorkingDir A_ScriptDir
CoordMode "Mouse", "Screen"
ini := A_ScriptDir "\preferences.ini"
running := false, busy := false, recording := 0, generation := 0
nextAt := 0, span := 1, sentAt := "--"
xPos := Saved("x", 0), yPos := Saved("y", 0), recorded := Saved("recorded", 0)
last := Saved("last", "")
presets := ["抖音自动回复","帮我实现抖音自动回复","抖音评论自动回复","抖音私信自动回复","自动回复抖音消息","抖音自动回评论","开启抖音自动回复","触发抖音自动回复"]
app := Gui(, "Muse 自动回复   /   Plan B")
app.BackColor := "F3F7FD"
app.SetFont("s10", "Microsoft YaHei UI")
app.MarginX := 16
app.MarginY := 10
app.SetFont("s14 Bold c15498A")
app.AddText("w410", "Muse 自动回复    ·    Plan B")
app.SetFont("s10 Norm c213950")
allBtn := app.AddButton("xm y+8 w100 h26", "全选")
allBtn.OnEvent("Click", ToggleAll)
countLabel := app.AddText("x+12 yp+4 w290", "")
checks := [], edits := []
for i, value in presets {
    checks.Push(app.AddCheckbox("xm y+8 w20 h22 Checked" Saved("on" i, i = 1)))
    edits.Push(app.AddEdit("x+6 yp-2 w384 h25", Saved("text" i, value)))
    checks[i].OnEvent("Click", Changed)
    edits[i].OnEvent("Change", Changed)
}
app.AddText("xm y+13 w78", "间隔（秒）")
secs := app.AddEdit("x+4 yp-3 w72 Number", Saved("seconds", 120))
secs.OnEvent("Change", Changed)
jitter := Option("x+12 yp+3 w123", "随机加 1–5 秒", "random", 1)
avoid := Option("x+4 yp w125", "避免连续重复", "avoid", 1)
recordBtn := app.AddButton("xm y+10 w185 h30", "5 秒后记录输入框坐标")
recordBtn.OnEvent("Click", Record)
coords := app.AddText("x+10 yp+5 w215", "")
progress := app.AddProgress("xm y+10 w410 h7 c1677E8", 0)
timing := app.AddText("xm y+8 w410", "尚未运行")
history := app.AddText("xm y+5 w410", "上次输入  " last)
status := app.AddText("xm y+5 w410 h40 c155189", "固定坐标单击 → 输入文字 → 回车。请保持输入框无遮挡。")
go := app.AddButton("xm y+0 w196 h36 Disabled", "开始 · 立即发送")
go.OnEvent("Click", Start)
stopBtn := app.AddButton("x+10 yp w204 h36 Disabled", "停止  Esc")
stopBtn.OnEvent("Click", (*) => Stop("已停止"))
app.OnEvent("Close", (*) => ExitApp())
UpdateLabels()
go.Enabled := recorded
if A_Args.Length && A_Args[1] = "--check" {
    app.Show("Hide")
    secs.Value := 120
    for i, box in checks
        box.Value := i <= 2
    edits[1].Value := last := "甲"
    edits[2].Value := "乙"
    avoid.Value := 1
    if Choose() != "乙"
        ExitApp 2
    checks[2].Value := 0
    if Choose() != "甲"
        ExitApp 3
    ExitApp 0
}
app.Show("w442")
SetTimer Tick, 200
OnExit Persist

#HotIf running || recording
Esc::Stop("已紧急停止，请核对草稿或上一条消息")
#HotIf

Saved(key, fallback) {
    global ini
    return IniRead(ini, "Muse", key, fallback)
}
Save(key, value) {
    global ini
    if !FileExist(ini)
        FileAppend "[Muse]" Chr(13) Chr(10), ini, "UTF-16"
    IniWrite value, ini, "Muse", key
}
Option(pos, title, key, def) {
    global app
    box := app.AddCheckbox(pos " Checked" Saved(key, def), title)
    box.OnEvent("Click", Changed)
    return box
}
Persist(*) {
    global edits, checks, secs, jitter, avoid
    for i, edit in edits {
        Save("text" i, edit.Value)
        Save("on" i, checks[i].Value)
    }
    for key, ctrl in Map("seconds", secs, "random", jitter, "avoid", avoid)
        Save(key, ctrl.Value)
}
Changed(*) {
    UpdateLabels()
    SetTimer Persist, -600
}
UpdateLabels() {
    global checks, countLabel, allBtn, coords, recorded, xPos, yPos
    n := 0
    for box in checks
        n += box.Value
    countLabel.Text := n = 1 ? "固定发送 1 条" : "已选 " n " 条 · 随机发送"
    allBtn.Text := n = 8 ? "取消全选" : "全选"
    coords.Text := recorded ? "点击位置  " xPos ", " yPos : "尚未记录"
}
ToggleAll(*) {
    global allBtn, checks
    value := allBtn.Text = "全选"
    for box in checks
        box.Value := value
    Changed()
}
Choose() {
    global checks, edits, last, avoid, secs
    if !IsInteger(secs.Value) || secs.Value < 1 || secs.Value > 86400
        throw Error("间隔请输入 1 到 86400 秒")
    pool := [], other := []
    for i, box in checks {
        if !box.Value
            continue
        value := Trim(edits[i].Value)
        if value = ""
            throw Error("勾选项不能为空")
        pool.Push(value)
        if value != last
            other.Push(value)
    }
    if !pool.Length
        throw Error("请至少选择一条指令")
    if avoid.Value && other.Length
        pool := other
    return pool[Random(1, pool.Length)]
}
Record(*) {
    global recording, recordBtn, status, go, stopBtn
    recording := Clock() + 5000
    go.Enabled := false
    recordBtn.Enabled := false
    stopBtn.Enabled := true
    status.Text := "请将鼠标移到输入框，倒计时结束后自动记录。"
}
Clock() => DllCall("GetTickCount64", "UInt64")

Start(*) {
    global running, recording, busy, recorded, generation, go, stopBtn, recordBtn, nextAt
    if running || recording || busy || !recorded
        return
    Persist()
    running := true
    generation += 1
    go.Enabled := recordBtn.Enabled := false
    stopBtn.Enabled := true
    nextAt := Clock()
}
Stop(reason) {
    global running, recording, generation, go, recorded, recordBtn, stopBtn, status, timing, progress
    running := false
    generation += 1
    recording := 0
    go.Enabled := recorded
    recordBtn.Enabled := true
    recordBtn.Text := "5 秒后记录输入框坐标"
    stopBtn.Enabled := false
    status.Text := reason
    timing.Text := "已停止  " FormatTime(, "HH:mm:ss")
    progress.Value := 0
}
SendRound() {
    global running, generation, busy, last, sentAt, history, status, secs, jitter, nextAt, span, xPos, yPos
    id := generation
    busy := true
    try {
        text := Choose()
        delay := secs.Value * 1000 + (jitter.Value ? Random(1000, 5000) : 0)
        started := Clock()
        status.Text := "正在输入，按 Esc 停止"
        if !running || id != generation
            return
        Click xPos, yPos
        Sleep 500
        if !running || id != generation
            return
        SendText text
        Sleep 500
        if !running || id != generation
            return
        Send "{Enter}"
        last := text
        Save("last", last)
        history.Text := "上次输入  " last
        sentAt := FormatTime(, "HH:mm:ss")
        if !running || id != generation
            return
        status.Text := "已按回车，等待下一轮。Esc 停止。"
        nextAt := Max(started + delay, Clock() + 500)
        span := nextAt - Clock()
    } catch as err {
        Stop(err.Message)
    } finally {
        busy := false
    }
}
Tick() {
    global recording, recordBtn, xPos, yPos, recorded, running, busy, nextAt, progress, span, timing, sentAt
    if recording {
        left := Ceil((recording - Clock()) / 1000)
        if left > 0 {
            recordBtn.Text := left " 秒后记录"
            return
        }
        MouseGetPos &xPos, &yPos
        recorded := 1
        Save("x", xPos)
        Save("y", yPos)
        Save("recorded", 1)
        UpdateLabels()
        Stop("已记录。点击开始后立即执行第一轮。")
        return
    }
    if !running || busy
        return
    remain := nextAt - Clock()
    if remain <= 0
        return SendRound()
    seconds := Ceil(remain / 1000)
    progress.Value := Max(0, 100 - Round(100 * remain / Max(1, span)))
    timing.Text := "上次 " sentAt "    下次 " FormatTime(DateAdd(A_Now, seconds, "Seconds"), "HH:mm:ss") "    剩余 " seconds " 秒"
}
