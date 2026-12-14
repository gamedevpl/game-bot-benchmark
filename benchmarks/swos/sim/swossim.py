"""swossim -- a small, pure-Python (stdlib only) approximation of a SWOS / OpenSWOS match for bot development.

It speaks the SAME protocol as the real engine's bot bridge (bot_bridge.c, see ../API.md): every match
frame (50/s) each bot gets one JSON line on stdin and answers "<dir> <fire>"; raw coordinates; the same
game_state / game_state_pl codes; the same 2000 ms reply limit -> forfeit; the same stall watchdog,
overtime / max-frame caps and result.json.  A bot that runs here runs unchanged in the real engine.

What it is NOT: a port of SWOS.  Physics constants come from OpenSWOS's GAMEPLAY.md and were checked
against recorded real matches (CALIBRATION.md), but team AI, keepers, tackles and fouls are simplified
models.  Final judging is on the real engine -- use this to iterate fast, not to over-fit.
"""
import json, math, os, random, select, subprocess, sys, time

# ---------------------------------------------------------------- geometry (raw screen coordinates)
X0, X1, Y0, Y1 = 81, 590, 129, 769          # touchlines / goal lines
CX, CY = 336, 449
MOUTH0, MOUTH1 = 302, 366                    # goal counts when x-1 in 302..366 and z <= 15
POST0, POST1 = 296, 372                      # post band
BAR_Z, NET_Z = 15, 19
BOX_X0, BOX_X1, BOX_TOP, BOX_BOT = 193, 478, 216, 682
OUT_X0, OUT_X1 = 78, 593                     # ball is "out" beyond these (observed in-play range 78..593)

# ---------------------------------------------------------------- physics (px / frame, 50 frames/s)
GROUND_DRAG = 0.0300      # speed lost per frame on the ground   (GAMEPLAY 16/516=0.031; measured 0.027-0.031)
AIR_DRAG = 0.0194         # speed lost per frame in the air      (10/516; measured 0.02)
GRAVITY = 0.0703          # dz lost per frame                    (4608/65536; measured 0.07)
BOUNCE = 0.63             # |dz| kept on a bounce                (measured 0.61-0.70)
SETTLE_DZ = 0.6           # a bounce weaker than this settles    (GAMEPLAY 0xA000 = 0.625)
KICK_SPEED = 4.28         # shot / long kick                     (2208/516)
KICK_DZ = 1.25
CHIP_DZ = 2.0
FREE_PASS = 3.47          # pass with nobody in the stick direction (1792/516; kick-off dy=3.473 measured)
LONG_KICK = 4.96          # goal kick / keeper punt             (2560/516)
RUN_MIN, RUN_MAX = 1.95, 2.40   # player top speed range          (928..1250/516; measured p50 2.16, p90 2.35)
WITH_BALL = 0.875         # -12.5 % with the ball               (measured 1.82-1.97 p50)
KEEPER_SPEED, DIVE_SPEED = 2.0, 3.8
SLIDE_SPEED, SLIDE_DECEL, SLIDE_FRAMES = 3.5, 0.094, 62   # measured: 3.5 px/f, -0.094/f, 62 frames in state 1
SLIDE_HIT_FRAMES = 44     # a slide that meets the ball/man stops sooner (measured 18-44)
DOWN_FRAMES = 16
CONTACT = 6.0             # foot contact radius for winning a loose ball
PRESS_R = 90.0           # the 2nd-nearest player presses when the ball is closer than this
PRESS_WIN = 0.0          # a pressing non-controlled player cannot take the ball off a dribbler (only the controlled one can, 12.4)
HAS_BALL_R = 7.0
FOUL_P, TACKLE_WIN = 0.25, 0.35   # sliding into a dribbler: foul / clean win / miss (measured real: ~20 % fouls, ~25-30 % won)
PASS_BASE, PASS_PER_PX, PASS_MIN = 2.6, 0.008, 2.2
KEEPER_SAVE = 0.99       # keeper save chance for a ball he reaches: KEEPER_SAVE - 0.05*(speed-2.5) - 0.02*|dx|
CATCH_SPEED = 3.0        # saves of faster balls are parried (-> corners, rebounds), slower ones held
KEEPER_REACH, DIVE_REACH = 10, 22
KEEPER_RUSH = 40         # keeper runs at a dribbler in his box closer than this
SMOTHER = 0.35           # chance he takes the ball off a dribbler he reaches (one decision per approach)          # team.has_ball: some player within this of the ball (measured: true p90 6.3, false p10 8.2)
FRAMES_PER_MINUTE = 98    # game clock runs only while the ball is in play (measured exactly 98)

DIRV = [(0.0, -1.0), (0.70710678, -0.70710678), (1.0, 0.0), (0.70710678, 0.70710678),
        (0.0, 1.0), (-0.70710678, 0.70710678), (-1.0, 0.0), (-0.70710678, -0.70710678)]

# Off-ball positioning, fitted by least squares on 2 full recorded real matches (CALIBRATION.md).
# Normalised frame (team attacks the goal at y=129): x = a + b*(ball.x-336) + c*(ball.y-449) + d*poss,
# y = e + f*(ball.x-336) + g*(ball.y-449) + h*poss   (poss = 1 when only this team touches the ball)
FORMATION = [
    [335.944, 0.204, 0.001, 0.126, 748.897, 0.001, 0.03, 0.696], [502.501, 0.127, -0.027, 1.974, 550.131, -0.091, 0.535, 15.851],
    [388.023, 0.182, -0.074, -3.242, 644.549, 0.024, 0.38, 5.893], [295.389, 0.189, 0.041, 4.674, 617.864, 0.054, 0.44, 5.254],
    [176.354, 0.128, 0.025, 1.808, 551.452, 0.059, 0.517, 15.03], [508.287, 0.164, 0.001, 4.648, 392.533, 0.01, 0.551, 27.364],
    [369.379, 0.454, -0.021, -15.118, 513.973, 0.047, 0.576, 28.333], [312.677, 0.449, 0.035, 7.978, 473.887, -0.009, 0.598, 8.352],
    [170.873, 0.159, -0.006, -2.398, 391.06, 0.025, 0.559, 29.436], [369.967, 0.444, 0.046, 17.752, 357.221, 0.058, 0.567, 3.76],
    [309.728, 0.309, -0.035, -14.7, 332.328, -0.022, 0.486, 18.9]]
# kick-off line-ups recorded in the real engine (normalised: own goal at y=769)
KO_KICKER = [(336, 768), (486, 614), (386, 636), (286, 636), (186, 614), (526, 449), (396, 525), (276, 525),
             (231, 449), (366, 449), (336, 450)]
KO_OTHER = [(335, 758), (465, 636), (375, 636), (295, 636), (205, 636), (495, 525), (365, 569), (305, 569),
            (175, 525), (385, 492), (285, 492)]

