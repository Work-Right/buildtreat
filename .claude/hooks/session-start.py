#!/usr/bin/env python3
"""
Session start hook that loads chainlink context and auto-starts sessions.
"""

import re
import subprocess
import sys
import os
import time

sys.dont_write_bytecode = True  # no __pycache__ in the project's hooks dir
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import worktree_session  # noqa: E402


# Sessions older than this (in hours) are considered stale and auto-ended
STALE_SESSION_HOURS = 4
# ...and one another worktree started, with a shared database (#90): that
# worktree may still be at it, but may also be gone (Sesh removes merged
# worktrees), leaving a session nobody else would end.
STALE_JOINED_SESSION_HOURS = 24

# All chainlink calls share one budget, kept under the `timeout`
# settings.json gives this hook (15s): a hook Claude Code kills loses its
# output. Calls past the budget are skipped, and the context says so.
HOOK_BUDGET_SECONDS = 12
_DEADLINE = None  # set in main(); None when imported by tests
_skipped = []


def run_chainlink(args):
    """Run a chainlink command and return output, or None (failed, not
    installed, or out of budget)."""
    timeout = 5
    if _DEADLINE is not None:
        left = _DEADLINE - time.monotonic()
        if left <= 0.2:
            _skipped.append(" ".join(args))
            return None
        timeout = min(timeout, left)
    try:
        result = subprocess.run(
            ["chainlink"] + args,
            capture_output=True,
            text=True,
            timeout=timeout
        )
        return result.stdout.strip() if result.returncode == 0 else None
    except subprocess.TimeoutExpired:
        _skipped.append(" ".join(args))
        return None
    except Exception:
        return None


def find_chainlink_dir():
    """The project's .chainlink directory, or None.

    Prefers the project root derived from the hook script's own path
    (reliable even when cwd is a subdirectory), falling back to walking
    up from cwd.
    """
    # Primary: resolve from script location (.claude/hooks/ -> project root)
    try:
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        if os.path.isdir(os.path.join(root, ".chainlink")):
            return os.path.join(root, ".chainlink")
    except (NameError, OSError):
        pass

    # Fallback: walk up from cwd
    current = os.getcwd()
    while True:
        candidate = os.path.join(current, ".chainlink")
        if os.path.isdir(candidate):
            return candidate
        parent = os.path.dirname(current)
        if parent == current:
            break
        current = parent

    return None


def session_id_of(status):
    """The open session's id from `session status` output, or None."""
    match = re.search(r'Session #(\d+)', status or "")
    return int(match.group(1)) if match and is_active(status) else None


def session_age_minutes(status):
    """Duration in minutes from `session status` output, or None if no
    session is active."""
    if not status or "Session #" not in status:
        return None
    match = re.search(r'Duration:\s*(\d+)\s*minutes', status)
    if match:
        return int(match.group(1))
    return None


def is_active(status):
    """Whether `session status` output shows an active session."""
    return bool(status) and "Session #" in status and "(started" in status


def auto_end_stale_session(status, hours=STALE_SESSION_HOURS):
    """End the session if it's been open longer than `hours`."""
    age_minutes = session_age_minutes(status)
    if age_minutes is not None and age_minutes > hours * 60:
        run_chainlink([
            "session", "end", "--notes",
            f"Session auto-ended (stale after {age_minutes} minutes). No handoff notes provided."
        ])
        return True
    return False


def get_last_action_from_status(status_text):
    """Extract last action from session status output."""
    if not status_text:
        return None
    match = re.search(r'Last action:\s*(.+)', status_text)
    if match:
        return match.group(1).strip()
    return None


def auto_comment_on_resume(session_status, issue_id=None):
    """Add auto-comment on the issue being worked on when resuming after
    context compression: issue_id when given (this worktree's own pick,
    with a shared database), else the session's "Working on"."""
    if not session_status:
        return
    if issue_id is None:
        match = re.search(r'Working on: #(\d+)', session_status)
        if not match:
            return
        issue_id = match.group(1)

    last_action = get_last_action_from_status(session_status)
    if last_action:
        comment = f"[auto] Session resumed after context compression. Last action: {last_action}"
    else:
        comment = "[auto] Session resumed after context compression."

    run_chainlink(["issue", "comment", str(issue_id), comment])


