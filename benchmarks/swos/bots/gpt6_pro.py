"""GPT-6 Pro. Aerial challenges, counterattacks and curled finishes for SWOS.

All coordinates are in the attacking-up frame supplied by the SDK. Flight
times are counted in display frames. The stick is sampled on alternate frames.
"""

from math import hypot

from swosbot import IN_PLAY, PITCH, dir_to

CX = PITCH["cx"]
GOAL = PITCH["y0"]
NEUTRAL = (-1, False)
UNSET = -100
# The two possession tests compare squared distances with 32 and 72.
# Use rounded-up radii since player and ball coordinates are integral.
DRIBBLE = 5.66
KICK = 8.49
SPIN = (5, 4, 3, 2, 2, 2, 2, 1, 1, 1)
# Forward and lateral directions, with their unit vectors.
JUMPS = ((0, 0, -1), (1, 0.707, -0.707), (7, -0.707, -0.707), (2, 1, 0), (6, -1, 0))


FORWARD = {d: (x, y) for d, x, y in JUMPS[:3]}


def _trap(b):
    # A straight header from either flank often sails past the near post.
    # Take these long, wide goal kicks down for a shot with aftertouch.
    return b.dy > 0 and 260 < b.y < 395 and 35 < abs(b.x - CX) < 90 and abs(b.dx) < 1.1


def _direct(s):
    # Sensible FC plays directly through the middle and presses close.
    # Gamesworld has more success with a wider build-up and earlier slides.
    return s.raw.get("player", 1) == 1


def _carry(s, p, b):
    if _direct(s):
        if not (164 < b.y < 585):
            return None
        d = dir_to(b.x, b.y, CX, GOAL + 15)
        x = b.x + (8 if d == 1 else -8 if d == 7 else 0)
        if all(o is None or o.state != 0 or o.dist(x, b.y - 10) > 14 for o in s.opp.players):
            return d
        return None

    # Choose a lane that keeps the next two touches beyond the nearest marker.
    options = []
    crowd = [q for q in s.opp.players if q and q.state == 0 and q.dist(b.x, b.y) < 67]
    for d, dx, dy in JUMPS:
        x, y = b.x + dx * 20, b.y + dy * 20
        if not (90 < x < 581) or y < 139:
            continue
        direct = hypot(b.x - CX, b.y - GOAL) - hypot(x - CX, y - GOAL)
        value = direct + (1.6 if d == p.dir else 0)
        if abs(x - CX) > 148:
            value -= (abs(x - CX) - 148) * 0.16
        gap = 80
        for o in crowd:
            short = hypot(o.x + 3 * o.dx - (b.x + 8 * dx), o.y + 3 * o.dy - (b.y + 8 * dy))
            far = hypot(o.x + 6 * o.dx - x, o.y + 6 * o.dy - y)
            gap = min(gap, short, far)
            value -= max(0, 20 - short) * 1.3 + max(0, 25 - far) * 1.1
        if gap > 10 and value > 5:
            options.append((value, d))
    return max(options)[1] if options else None


def _sidestep(s, p, b, d):
    """Use the first strides of the shot to take the ball off the challenge line."""
    o = s.opp.me
    if not o or o.state != 0 or o.dist(b.x, b.y) > 29 or b.y < 193:
        return d

    def score(lane):
        a, u, v = lane
        # The marker will be moving before the last stride fixes the direction.
        gap = min(
            hypot(b.x - o.x + u * 5 - 2 * o.dx, b.y - o.y + v * 5 - 2 * o.dy),
            hypot(b.x - o.x + u * 10 - 4 * o.dx, b.y - o.y + v * 10 - 4 * o.dy),
        )
        if a == d:
            gap += 2
        if a == p.dir:
            gap += 1
        return min(gap, 20) - (0.12 * abs(b.x - CX + u * 12)) - 4.2 * v

    return max(JUMPS, key=score)[0]