FIRST_TIME_R = 9.0       # fire held >= 5 team updates and a loose ball this close: first-time shot
CONTEST_WIN = 0.5        # GAMEPLAY 12.4: equal skills -> 50/50, loser locked out 24 frames

# calibration hook: SWOSSIM_PARAMS='{"KEEPER_SAVE":0.9}' overrides module constants (for tuning only)
for _k, _v in json.loads(os.environ.get("SWOSSIM_PARAMS", "{}")).items():
    globals()[_k] = _v

# game states (subset used)
ST_KICKOFF, ST_GOALKICK_L, ST_GOALKICK_R, ST_KEEPER, ST_CORNER_L, ST_CORNER_R = 0, 1, 2, 3, 4, 5
ST_FOUL, ST_START, ST_SHOWERS, ST_TO_HT, ST_HT_RESULT, ST_HALF_END, ST_GAME_END = 13, 21, 22, 23, 25, 29, 30
IN_PLAY, STOPPED, WAITING = 100, 101, 102
WALK = {ST_KICKOFF: 265, ST_GOALKICK_L: 190, ST_GOALKICK_R: 190, ST_KEEPER: 3, ST_CORNER_L: 133, ST_CORNER_R: 133,
        ST_FOUL: 448, 15: 140, 16: 140, 17: 140, 18: 140, 19: 140, 20: 140}

# player sprite states (same numbers as the real engine)
PL_NORMAL, PL_TACKLING, PL_TACKLED, PL_THROW, PL_DIVE_HIGH, PL_DIVE_LOW, PL_DOWN, PL_KEEPER_HOLDS = 0, 1, 3, 5, 6, 7, 10, 11


def oct_dir(dx, dy):
    if dx == 0 and dy == 0:
        return -1
    return int(round(math.atan2(dx, -dy) / (math.pi / 4))) % 8


class P:
    __slots__ = ("x", "y", "dx", "dy", "dir", "state", "timer", "speed", "tx", "ty", "slot", "slide_v", "hit")

    def __init__(self, slot, speed):
        self.slot, self.speed = slot, speed
        self.x = self.y = self.dx = self.dy = 0.0
        self.dir, self.state, self.timer, self.tx, self.ty = 4, PL_NORMAL, 0, 0.0, 0.0
        self.slide_v = 0.0
        self.hit = False


class Team:
    def __init__(self, num, speeds):
        self.num = num                       # 1 or 2 (= bot / player number)
        self.pl = [P(i, speeds[i]) for i in range(11)]
        self.goals = 0
        self.ctrl = -1                       # controlled slot
        self.up = False                      # attacking_up
        self.has_ball = False
        self.lock = 0                        # frames this team cannot win the ball (lost a 50/50)
        self.fire_n = 0                      # team updates fire has been held
        self.fired = False                   # this press already produced a kick
        self.prev_fire = False
        self.stick = -1
        self.after = 0                       # aftertouch updates left
        self.after_dir = 0
        self.chipped = False
        self.kicker = -1                     # slot excluded from control right after a kick
        self.kicker_t = 0
        self.pass_to = -1
        self.presser = -1

    def norm(self, x, y):
        return (x, y) if self.up else (672 - x, 898 - y)

    raw = norm                                # the mirror is its own inverse


