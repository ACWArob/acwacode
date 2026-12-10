#!/bin/bash
# launchd agent: reinstalls kotrai.app when origin/new-features moves and no thread is running.
# `mac-auto-update.sh install [built-commit]` copies this to ~/bin and loads the agent.
set -uo pipefail

export PATH="$HOME/.cargo/bin:$HOME/.local/share/vite-plus/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
repo="$HOME/code/acwacode-release"
state="$HOME/.t3/auto-update"
log="$state/update.log"
script="$HOME/bin/kotrai-auto-update.sh"

say() { echo "$(date -u +%FT%TZ) $*" >>"$log"; }

# Old queued runs can sit forever, so they don't count. An unreadable database counts as busy.
idle() {
  local runs
  runs=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" \
    "SELECT count(*) FROM orchestration_v2_projection_runs WHERE status IN ('preparing','starting','running','waiting');") &&
    [ "$runs" = 0 ]
}

check() {
  git -C "$repo" fetch -q origin new-features 2>>"$log" || { say "fetch failed"; return 1; }
  local target
  target=$(git -C "$repo" rev-parse origin/new-features)
  [ "$target" != "$(cat "$state/built" 2>/dev/null)" ] || return 0
  [ "$target" != "$(cat "$state/failed" 2>/dev/null)" ] || return 0
  [ $(($(date +%s) - $(cat "$state/last-run" 2>/dev/null || echo 0))) -ge 3600 ] || return 0
  idle || return 0
  date +%s >"$state/last-run"
  say "reinstalling ${target:0:10}"
  # The reinstall script asks again before quitting the app, since the build takes minutes.
  if KOTRAI_IDLE_CHECK="$script idle" "$HOME/bin/kotrai-reinstall.sh" >>"$log" 2>&1 && pgrep -x kotrai >/dev/null; then
    git -C "$repo" rev-parse HEAD >"$state/built"
    rm -f "$state/failed"
    say "installed $(cat "$state/built")"
  else
    echo "$target" >"$state/failed"
    say "FAILED ${target:0:10}"
    osascript -e 'display notification "See ~/.t3/auto-update/update.log" with title "kotrai update failed"'
  fi
}

install_agent() {
  local plist="$HOME/Library/LaunchAgents/com.kotrai.autoupdate.plist"
  git -C "$repo" rev-parse "${1:-HEAD}" >"$state/built" || return 1
  mkdir -p "$HOME/bin" && cp "$0" "$script" && chmod 755 "$script"
  cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.kotrai.autoupdate</string>
  <key>ProgramArguments</key><array><string>$script</string></array>
  <key>StartInterval</key><integer>600</integer>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/com.kotrai.autoupdate" 2>/dev/null
  launchctl bootstrap "gui/$(id -u)" "$plist"
}

mkdir -p "$state"
case "${1:-}" in
  idle) idle ;;
  install) install_agent "${2:-}" ;;
  *) check ;;
esac
