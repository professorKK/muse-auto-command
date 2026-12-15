; 只有此模块使用真实鼠标和键盘。坐标以整个屏幕为基准。
class DesktopActions {
    Capture() {
        MouseGetPos &x, &y
        return {x: x, y: y}
    }

    Execute(point, text, stillRunning) {
        if !stillRunning.Call()
            return false
        Click point.x, point.y
        Sleep 500
        if !stillRunning.Call()
            return false
        SendText text
        Sleep 500
        if !stillRunning.Call()
            return false
        Send "{Enter}"
        return true
    }
}