class Match:
    def __init__(self, seed=0x1234):
        self.seed = seed
        self.rng = random.Random(seed * 2654435761 % (1 << 32))
        sp = [KEEPER_SPEED] + [round(self.rng.uniform(RUN_MIN, RUN_MAX), 3) for _ in range(10)]
        self.t = [Team(1, sp), Team(2, list(sp))]           # identical squads: no built-in team advantage
        self.bx, self.by, self.bz = float(CX), float(CY), 0.0
        self.bdx = self.bdy = self.bdz = 0.0
        self.curl = (0.0, 0.0)
        self.owner = None                    # (team index, slot) dribbling the ball
        self.last_touch = 0
        self.frame = 0
        self.half = 1
        self.gs, self.gspl = ST_START, STOPPED
        self.phase_t = 0                     # frames spent in the current phase
        self.walk_len = 0
        self.restart = None                  # dict(kind, team, slot, spot)
        self.inplay_frames = 0
        self.minute = 0
        self.last_minute = False
        self.ht_seq = None
        self.ended = False
        self.dribble_t = 0
        self.keeper_shot = [None, None]      # per-team: frame a save was decided for the current shot
        self.events = []                     # (frame, kind, team, x, y, extra) -- for analysis / CALIBRATION.md
        self.set_sides()
        self.place_kickoff(0, instant=True)
        self.bx = 1672.0                     # the real engine parks the ball off-screen during the walk-out

    # ------------------------------------------------------------ helpers
    def set_sides(self):
        self.t[0].up = self.half == 2        # P1 attacks DOWN (towards y=769) in the 1st half
        self.t[1].up = self.half == 1

    def own_goal_y(self, ti):
        return Y1 if self.t[ti].up else Y0

    def ball_dist(self, p):
        return math.hypot(p.x - self.bx, p.y - self.by)

    def set_ball(self, x, y, z=0.0):
        self.bx, self.by, self.bz = float(x), float(y), float(z)
        self.bdx = self.bdy = self.bdz = 0.0
        self.curl = (0.0, 0.0)
        self.owner = None

    def formation_target(self, ti, slot):
        tm = self.t[ti]
        bxn, byn = tm.norm(self.bx, self.by)
        poss = 1.0 if (tm.has_ball and not self.t[1 - ti].has_ball) else 0.0
        c = FORMATION[slot]
        x = c[0] + c[1] * (bxn - CX) + c[2] * (byn - CY) + c[3] * poss
        y = c[4] + c[5] * (bxn - CX) + c[6] * (byn - CY) + c[7] * poss
        x, y = min(max(x, X0 + 4), X1 - 4), min(max(y, Y0 + 4), Y1 - 4)
        return tm.raw(x, y)

    # ------------------------------------------------------------ restarts
    def place_kickoff(self, kick_ti, instant=False):
        self.set_ball(CX, CY)
        for ti in (0, 1):
            tm = self.t[ti]
            lay = KO_KICKER if ti == kick_ti else KO_OTHER
            for i, p in enumerate(tm.pl):
                p.tx, p.ty = tm.raw(*lay[i])
                p.state, p.timer = PL_NORMAL, 0
                if instant:
                    p.x, p.y = p.tx, p.ty
                    p.dir = 0 if tm.up else 4
        self.restart = dict(kind=ST_KICKOFF, team=kick_ti, slot=10, spot=(CX, CY))

    def start_restart(self, kind, team, spot, slot=None, walk=None):
        """ball is dead: (kind,101) for 1 frame, (kind,kind) walking, then (kind,102) waits for fire"""
        if self.last_minute and kind != ST_KEEPER:          # the ball went dead after the 45th/90th minute
            return self.end_half()
        self.gs, self.gspl, self.phase_t = kind, STOPPED, 0
        self.owner = None
        for tm in self.t:
            tm.ctrl, tm.fire_n, tm.fired, tm.after, tm.pass_to = -1, 0, False, 0, -1
            for p in tm.pl:
                if p.state not in (PL_KEEPER_HOLDS,):
                    p.state, p.timer = PL_NORMAL, 0
        if kind == ST_KICKOFF:
            self.place_kickoff(team)
        else:
            tm = self.t[team]
            if slot is None:                 # nearest outfield player of the taking team
                slot = min(range(1, 11), key=lambda i: math.hypot(tm.pl[i].x - spot[0], tm.pl[i].y - spot[1]))
            self.restart = dict(kind=kind, team=team, slot=slot, spot=spot)
        self.walk_len = WALK[kind] if walk is None else walk
        if walk is None:
            if kind == ST_FOUL:
                self.walk_len += self.rng.randint(-150, 230)
            elif kind != ST_KEEPER:
                self.walk_len += self.rng.randint(-8, 30)
        self.keeper_shot = [None, None]

    def restart_positions(self):
        r = self.restart
        if r["kind"] == ST_KICKOFF:
            return
        sx, sy = r["spot"]
        for ti in (0, 1):
            tm = self.t[ti]
            for i, p in enumerate(tm.pl):
                if ti == r["team"] and i == r["slot"]:
                    gy = self.own_goal_y(ti)
                    off = 4 if r["kind"] != ST_KEEPER else 0
                    p.tx, p.ty = sx, sy + (off if gy > sy else -off)
                    if r["kind"] in (15, 16, 17, 18, 19, 20):
                        p.tx = sx
                    continue
                if r["kind"] == ST_KEEPER and i == 0 and ti == r["team"]:
                    continue
                tx, ty = self.formation_target(ti, i)
                keep = 60 if r["kind"] == ST_KEEPER else 30
                if ti != r["team"] and math.hypot(tx - sx, ty - sy) < keep:      # keep the distance
                    a = math.atan2(ty - sy, tx - sx) if (tx, ty) != (sx, sy) else 1.0
                    tx, ty = sx + keep * math.cos(a), sy + keep * math.sin(a)
                p.tx, p.ty = tx, ty

    # ------------------------------------------------------------ the frame
    def step(self, inputs):
        """advance one frame; inputs = [(dir, fire), (dir, fire)] for P1, P2 in RAW directions"""
        f = self.frame
        if self.gs == IN_PLAY:
            self.play_frame(inputs)
        elif self.gs == ST_START:
            self.phase_t += 1
            if self.phase_t >= 100:
                self.start_restart(ST_KICKOFF, 0, (CX, CY), walk=253)
                self.gspl = STOPPED
        elif self.ht_seq is not None:
            self.halftime_frame()
        elif self.gs == ST_GAME_END:
            pass
        else:
            self.restart_frame(inputs)
        for tm in self.t:
            if tm.lock:
                tm.lock -= 1
        self.update_has_ball()
        self.frame = f + 1

    def halftime_frame(self):
        seq = self.ht_seq
        self.phase_t += 1
        stage, length = seq[0]
        if self.phase_t >= length:
            seq.pop(0)
            self.phase_t = 0
            if not seq:
                self.ht_seq = None
                self.start_restart(ST_KICKOFF, 1, (CX, CY), walk=253)
                return
            self.gs = seq[0][0]
            if self.gs == ST_SHOWERS:
                pass
        if self.gs == ST_SHOWERS and self.phase_t == 1 and self.half == 1:
            self.half = 2
            self.inplay_frames = 0
            self.set_sides()
            for tm in self.t:
                for p in tm.pl:
                    p.x, p.y = 672 - p.x, 898 - p.y

    def end_half(self):
        self.owner = None
        for tm in self.t:
            tm.ctrl = -1
        if self.half == 1:
            self.ht_seq = [(ST_HALF_END, 99), (ST_TO_HT, 250), (ST_HT_RESULT, 700), (ST_SHOWERS, 100)]
            self.gs, self.gspl, self.phase_t = ST_HALF_END, STOPPED, 0
        else:
            self.gs, self.gspl = ST_GAME_END, STOPPED
        self.last_minute = False

    def restart_frame(self, inputs):
        r = self.restart
        self.phase_t += 1
        if self.gspl == STOPPED and self.phase_t >= 1:
            self.gspl = r["kind"]
            if r["kind"] != ST_KICKOFF:
                self.set_ball(*r["spot"])
            self.restart_positions()
            if r["kind"] == ST_KEEPER:
                kp = self.t[r["team"]].pl[0]
                kp.state = PL_KEEPER_HOLDS
        if self.gspl == r["kind"]:
            self.walk_players(fast=False)
            if self.phase_t > self.walk_len:
                tm = self.t[r["team"]]
                p = tm.pl[r["slot"]]
                p.x, p.y, p.dx, p.dy = p.tx, p.ty, 0.0, 0.0
                p.dir = 0 if tm.up else 4
                if r["kind"] in (15, 16, 17, 18, 19, 20):
                    p.state = PL_THROW
                tm.ctrl = r["slot"]
                tm.fire_n, tm.fired = 0, False
                tm.prev_fire = False
                self.gspl = WAITING
            return
        if self.gspl == WAITING:
            self.walk_players(fast=False, skip=(r["team"], r["slot"]))
            ti = r["team"]
            tm = self.t[ti]
            if ti % 2 != self.frame % 2:                   # this team's input is read on alternate frames
                return
            d, fire = inputs[ti]
            p = tm.pl[r["slot"]]
            if d >= 0:
                p.dir = d
            if fire:
                tm.fire_n += 1
                if tm.fire_n == 5:
                    self.take_restart(ti, long=True)
            else:
                if 1 <= tm.fire_n <= 4:
                    self.take_restart(ti, long=False)
                tm.fire_n = 0

    def take_restart(self, ti, long):
        r = self.restart
        tm = self.t[ti]
        p = tm.pl[r["slot"]]
        kind = r["kind"]
        d = p.dir
        self.gs = self.gspl = IN_PLAY
        p.state = PL_NORMAL
        self.last_touch = ti
        self.bx, self.by = float(p.x), float(p.y)
        if kind == ST_KICKOFF:
            self.bx, self.by = float(CX), float(CY)
        if kind in (ST_GOALKICK_L, ST_GOALKICK_R) or kind == ST_KEEPER:
            fwd = 0 if tm.up else 4
            if d < 0 or min((d - fwd) % 8, (fwd - d) % 8) > 2:
                d = fwd
            if kind == ST_KEEPER and not long:
                self.kick(ti, r["slot"], d, pass_=True, speed_cap=3.0, dz=0.7)        # throw (measured 3.0, dz 0.64-0.70)
            elif kind != ST_KEEPER and not long:
                self.kick(ti, r["slot"], d, pass_=True)                               # goal kick tap = pass (3.2-3.5)
            else:
                self.launch(d, LONG_KICK, 1.375 if kind != ST_KEEPER else CHIP_DZ)
        elif kind in (15, 16, 17, 18, 19, 20):
            inward = 2 if self.bx < CX else 6
            if d < 0 or (self.bx < CX and d in (5, 6, 7)) or (self.bx > CX and d in (1, 2, 3)):
                d = inward
            self.kick(ti, r["slot"], d, pass_=True, speed_cap=2.8, dz=1.0)
        elif kind in (ST_CORNER_L, ST_CORNER_R):
            if d < 0:
                d = oct_dir(CX - self.bx, CY - self.by)
            if long:
                self.launch(d, KICK_SPEED, KICK_DZ + 0.4)
            else:
                self.kick(ti, r["slot"], d, pass_=True)
        else:                                               # kick-off / free kick
            if d < 0:
                d = 0 if tm.up else 4
            if long:
                self.launch(d, KICK_SPEED + 0.1, KICK_DZ)
            else:
                self.kick(ti, r["slot"], d, pass_=True)
        tm.kicker, tm.kicker_t = r["slot"], 12
        tm.fired = True
        tm.after, tm.after_dir, tm.chipped = 10, d, False
        self.events.append((self.frame, "restart%d%s" % (kind, "L" if long else ""), ti, round(self.bx), round(self.by), 0))
        self.restart = None

    # ------------------------------------------------------------ kicking
    def launch(self, d, speed, dz):
        ux, uy = DIRV[d]
        self.owner = None
        self.bdx, self.bdy, self.bdz = ux * speed, uy * speed, dz
        self.curl = (0.0, 0.0)

    def kick(self, ti, slot, d, pass_, speed_cap=4.2, dz=0.0):
        """pass: to the nearest team-mate lying along direction d (45-degree cone), else a free pass"""
        tm = self.t[ti]
        me = tm.pl[slot]
        ux, uy = DIRV[d]
        best, bd = -1, 1e9
        for i, p in enumerate(tm.pl):
            if i == slot or i == 0:
                continue
            vx, vy = p.x - me.x, p.y - me.y
            dist = math.hypot(vx, vy)
            if dist < 12 or dist > 260:
                continue
            if (vx * ux + vy * uy) / dist < 0.70:
                continue
            if dist < bd:
                best, bd = i, dist
        self.owner = None
        if best >= 0:
            p = tm.pl[best]
            vx, vy = p.x + p.dx * 8 - self.bx, p.y + p.dy * 8 - self.by
            dist = max(math.hypot(vx, vy), 1.0)
            sp = min(max(PASS_BASE + PASS_PER_PX * dist, PASS_MIN), speed_cap)   # distance table (measured 3.2-4.2 on restarts)
            self.bdx, self.bdy = vx / dist * sp, vy / dist * sp
            tm.pass_to = best
        else:
            sp = min(FREE_PASS, speed_cap)
            self.bdx, self.bdy = ux * sp, uy * sp
            tm.pass_to = -1
        self.bdz = dz
        self.curl = (0.0, 0.0)

    # ------------------------------------------------------------ in play
    def play_frame(self, inputs):
        ti_upd = self.frame % 2                  # P1 reads input on even frames, P2 on odd
        self.team_update(ti_upd, inputs[ti_upd])
        self.move_players()
        self.move_ball()
        self.contacts()
        if self.gs != IN_PLAY:
            return
        self.check_out()
        if self.gs != IN_PLAY:
            return
        self.inplay_frames += 1
        limit = 45 if self.half == 1 else 90
        if self.inplay_frames % FRAMES_PER_MINUTE == 0 and self.minute < limit:
            self.minute += 1                              # the clock runs only while the ball is in play
            if self.minute >= limit:
                self.last_minute = True
        if self.last_minute:
            lt = self.t[self.last_touch]
            _, byn = lt.norm(self.bx, self.by)
            if byn > CY:                          # ball back in the last toucher's own half: whistle
                self.end_half()

    def eligible(self, tm, i):
        p = tm.pl[i]
        if i == 0:
            return False
        if i == tm.kicker and tm.kicker_t > 0:
            return False
        return p.state in (PL_NORMAL, PL_THROW)

    def team_update(self, ti, inp):
        tm = self.t[ti]
        if tm.kicker_t:
            tm.kicker_t -= 1
        d, fire = inp
        # --- who is controlled: the dribbler, else the nearest eligible player to the ball
        if self.owner and self.owner[0] == ti:
            tm.ctrl = self.owner[1]
        else:
            best, bd = -1, 1e18
            for i in range(11):
                if not self.eligible(tm, i):
                    continue
                q = tm.pl[i]
                dd = (q.x - self.bx) ** 2 + (q.y - self.by) ** 2
                if dd < bd:
                    best, bd = i, dd
            cur = tm.ctrl
            if cur >= 0 and self.eligible(tm, cur) and best != cur:
                q = tm.pl[cur]
                if (q.x - self.bx) ** 2 + (q.y - self.by) ** 2 <= bd + 40:   # hysteresis
                    best = cur
            if best >= 0 and tm.pl[best].state == PL_NORMAL:
                tm.ctrl = best
            elif best < 0 and (cur < 0 or tm.pl[cur].state not in (PL_TACKLING, PL_DOWN)):
                tm.ctrl = -1
        # --- the second-nearest outfield player closes the ball down (measured: real off-ball defenders are
        #     much closer to the ball than a pure formation model gives)
        pr, pd = -1, 1e18
        for i in range(1, 11):
            if i == tm.ctrl or tm.pl[i].state != PL_NORMAL:
                continue
            q = tm.pl[i]
            dd = (q.x - self.bx) ** 2 + (q.y - self.by) ** 2
            if dd < pd:
                pr, pd = i, dd
        tm.presser = pr if pd < PRESS_R * PRESS_R else -1
        tm.stick = d
        # --- aftertouch
        if tm.after > 0:
            tm.after -= 1
            if d >= 0 and self.owner is None:
                rel = (d - tm.after_dir) % 8
                n = 10 - tm.after
                if rel in (3, 4, 5) and n >= 3 and not tm.chipped and self.bdz > 0:      # pull back: chip
                    self.bdz += CHIP_DZ - KICK_DZ
                    self.bdx *= 0.9
                    self.bdy *= 0.9
                    tm.chipped = True
                elif rel in (1, 2, 6, 7):                                                # sideways: curl
                    s = 0.045 * (tm.after / 10.0)
                    ux, uy = DIRV[tm.after_dir]
                    px, py = (-uy, ux) if rel in (1, 2) else (uy, -ux)
                    self.bdx += px * s * 2
                    self.bdy += py * s * 2
        # --- fire
        c = tm.ctrl
        me = tm.pl[c] if c >= 0 else None
        has = self.owner == (ti, c)
        if fire:
            tm.fire_n += 1
        if me is not None and me.state == PL_NORMAL:
            loose_at_feet = (self.owner is None and self.bz < 8 and not tm.lock and
                             self.ball_dist(me) < FIRST_TIME_R and not (c == tm.kicker and tm.kicker_t))
            if (has or loose_at_feet) and fire and tm.fire_n >= 5 and not tm.fired:   # also first-time on a loose ball
                kd = d if d >= 0 else me.dir
                self.launch(kd, KICK_SPEED + 0.05 * self.rng.randint(0, 5), KICK_DZ)
                self.after_kick(ti, c, kd, "shot")
            elif has and not fire and 1 <= tm.fire_n <= 4 and not tm.fired:
                kd = d if d >= 0 else me.dir
                self.kick(ti, c, kd, pass_=True)
                self.after_kick(ti, c, kd, "pass")
            elif not has and fire and tm.fire_n == 1 and not loose_at_feet:
                sd = d if d >= 0 else me.dir
                if self.ball_dist(me) < 12 and 6 <= self.bz <= 18:          # header
                    self.launch(sd, 3.0, 0.3)
                    self.after_kick(ti, c, sd, "header")
                else:                                                    # sliding tackle
                    me.state, me.timer, me.dir, me.slide_v, me.hit = PL_TACKLING, SLIDE_FRAMES, sd, SLIDE_SPEED, False
                    ux, uy = DIRV[sd]
                    me.dx, me.dy = ux * SLIDE_SPEED, uy * SLIDE_SPEED
        if not fire:
            tm.fire_n, tm.fired = 0, False
        # --- stick
        if me is not None and me.state == PL_NORMAL:
            if d >= 0:
                sp = me.speed * (WITH_BALL if has else 1.0)
                ux, uy = DIRV[d]
                me.dx, me.dy, me.dir = ux * sp, uy * sp, d
            else:
                me.dx = me.dy = 0.0

    def after_kick(self, ti, slot, d, kind="kick"):
        self.events.append((self.frame, kind, ti, round(self.bx), round(self.by), round(math.hypot(self.bdx, self.bdy), 2)))
        tm = self.t[ti]
        tm.fired = True
        tm.kicker, tm.kicker_t = slot, 6
        tm.after, tm.after_dir, tm.chipped = 10, d, False
        self.last_touch = ti
        self.owner = None
        self.keeper_shot = [None, None]

    def walk_players(self, fast=False, skip=None):
        for ti in (0, 1):
            for i, p in enumerate(self.t[ti].pl):
                if skip == (ti, i):
                    p.dx = p.dy = 0.0
                    continue
                vx, vy = p.tx - p.x, p.ty - p.y
                dist = math.hypot(vx, vy)
                if dist < 1.0:
                    p.dx = p.dy = 0.0
                    continue
                sp = min(p.speed, dist)
                p.dx, p.dy = vx / dist * sp, vy / dist * sp
                p.x += p.dx
                p.y += p.dy
                p.dir = oct_dir(vx, vy)

    def keeper_ai(self, ti, p):
        tm = self.t[ti]
        gy = self.own_goal_y(ti)
        sgn = 1 if gy > CY else -1                 # +1: goal at the bottom
        if p.state in (PL_DIVE_HIGH, PL_DIVE_LOW):
            p.timer -= 1
            p.dx *= 0.92
            p.dy *= 0.92
            if p.timer <= 0:
                p.state, p.dx, p.dy = PL_NORMAL, 0.0, 0.0
            return
        home_y = gy - sgn * 20
        tx = CX + 0.2 * (self.bx - CX)
        ty = home_y
        # a loose ball in the box that he is closest to: go and claim it
        in_box = BOX_X0 <= self.bx <= BOX_X1 and ((sgn > 0 and self.by >= BOX_BOT) or (sgn < 0 and self.by <= BOX_TOP))
        if in_box and self.owner is not None and self.owner[0] != ti and self.ball_dist(p) < KEEPER_RUSH:
            tx, ty = self.bx, self.by                 # come off the line at a dribbler in the box
        elif in_box and self.owner is None and math.hypot(self.bdx, self.bdy) < 2.2:
            me_d = self.ball_dist(p)
            others = min(self.ball_dist(q) for t2 in self.t for q in t2.pl if q is not p)
            if me_d < others + 4:
                tx, ty = self.bx, self.by
        # a shot coming at goal: move across to where it crosses his line (dive if it is too far to walk)
        if self.bdy * sgn > 1.0 and self.owner is None:
            tline = (p.y - self.by) / self.bdy
            if 0 < tline < 60:
                px = self.bx + self.bdx * tline
                if MOUTH0 - 10 <= px <= MOUTH1 + 10:
                    tx, ty = px, p.y
                    gap = px - p.x
                    if tline < 24 and abs(gap) > 6 and abs(gap) > KEEPER_SPEED * tline:
                        p.state, p.timer = (PL_DIVE_HIGH if self.bz > 8 else PL_DIVE_LOW), 24
                        v = min(DIVE_SPEED, abs(gap) / max(tline, 1.0) * 1.1)
                        p.dx, p.dy, p.dir = (v if gap > 0 else -v), 0.0, (2 if gap > 0 else 6)
                        return
        tx = min(max(tx, BOX_X0), BOX_X1)
        ty = min(max(ty, Y0), BOX_TOP) if sgn < 0 else min(max(ty, BOX_BOT), Y1)
        vx, vy = tx - p.x, ty - p.y
        dist = math.hypot(vx, vy)
        if dist < 1.0:
            p.dx = p.dy = 0.0
        else:
            sp = min(KEEPER_SPEED, dist)
            p.dx, p.dy = vx / dist * sp, vy / dist * sp
            p.dir = oct_dir(vx, vy)

    def move_players(self):
        for ti in (0, 1):
            tm = self.t[ti]
            for i, p in enumerate(tm.pl):
                st = p.state
                if st == PL_TACKLING:
                    p.timer -= 1
                    p.slide_v = max(p.slide_v - SLIDE_DECEL, 0.0)
                    ux, uy = DIRV[p.dir]
                    p.dx, p.dy = ux * p.slide_v, uy * p.slide_v
                    if p.timer <= 0:
                        p.state, p.dx, p.dy = PL_NORMAL, 0.0, 0.0
                elif st in (PL_DOWN, PL_TACKLED):
                    p.dx = p.dy = 0.0
                    p.timer -= 1
                    if p.timer <= 0:
                        p.state = PL_NORMAL
                elif i == 0:
                    self.keeper_ai(ti, p)
                elif i == tm.ctrl:
                    pass                                   # moved by the stick (team_update)
                else:
                    if tm.pass_to == i and self.owner is None and self.last_touch == ti:
                        tx, ty = self.bx + self.bdx * 10, self.by + self.bdy * 10
                    elif i == tm.presser and not (self.owner and self.owner[0] == ti):
                        tx, ty = self.bx + self.bdx * 4, self.by + self.bdy * 4
                    else:
                        tx, ty = self.formation_target(ti, i)
                    vx, vy = tx - p.x, ty - p.y
                    dist = math.hypot(vx, vy)
                    if dist < 3.0:
                        p.dx = p.dy = 0.0
                    else:
                        p.dx, p.dy = vx / dist * p.speed, vy / dist * p.speed
                        p.dir = oct_dir(vx, vy)
                p.x = min(max(p.x + p.dx, 70.0), 602.0)
                p.y = min(max(p.y + p.dy, 110.0), 788.0)

    def move_ball(self):
        if self.owner is not None:
            ti, slot = self.owner
            p = self.t[ti].pl[slot]
            self.dribble_t += 1
            ph = self.dribble_t % 12
            off = 3.6 + 0.47 * (ph if ph < 6 else 12 - ph)     # ball runs 3.6 .. 6.4 px ahead (measured p50 5.0, p90 6.4)
            moving = p.dx != 0 or p.dy != 0
            ux, uy = DIRV[p.dir] if p.dir >= 0 else (0.0, 0.0)
            if not moving:
                off = 3.0
            tx, ty = p.x + ux * off, p.y + uy * off
            vx, vy = tx - self.bx, ty - self.by
            dist = math.hypot(vx, vy)
            if dist > 3.0:                                    # turning: the ball swings round, 3 px/frame max
                vx, vy = vx / dist * 3.0, vy / dist * 3.0
            self.bdx, self.bdy = vx, vy
            self.bx += vx
            self.by += vy
            if self.bz > 0:
                self.bz = max(self.bz - 1.0, 0.0)
            self.bdz = 0.0
            return
        sp = math.hypot(self.bdx, self.bdy)
        if sp > 0:
            drag = AIR_DRAG if self.bz > 0 else GROUND_DRAG
            ns = max(sp - drag, 0.0)
            if ns < 0.05 and self.bz <= 0:
                ns = 0.0
            self.bdx *= ns / sp
            self.bdy *= ns / sp
        self.bx += self.bdx
        self.by += self.bdy
        if self.bz > 0 or self.bdz > 0:
            self.bdz -= GRAVITY
            self.bz += self.bdz
            if self.bz <= 0:
                self.bz = 0.0
                nd = -self.bdz * BOUNCE
                self.bdz = nd if nd >= SETTLE_DZ else 0.0

    def contacts(self):
        if self.bz >= 8:
            self.keeper_check()
            return
        own = self.owner
        # sliding tackles
        for ti in (0, 1):
            for i, p in enumerate(self.t[ti].pl):
                if p.state != PL_TACKLING or p.hit or p.slide_v < 0.3:
                    continue
                if self.ball_dist(p) < 8:
                    if own and own[0] != ti:
                        victim = self.t[own[0]].pl[own[1]]
                        r = self.rng.random()
                        if r < FOUL_P:                               # took the man: free kick
                            victim.state, victim.timer = PL_TACKLED, 40
                            self.slide_hit(p)
                            self.events.append((self.frame, "foul", ti, round(p.x), round(p.y), 0))
                            self.foul(own[0], victim)
                            return
                        if r > FOUL_P + TACKLE_WIN:                  # missed: the dribbler keeps it
                            self.slide_hit(p)
                            self.events.append((self.frame, "tackle_miss", ti, round(p.x), round(p.y), 0))
                            continue
                        victim.state, victim.timer = PL_TACKLED, 30
                        self.t[own[0]].lock = 16
                    self.events.append((self.frame, "tackle_won", ti, round(p.x), round(p.y), 0))
                    ux, uy = DIRV[p.dir]
                    sp = 2.6 + 0.6 * self.rng.random()
                    self.owner = None
                    self.bdx, self.bdy, self.bdz = ux * sp, uy * sp, 0.0
                    self.last_touch = ti
                    self.slide_hit(p)
                    return
                for j, q in enumerate(self.t[1 - ti].pl):         # took the man, not the ball
                    if j and q.state == PL_NORMAL and math.hypot(q.x - p.x, q.y - p.y) < 7:
                        q.state, q.timer = PL_TACKLED, 40
                        self.slide_hit(p)
                        if own and own == (1 - ti, j) and self.rng.random() < 0.35:
                            self.foul(1 - ti, q)
                            return
        self.keeper_check()
        if self.gs != IN_PLAY:
            return
        own = self.owner
        if own is not None:
            ti, slot = own
            # a 50/50: the other team's controlled player arrives at the ball
            ot = self.t[1 - ti]
            if not ot.lock:
                for j, chance in ((ot.ctrl, CONTEST_WIN), (ot.presser, PRESS_WIN)):
                    if j <= 0 or chance <= 0:
                        continue
                    q = ot.pl[j]
                    if q.state == PL_NORMAL and self.ball_dist(q) < CONTACT and (q.dx or q.dy):
                        if self.t[ti].stick < 0:                 # dribbler not holding a direction: no contest
                            self.owner = (1 - ti, j)
                            self.last_touch = 1 - ti
                            self.dribble_t = 0
                            break
                        if self.rng.random() < chance:           # GAMEPLAY 12.4: 50/50, loser locked out 24 frames
                            self.t[ti].lock = 24
                            self.owner = None
                        else:
                            ot.lock = 24
                        self.bdx = self.bdy = 0.0
                        break
            return
        # loose low ball: first the controlled players, then anybody close
        cand = []
        for ti in (0, 1):
            tm = self.t[ti]
            if tm.lock:
                continue
            for i, p in enumerate(tm.pl):
                if i == 0 or p.state not in (PL_NORMAL, PL_THROW):
                    continue
                if i == tm.kicker and tm.kicker_t > 0:
                    continue
                dd = self.ball_dist(p)
                r = CONTACT if i == tm.ctrl else CONTACT - 1.5
                if dd < r:
                    cand.append((0 if i == tm.ctrl else 1, dd, ti, i))
        if cand:
            cand.sort()
            _, _, ti, i = cand[0]
            self.owner = (ti, i)
            self.last_touch = ti
            self.t[ti].pass_to = -1
            self.t[ti].after = 0
            self.dribble_t = 0
            self.keeper_shot = [None, None]

    def slide_hit(self, p):
        """the slide met the ball or a man: it slows to 1.28 px/f and ends sooner (measured)"""
        p.slide_v = min(p.slide_v, 1.28)
        p.timer = max(min(p.timer, SLIDE_HIT_FRAMES - (SLIDE_FRAMES - p.timer)), 1)
        p.hit = True

    def keeper_check(self):
        for ti in (0, 1):
            k = self.t[ti].pl[0]
            gy = self.own_goal_y(ti)
            sgn = 1 if gy > CY else -1
            if self.owner is not None and self.owner[0] == ti:
                continue
            dx, dy = self.bx - k.x, self.by - k.y
            reach = DIVE_REACH if k.state in (PL_DIVE_HIGH, PL_DIVE_LOW) else KEEPER_REACH
            if abs(dy) > max(6, abs(self.bdy)) or abs(dx) > reach or self.bz > 22:
                continue
            sp = math.hypot(self.bdx, self.bdy)
            moving_in = self.bdy * sgn > 0.3
            if not moving_in and sp > 0.6 and self.last_touch == ti:
                continue
            if self.owner is not None and abs(dx) < 5 and abs(dy) < 5:      # walked into his body: his ball
                self.keeper_shot[ti] = True
            if self.owner is not None and self.keeper_shot[ti] is None:   # a dribbler at his feet: smother?
                self.keeper_shot[ti] = self.rng.random() < SMOTHER
            if self.keeper_shot[ti] is None:
                # one save decision per shot: harder for fast balls far from the keeper's body
                p_save = KEEPER_SAVE - 0.05 * max(sp - 2.5, 0) - 0.02 * abs(dx)
                self.keeper_shot[ti] = self.rng.random() < p_save
            if not self.keeper_shot[ti]:
                continue
            if sp < CATCH_SPEED or (abs(dx) < 3 and self.bz < 10):
                if self.owner is not None:
                    o = self.owner
                    self.t[o[0]].lock = 16
                self.last_touch = ti
                k.state = PL_KEEPER_HOLDS
                self.events.append((self.frame, "catch", ti, round(self.bx), round(self.by), round(sp, 2)))
                self.start_restart(ST_KEEPER, ti, (k.x, k.y), slot=0)
                return
            # parry
            self.events.append((self.frame, "parry", ti, round(self.bx), round(self.by), round(sp, 2)))
            self.owner = None
            side = 1 if (self.bx > k.x or (self.bx == k.x and self.rng.random() < 0.5)) else -1
            self.bdy = self.bdy * (0.6 * self.rng.random() - 0.25)      # pushed wide: corners, rebounds
            self.bdx = side * (2.5 + 1.0 * self.rng.random())
            self.bdz = 0.8
            self.last_touch = ti
            self.keeper_shot[ti] = None

    def foul(self, ti, victim):
        tm = self.t[ti]
        x, y = victim.x, victim.y
        xn, yn = tm.norm(x, y)
        if BOX_X0 <= xn <= BOX_X1 and yn <= BOX_TOP:      # no penalties in the sim: free kick on the box line
            yn = BOX_TOP + 4
        x, y = tm.raw(xn, yn)
        slot = self.t[ti].pl.index(victim)
        self.start_restart(ST_FOUL, ti, (x, y), slot=slot)

    def check_out(self):
        x, y, z = self.bx, self.by, self.bz
        if Y0 <= y <= Y1:
            if x < OUT_X0 or x > OUT_X1:
                ti = 1 - self.last_touch
                tm = self.t[ti]
                lx = X0 if x < CX else X1
                sy = min(max(y, Y0 + 5), Y1 - 5)
                _, yn = tm.norm(lx, sy)
                third = 0 if yn < 342 else (1 if yn < 556 else 2)      # forward / centre / back
                kind = (15 if lx == X1 else 18) + third
                self.start_restart(kind, ti, (lx, int(sy)))
            return
        top = y < Y0
        # which team defends this goal line
        dti = 0 if (self.own_goal_y(0) == (Y0 if top else Y1)) else 1
        if MOUTH0 <= x - 1 <= MOUTH1 and z <= BAR_Z:
            self.goal(1 - dti)
            return
        if (POST0 <= x <= POST1) and z <= NET_Z:             # post / crossbar: back into play
            self.by = Y0 if top else Y1
            self.bdy = -self.bdy * 0.5
            self.bdz = abs(self.bdz) * 0.5
            return
        left = x < CX
        if self.last_touch == dti:
            cx = 86 if left else 585
            cy = 134 if top else 764
            kind = ST_CORNER_L if ((cx > CX) == (cy > CY)) else ST_CORNER_R
            self.start_restart(kind, 1 - dti, (cx, cy))
        else:
            gx = 276 if left else 396
            gy = 154 if top else 744
            kind = ST_GOALKICK_L if ((gx < CX) == (gy > CY)) else ST_GOALKICK_R
            self.start_restart(kind, dti, (gx, gy), slot=0)

    def goal(self, ti):
        self.events.append((self.frame, "goal", ti, round(self.bx), round(self.by), self.last_touch))
        self.t[ti].goals += 1
        self.owner = None
        if self.last_minute:                                 # a goal in the last minute ends the half
            self.end_half()
            return
        self.start_restart(ST_KICKOFF, 1 - ti, (CX, CY))

    def update_has_ball(self):
        for ti in (0, 1):
            tm = self.t[ti]
            if self.gs != IN_PLAY:
                tm.has_ball = False
                continue
            hb = self.owner is not None and self.owner[0] == ti
            if not hb and self.bz < 12:
                for p in tm.pl:
                    if abs(p.x - self.bx) < HAS_BALL_R and abs(p.y - self.by) < HAS_BALL_R and \
                            math.hypot(p.x - self.bx, p.y - self.by) < HAS_BALL_R:
                        hb = True
                        break
            tm.has_ball = hb

    # ------------------------------------------------------------ protocol
    def state_json(self, me):
        own, opp = self.t[me - 1], self.t[2 - me]
        b = ('{"frame":%d,"player":%d,"game_state":%d,"game_state_pl":%d,"half":%d,"minute":%d,'
             '"ball":{"x":%d,"y":%d,"z":%d,"dx":%.3f,"dy":%.3f,"dz":%.3f},' %
             (self.frame, me, self.gs, self.gspl, self.half, self.minute,
              math.floor(self.bx), math.floor(self.by), math.floor(self.bz), self.bdx, self.bdy, self.bdz))
        return b + self._team("own", own) + "," + self._team("opp", opp) + "}\n"

    def _team(self, name, tm):
        pl = ",".join("[%d,%d,%.3f,%.3f,%d,%d,0]" % (math.floor(p.x), math.floor(p.y), p.dx, p.dy, p.dir, p.state)
                      for p in tm.pl)
        return ('"%s":{"team_number":%d,"attacking_up":%s,"goals":%d,"has_ball":%s,"controlled":%d,"players":[%s]}' %
                (name, tm.num, "true" if tm.up else "false", tm.goals, "true" if tm.has_ball else "false", tm.ctrl, pl))

    def nearest_ctrl_bot(self):
        """bridge stall watchdog: the bot whose controlled player is nearest the ball, or -1"""
        best, bd = -1, 1 << 30
        for i in (0, 1):
            tm = self.t[i]
            if tm.ctrl < 0:
                continue
            p = tm.pl[tm.ctrl]
            dd = (math.floor(p.x) - math.floor(self.bx)) ** 2 + (math.floor(p.y) - math.floor(self.by)) ** 2
            if dd < bd:
                best, bd = i, dd
        return best


