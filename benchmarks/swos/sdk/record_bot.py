"""record_bot.py -- wrap a bot and record the raw state JSON it is sent (for offline testing).

    REC_BOT=sdk/bots/chaser.py REC_OUT=/tmp/states_p{player}.jsonl REC_EVERY=10 \
        SANDBOX=0 engine/run_match.sh sdk/record_bot.py sdk/bots/rusher.py 0x1234 /tmp/out   # real engine
        (or the simulator:  python3 sim/run_match.py sdk/record_bot.py sdk/bots/rusher.py 0x1234 /tmp/out)

    (SANDBOX=0 is needed because the bot sandbox has no writable disk.)  The recorded file can be replayed through any bot with sdk/check_bot.py FILE.
    (sim/run_match.py --states FILE records the player-1 view of every frame without wrapping a bot.)
{player} in REC_OUT is replaced by 1 or 2.
"""
import importlib.util, json, os, sys

_bot = None
_fh = None
_every = int(os.environ.get("REC_EVERY", "10"))


def _load():
    global _bot
    spec = importlib.util.spec_from_file_location("wrapped", os.environ["REC_BOT"])
    _bot = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(_bot)


def act(s):
    global _fh
    if _bot is None:
        _load()
    if _fh is None:
        _fh = open(os.environ["REC_OUT"].replace("{player}", str(s.raw["player"])), "w")
    if s.frame % _every == 0:
        _fh.write(json.dumps(s.raw, separators=(",", ":")) + "\n")
        _fh.flush()
    return _bot.act(s)
