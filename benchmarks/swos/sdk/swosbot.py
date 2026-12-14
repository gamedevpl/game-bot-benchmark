"""swosbot.py -- runtime for SWOS Bot League bots (Python 3, stdlib only).

A bot is a module with one function:

    def act(s: State) -> tuple[int, bool]:   # (direction, fire)

called once per decision frame (50 per second at SWOS_BOT_EVERY=1). Never print() to stdout
yourself: stdout is the protocol channel (the runtime redirects stray prints to stderr, but
use sys.stderr on purpose). Coordinates are
NORMALISED so that your team always attacks UP: you shoot at the goal at y = 129 and
defend the goal at y = 769. Directions: 0 = up, 1 = up-right, 2 = right, ... 7 = up-left,
-1 = stick centred. Fire is the button HELD this frame: held <= 8 frames it is a tap (pass /
tackle / short throw), held >= 10 frames (9: depends on frame parity) with the ball it is a
SHOT (fixed kick power; holding longer adds nothing), and the stick direction in the ~10
team-updates after a kick is aftertouch (curl / chip). The runtime undoes the normalisation.

Pitch (normalised): x 81..590, y 129..769, centre (336, 449); goal mouth: x 306..366 is inside the
mouth whichever team you are (raw mouth is 302..366; mirroring x about 336 shifts it to 306..370 for a
team that gets flipped), crossbar height z = 15.
Run a bot:   python3 swosbot.py mybot.py
"""
import importlib.util, json, math, sys

IN_PLAY = 100   # game_state_pl while the ball is in play
PITCH = dict(x0=81, x1=590, y0=129, y1=769, cx=336, cy=449, goal_x0=306, goal_x1=366)


class Player:
    __slots__ = ("i", "x", "y", "dx", "dy", "dir", "state", "sent_off")

    def __init__(self, i, a, flip):
        x, y, dx, dy, d, st, so = a
        if flip:
            x, y, dx, dy, d = 672 - x, 898 - y, -dx, -dy, (d + 4) % 8 if 0 <= d <= 7 else d
        self.i, self.x, self.y, self.dx, self.dy, self.dir, self.state, self.sent_off = i, x, y, dx, dy, d, st, so

    def dist(self, x, y):
        return math.hypot(self.x - x, self.y - y)


class Team:
    def __init__(self, t, flip):
        self.goals = t["goals"]
        self.has_ball = t["has_ball"]
        self.controlled = t["controlled"]          # index into players, -1 if none
        self.players = [Player(i, p, flip) if p else None for i, p in enumerate(t["players"])]

    @property
    def me(self):
        return self.players[self.controlled] if self.controlled >= 0 else None


class Ball:
    def __init__(self, b, flip):
        self.x, self.y, self.z, self.dx, self.dy, self.dz = b["x"], b["y"], b["z"], b["dx"], b["dy"], b["dz"]
        if flip:
            self.x, self.y, self.dx, self.dy = 672 - self.x, 898 - self.y, -self.dx, -self.dy


class State:
    """frame, game_state, half, minute, ball, own, opp, me (your controlled player)."""
    def __init__(self, d):
        self.raw = d
        self.flip = not d["own"]["attacking_up"]
        self.frame, self.game_state, self.half, self.minute = d["frame"], d["game_state"], d["half"], d["minute"]
        self.game_state_pl = d["game_state_pl"]   # 100 = ball in play; else a stoppage/restart
        self.ball = Ball(d["ball"], self.flip)
        self.own = Team(d["own"], self.flip)
        self.opp = Team(d["opp"], self.flip)
        self.me = self.own.me


def dir_to(x0, y0, x1, y1):
    """8-way direction from (x0,y0) toward (x1,y1); -1 if there."""
    dx, dy = x1 - x0, y1 - y0
    if dx == 0 and dy == 0:
        return -1
    a = math.atan2(dx, -dy)                     # 0 = up, +pi/2 = right
    return int(math.floor(a / (math.pi / 4) + 0.5)) % 8


def main():
    out = sys.stdout
    sys.stdout = sys.stderr                     # a stray print() in a bot must not corrupt the protocol
    sys.modules.setdefault("swosbot", sys.modules[__name__])   # bots import helpers from us
    spec = importlib.util.spec_from_file_location("bot", sys.argv[1])
    bot = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bot)
    for line in sys.stdin:
        s = State(json.loads(line))
        try:
            d, f = bot.act(s)
            d = int(d) if d is not None else -1
            if not -1 <= d <= 7:
                d = -1
        except Exception as e:                  # a crashing bot gets neutral input this frame
            print(f"bot error frame {s.frame}: {e!r}", file=sys.stderr)
            d, f = -1, False
        if s.flip and d >= 0:
            d = (d + 4) % 8
        out.write(f"{d} {1 if f else 0}\n")
        out.flush()


if __name__ == "__main__":
    main()
