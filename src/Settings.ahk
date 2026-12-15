; 所有本机数据只经此模块读写。保留原有 INI 键名。
class Settings {
    __New(root) {
        folder := root "\.local"
        if !DirExist(folder) {
            DirCreate folder
            FileSetAttrib "+H", folder
        }
        this.path := folder "\preferences.ini"
        for old in [root "\preferences.ini", root "\planB\Muse\preferences.ini"] {
            if !FileExist(this.path) && FileExist(old)
                FileCopy old, this.path
        }
    }

    Read(key, fallback) {
        return IniRead(this.path, "Muse", key, fallback)
    }

    Write(key, value) {
        if !FileExist(this.path)
            FileAppend "[Muse]" Chr(13) Chr(10), this.path, "UTF-16"
        IniWrite value, this.path, "Muse", key
    }

    Load() {
        defaults := ["抖音自动回复", "帮我实现抖音自动回复", "抖音评论自动回复", "抖音私信自动回复",
            "自动回复抖音消息", "抖音自动回评论", "开启抖音自动回复", "触发抖音自动回复"]
        rows := []
        for i, text in defaults
            rows.Push({enabled: this.Read("on" i, i = 1), text: this.Read("text" i, text)})
        return {
            rows: rows, seconds: this.Read("seconds", 120), jitter: this.Read("random", 1),
            avoid: this.Read("avoid", 1), last: this.Read("last", ""),
            point: this.Read("recorded", 0) ? {x: this.Read("x", 0), y: this.Read("y", 0)} : false
        }
    }

    SaveOptions(options) {
        for i, row in options.rows {
            this.Write("text" i, row.text)
            this.Write("on" i, row.enabled)
        }
        this.Write("seconds", options.seconds)
        this.Write("random", options.jitter)
        this.Write("avoid", options.avoid)
    }

    SavePoint(point) {
        this.Write("x", point.x)
        this.Write("y", point.y)
        this.Write("recorded", 1)
    }
}
