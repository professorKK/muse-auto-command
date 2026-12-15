; 界面负责收集选项和显示状态。定时与输入流程由 Scheduler 管理。
class MainView {
    static Version := "1.0.2"

    __New(options) {
        win := Gui(, "Muse 自动回复 · Plan B  v" MainView.Version)
        this.window := win
        win.BackColor := "F3F7FD"
        win.MarginX := 16
        win.MarginY := 10
        win.SetFont("s10 Norm c213950", "Microsoft YaHei UI")
        this.allBtn := win.AddButton("xm ym w100 h26", "全选")
        this.countLabel := win.AddText("x+12 yp+4 w290")
        this.rows := []
        for row in options.rows {
            check := win.AddCheckbox("xm y+8 w20 h22 Checked" row.enabled)
            field := win.AddEdit("x+6 yp-2 w384 h25", row.text)
            this.rows.Push({check: check, field: field})
        }
        win.AddText("xm y+13 w78", "间隔（秒）")
        this.seconds := win.AddEdit("x+4 yp-3 w72 Number", options.seconds)
        this.jitter := win.AddCheckbox("x+12 yp+3 w123 Checked" options.jitter, "随机加 1–5 秒")
        this.avoid := win.AddCheckbox("x+4 yp w125 Checked" options.avoid, "避免连续重复")
        this.recordBtn := win.AddButton("xm y+10 w185 h30", "5 秒后记录输入框坐标")
        this.coords := win.AddText("x+10 yp+5 w215")
        this.progress := win.AddProgress("xm y+10 w410 h10 c1677E8", 0)
        this.timing := win.AddText("xm y+8 w410", "尚未运行")
        this.history := win.AddText("xm y+5 w410", "上次输入  " options.last)
        this.status := win.AddText("xm y+5 w410 h40 c155189", "固定坐标单击 → 输入文字 → 回车。请保持输入框无遮挡。")
        this.go := win.AddButton("xm y+0 w196 h36", "开始 · 立即发送")
        this.stopBtn := win.AddButton("x+10 yp w204 h36 Disabled", "停止  Esc")
        this.SetActive(false, options.point)
        this.RefreshCount()
    }

    Bind(controller) {
        this.save := ObjBindMethod(controller, "Save")
        changed := ObjBindMethod(this, "Changed")
        for row in this.rows {
            row.check.OnEvent("Click", changed)
            row.field.OnEvent("Change", changed)
        }
        this.seconds.OnEvent("Change", changed)
        this.jitter.OnEvent("Click", changed)
        this.avoid.OnEvent("Click", changed)
        this.allBtn.OnEvent("Click", ObjBindMethod(this, "ToggleAll"))
        this.recordBtn.OnEvent("Click", ObjBindMethod(controller, "Record"))
        this.go.OnEvent("Click", ObjBindMethod(controller, "Start"))
        this.stopBtn.OnEvent("Click", (*) => controller.Stop("已停止"))
        this.window.OnEvent("Close", (*) => ExitApp())
    }

    ReadOptions() {
        rows := [], selected := []
        for row in this.rows {
            rows.Push({enabled: row.check.Value, text: row.field.Value})
            if row.check.Value
                selected.Push(row.field.Value)
        }
        return {rows: rows, selected: selected, seconds: this.seconds.Value,
            jitter: this.jitter.Value, avoid: this.avoid.Value}
    }

    Changed(*) {
        this.RefreshCount()
        SetTimer this.save, -600
    }

    RefreshCount() {
        n := 0
        for row in this.rows
            n += row.check.Value
        this.allBtn.Text := n = this.rows.Length ? "取消全选" : "全选"
        this.countLabel.Text := n = 1 ? "固定发送 1 条" : "已选 " n " 条 · 随机发送"
    }

    ToggleAll(*) {
        value := this.allBtn.Text = "全选"
        for row in this.rows
            row.check.Value := value
        this.Changed()
    }

    SetActive(active, point) {
        this.go.Enabled := !active && !!point
        this.recordBtn.Enabled := !active
        this.stopBtn.Enabled := active
        this.recordBtn.Text := "5 秒后记录输入框坐标"
        this.coords.Text := point ? "点击位置  " point.x ", " point.y : "尚未记录"
    }

    Countdown(remain, span, sentAt) {
        seconds := Ceil(remain / 1000)
        nextTime := FormatTime(DateAdd(A_Now, seconds, "Seconds"), "HH:mm:ss")
        this.progress.Value := Max(0, 100 - Round(100 * remain / Max(1, span)))
        this.timing.Text := "上次 " sentAt "    下次 " nextTime "    剩余 " seconds " 秒"
    }
}
