#Requires AutoHotkey v2.0
#SingleInstance Ignore
#Include Rules.ahk
#Include Settings.ahk
#Include Actions.ahk
#Include View.ahk
#Include Scheduler.ahk

; 从任意工作目录启动都使用同一份配置。
CoordMode "Mouse", "Screen"
SplitPath A_ScriptDir, , &projectRoot
store := Settings(projectRoot)
options := store.Load()
view := MainView(options)
session := Scheduler(view, store, DesktopActions(), options)
view.Bind(session)
view.window.Show("w442")
OnExit ObjBindMethod(session, "Save")

#HotIf session.Active()
Esc::session.Stop("已紧急停止，请核对草稿或上一条消息")
#HotIf
