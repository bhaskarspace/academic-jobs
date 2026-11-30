#!/bin/bash
# Safety net for GitHub's late or skipped scheduled runs: dispatch crawl.yml when the site's data is
# stale. It only asks GitHub to run the workflow; nothing is crawled from this Mac. launchd runs it
# at 06:30 and 18:30 local time (mac/com.codebpr.academic-jobs.dispatch.plist), and again after the
# Mac wakes if a time was missed.
#
#   dispatch-crawl.sh          dispatch if the newest successful crawl on main is older than 14 h
#                              and no crawl is queued or running
#   dispatch-crawl.sh --dry    say what it would do, dispatch nothing
#
# Env: STALE_HOURS (14), GH (gh binary), LOG (~/Library/Logs/academic-jobs-dispatch.log).
# Offline, or gh not signed in: logs it and exits 0 (launchd tries again at the next time).
set -u
REPO=bhaskarspace/academic-jobs
WORKFLOW=crawl.yml
STALE_HOURS=${STALE_HOURS:-14}
LOG=${LOG:-$HOME/Library/Logs/academic-jobs-dispatch.log}
DRY=0
[ "${1:-}" = "--dry" ] && DRY=1

log() {
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) $([ $DRY = 1 ] && echo '[dry] ')$*"
  mkdir -p "$(dirname "$LOG")"
  echo "$line" >> "$LOG"
  [ -t 1 ] || [ $DRY = 1 ] && echo "$line"
  return 0
}

GH=${GH:-}
for c in "$GH" /opt/homebrew/bin/gh /usr/local/bin/gh "$(command -v gh 2>/dev/null)"; do
  if [ -n "$c" ] && [ -x "$c" ]; then GH=$c; break; fi
done
if [ -z "$GH" ] || [ ! -x "$GH" ]; then log "gh not found; nothing done"; exit 0; fi
if ! "$GH" auth status --hostname github.com >/dev/null 2>&1; then
  log "gh is not signed in (run: gh auth login); nothing done"; exit 0
fi

# Any crawl already queued or running (scheduled, dispatched, or on a branch) -> leave it alone.
active=$("$GH" run list -R "$REPO" --workflow "$WORKFLOW" -L 20 --json status \
  -q '[.[] | select(.status != "completed")] | length' 2>/dev/null) \
  || { log "GitHub not reachable (offline?); nothing done"; exit 0; }
if [ "${active:-0}" -gt 0 ]; then log "a crawl is queued or running ($active); nothing done"; exit 0; fi

# The newest successful crawl on main: only those deploy the site.
last=$("$GH" run list -R "$REPO" --workflow "$WORKFLOW" --branch main --status success -L 1 \
  --json createdAt -q '.[0].createdAt // ""' 2>/dev/null) \
  || { log "GitHub not reachable (offline?); nothing done"; exit 0; }

now=$(date -u +%s)
if [ -n "$last" ]; then
  then_s=$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$last" +%s 2>/dev/null || echo 0)
  age_h=$(( (now - then_s) / 3600 ))
else
  age_h=9999
fi

if [ "$age_h" -lt "$STALE_HOURS" ]; then
  log "fresh: last successful crawl ${last} (${age_h} h ago, limit ${STALE_HOURS} h); nothing done"
  exit 0
fi

if [ $DRY = 1 ]; then
  log "stale: last successful crawl ${last:-none} (${age_h} h ago); would dispatch $WORKFLOW on main"
  exit 0
fi
if "$GH" workflow run "$WORKFLOW" -R "$REPO" --ref main >/dev/null 2>&1; then
  log "stale: last successful crawl ${last:-none} (${age_h} h ago); dispatched $WORKFLOW on main"
else
  log "stale (${age_h} h) but the dispatch failed; launchd will try again at the next time"
fi
exit 0
