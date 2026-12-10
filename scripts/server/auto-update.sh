#!/usr/bin/env bash
# Deploys new origin/new-features commits to a Linux kotrai server.
# `auto-update.sh install [deployed-commit]` sets up the 30 minute systemd user timer.
set -uo pipefail

repo="$HOME/acwacode"
base="$HOME/.t3"
state="$base/auto-update"
log="$state/update.log"
port="${KOTRAI_PORT:-3773}"
max_wait=$((4 * 3600))
export PATH="$HOME/.local/bin:$HOME/.local/share/vite-plus/bin:$HOME/.vite-plus/bin:$PATH"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

say() { echo "$(date -u +%FT%TZ) $*" >>"$log"; }

# The token goes to curl on stdin so it never shows in the process list or the log.
notify() {
  local token chat file
  token=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' "$base/service.env" 2>/dev/null | tail -1 | tr -d "\"'\r")
  [ -n "$token" ] || return 0
  file="$base/userdata/telegram-$(printf %s "$token" | sha256sum | cut -c1-24).chat"
  chat=$(cat "$file" 2>/dev/null)
  [ -n "$chat" ] || return 0
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token" |
    curl -fs -m 20 -K - --data-urlencode "chat_id=$chat" --data-urlencode "text=$1" >/dev/null 2>&1 ||
    say "telegram send failed"
}

# Prints the number of active runs, or fails. Old queued runs can sit forever, so they don't count.
active_runs() {
  node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    const sql = "SELECT count(*) AS n FROM orchestration_v2_projection_runs WHERE status IN (?,?,?,?)";
    console.log(db.prepare(sql).get("preparing", "starting", "running", "waiting").n);
  ' "$base/userdata/statev2.sqlite" 2>/dev/null
}

healthy() {
  for _ in $(seq 60); do
    curl -fs -m 5 "http://127.0.0.1:$port/.well-known/t3/environment" >/dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

# Busy means threads are active and the 4 hour limit has not passed.
busy() {
  [ "$(active_runs)" != 0 ] && [ $(($(date +%s) - $(cat "$state/pending"))) -lt "$max_wait" ]
}

# A failed commit is not retried; the next commit (or deleting $state/failed) tries again.
give_up() {
  echo "$1" >"$state/failed"
  rm -f "$state/pending"
  say "FAILED ${1:0:10}: $2"
  notify "kotrai server update to ${1:0:10} failed: $2. Log: $log"
  exit 1
}

deploy() {
  local target=$1 old restarted=no step=""
  old=$(cat "$state/deployed")
  [ -z "$(git status --porcelain --untracked-files=no)" ] || give_up "$target" "uncommitted changes in $repo"
  git merge --ff-only "$target" >>"$log" 2>&1 || give_up "$target" "checkout cannot fast-forward"
  rm -rf "$state/dist.prev"
  cp -a apps/server/dist "$state/dist.prev" || give_up "$target" "could not back up the current build"

  if ! vp i --frozen-lockfile >>"$log" 2>&1; then
    step="install"
  elif ! vp run --filter @t3tools/web build >>"$log" 2>&1; then
    step="web build"
  elif ! vp run --filter t3 build >>"$log" 2>&1; then
    step="server build"
  else
    # Threads may have started during the build.
    while busy; do sleep 60; done
    restarted=yes
    systemctl --user restart kotrai >>"$log" 2>&1 && healthy || step="restart"
  fi

  if [ -n "$step" ]; then
    rm -rf apps/server/dist && cp -a "$state/dist.prev" apps/server/dist
    git reset --keep "$old" >>"$log" 2>&1 && vp i --frozen-lockfile >>"$log" 2>&1
    if [ "$restarted" = yes ]; then systemctl --user restart kotrai >>"$log" 2>&1; fi
    give_up "$target" "$step failed, kept ${old:0:10}"
  fi

  echo "$target" >"$state/deployed"
  rm -f "$state/pending" "$state/failed"
  say "deployed ${target:0:10}"
  notify "kotrai server updated to ${target:0:10}: $(git log -1 --format=%s)"
}

check() {
  exec 9>"$state/lock"
  flock -n 9 || return 0
  cd "$repo" || return 1
  PATH="$(dirname "$(vp exec node -p process.execPath)"):$PATH"
  git fetch -q origin new-features 2>>"$log" || { say "fetch failed"; return 1; }
  local target
  target=$(git rev-parse origin/new-features)
  if [ "$target" = "$(cat "$state/deployed")" ]; then
    rm -f "$state/pending"
    return 0
  fi
  [ "$target" != "$(cat "$state/failed" 2>/dev/null)" ] || return 0
  [ -f "$state/pending" ] || date +%s >"$state/pending"
  if busy; then
    say "waiting to deploy ${target:0:10}: threads are active"
    return 0
  fi
  say "deploying ${target:0:10}"
  deploy "$target"
}

install_timer() {
  local units="$HOME/.config/systemd/user"
  mkdir -p "$units"
  git -C "$repo" rev-parse "${1:-HEAD}" >"$state/deployed" || return 1
  cat >"$units/kotrai-update.service" <<EOF
[Unit]
Description=Deploy new kotrai commits

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash %h/acwacode/scripts/server/auto-update.sh
EOF
  cat >"$units/kotrai-update.timer" <<EOF
[Unit]
Description=Check for new kotrai commits every 30 minutes

[Timer]
OnCalendar=*:0/30
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload && systemctl --user enable --now kotrai-update.timer
}

# Parsed in full before running, because a deploy rewrites this file.
main() {
  mkdir -p "$state"
  case "${1:-}" in
    install) install_timer "${2:-}" ;;
    *) check ;;
  esac
}

main "$@"
exit
