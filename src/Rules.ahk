; 选文和时间计算只依赖参数，可以脱离界面单独测试。
class Rules {
    static Candidates(selected, lastText, avoidRepeat) {
        pool := [], others := []
        for item in selected {
            text := Trim(item)
            if text = ""
                throw Error("勾选项不能为空")
            pool.Push(text)
            if text != lastText
                others.Push(text)
        }
        if !pool.Length
            throw Error("请至少选择一条指令")
        return avoidRepeat && others.Length ? others : pool
    }

    static Choose(selected, lastText, avoidRepeat) {
        pool := this.Candidates(selected, lastText, avoidRepeat)
        return pool[Random(1, pool.Length)]
    }

    static DelayMs(seconds, jitter) {
        if !IsInteger(seconds) || seconds < 1 || seconds > 86400
            throw Error("间隔请输入 1 到 86400 秒")
        return seconds * 1000 + (jitter ? Random(1000, 5000) : 0)
    }

    ; 间隔从本轮开始计。执行超时时跳过积压，至少留半秒给下一轮。
    static NextAt(started, delay, finished) {
        return Max(started + delay, finished + 500)
    }
}