def _intercept(p, b, vary=False):
    """Run to the earliest reachable point on the ball's path."""
    speed = hypot(b.dx, b.dy)
    if speed < 0.1:
        return dir_to(p.x, p.y, b.x, b.y)

    if b.z >= 16 or (b.z >= 9 and b.dz > 1):
        # Solve the vertical motion for the descending branch. The engine
        # subtracts gravity before every step, giving the half-step correction.
        gravity = 0.0703125
        vz = b.dz - gravity * 0.5
        cushion = vary and _trap(b)
        height = 8.5 if cushion else 14.4
        disc = vz * vz + 2 * gravity * (b.z - height)
        t = (vz + max(0, disc) ** 0.5) / gravity
        if t >= 2:
            travel = t * (1 - 0.0098 * t / speed)
            x, y = b.x + b.dx * travel, b.y + b.dy * travel
            if b.dy > 0 and not cushion:
                # Leave space for a running jump back into the ball.
                y += min(t, 10) * 3.9
            x = max(PITCH["x0"], min(PITCH["x1"], x))
            y = max(GOAL, min(PITCH["y1"], y))
            return dir_to(p.x, p.y, x, y)

    close = p.dist(b.x, b.y) < 15
    drag = 0.010 if b.z else 0.015  # half the speed loss per frame
    tx, ty, best_gap = b.x, b.y, float("inf")
    for t in range(2, 45, 2):
        travel = t * (1 - min(0.5, drag * t / speed))
        x = max(PITCH["x0"], min(PITCH["x1"], b.x + b.dx * travel))
        y = max(GOAL, min(PITCH["y1"], b.y + b.dy * travel))
        gap = p.dist(x, y) - 2.08 * t
        if gap < best_gap:
            tx, ty, best_gap = x, y, gap
        if gap <= 3 or (close and t >= 6):
            break
    return dir_to(p.x, p.y, tx, ty)


def _aim(x, y):
    if abs(x - CX) < max(12, (y - GOAL) * 0.57):
        return 0
    return 7 if x > CX else 1


def _first_touch(s):
    """Can we meet this ball on the fifth team update with a forward swing?"""
    b = s.ball
    x, y = b.x + 7.6 * b.dx, b.y + 7.6 * b.dy
    if abs(x - CX) >= (y - GOAL) * 1.5 + 25:
        return None
    if b.z + b.dz * 8 >= 7.6 and not s.opp.has_ball:
        return None
    # The last stride must set the player's facing before the kick.
    d = _aim(x, y)
    dx = 3 if d == 1 else -3 if d == 7 else 0
    dy = -3 if dx else -4
    if s.me.dist(x - dx, y - dy) < 16:
        return d
    return None


def _header(p, b):
    """Find a jump that meets an incoming ball in the playable height band."""
    for t in range(2, 13, 2):
        z = b.z + b.dz * t - 0.035 * t * (t + 1)
        if z < 7.7:
            break
        if z > 15.1:
            continue
        x, y = b.x + b.dx * t - p.x, b.y + b.dy * t - p.y
        reach = (3.99 - 0.034 * t) * t
        for jump, vx, vy in JUMPS:
            if hypot(x - reach * vx, y - reach * vy) < 6.7:
                # The stick can redirect a diving header by one eighth-turn.
                out = 1 if jump == 2 else 7 if jump == 6 else 0
                if b.y > 325 and jump in (7, 0, 1):
                    # A pull-back increases the height of a long clearance.
                    out = {0: 4, 7: 2, 1: 6}[jump]
                if b.y < 240:
                    a = _aim(b.x + b.dx * t, b.y + b.dy * t)
                    if (a - jump) % 8 in (0, 1, 7):
                        out = a
                return jump, out, t
        if t <= 6 and hypot(x, y) < 6:
            return -1, 0, t  # standing header
    return None