def main():
    global _DEADLINE
    _DEADLINE = time.monotonic() + HOOK_BUDGET_SECONDS

    chainlink_dir = find_chainlink_dir()
    if not chainlink_dir:
        # No chainlink repo, skip
        sys.exit(0)

    context_parts = ["<chainlink-session-context>"]

    # One `session status` read, reused, and re-read only after a start or
    # end changes it. An active session at startup means a resume (context
    # compression), unless the database is shared with other worktrees and
    # this one didn't start it (#90): chainlink keeps one session per
    # database, so then it's another worktree's, joined, never ended or
    # commented on from here.
    status = run_chainlink(["session", "status"])
    shared = worktree_session.db_is_shared(chainlink_dir)
    record = worktree_session.read(chainlink_dir)
    session_id = session_id_of(status)
    joined = False
    if session_id is not None and shared:
        joined = record["session_id"] != session_id or record["joined"]
    is_resume = session_id is not None

    # Check for stale session and auto-end it (a joined one only much later)
    stale_hours = STALE_JOINED_SESSION_HOURS if joined else STALE_SESSION_HOURS
    if is_resume and auto_end_stale_session(status, stale_hours):
        is_resume = False
        joined = False
        status = None
        session_id = None
        context_parts.append(
            "## Stale Session Warning\nPrevious session was auto-ended (open > "
            f"{stale_hours} hours). Handoff notes may be incomplete."
        )

    # Get handoff notes from previous session before starting new one
    last_handoff = run_chainlink(["session", "last-handoff"])

    # Auto-start session if none active
    if session_id is None:
        run_chainlink(["session", "start"])
        status = run_chainlink(["session", "status"])
        session_id = session_id_of(status)

    # Record this worktree's part in the session (see worktree_session).
    if session_id is not None and session_id != record["session_id"]:
        own_issue = None
        if not shared:
            match = re.search(r'Working on: #(\d+)', status or "")
            own_issue = int(match.group(1)) if match else None
        try:
            worktree_session.write(chainlink_dir, session_id, own_issue, joined)
        except OSError:
            pass
        record = worktree_session.read(chainlink_dir)

    if joined:
        context_parts.append(
            "## Shared Session\n"
            f"Session #{session_id} was started from another worktree. This project's "
            "worktrees share one chainlink database, and chainlink keeps one session "
            "for all of them, so this worktree joined it. Its \"Working on\" may be "
            "another worktree's issue: pick this worktree's own with `chainlink "
            "session work <id>` or `chainlink issue quick ...`, and the hooks record "
            "it for this worktree."
            + (f" This worktree is on #{record['working_on']}." if record["working_on"] else "")
        )
        is_resume = is_resume and record["session_id"] == session_id and record["working_on"] is not None

    # If resuming, add breadcrumb comment and context. With a shared
    # database, the session's "Working on" and last action may be another
    # worktree's, so only this worktree's own pick gets the comment.
    if is_resume:
        if not shared:
            auto_comment_on_resume(status)
        elif record["session_id"] == session_id and record["working_on"] is not None:
            auto_comment_on_resume(status, record["working_on"])

        last_action = get_last_action_from_status(status)
        if last_action and not shared:
            context_parts.append(
                f"## Context Compression Breadcrumb\n"
                f"This session resumed after context compression.\n"
                f"Last recorded action: {last_action}"
            )
        else:
            context_parts.append(
                "## Context Compression Breadcrumb\n"
                "This session resumed after context compression.\n"
                "No last action was recorded. Use `chainlink session action \"...\"` to track progress."
            )

    # Include previous session handoff notes if available
    if last_handoff and "No previous" not in last_handoff:
        context_parts.append(f"## Previous Session Handoff\n{last_handoff}")

    if status:
        context_parts.append(f"## Current Session\n{status}")

    # Get ready issues (unblocked work)
    ready_issues = run_chainlink(["issue", "ready"])
    if ready_issues:
        context_parts.append(f"## Ready Issues (unblocked)\n{ready_issues}")

    # Get open issues summary
    open_issues = run_chainlink(["issue", "list", "-s", "open"])
    if open_issues:
        context_parts.append(f"## Open Issues\n{open_issues}")

    if _skipped:
        context_parts.append(
            "## Incomplete\nchainlink didn't answer in time for: "
            + ", ".join(f"`chainlink {c}`" for c in _skipped)
            + ". Run them yourself if you need that context."
        )

    context_parts.append("""
## Chainlink Workflow Reminder
- Use `chainlink session start` at the beginning of work
- Use `chainlink session work <id>` to mark current focus
- Use `chainlink session action "..."` to record breadcrumbs before context compression
- Add comments as you discover things: `chainlink issue comment <id> "..."`
- End with handoff notes: `chainlink session end --notes "..."`
</chainlink-session-context>""")

    # SessionStart stdout (exit 0) is added to the model's context as is.
    print("\n\n".join(context_parts))
    sys.exit(0)


if __name__ == "__main__":
    main()
