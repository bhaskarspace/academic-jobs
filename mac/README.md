# Mac dispatch safety net

GitHub runs `crawl.yml`'s schedule (00:43 and 12:43 UTC) late, often 7–10 hours late, and can skip
slots. This launchd agent on Bhaskar's Mac asks GitHub to run the crawl when the site's data has gone
stale. It **only dispatches**: nothing is crawled from the Mac, no source sees a home IP address, and the
cron lines in `.github/workflows/crawl.yml` stay as they are.

## What it does

At 06:30 and 18:30 local time (IST), and once after the Mac wakes if a time was missed,
`dispatch-crawl.sh`:

1. does nothing if any `crawl.yml` run is queued or in progress;
2. finds the newest successful `crawl.yml` run on `main` (only those deploy);
3. if it started more than 14 hours ago (`STALE_HOURS`), runs
   `gh workflow run crawl.yml -R bhaskarspace/academic-jobs --ref main`.

It does the same for `supervisors.yml` ("Find a supervisor", scheduled weekly on Sunday night UTC) with a limit of
8 days (`SUPERVISOR_STALE_HOURS`, 192): GitHub's weekly schedule is as unreliable as the daily one.

Offline, or `gh` not signed in: it logs that and exits; the next time slot tries again. Every decision
is logged to `~/Library/Logs/academic-jobs-dispatch.log`.

Dispatched runs are authored by whoever `gh` is signed in as, which doesn't matter: only commits
touching the cron lines decide who a *schedule* runs as (see CLAUDE.md, "Cron authorship").

## Install, check, remove

```sh
mac/install.sh                    # copies the script to ~/Library/Application Support/academic-jobs/,
                                  # writes ~/Library/LaunchAgents/com.codebpr.academic-jobs.dispatch.plist,
                                  # loads it (it also runs once at load)
mac/dispatch-crawl.sh --dry       # what it would do now, without dispatching
tail ~/Library/Logs/academic-jobs-dispatch.log
launchctl print gui/$(id -u)/com.codebpr.academic-jobs.dispatch | grep -E 'state|runs|last exit'
mac/install.sh --uninstall
```

Re-run `mac/install.sh` after editing `dispatch-crawl.sh` or the plist. It needs `gh` (Homebrew:
`/opt/homebrew/bin/gh`) signed in with access to the repository's Actions (`gh auth status`).
