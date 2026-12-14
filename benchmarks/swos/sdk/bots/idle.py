"""Baseline bot: never touches the stick (team runs on its own positioning only)."""
def act(s):
    return -1, False
