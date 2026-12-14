# Repository Guidelines

## Target Environment

Assume Muse and Douyin run continuously in Chrome on a local laptop with two CPU cores and 4 GB of RAM. It stays plugged in with system sleep disabled. Cloud desktops are currently out of scope. Prioritize low memory and CPU use. Prefer event-driven checks and site-specific tab protection. Keep Chrome Memory Saver available for unrelated tabs.

## Project Structure

This Chrome Manifest V3 extension runs directly from the repository root.

- `manifest.json` declares permissions, entry points, and icons from `icons/`.
- `background.js` schedules sends, persists task state, and manages tab protection. `keepalive.js` identifies protected Muse and Douyin sites.
- `content.js` runs on Muse pages. It checks the conversation and draft, fills the input, and reports submission results.
- `popup.html` and `popup.js` define the settings and task status UI.
- `tests/` contains Node.js tests for scheduling and page interactions.

## Local Development and Checks

No build or package installation is required. In Chrome, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the directory containing `manifest.json`. After edits, reload the extension and refresh open Muse tabs.

Run these commands from the repository root with Node.js 24:

- `node --test` runs the full suite.
- `node --test tests/scheduler.test.js` isolates scheduling behavior.
- `node --check content.js` checks syntax without executing browser code. Repeat for each changed script.

## Coding Style

Use two-space indentation, single-quoted JavaScript strings, semicolons, and camelCase names. Prefer `const` and use `let` for reassignment. Keep user-facing messages in Chinese. Follow the surrounding code style. The repository has no configured formatter or linter.

## Testing Guidelines

Name tests `tests/<feature>.test.js`. Use `node:test`, `node:assert/strict`, and `node:vm` with simulated Chrome APIs and DOM elements. No coverage threshold is configured.

For scheduling changes, verify that refresh preserves the deadline, duplicate wakeups send once, and stopping rejects stale requests. For submission changes, cover existing drafts and uncertain click results. Use a dedicated test conversation for manual checks. Clicking **开始** immediately attempts a real send.

## Commits and Pull Requests

History uses concise Chinese summaries. Follow the release commit pattern, for example `v15.7 修复网页刷新导致定时任务暂停的问题`. For releases, synchronize the version in `manifest.json`, `popup.html`, and `安装说明.txt`. Prepend a `## vX.Y - YYYY-MM-DD` entry to `CHANGELOG.md`.

In pull requests, describe the behavior change, link relevant issues, and report automated and manual checks separately. Include screenshots for popup changes and explain any new permissions.
