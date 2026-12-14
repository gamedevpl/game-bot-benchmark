"""claude_opus_5_5 bot: long-range shooter that only shoots when an 8-way line hits the goal mouth
(else dribbles to such a spot), distance-scaled intercept chasing, dribble that sidesteps defenders,
long kicks from restarts in own half, no tackles (tested: tackles lose)."""
from swosbot import dir_to, PITCH, IN_PLAY

# --- tunables ---
SHOOT_Y = 300        # shoot when me.y < y0 + SHOOT_Y
SHOT_HOLD = 11       # frames to hold for a shot
LEAD = 8             # frames of ball-velocity lead when chasing
TACKLE = False       # tap fire next to opponent with ball
TACKLE_D = 8
AVOID = True         # dribble around defenders
LONG_RESTART_Y = 449  # restarts with ball y > this are kicked long (shot) instead of tapped

GX, GY = PITCH["cx"], PITCH["y0"]
_hold = 0
_hdir = 0
_cool = 0
_after = 0
_curl = -1
CURL = False
AIM = True
AIM_TOL = 22
AIM_FAR_Y = 400
AFTER_N = 18


def _shot_dir(me):
    return dir_to(me.x, me.y, GX, GY)


def _dribble_dir(s, me):
    d = dir_to(me.x, me.y, GX, GY)
    if not AVOID:
        return d
    # find nearest opponent ahead within 40px
    best = None
    bd = 1e9
    for p in s.opp.players:
        if p is None:
            continue
        if p.y < me.y + 4 and p.y > me.y - 45 and abs(p.x - me.x) < 30:
            dd = (p.x - me.x) ** 2 + (p.y - me.y) ** 2
            if dd < bd:
                bd, best = dd, p
    if best is None:
        return d
    # sidestep diagonally away from him, towards centre if tie
    if best.x > me.x or (best.x == me.x and me.x > GX):
        return 7  # up-left
    return 1      # up-right


_DX = {0: 0, 1: 1, 2: 1, 3: 1, 4: 0, 5: -1, 6: -1, 7: -1}


def _curl_dir(me, d):
    # where would a straight shot cross the goal line?
    xg = me.x + _DX.get(d, 0) * (me.y - GY)
    if xg < 312:
        return 2
    if xg > 360:
        return 6
    return -1


def _aim(me):
    """returns (shot_dir or -1, move_dir) for a goal-mouth line"""
    ox = me.x - GX
    h = me.y - GY
    if abs(ox) <= AIM_TOL:
        return 0, 0
    if abs(abs(ox) - h) <= AIM_TOL:
        return (7 if ox > 0 else 1), 0
    if abs(ox) > h:   # too wide: walk toward centre
        return -1, (6 if ox > 0 else 2)
    return -1, 0      # between: walk up until the diagonal fits


def act(s):
    global _hold, _hdir, _cool, _after, _curl
    me, b = s.me, s.ball
    if me is None:
        _after = 0
        return -1, False
    if _cool:
        _cool -= 1
    if _hold:
        _hold -= 1
        if _hold == 0 and _curl >= 0:
            _after = AFTER_N
        return _hdir, True
    if _after:
        _after -= 1
        if s.game_state_pl == IN_PLAY:
            return _curl, False
    pl = s.game_state_pl
    near = me.dist(b.x, b.y) < 10 and b.z < 8
    if pl != IN_PLAY:
        if near and _cool == 0:
            d = _shot_dir(me)
            if b.y > LONG_RESTART_Y and s.game_state != 0:
                _hold, _hdir, _cool = SHOT_HOLD - 1, d, 30
            else:
                _hold, _hdir, _cool = 1, d, 30
            return d, True
        d = dir_to(me.x, me.y, b.x, b.y)
        return (d if d >= 0 else _shot_dir(me)), False
    if near and not s.opp.has_ball:
        if AIM and me.y < GY + AIM_FAR_Y:
            sd, md = _aim(me)
            if sd < 0:
                if me.y < GY + SHOOT_Y or md != 0:
                    return md, False
                return _dribble_dir(s, me), False
            if _cool == 0:
                _hold, _hdir, _cool = SHOT_HOLD - 1, sd, 30
                _curl = -1
                return sd, True
        if me.y < GY + SHOOT_Y and _cool == 0:
            d = _shot_dir(me)
            _hold, _hdir, _cool = SHOT_HOLD - 1, d, 30
            _curl = _curl_dir(me, d) if CURL else -1
            return d, True
        return _dribble_dir(s, me), False
    if TACKLE and s.opp.has_ball and _cool == 0 and me.dist(b.x, b.y) < TACKLE_D:
        _cool = 30
        d = dir_to(me.x, me.y, b.x, b.y)
        _hold, _hdir = 1, (d if d >= 0 else 0)
        return _hdir, True
    t = min(25.0, me.dist(b.x, b.y) / 2.5)
    if t < LEAD:
        t = LEAD
    tx, ty = b.x + b.dx * t, b.y + b.dy * t
    d = dir_to(me.x, me.y, tx, ty)
    return (d if d >= 0 else _shot_dir(me)), False