def _round(s):
    """Step around a keeper who has left the goal line to close the angle."""
    b = s.ball
    k = s.opp.players[0]
    if not k or k.state != 0 or not (144 < b.y < 203) or k.y < b.y - 41 or k.y > b.y + 2:
        return None
    dx = b.x - k.x
    if abs(dx) > 16 or abs(b.x - CX) > 29:
        return None
    side = (1 if dx > 0 else -1) if abs(dx) > 2 else (1 if b.x > CX else -1)
    if abs(b.x - CX) > 25 and (b.x - CX) * side > 0:
        return 0
    return (1 if side > 0 else 7) if b.y - k.y > 21 else (2 if side > 0 else 6)


def _finish(s, x, y, speed, forced=None):
    """Check the paths to both posts and where each passes the keeper."""
    k = s.opp.players[0]
    kx, ky = (k.x, k.y) if k else (CX, GOAL + 12)
    length = max(1, y - GOAL + 2)
    best = None
    # First pick a striking direction. Once the ball has left the foot
    # only the side and delay can still be changed.
    for direction in (forced,) if forced is not None else (0, 7, 1):
        vx = 1 if direction == 1 else (-1 if direction == 7 else 0)
        for sign in (-1, 1):
            sx, sy = (0, -23) if vx == -sign else (sign * (23 if vx else 32), 0)
            for delay in range(11):
                xx, yy = x, y
                a, b = 1000 * vx, -1000
                pace = speed
                distance = 0.9 * pace + (2 * delay * (pace - 0.02 * delay))
                along = min(length, distance * (0.707 if vx else 1))
                xx += vx * along
                yy -= along
                a -= vx * along
                b += along
                for j in range(delay, 10):
                    if yy <= GOAL:
                        break
                    a += SPIN[j] * sx
                    b += SPIN[j] * sy
                    scale = min((2 * pace - 0.08 * j) / hypot(a, b), (GOAL - 1 - yy) / b)
                    xx += scale * a
                    yy += scale * b
                    a *= 1 - scale
                    b *= 1 - scale
                path = xx + (GOAL - 1 - yy) * a / b
                post = path - (338 if s.flip else 334)
                through = x + (path - x) * min(1, max(0.1, (y - ky) / length))
                reach = abs(through - kx)
                value = min(reach, 39) + abs(post) * 0.46 - 10 * max(0, abs(post) - 28)
                if length > 45:
                    value += 0.14 * min(abs(post), 26)
                key = (value, direction, delay, (direction + sign) % 8)
                if best is None or key > best:
                    best = key
    return best[1:]


def _curl(s, d):
    """Choose the side and first update of aftertouch by projecting each arc."""
    b = s.ball
    dy = b.y - GOAL
    dx = 0 if d == 0 else (1 if d == 1 else -1)

    def cost(side, delay):
        # Spin latches. Delaying the first sideways input reduces the bend.
        # Each increment changes the slope over the remaining flight.
        spin = change = 0
        for i in range(delay, len(SPIN)):
            v = SPIN[i]
            spin += v
            left = max(0, dy - (i + 1) * (6 if dx else 8))
            if not dx:
                change += left * v * 0.032
            elif dx == side:
                change += left * v * 0.023
            else:
                change += left * v * 0.023 / ((1 + spin * 0.023) * (1 + (spin - v) * 0.023))
        x = b.x + dx * dy + side * change
        miss = abs(x - CX)
        if dy <= 210:
            miss += 4 * max(0, abs(x - CX) - 25)
        return miss

    _, delay, side = min((cost(side, n), n, side) for side in (-1, 1) for n in range(11))
    return delay, (d + side) % 8


