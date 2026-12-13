"""Which chainlink session and issue belong to this worktree (#90).

chainlink 0.2.0 keeps one open session per database, and
scripts/link-shared-dbs.sh points every Sesh worktree at the primary
checkout's issues.db. So all worktrees see one "current session" and one
"Working on", whichever worktree set it. When the database is shared, the
hooks keep their own per-worktree record in the worktree's own git dir
(.git, or .git/worktrees/<name> for a linked worktree), which nothing
shares even when the whole .chainlink folder is a link: the session this
worktree started or joined, and the issue it picked. track-chainlink-work.py writes it from chainlink's own output;
work-check.py and session-start.py read it.

Imported by those hooks (stdlib only, no subprocesses).
"""

import json
import os
import re

RECORD_NAME = "chainlink-worktree-session.json"

# What chainlink prints when a command changes the session or its issue.
WORKING_ON = re.compile(r"Now working on: #(\d+)")
SESSION_STARTED = re.compile(r"Session #(\d+) started")
SESSION_JOINED = re.compile(r"Session #(\d+) is already active")
SESSION_ENDED = re.compile(r"Session #(\d+) ended")


def db_is_shared(chainlink_dir):
    """Whether other checkouts use this project's chainlink database: this
    worktree's issues.db (or .chainlink) links elsewhere, or this is the
    primary checkout and git has linked worktrees of it, which
    link-shared-dbs.sh points here."""
    if not chainlink_dir:
        return False
    if os.path.islink(chainlink_dir) or os.path.islink(os.path.join(chainlink_dir, "issues.db")):
        return True
    git = os.path.join(os.path.dirname(os.path.abspath(chainlink_dir)), ".git")
    worktrees = os.path.join(git, "worktrees")
    try:
        return os.path.isdir(git) and any(os.scandir(worktrees))
    except OSError:
        return False


def _git_dir(chainlink_dir):
    """This checkout's own git dir: <root>/.git, or the gitdir a linked
    worktree's .git file names. None outside git."""
    root = os.path.dirname(os.path.abspath(chainlink_dir))
    dot_git = os.path.join(root, ".git")
    if os.path.isdir(dot_git):
        return dot_git
    try:
        with open(dot_git, encoding="utf-8") as f:
            line = f.readline().strip()
    except OSError:
        return None
    if not line.startswith("gitdir:"):
        return None
    path = line[len("gitdir:"):].strip()
    return path if os.path.isabs(path) else os.path.join(root, path)


def record_path(chainlink_dir):
    git_dir = _git_dir(chainlink_dir)
    return os.path.join(git_dir, RECORD_NAME) if git_dir else None


def read(chainlink_dir):
    """This worktree's record: {"session_id": int|None, "working_on":
    int|None, "joined": bool}. joined: the session was already open, started
    from another worktree, so this one must not end it or comment on its
    issue."""
    empty = {"session_id": None, "working_on": None, "joined": False}
    path = record_path(chainlink_dir)
    if not path:
        return empty
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return empty
    if not isinstance(data, dict):
        return empty
    return {
        "session_id": data.get("session_id") if isinstance(data.get("session_id"), int) else None,
        "working_on": data.get("working_on") if isinstance(data.get("working_on"), int) else None,
        "joined": data.get("joined") is True,
    }


def write(chainlink_dir, session_id, working_on, joined=False):
    """Replace this worktree's record (atomically). Raises OSError outside
    git."""
    path = record_path(chainlink_dir)
    if not path:
        raise OSError("no git dir for this checkout")
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"session_id": session_id, "working_on": working_on, "joined": joined}, f)
    os.replace(tmp, path)


def working_on(chainlink_dir, session_id):
    """The issue this worktree picked in the open session `session_id`, or
    None (it picked none, or its record is for another session)."""
    record = read(chainlink_dir)
    if session_id is None or record["session_id"] != session_id:
        return None
    return record["working_on"]


def parse_status(text):
    """(session_id, active_issue_id) from `chainlink session status --json`
    output; (None, None) when no session is open. Raises ValueError when
    the output isn't what chainlink prints."""
    data = json.loads(text)
    if data is None:
        return None, None
    if not isinstance(data, dict) or not isinstance(data.get("session_id"), int):
        raise ValueError("unexpected session status output")
    issue = data.get("active_issue")
    return data["session_id"], issue.get("id") if isinstance(issue, dict) else None
