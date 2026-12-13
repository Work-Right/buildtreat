#!/usr/bin/env python3
"""
PostToolUse (Bash) hook: records which chainlink session and issue belong
to this worktree, from what chainlink printed (#90). See worktree_session.py.

Reads the finished command's output; asks chainlink for the open session's
id only after a command picked an issue. Exits 0 always.
"""

import json
import os
import subprocess
import sys

sys.dont_write_bytecode = True  # no __pycache__ in the project's hooks dir
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import worktree_session  # noqa: E402


def find_chainlink_dir():
    """The project's .chainlink, from this script's location
    (.claude/hooks/ -> project root)."""
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    candidate = os.path.join(root, ".chainlink")
    return candidate if os.path.isdir(candidate) else None


def output_of(tool_response):
    if isinstance(tool_response, str):
        return tool_response
    if isinstance(tool_response, dict):
        return "\n".join(str(tool_response.get(k) or "") for k in ("stdout", "stderr", "output"))
    return ""


def open_session_id():
    """The open session's id, or None (none open, or chainlink didn't say)."""
    try:
        out = subprocess.run(["chainlink", "session", "status", "--json"],
                             capture_output=True, text=True, timeout=3)
        return worktree_session.parse_status(out.stdout)[0] if out.returncode == 0 else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def main():
    try:
        data = json.load(sys.stdin)
    except (ValueError, OSError):
        sys.exit(0)
    if data.get("tool_name") != "Bash":
        sys.exit(0)
    command = (data.get("tool_input") or {}).get("command", "")
    if "chainlink" not in command:
        sys.exit(0)
    chainlink_dir = find_chainlink_dir()
    if not chainlink_dir:
        sys.exit(0)

    out = output_of(data.get("tool_response"))
    record = worktree_session.read(chainlink_dir)
    session_id, working_on, joined = record["session_id"], record["working_on"], record["joined"]

    ended = worktree_session.SESSION_ENDED.search(out)
    if ended and int(ended.group(1)) == session_id:
        session_id, working_on, joined = None, None, False
    started = worktree_session.SESSION_STARTED.search(out)
    if started and int(started.group(1)) != session_id:
        session_id, working_on, joined = int(started.group(1)), None, False
    already = worktree_session.SESSION_JOINED.search(out)
    if already and int(already.group(1)) != session_id:
        session_id, working_on, joined = int(already.group(1)), None, True
    picked = worktree_session.WORKING_ON.search(out)
    if picked:
        # The pick went to whichever session is open; ask which.
        working_on = int(picked.group(1))
        open_id = open_session_id()
        # A failed read leaves the record's session as it was.
        if open_id is not None and open_id != session_id:
            session_id, joined = open_id, True

    if (session_id, working_on, joined) != (record["session_id"], record["working_on"], record["joined"]):
        try:
            worktree_session.write(chainlink_dir, session_id, working_on, joined)
        except OSError:
            pass
    sys.exit(0)


if __name__ == "__main__":
    main()
