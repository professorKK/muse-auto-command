#Requires AutoHotkey v2.0
#Include ..\src\Rules.ahk
#Include ..\src\Settings.ahk
#Include ..\src\View.ahk
#Include ..\src\Scheduler.ahk

; 测试不加载 Actions.ahk，所有输入只记录在内存中。
class FakeActions {
    sent := []
    Capture() => {x: 120, y: 80}

    Execute(point, text, stillRunning) {
        if this.HasOwnProp("onInput")
            this.onInput.Call()
        if !stillRunning.Call()
            return false
        this.sent.Push(text)
        return true
    }
}

AssertTrue(condition, message) {
    if !condition
        throw Error(message)
    FileAppend "通过 · " message Chr(10), "*", "UTF-8"
}

CheckRules() {
    pool := Rules.Candidates(["甲", "乙", "甲"], "甲", true)
    AssertTrue(pool.Length = 1 && pool[1] = "乙", "排除上次文案的所有副本")
    AssertTrue(Rules.Choose(["甲"], "甲", true) = "甲", "仅选一条时仍可重复")
    AssertTrue(Rules.Candidates(["甲", "乙"], "甲", false).Length = 2, "关闭去重保留所有选项")
    AssertTrue(Rules.DelayMs(10, false) = 10000, "固定间隔")
    Loop 50 {
        delay := Rules.DelayMs(10, true)
        if delay < 11000 || delay > 15000
            throw Error("随机加时越界")
    }
    AssertTrue(Rules.NextAt(0, 10000, 20000) = 20500, "超时不连续补发")
    for invalid in [[], [" "]] {
        rejected := false
        try Rules.Choose(invalid, "", true)
        catch Error
            rejected := true
        AssertTrue(rejected, "拒绝无效文案")
    }
}

CheckTitle(win) {
    log := FileRead(A_ScriptDir "\..\docs\CHANGELOG.md", "UTF-8")
    pattern := "m)^## Plan B v(\d+\.\d+\.\d+) - \d{4}-\d{2}-\d{2}\s*$"
    if !RegExMatch(log, pattern, &latest)
        throw Error("缺少 Plan B 版本记录")
    AssertTrue(win.Title == "Muse 自动回复 · Plan B  v" latest[1], "窗口标题与更新记录版本一致")
    if RegExMatch(log, pattern, &previous, latest.Pos + latest.Len)
        AssertTrue(VerCompare(latest[1], previous[1]) > 0, "新版本号高于上一版")
    for ctrl in win {
        if ctrl.Type = "Text" && InStr(ctrl.Text, "Muse 自动回复")
            throw Error("窗口内存在重复标题")
    }
}

CheckFlow() {
    ; 每次使用单独的临时目录，绝不读取课堂演示者的个人设置。
    root := A_Temp "\MuseCheck-" DllCall("GetCurrentProcessId") "-" A_TickCount
    DirCreate root
    try {
        store := Settings(root)
        options := store.Load()
        view := MainView(options)
        actions := FakeActions()
        session := Scheduler(view, store, actions, options)
        view.Bind(session)
        view.window.Show("Hide")
        CheckTitle(view.window)
        view.ToggleAll()
        AssertTrue(view.ReadOptions().selected.Length = 8, "全选八条")
        view.ToggleAll()
        view.rows[1].check.Value := 1
        view.rows[1].field.Value := "课堂测试"
        view.jitter.Value := 0
        session.Record()
        session.nextAt := 0
        session.Tick()
        AssertTrue(view.go.Enabled && store.Load().point.x = 120, "记录坐标并启用开始按钮")
        session.Start()
        session.Tick()
        session.Tick()
        AssertTrue(actions.sent.Length = 1 && actions.sent[1] = "课堂测试", "立即执行一轮，倒计时期间不重复")
        AssertTrue(store.Load().last = "课堂测试", "中文配置保存与读取")
        actions.onInput := () => session.Stop("模拟 Esc")
        session.nextAt := 0
        session.Tick()
        AssertTrue(!session.Active() && actions.sent.Length = 1, "中途停止取消剩余操作")
        SetTimer view.save, 0
        view.window.Destroy()
    } finally {
        if FileExist(root "\.local\preferences.ini")
            FileDelete root "\.local\preferences.ini"
        if DirExist(root "\.local")
            DirDelete root "\.local"
        DirDelete root
    }
}

try {
    CheckRules()
    CheckFlow()
} catch as err {
    FileAppend "失败 · " err.Message "  " err.File "  " err.Line "  " err.Extra Chr(10), "**", "UTF-8"
    ExitApp 1
}
ExitApp 0
