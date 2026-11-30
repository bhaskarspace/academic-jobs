#!/bin/bash
# Install (or remove) the launchd agent that dispatches crawl.yml when the data is stale.
#   mac/install.sh              install or update, then show its status
#   mac/install.sh --uninstall  remove it
# The script is copied out of the repo (to ~/Library/Application Support/academic-jobs/), so moving
# or switching the checkout doesn't break the agent. Re-run after changing mac/dispatch-crawl.sh.
set -euo pipefail
LABEL=com.codebpr.academic-jobs.dispatch
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/academic-jobs"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
fi

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$PLIST" "$DEST/dispatch-crawl.sh"
  rmdir "$DEST" 2>/dev/null || true
  echo "removed $LABEL (logs kept in ~/Library/Logs/academic-jobs-dispatch.*)"
  exit 0
fi

mkdir -p "$DEST" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
install -m 755 "$HERE/dispatch-crawl.sh" "$DEST/dispatch-crawl.sh"
sed -e "s#__SCRIPT__#$DEST/dispatch-crawl.sh#" -e "s#__HOME__#$HOME#g" "$HERE/$LABEL.plist" > "$PLIST"
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "installed $LABEL"
launchctl print "$DOMAIN/$LABEL" | grep -E '^\s*(state|runs|last exit code)' || true
echo "log: ~/Library/Logs/academic-jobs-dispatch.log"
