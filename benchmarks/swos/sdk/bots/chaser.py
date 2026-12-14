"""Example bot: run at the ball; with the ball, dribble up toward goal and shoot when close.
Set pieces (kick-off, throw-in, free kick...): tap fire when at the ball."""
from swosbot import dir_to, PITCH, IN_PLAY

_hold = 0        # frames left holding fire
_cool = 0        # frames before fire may be pressed again

def act(s):
    global _hold, _cool
    me, b = s.me, s.ball
    if me is None:
        return -1, False
    goal = (PITCH["cx"], PITCH["y0"])
    if _cool > 0:
        _cool -= 1
    if _hold > 0:                                  # keep the button down (shot power)
        _hold -= 1
        return dir_to(me.x, me.y, *goal), True
    near = me.dist(b.x, b.y) < 10 and b.z < 8
    if s.game_state_pl != IN_PLAY:                 # restart: walk to the ball, tap fire there
        if near and _cool == 0:
            _hold, _cool = 1, 25
            return dir_to(me.x, me.y, *goal), True
        return dir_to(me.x, me.y, b.x, b.y), False
    if near and not s.opp.has_ball:                # ours (or loose): carry it up the pitch
        if me.y < PITCH["y0"] + 130 and _cool == 0:   # in range: shoot, hold ~8 frames
            _hold, _cool = 7, 40
            return dir_to(me.x, me.y, *goal), True
        return dir_to(me.x, me.y, *goal), False
    tx, ty = b.x + b.dx * 4, b.y + b.dy * 4        # chase a point a little ahead of the ball
    if s.opp.has_ball and near and _cool == 0:     # tackle
        _cool = 30
        d = dir_to(me.x, me.y, tx, ty)
        return (d if d >= 0 else dir_to(me.x, me.y, *goal)), True
    d = dir_to(me.x, me.y, tx, ty)
    return (d if d >= 0 else dir_to(me.x, me.y, *goal)), False   # standing on it: push it goalward