# ---------------------------------------------------------------- bots as subprocesses (exactly like bot_bridge.c)
HERE = os.path.dirname(os.path.abspath(__file__))
RUNTIME = os.path.normpath(os.path.join(HERE, "..", "sdk", "swosbot.py"))


class Bot:
    def __init__(self, spec, errpath, timeout_ms):
        self.spec = spec
        if spec.endswith(".py") and os.path.isfile(spec):
            self.cmd = [sys.executable, "-u", "-I", "-S", RUNTIME, os.path.abspath(spec)]
            self.cmd_str = "python3 -u -I -S swosbot.py " + os.path.abspath(spec)
            shell = False
        else:                                   # any other command line, run with sh -c like the bridge
            self.cmd, self.cmd_str, shell = spec, spec, True
        self.err = open(errpath, "ab")
        self.proc = subprocess.Popen(self.cmd, shell=shell, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=self.err, bufsize=0, close_fds=True)
        self.fd_in, self.fd_out = self.proc.stdin.fileno(), self.proc.stdout.fileno()
        self.timeout = timeout_ms
        self.dir, self.fire = -1, 0
        self.dead, self.why = False, ""
        self.calls, self.ms_total, self.ms_max = 0, 0.0, 0.0
        self.stalls = 0
        self.buf = b""
        self.t0 = 0.0
        self.waiting = False

    def forfeit(self, why):
        self.waiting = False
        if self.dead:
            return
        self.dead, self.dir, self.fire, self.why = True, -1, 0, why
        try:
            self.proc.kill()
            self.proc.wait(5)
        except Exception:
            pass

    def send(self, line):
        if self.dead:
            return
        self.t0 = time.monotonic()
        self.waiting = True
        try:
            data = line.encode()
            while data:
                n = os.write(self.fd_in, data)
                data = data[n:]
        except OSError:
            self.forfeit("write failed (bot exited?)")

    def take_line(self, now):
        self.waiting = False
        line, self.buf = self.buf.split(b"\n", 1)
        dt = (now - self.t0) * 1000.0
        self.ms_total += dt
        self.ms_max = max(self.ms_max, dt)
        self.calls += 1
        parts = line.split()
        try:
            d = int(parts[0])                   # like sscanf("%d %d"): the first integer is required
        except Exception:
            return self.forfeit("unparsable reply")
        try:
            f = int(parts[1]) if len(parts) > 1 else 0
        except Exception:
            f = 0
        self.dir = d if 0 <= d <= 7 else -1
        self.fire = 1 if f != 0 else 0

    def close(self):
        if not self.dead:
            try:
                self.proc.stdin.close()
                self.proc.terminate()
                self.proc.wait(5)
            except Exception:
                self.proc.kill()
        self.err.close()

    def result(self):
        return {"cmd": self.cmd_str, "calls": self.calls, "ms_total": round(self.ms_total, 1),
                "ms_max": round(self.ms_max, 2), "stalls": self.stalls, "forfeit": self.why}


