# Repository Guidelines

## Target Environment

Plan B runs on a plugged-in Windows laptop with two CPU cores and 4 GB of RAM. Keep the AutoHotkey v2 application lightweight. Preserve the single launch entry and fixed screen-coordinate workflow. Avoid browser dependencies and idle polling.

## Project Structure

- `启动.bat` locates AutoHotkey and launches `src/Main.ahk`.
- `src/View.ahk` owns GUI controls. `src/Scheduler.ahk` coordinates recording, execution, and cancellation.
- `src/Rules.ahk` handles text selection and timing calculations without GUI dependencies.
- `src/Actions.ahk` isolates desktop input. `src/Settings.ahk` manages local preferences and migration.
- `tests/Check.ahk` runs offline with simulated actions. `docs/` contains the classroom guide and change history.

## Development and Testing

No build is required. From PowerShell run `.\启动.bat --check` for syntax validation and the test suite. Add deterministic tests for selection and timing rules. Verify that stopping a task invalidates pending input. Keep test settings separate from personal settings.

For manual testing, record a point inside a blank Notepad document. Verify a single click, one text insertion and one Enter per round. Press Esc during the delay to verify cancellation. Starting a task triggers immediate input.

## Style and Releases

Every change to Plan B requires a version increment, including small UI fixes. Update MainView.Version in src/View.ahk and prepend a matching heading in docs/CHANGELOG.md using the format “## Plan B vX.Y.Z - YYYY-MM-DD”. Increment the patch number for fixes, the minor number for features, and the major number for incompatible changes. Run the self-check before delivery. Keep the program name and version in the native title bar only.

Use four-space indentation, descriptive names, and Chinese UI messages. Resolve files relative to the script directory. Keep personal settings and generated data in the ignored `.local/` directory. Update README.md and the classroom guide for workflow changes. Prepend dated entries to docs/CHANGELOG.md. Use concise Chinese commit summaries. Document automated and manual checks in pull requests.
