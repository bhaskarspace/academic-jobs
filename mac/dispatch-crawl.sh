#!/bin/bash
# Safety net for GitHub's late or skipped scheduled runs: dispatch crawl.yml when the site's data is
# stale, and supervisors.yml ("Find a supervisor", weekly) when its last successful run is over 8 days old. It only asks GitHub to run the workflow; nothing is crawled from this Mac. launchd runs it
# at 06:30 and 18:30 local time (mac/com.codebpr.academic-jobs.dispatch.plist), and again after the
# Mac wakes if a time was missed.
#
#   dispatch-crawl.sh          dispatch crawl.yml if its newest successful run on main is older than 14 h,
#                              and supervisors.yml if older than 8 days (192 h); never while one is queued or running
#   dispatch-crawl.sh --dry    say what it would do, dispatch nothing
#
# Env: STALE_HOURS (14), SUPERVISOR_STALE_HOURS (192), GH (gh binary), LOG (~/Library/Logs/academic-jobs-dispatch.log).
# Offline, or gh not signed in: logs it and exits 0 (launchd tries again at the next time).
set -u
REPO=bhaskarspace/academic-jobs
STALE_HOURS=${STALE_HOURS:-14}
SUPERVISOR_STALE_HOURS=${SUPERVISOR_STALE_HOURS:-192}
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

# One workflow: leave it alone while a run is queued or running; dispatch when its newest successful run on main
# is older than the limit. Returns 0 always (launchd tries again at the next time).
check() {
  local WORKFLOW=$1 LIMIT=$2 active last now then_s age_h err
  err=$(mktemp)
  active=$("$GH" run list -R "$REPO" --workflow "$WORKFLOW" -L 20 --json status \
    -q '[.[] | select(.status != "completed")] | length' 2>"$err")
  if [ $? -ne 0 ]; then
    if grep -qi 'could not find\|not found' "$err"; then log "$WORKFLOW: not on main yet; nothing done"
    else log "$WORKFLOW: GitHub not reachable (offline?); nothing done"; fi
    rm -f "$err"; return 0
  fi
  rm -f "$err"
  if [ "${active:-0}" -gt 0 ]; then log "$WORKFLOW: a run is queued or running ($active); nothing done"; return 0; fi
  # The newest successful run on main: only those deploy the site or write the data branch.
  last=$("$GH" run list -R "$REPO" --workflow "$WORKFLOW" --branch main --status success -L 1 \
    --json createdAt -q '.[0].createdAt // ""' 2>/dev/null) \
    || { log "$WORKFLOW: GitHub not reachable (offline?); nothing done"; return 0; }
  now=$(date -u +%s)
  if [ -n "$last" ]; then
    then_s=$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$last" +%s 2>/dev/null || echo 0)
    age_h=$(( (now - then_s) / 3600 ))
  else
    age_h=9999
  fi
  if [ "$age_h" -lt "$LIMIT" ]; then
    log "$WORKFLOW fresh: last successful run ${last} (${age_h} h ago, limit ${LIMIT} h); nothing done"
    return 0
  fi
  if [ $DRY = 1 ]; then
    log "$WORKFLOW stale: last successful run ${last:-none} (${age_h} h ago); would dispatch it on main"
    return 0
  fi
  if "$GH" workflow run "$WORKFLOW" -R "$REPO" --ref main >/dev/null 2>&1; then
    log "$WORKFLOW stale: last successful run ${last:-none} (${age_h} h ago); dispatched on main"
  else
    log "$WORKFLOW stale (${age_h} h) but the dispatch failed; launchd will try again at the next time"
  fi
  return 0
}

check crawl.yml "$STALE_HOURS"
check supervisors.yml "$SUPERVISOR_STALE_HOURS"
exit 0
