"""Second example bot: like chaser, but shoots from much further out and never tackles."""
from swosbot import dir_to, PITCH, IN_PLAY

_hold = 0
_cool = 0

def act(s):
    global _hold, _cool
    me, b = s.me, s.ball
    if me is None:
        return -1, False
    goal = (PITCH["cx"], PITCH["y0"])
    if _cool: _cool -= 1
    if _hold:
        _hold -= 1
        return dir_to(me.x, me.y, *goal), True
    near = me.dist(b.x, b.y) < 10 and b.z < 8
    if near and (s.game_state_pl != IN_PLAY or not s.opp.has_ball):
        if (s.game_state_pl != IN_PLAY or me.y < PITCH["y0"] + 260) and _cool == 0:
            _hold, _cool = 10 if s.game_state_pl == IN_PLAY else 1, 30
            return dir_to(me.x, me.y, *goal), True
        return dir_to(me.x, me.y, *goal), False
    d = dir_to(me.x, me.y, b.x, b.y)
    return (d if d >= 0 else dir_to(me.x, me.y, *goal)), False