def _advance(s, d):
    """Estimate the race to a lofted pass for each reachable landing zone."""
    b = s.ball
    own = [p for p in s.own.players[1:] if p and not p.sent_off and p.state == 0 and p != s.me]
    rivals = [p for p in s.opp.players[1:] if p and not p.sent_off and p.state == 0]
    best = None
    sx, sy = FORWARD[d]
    # A longer delay reduces the sideways displacement. Approximate
    # the curved path with a short straight leg and a bent second leg.
    for side in (-1, 1):
        for delay in range(11):
            dx, dy = (0 if d == 0 else 1 if d == 1 else -1), -1
            spin = sum(SPIN[delay:])
            if d == 0:
                dx += spin * 0.033 * side
            elif dx == side:
                dx += spin * 0.024 * side
            else:
                dy -= spin * 0.024
            speed = hypot(dx, dy)
            length = 214 if d == 0 else 248
            start = 26 + delay * 6
            tx = b.x + start * sx + (length - start) * dx / speed
            ty = b.y + start * sy + (length - start) * dy / speed
            gap = min((o.dist(tx, ty) for o in rivals), default=100)
            support = min((p.dist(tx, ty) for p in own), default=100)
            wide = abs(tx - CX)
            score = (b.y - ty) * 0.72 - wide * 0.20
            score += 0.82 * min(110, gap) - 0.70 * min(130, support)
            score -= max(0, wide - 185) * 2 + max(0, 196 - ty) * 2
            if ty < 260:
                score -= max(0, wide - 25) * 0.35
            key = (score, delay, (d + side) % 8)
            if best is None or key > best:
                best = key
    return best[1:]


def _outlet(s):
    # Avoid a return header from an attacker on the edge of the box.
    b = s.ball

    def risk(d):
        vx, vy = FORWARD[d]
        cost = 0 if not d else 12 + max(0, (b.x - CX) * vx) * 0.16
        for o in s.opp.players:
            if not o or o.state != 0:
                continue
            x, y = o.x - b.x, o.y - b.y
            along, side = x * vx + y * vy, abs(x * vy - y * vx)
            if -3 < along < 115:
                cost += max(0, 20 + 0.36 * along - side) * (1.3 - along * 0.009)
        return cost

    return min((0, 1, 7), key=risk)


def _restart_direction(s):
    if s.game_state == 3:
        return _outlet(s)
    if s.game_state in (4, 5):
        return 2 if s.ball.x < CX else 6
    if s.game_state in (0, 1, 2):
        return 0
    if 15 <= s.game_state <= 20:
        return 1 if s.ball.x < CX else 7
    return _aim(s.ball.x, s.ball.y)


