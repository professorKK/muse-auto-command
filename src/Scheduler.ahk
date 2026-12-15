; 只有记录坐标或运行任务时才开启计时器。
class Scheduler {
    __New(view, store, actions, options) {
        this.view := view
        this.store := store
        this.actions := actions
        this.point := options.point
        this.last := options.last
        this.sentAt := "--"
        this.mode := "idle"
        this.busy := false
        this.generation := 0
        this.timer := ObjBindMethod(this, "Tick")
    }

    Clock() => DllCall("GetTickCount64", "UInt64")
    Active() => this.mode != "idle"

    Save(*) {
        this.store.SaveOptions(this.view.ReadOptions())
    }

    Begin(mode, delay) {
        this.generation += 1
        this.mode := mode
        this.nextAt := this.Clock() + delay
        this.span := delay
        this.view.SetActive(true, this.point)
        SetTimer this.timer, 200
    }

    Record(*) {
        if this.Active() || this.busy
            return
        this.Begin("recording", 5000)
        this.view.status.Text := "请将鼠标移到输入框，倒计时结束后自动记录。"
    }

    Start(*) {
        if this.Active() || this.busy || !this.point
            return
        this.Save()
        this.Begin("running", 0)
    }

    Stop(reason) {
        SetTimer this.timer, 0
        this.mode := "idle"
        this.generation += 1
        this.view.SetActive(false, this.point)
        this.view.status.Text := reason
        this.view.timing.Text := "已停止  " FormatTime(, "HH:mm:ss")
        this.view.progress.Value := 0
    }

    Tick() {
        if !this.Active() || this.busy
            return
        remain := this.nextAt - this.Clock()
        if this.mode = "recording" {
            if remain > 0 {
                this.view.recordBtn.Text := Ceil(remain / 1000) " 秒后记录"
                return
            }
            this.point := this.actions.Capture()
            this.store.SavePoint(this.point)
            this.Stop("已记录。点击开始后立即执行第一轮。")
        } else if remain <= 0 {
            this.SendRound()
        } else {
            this.view.Countdown(remain, this.span, this.sentAt)
        }
    }

    SendRound() {
        ; 每次停止都会改变编号，旧任务即使被唤醒也不能继续按回车。
        id := this.generation
        stillRunning := () => this.mode = "running" && this.generation = id
        this.busy := true
        try {
            options := this.view.ReadOptions()
            delay := Rules.DelayMs(options.seconds, options.jitter)
            text := Rules.Choose(options.selected, this.last, options.avoid)
            started := this.Clock()
            this.view.status.Text := "正在输入，按 Esc 停止"
            if !this.actions.Execute(this.point, text, stillRunning)
                return
            this.last := text
            this.store.Write("last", text)
            this.view.history.Text := "上次输入  " text
            this.sentAt := FormatTime(, "HH:mm:ss")
            if !stillRunning.Call()
                return
            this.view.status.Text := "已按回车，等待下一轮。Esc 停止。"
            finished := this.Clock()
            this.nextAt := Rules.NextAt(started, delay, finished)
            this.span := this.nextAt - finished
        } catch as err {
            this.Stop(err.Message)
        } finally {
            this.busy := false
        }
    }
}
