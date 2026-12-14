# Windows PowerShell 5.1 / PowerShell 7
# 用法：.\git-update.ps1 修复 CAN 通道分配
#       .\git-update.ps1 "修复 CAN 通道分配"
# 在当前工作目录执行 git add .，提交全部已暂存的内容，不推送。
$ErrorActionPreference = 'Stop'
$description = ($args -join ' ').Trim()
if (-not $description) {
    Write-Host '用法：.\git-update.bat 更新内容'
    Write-Host '例如：.\git-update.ps1 修复 CAN 通道分配'
    exit 1
}

$message = (Get-Date -Format 'yyMMdd') + ': ' + $description
git add .
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

git diff --cached --quiet
$diffCode = $LASTEXITCODE
if ($diffCode -eq 0) {
    Write-Host '没有需要提交的改动，已跳过。'
    exit 0
}
# 1 表示有改动，其他非零值表示检查失败。
if ($diffCode -ne 1) { exit $diffCode }

git commit -m $message
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "已提交：$message"
exit 0