def recv_all(bots):
    """Wait for one reply line from every live bot. Each reply is timed from that bot's own send, as in
    the bridge (which asks P1, then P2; here both think in parallel -- a bot never sees the other's state
    or answer, so the only difference is that matches run faster)."""
    while True:
        pending = [b for b in bots if b.waiting and not b.dead]
        now = time.monotonic()
        for b in pending:
            if b"\n" in b.buf:
                b.take_line(now)
            elif now - b.t0 >= b.timeout / 1000.0:
                b.forfeit("reply timeout")
        pending = [b for b in pending if b.waiting and not b.dead]
        if not pending:
            return
        left = min(b.timeout / 1000.0 - (now - b.t0) for b in pending)
        r, _, _ = select.select([b.fd_out for b in pending], [], [], max(left, 0.0))
        for b in pending:
            if b.fd_out in r:
                try:
                    chunk = os.read(b.fd_out, 4096)
                except OSError:
                    chunk = b""
                if not chunk:
                    b.forfeit("bot closed stdout")
                else:
                    b.buf += chunk


def run_match(bot1, bot2, seed=0x1234, out=None, every=1, timeout_ms=2000, stall=250, overtime=3000,
              max_frames=40000, end_tail=100, trace=True, frame_hook=None):
    """Play one match. Returns the result dict (same keys as the real bridge's result.json)."""
    if out:
        os.makedirs(out, exist_ok=True)
        if os.path.exists(os.path.join(out, "result.json")):
            os.remove(os.path.join(out, "result.json"))
    errdir = out or "."
    m = Match(seed)
    bots = [Bot(bot1, os.path.join(errdir, "bot1.err"), timeout_ms),
            Bot(bot2, os.path.join(errdir, "bot2.err"), timeout_ms)]
    tr = open(os.path.join(out, "trace.jsonl"), "w") if (out and trace) else None
    wall0 = time.monotonic()
    wait_frames, last_min_from, capped, tail = 0, -1, False, -1
    try:
        while True:
            f = m.frame
            if f % every == 0:
                lines = [m.state_json(1), m.state_json(2)]
                for i in (0, 1):
                    bots[i].send(lines[i])
                recv_all(bots)
            inp = [(b.dir, b.fire) for b in bots]
            if m.gspl == WAITING or m.gs == ST_KEEPER:
                wait_frames += 1
                if wait_frames > stall:
                    best = m.nearest_ctrl_bot()
                    if best >= 0:
                        inp[best] = (-1, 1)
                        if wait_frames == stall + 1:
                            bots[best].stalls += 1
                        if wait_frames > stall + 3:
                            wait_frames = 0
            else:
                wait_frames = 0
            if last_min_from < 0 and m.half == 2 and m.minute >= 90:
                last_min_from = f
            if (last_min_from >= 0 and f - last_min_from > overtime) or f >= max_frames:
                capped = True
                break
            if tr:
                tr.write('{"f":%d,"gs":%d,"gspl":%d,"min":%d,"score":[%d,%d],"p1":[%d,%d],"p2":[%d,%d],"ball":[%d,%d,%d]}\n' % (
                    f, m.gs, m.gspl, m.minute, m.t[0].goals, m.t[1].goals, bots[0].dir, inp[0][1], bots[1].dir, inp[1][1],
                    math.floor(m.bx), math.floor(m.by), math.floor(m.bz)))
            if frame_hook:
                frame_hook(m)
            if m.gs == ST_GAME_END:
                if tail < 0:
                    tail = end_tail
                if tail == 0:
                    break
                tail -= 1
            # the bridge feeds raw directions; bots already answer in raw coordinates
            m.step(inp)
    finally:
        for b in bots:
            b.close()
        if tr:
            tr.close()
    res = {"score": [m.t[0].goals, m.t[1].goals], "capped": capped, "match_frames": m.frame,
           "sim_seconds": round(m.frame / 50.0, 1), "wall_seconds": round(time.monotonic() - wall0, 2),
           "bots": [bots[0].result(), bots[1].result()], "engine": "swossim (approximation)", "seed": hex(seed)}
    if out:
        with open(os.path.join(out, "result.json"), "w") as fh:
            fh.write(json.dumps(res) + "\n")
    return res