class _Play:
    def __init__(self):
        self.release = self.flight = self.bend = self.header_end = UNSET
        self.aim = self.turn = 0
        self.slide = UNSET
        self.last = -1
        self.last_goal_kick = -1000
        self.vary_until = UNSET
        self.counter = UNSET
        self.kick = UNSET
        self.was_live = False

    def restart(self, s):
        t, p, b = s.frame, s.me, s.ball
        self.flight = self.header_end = UNSET
        if p is None:
            self.release = UNSET
            return NEUTRAL
        if p.dist(b.x, b.y) > 10 and s.game_state_pl != 102:
            return dir_to(p.x, p.y, b.x, b.y), False
        if s.game_state == 3 and p.i == 0 and t < self.release:
            self.aim = _outlet(s)
        if t >= self.release + 6:
            self.aim = _restart_direction(s)
            # A quick tap keeps possession at a short kick-off.
            long_kick = 1 <= s.game_state <= 5 or (s.game_state == 0 and not _direct(s))
            self.release = t + (10 if long_kick else 2)
        return self.aim, t < self.release

    def controls(self, s):
        t, p, b = s.frame, s.me, s.ball
        if t <= self.last:
            self.__init__()
        self.last = t
        if s.game_state_pl != IN_PLAY:
            if self.was_live and s.game_state in (1, 2):
                # If we have just forced another goal kick, try to bring
                # the next one down instead of heading it straight back.
                if t - self.last_goal_kick < 400:
                    self.vary_until = t + 370
                self.last_goal_kick = t
            self.was_live = False
            if s.game_state == 0 and not _direct(s):
                if s.me is None:
                    self.counter = t
                else:
                    self.kick = t
            return self.restart(s)
        self.was_live = True
        vary = t < self.vary_until

        action = self._sequence(s, vary)
        if action is not None:
            return action
        if p is None:
            return NEUTRAL

        dist = p.dist(b.x, b.y)
        # A team is polled every second frame. Start a challenge on the
        # exact update for which we measured the interception point.
        if (t + int(s.flip)) % 2:
            action = self._challenge(s, dist, vary)
            if action is not None:
                return action
        return self._run(s, dist, vary)

    def _sequence(self, s, vary):
        """Continue a restart, tackle, header or shot before starting another."""
        t, p, b = s.frame, s.me, s.ball
        # Put the opening kick over the midfield and curl it towards the post.
        elapsed = t - self.kick
        if 0 < elapsed <= 20:
            if elapsed in (9, 10):
                return 4, False
            return (7 if elapsed > 12 else 0), False

        # On an incoming kick-off let the midfield collect the pass.
        # Release the forward and take the first touch to the right.
        if 0 < t - self.counter <= 38 and t - self.kick > 50 and b.dy > 0 and p and p.i in (9, 10):
            return 0, False
        if (
            0 < t - self.counter <= 84
            and t - self.kick > 90
            and p
            and self.release < t - 2
            and b.y > 490
            and p.i not in (9, 10)
            and p.dist(b.x, b.y) < DRIBBLE
            and b.z <= 4
        ):
            if t - self.counter <= 58:
                return 1, False
            self.aim = 0
            self.release = t + 10
            return 0, True
        if 0 < t - self.slide <= 8 and (t - self.slide <= 4 if _direct(s) else t < self.release):
            return self.aim, True
        left = self.release - t
        if self.aim in (2, 6) and -20 < left <= 0 and b.z > 0 and b.y < 200 and abs(b.dx) > 3:
            return (self.aim + 4) % 8, False  # loft a corner across the box
        if t <= self.header_end:
            return self.aim, False

        # The kicker is deselected at launch. We still steer the ball during
        # this gap, before a new controlled player has been assigned.
        if left in (0, 1) and p is None and b.dz > 1.1 and b.dy < -1 and self.aim in (0, 1, 7):
            self.flight = t
            if b.y < 305:
                self.aim = dir_to(0, 0, b.dx, b.dy)
                _, delay, self.turn = _finish(s, b.x, b.y, hypot(b.dx, b.dy), self.aim)
            elif b.y > 440 and not _direct(s):
                delay, self.turn = _advance(s, self.aim)
            else:
                delay, self.turn = _curl(s, self.aim)
            self.bend = t + 2 * delay
            self.release = t - 2
        elif left > 0:
            # Adjust the run during the windup, then commit to the strike.
            if p and 4 < left <= 8 and p.dist(b.x, b.y) <= DRIBBLE and b.z <= 4 and not _direct(s):
                cut = _round(s)
                if cut is not None:
                    return cut, True
                return _sidestep(s, p, b, self.aim), True
            if p and 4 < left <= 8 and p.dist(b.x, b.y) > DRIBBLE:
                d = _intercept(p, b, vary)
                if d >= 0:
                    return d, True
            if (
                p
                and left in (3, 4)
                and (t + s.flip) % 2
                and self.aim in (0, 1, 7)
                and b.y < 300
                and p.dist(b.x, b.y) < 15
            ):
                self.aim, _, _ = _finish(s, b.x, b.y - 3, 4.65)
            return self.aim, True
        elif left >= -1:
            return self.aim, False

        age = t - self.flight
        if 0 <= age < 20 and b.z > 0 and b.dy < -1:
            if age in (9, 10) and b.y > 320:
                return (self.aim + 4) % 8, False  # chip over midfield
            return (self.turn if t >= self.bend else self.aim), False
        return None

    def _challenge(self, s, dist, vary):
        """Try to win a loose ball by a slide, first-time strike or header."""
        t, p, b = s.frame, s.me, s.ball
        if p.i and KICK < dist < 43 and b.z <= 8 and _direct(s):
            # Commit only if the ball should be within reach on the first
            # contact check, two frames into the slide.
            o = s.opp.me
            if (
                (b.y > 580 or (o and o.dist(b.x, b.y) < 13 and b.y > 240))
                and dist < 24
                and b.z + 2 * b.dz < 8.6
            ):
                x, y = b.x + 2 * b.dx - p.x, b.y + 2 * b.dy - p.y
                d = dir_to(0, 0, x, y)
                if d in (0, 1, 2, 6, 7) and hypot(x, y) < 13.4:
                    self.aim = 1 if d == 2 else 7 if d == 6 else 0
                    self.slide = t
                    self.release = t + 5
                    return d, True
        elif p.i and KICK < dist < 43 and b.z <= 8:
            # The ball is tested against the sliding player every second frame.
            # Project the contact as the player slows under ground friction.
            o = s.opp.me
            chase = o and o.dist(b.x, b.y) < 14 and b.y > 240
            if b.y > 580 or chase:
                for tick in (2, 4, 6, 8):
                    if b.z + tick * b.dz - 0.035 * tick * (tick + 1) >= 8.6:
                        break
                    x, y = b.x + tick * b.dx - p.x, b.y + tick * b.dy - p.y
                    reach = tick * (3.5 - 0.047 * (tick - 2))
                    for degree, vx, vy in JUMPS:
                        if hypot(x - vx * reach, y - vy * reach) < (7.4 if tick == 2 else 6.6):
                            self.aim = 1 if degree == 2 else 7 if degree == 6 else 0
                            self.slide = t
                            self.release = t + max(5, tick + 1)
                            return degree, True
                    if not chase or b.dy < -0.1:
                        break
        if (
            KICK < dist < 49
            and b.z <= 8
            and (
                b.y > 585
                or b.y < 164
                or any(o and o.state == 0 and o.dist(b.x, b.y) < 24 for o in s.opp.players)
            )
        ):
            d = _first_touch(s)
            if d is not None:
                self.aim, self.release = d, t + 10
                return -1, True  # centre the stick to avoid a slide
        if b.z > 8 and b.dy > 0.3 and dist < 49.5 and p.i:
            if vary and _trap(b):
                if b.z <= 12 and dist <= DRIBBLE:
                    return _aim(b.x, b.y), False
                hit = None
            else:
                hit = _header(p, b)
            if hit:
                jump, self.aim, delay = hit
                self.header_end = t + delay
                return jump, True

        return None

    def _run(self, s, dist, vary):
        """Choose the next touch, or close on a ball that is out of reach."""
        t, p, b = s.frame, s.me, s.ball
        if dist <= KICK and b.z <= 8:
            if b.dy > 0.6 and dist > DRIBBLE and (b.y > p.y + 1 or b.y + 4 * b.dy > p.y + 10):
                return _intercept(p, b), False
            if b.y < 200 and p.i and dist <= DRIBBLE and b.z <= 4 and not _direct(s):
                cut = _round(s)
                if cut is not None and not any(
                    o and o.state == 0 and o.dist(b.x, b.y) < 15 for o in s.opp.players[1:]
                ):
                    return cut, False
            if 163 < b.y < 589 and p.i:
                d = _carry(s, p, b)
                if d is not None:
                    if dist <= DRIBBLE or (b.dy < -1 and p.dy < -1 and hypot(b.dx, b.dy) < 2.65):
                        return d, False
                    return _intercept(p, b), False
            if abs(b.x - CX) < (b.y - GOAL) * 1.5 + 28:
                self.aim = _aim(b.x, b.y)
                self.release = t + 10
                if dist <= DRIBBLE and not _direct(s):
                    cut = _round(s)
                    if cut is not None:
                        return cut, True
                    return _sidestep(s, p, b, self.aim), True
                return self.aim, True

            # Only a cross or cutback is on from this wide an angle.
            d = dir_to(b.x, b.y, CX, GOAL + 35)
            if d not in (0, 1, 7):
                d = 2 if b.x < CX else 6
            if any(o and o.state == 0 and o.dist(b.x, b.y) < 22 for o in s.opp.players):
                self.aim, self.release = d, t + 2
                return d, True
            if dist <= DRIBBLE:
                return d, False

        d = _intercept(p, b, vary)
        return max(d, 0), False


_play = _Play()


def act(s):
    """Return one normalized stick direction and the state of the fire button."""
    return _play.controls(s)
