"""SWOS Bot League entry: gemini.py

Physics-guided Sensible World of Soccer bot using exact OpenSWOS mechanics:
- Keeper-plane + goal-line curved shot solver with dual-speed robustness & live speed calibration
- Timed 45-degree aftertouch (full curve, zero lift/speed penalty) + close-range keeper duel hold
- Instant rebound pouncing (exits aftertouch immediately on parry/deflection)
- Keeper-rush trigger (shoot before 22.6px smother radius) & finish-box shooting discipline
- Kill-zone half-space dribbling, wide-to-inside cutting, and press-break forward passing
- Ultra-clean head-on stab tackles (ball-first geometry, 3-frame recovery, zero box/last-man fouls)
- Goal-mouth-anchored shot-block defending, predictive ball interception, lane-checked clearances
- Loop-proof, zero-stall set pieces (safe-side goal kicks, inward throw-ins, curled corners/FKs/pens)
"""
import math
from swosbot import dir_to, PITCH, IN_PLAY

_INV_S2 = 0.7071067811865475
_DIR_VEC = (
    (0.0, -1.0),
    (_INV_S2, -_INV_S2),
    (1.0, 0.0),
    (_INV_S2, _INV_S2),
    (0.0, 1.0),
    (-_INV_S2, _INV_S2),
    (-1.0, 0.0),
    (-_INV_S2, -_INV_S2),
)

_DEF_DEST = (
    (0, -1000), (1000, -1000), (1000, 0), (1000, 1000),
    (0, 1000), (-1000, 1000), (-1000, 0), (-1000, -1000),
)
_KICK_SPIN = (
    ((-32, 0), (32, 0)),
    ((0, -23), (23, 0)),
    ((0, -32), (0, 32)),
    ((23, 0), (0, 23)),
    ((32, 0), (-32, 0)),
    ((0, 23), (-23, 0)),
    ((0, 32), (0, -32)),
    ((-23, 0), (0, -23)),
)
_SPIN_MULT = (5, 4, 3, 2, 2, 2, 2, 1, 1, 1)

_X0, _X1 = PITCH["x0"], PITCH["x1"]
_Y0, _Y1 = PITCH["y0"], PITCH["y1"]
_CX, _CY = PITCH["cx"], PITCH["cy"]

# Persistent per-match state
_prev_frame = -1
_mode = 0              # 0=normal, 1=shoot_charge, 2=aftertouch, 3=pass_tap, 4=restart_hold, 5=stab_tackle
_mode_t = 0
_mode_max = 0
_act_dir = 0
_spin_side = 0
_spin_start = 0
_keep_fire_at = 0
_cool = 0
_wait_102 = 0
_prev_bz = 0.0
_last_drib_dir = -1
_est_finish_spd = 2300.0
_est_long_spd = 2160.0
_shot_samples = 0
_restart_count = 0
_last_restart_f = -1000
_last_restart_gs = -1


def _reset_modes():
    global _mode, _mode_t, _mode_max, _spin_side, _spin_start, _keep_fire_at
    _mode = 0
    _mode_t = 0
    _mode_max = 0
    _spin_side = 0
    _spin_start = 0
    _keep_fire_at = 0


def _goal_bounds(flip):
    if flip:
        return 305.0, 369.0, 337.0
    return 303.0, 367.0, 335.0


def _sim_shot(x0, y0, sdir, spin_side, spin_start, base_speed, gk_y):
    """Simulate flat SWOS shot (dz0=1.25) with timed 45-deg spin.
    Returns (t_goal, x_goal, z_goal, t_gk, x_gk, z_gk) or None."""
    x, y, z = float(x0), float(y0), 0.0
    ddx, ddy = _DEF_DEST[sdir]
    dest_x, dest_y = x + ddx, y + ddy
    spd = float(base_speed)
    dz = 1.25
    spin_locked = False
    sx, sy = _KICK_SPIN[sdir][0 if spin_side < 0 else 1] if spin_side != 0 else (0, 0)

    gk_y_clamped = max(_Y0 + 1.0, min(y0 - 1.0, float(gk_y)))
    got_gk = False
    t_gk = 0
    x_gk = x
    z_gk = 0.0

    for f in range(1, 68):
        if (f & 1) == 0:
            st = (f >> 1) - 1
            if st < 10:
                if spin_side != 0 and st >= spin_start:
                    spin_locked = True
                if spin_locked:
                    m = _SPIN_MULT[st]
                    dest_x += sx * m
                    dest_y += sy * m
        vx_d = dest_x - x
        vy_d = dest_y - y
        norm = math.hypot(vx_d, vy_d)
        if norm < 1e-6:
            return None
        step = spd * 0.001953125
        vx = step * vx_d / norm
        vy = step * vy_d / norm
        spd -= 10.0 if z > 0.0 else 16.0
        if spd < 128.0:
            return None
        px, py, pz = x, y, z
        x += vx
        y += vy
        dz -= 0.0703125
        z += dz
        if z < 0.0:
            z = 0.0
            spd *= 0.75
            dz = -dz * 0.625
            if dz < 0.625:
                dz = 0.0
        if not got_gk and y <= gk_y_clamped:
            denom = py - y
            t = (py - gk_y_clamped) / denom if denom > 1e-6 else 1.0
            x_gk = px + (x - px) * t
            z_gk = pz + (z - pz) * t
            t_gk = f
            got_gk = True
        if y <= _Y0:
            denom = py - y
            t = (py - _Y0) / denom if denom > 1e-6 else 1.0
            cx = px + (x - px) * t
            cz = pz + (z - pz) * t
            if not got_gk:
                t_gk, x_gk, z_gk = f, cx, cz
            return f, cx, cz, t_gk, x_gk, z_gk
        if x < _X0 - 10 or x > _X1 + 10:
            return None
    return None


def _ray_blocked(x0, y0, sdir, opps, max_dist=50.0):
    """Penalty if an outfield opponent blocks the initial shot path."""
    ux, uy = _DIR_VEC[sdir]
    pen = 0.0
    for p in opps:
        if p is None or p.i == 0 or p.sent_off:
            continue
        dx = p.x - x0
        dy = p.y - y0
        proj = dx * ux + dy * uy
        if 3.0 < proj < max_dist:
            perp = abs(dx * uy - dy * ux)
            if perp < 11.0:
                pen += (11.0 - perp) * 3.8
    return pen


def _best_shot(me, b, s, from_current=False, fixed_dir=None, live_speed=None):
    """Find best (score, sdir, spin_side, spin_start, sep_gk, sep_goal, blk_pen, x_goal)."""
    gx0, gx1, gcx = _goal_bounds(s.flip)
    gk = s.opp.players[0]
    gk_x = float(gk.x) if gk is not None else gcx
    gk_y = float(gk.y) if gk is not None else (_Y0 + 18.0)
    gk_dx = float(gk.dx) if gk is not None else 0.0

    if fixed_dir is not None:
        cand_dirs = (fixed_dir,)
    else:
        px = b.x if from_current else me.x
        if px < 280:
            cand_dirs = (1, 0)
        elif px > 392:
            cand_dirs = (7, 0)
        else:
            cand_dirs = (0, 1, 7)

    combos = (
        (0, 0),
        (-1, 0), (-1, 1), (-1, 2), (-1, 3), (-1, 4),
        (1, 0), (1, 1), (1, 2), (1, 3), (1, 4),
    )

    best = None
    for sdir in cand_dirs:
        ux, uy = _DIR_VEC[sdir]
        if from_current:
            rx, ry = float(b.x), float(b.y)
        else:
            rx = me.x + ux * 15.0
            ry = me.y + uy * 15.0
        if ry <= _Y0 + 4.0 or ry > 325.0:
            continue

        in_finish = (241.0 <= rx <= 431.0) and (ry < 204.0)
        if live_speed is not None:
            est_spd = live_speed
        else:
            est_spd = _est_finish_spd if in_finish else _est_long_spd

        blk_pen = 0.0 if from_current else _ray_blocked(rx, ry, sdir, s.opp.players, max_dist=min(48.0, ry - _Y0))

        dy_to_gk = max(1.0, ry - max(_Y0 + 1.0, gk_y))
        straight_gk_x = rx + ux * (dy_to_gk / max(0.1, -uy))

        for side, st in combos:
            res = _sim_shot(rx, ry, sdir, side, st, est_spd, gk_y)
            if res is None:
                continue
            tf, cx, cz, t_gk, x_gk, z_gk = res
            margin = 2.6 if from_current else 4.6
            if cx < gx0 + margin or cx > gx1 - margin or cz > 13.8:
                continue

            wide_pen = 0.0
            if not from_current and side != 0:
                res_slow = _sim_shot(rx, ry, sdir, side, st, max(1800.0, est_spd - 160.0), gk_y)
                if res_slow is None or res_slow[1] < gx0 + 1.2 or res_slow[1] > gx1 - 1.2:
                    wide_pen = 16.0

            gk_aim = max(gx0 + 4.0, min(gx1 - 4.0, 0.55 * gk_x + 0.45 * straight_gk_x))
            walk_t = max(0.0, t_gk - 2.0)
            max_move = min(walk_t * 1.4, abs(gk_aim - gk_x))
            gk_pred_x = gk_x + math.copysign(max_move, gk_aim - gk_x) + gk_dx * 1.5
            gk_pred_x = max(gx0 + 3.0, min(gx1 - 3.0, gk_pred_x))

            sep_gk_pred = abs(x_gk - gk_pred_x)
            sep_gk_now = abs(x_gk - gk_x)
            sep_goal = abs(cx - gk_pred_x)

            dist_from_center = abs(cx - gcx)
            corner_score = dist_from_center * 1.2
            if dist_from_center < 9.0 and sep_gk_pred < 14.0:
                corner_score -= 16.0

            curl_bend = min(20.0, abs(x_gk - straight_gk_x) * 0.5 + abs(cx - x_gk) * 0.45)
            catch_pen = 12.0 if (12.0 < z_gk <= 22.0 and sep_gk_pred < 16.0) else 0.0

            score = (
                sep_gk_pred * 2.35
                + sep_gk_now * 0.85
                + sep_goal * 1.0
                + corner_score
                + curl_bend
                + (22.0 if in_finish else 0.0)
                - tf * 0.8
                - blk_pen
                - catch_pen
                - wide_pen
            )
            if not from_current and me is not None and sdir == me.dir:
                score += 4.5
            if sdir in (1, 7):
                score += 4.5

            if best is None or score > best[0]:
                best = (score, sdir, side, st, sep_gk_pred, sep_goal, blk_pen, cx)
    return best


def _teammate_in_dir(b, me, s, d, min_dist=15.0, max_dist=260.0):
    """Exact SWOS GetClosestNonControlledPlayerInDirection(d)."""
    ux, uy = _DIR_VEC[d]
    target = None
    best_d2 = max_dist * max_dist
    min_d2 = min_dist * min_dist
    for tm in s.own.players:
        if tm is None or tm.i == me.i or tm.sent_off or tm.state != 0:
            continue
        dx = tm.x - b.x
        dy = tm.y - b.y
        d2 = dx * dx + dy * dy
        if d2 < min_d2 or d2 >= best_d2:
            continue
        dist = math.sqrt(d2)
        if (dx * ux + dy * uy) / dist >= 0.9238:
            best_d2 = d2
            target = tm
    return target


def _find_pass_target(b, me, s, allowed_dirs=None, safe_bounds=False):
    """Return best (score, dir, teammate, min_opp_recv) or None."""
    if allowed_dirs is None:
        allowed_dirs = (0, 1, 7, 2, 6, 3, 5, 4)

    best = None
    for d in allowed_dirs:
        target = _teammate_in_dir(b, me, s, d)
        if target is None or target.i == 0:
            continue
        tx, ty = target.x, target.y
        if safe_bounds and (tx < 118 or tx > 554 or ty < 165 or ty > 730):
            continue
        dx = tx - b.x
        dy = ty - b.y
        dist = math.hypot(dx, dy)
        rx_u = dx / dist
        ry_u = dy / dist

        min_opp_recv = 999.0
        lane_blocked = False
        for op in s.opp.players:
            if op is None or op.sent_off:
                continue
            od = math.hypot(op.x - tx, op.y - ty)
            if od < min_opp_recv:
                min_opp_recv = od
            odx = op.x - b.x
            ody = op.y - b.y
            proj = odx * rx_u + ody * ry_u
            if 9.0 < proj < dist - 8.0:
                perp = abs(odx * ry_u - ody * rx_u)
                if perp < 12.5 + proj * 0.15:
                    lane_blocked = True
                    break
        if lane_blocked:
            continue

        gain_y = me.y - ty
        openness = min(80.0, min_opp_recv)
        center_bonus = max(0.0, 140.0 - abs(tx - _CX)) * 0.16
        box_bonus = 50.0 if (ty < 215 and 235 < tx < 437) else 0.0
        score = gain_y * 0.65 + openness * 1.2 + center_bonus + box_bonus - abs(dist - 100.0) * 0.12
        if best is None or score > best[0]:
            best = (score, d, target, min_opp_recv)
    return best


def _best_clear_dir(b, me, s):
    """Pick the cleanest clearance direction upfield/wide without hitting a nearby opponent."""
    cands = (7, 0, 1, 6, 2) if me.x < _CX else (1, 0, 7, 2, 6)
    best_d = 7 if me.x < _CX else 1
    best_sc = -1e9
    for d in cands:
        ux, uy = _DIR_VEC[d]
        if (me.x < _X0 + 35 and ux < -0.5) or (me.x > _X1 - 35 and ux > 0.5):
            continue
        blk = _ray_blocked(b.x, b.y, d, s.opp.players, max_dist=65.0)
        sc = -uy * 18.0 - blk * 2.5
        if (me.x < _CX and ux < 0) or (me.x >= _CX and ux > 0):
            sc += 6.0
        if sc > best_sc:
            best_sc = sc
            best_d = d
    return best_d


def _dribble_dir(me, b, s):
    """Smooth, evasive dribble into the lethal SWOS half-space kill zones."""
    global _last_drib_dir
    gk = s.opp.players[0]
    gk_x = float(gk.x) if gk is not None else _CX

    if me.y < 170:
        if me.x < 285:
            tgt_x, tgt_y = 316.0, 146.0
        elif me.x > 387:
            tgt_x, tgt_y = 356.0, 146.0
        else:
            tgt_x = 312.0 if gk_x > _CX else 360.0
            tgt_y = _Y0 + 8.0
    elif me.y < 310:
        if me.x < 255:
            tgt_x, tgt_y = 294.0, 180.0
        elif me.x > 417:
            tgt_x, tgt_y = 378.0, 180.0
        elif me.x < 318:
            tgt_x, tgt_y = 292.0, 178.0
        elif me.x > 354:
            tgt_x, tgt_y = 380.0, 178.0
        else:
            left_den = sum(1 for op in s.opp.players if op and op.i != 0 and op.y < me.y and op.x < _CX and op.dist(292, 185) < 75)
            right_den = sum(1 for op in s.opp.players if op and op.i != 0 and op.y < me.y and op.x >= _CX and op.dist(380, 185) < 75)
            if left_den < right_den:
                tgt_x, tgt_y = 292.0, 178.0
            elif right_den < left_den:
                tgt_x, tgt_y = 380.0, 178.0
            else:
                tgt_x, tgt_y = (292.0 if gk_x > _CX else 380.0), 178.0
    else:
        tgt_x = max(165.0, min(505.0, 0.65 * me.x + 0.35 * _CX))
        tgt_y = max(180.0, me.y - 150.0)

    dist_to_tgt = math.hypot(tgt_x - me.x, tgt_y - me.y)
    if dist_to_tgt < 1e-3:
        return 0
    tu_x = (tgt_x - me.x) / dist_to_tgt
    tu_y = (tgt_y - me.y) / dist_to_tgt

    best_d = dir_to(me.x, me.y, tgt_x, tgt_y)
    if best_d < 0:
        best_d = 0
    best_score = -1e9

    for d in range(8):
        ux, uy = _DIR_VEC[d]
        nx = me.x + ux * 28.0
        ny = me.y + uy * 28.0
        if nx < _X0 + 12 or nx > _X1 - 12 or ny < _Y0 + 10 or ny > _Y1 - 12:
            continue

        align = ux * tu_x + uy * tu_y
        score = align * 44.0
        if uy > 0.3:
            score -= 24.0

        for op in s.opp.players:
            if op is None or op.sent_off:
                continue
            ox = op.x + op.dx * 4.0
            oy = op.y + op.dy * 4.0
            dx = ox - me.x
            dy = oy - me.y
            od = math.hypot(dx, dy)
            if od > 72.0:
                continue
            d_next = math.hypot(ox - nx, oy - ny)
            if d_next < 38.0:
                weight = 1.8 if op.i != 0 else 2.2
                score -= (38.0 - d_next) * weight
            if od > 1.0:
                into = (dx * ux + dy * uy) / od
                if into > 0.55 and od < 52.0:
                    score -= (52.0 - od) * into * 0.95

        if d == me.dir:
            score += 6.5
        elif d == _last_drib_dir:
            score += 3.5

        if score > best_score:
            best_score = score
            best_d = d

    _last_drib_dir = best_d
    return best_d


def _can_clean_headon_stab_tackle(me, b, s, opp_near, d_me, d_opp):
    """Ultra-clean head-on 2-frame stab tackle (3-frame recovery, ball-first geometry, 0% box/red risk).
    Only fires when directly in front of the ball carrier so we hit the ball FIRST cleanly."""
    if me.i == 0 or opp_near is None or opp_near.i == 0:
        return -1
    if b.z > 4 or d_opp > 9.0 or not (9.3 <= d_me <= 17.0):
        return -1
    # Wide safety margin outside our own penalty box (y>=682, x in [193,478]) and attacking box
    if opp_near.y >= 642 and 172 <= opp_near.x <= 500:
        return -1
    if me.y >= 642 and 172 <= me.x <= 500:
        return -1
    if me.y <= 215:
        return -1

    # Ball must be between us and the opponent (or at least as close as the opponent's body!)
    d_me_opp = me.dist(opp_near.x, opp_near.y)
    if d_me > d_me_opp + 0.8:
        return -1

    tx = b.x + b.dx * 2.0
    ty = b.y + b.dy * 2.0
    tdir = dir_to(me.x, me.y, tx, ty)
    if tdir < 0:
        return -1

    # STRICTLY HEAD-ON (3, 4, 5 steps from opponent's facing = 135..180 deg front-on!)
    ang_diff = (tdir - opp_near.dir) & 7
    if ang_diff not in (3, 4, 5):
        return -1

    # Lunge ray must pass dead-center through the ball
    ux, uy = _DIR_VEC[tdir]
    perp_ball = abs((tx - me.x) * uy - (ty - me.y) * ux)
    if perp_ball > 4.8:
        return -1

    # NEVER risk last-man straight red card in our own half
    if opp_near.y > 420:
        opp_g2 = (opp_near.x - _CX) ** 2 + (opp_near.y - _Y1) ** 2
        has_cover = False
        for tm in s.own.players:
            if tm is None or tm.i == 0 or tm.i == me.i or tm.sent_off:
                continue
            tm_g2 = (tm.x - _CX) ** 2 + (tm.y - _Y1) ** 2
            if tm_g2 + 120.0 < opp_g2:
                has_cover = True
                break
        if not has_cover:
            return -1

    return tdir


def _chase_dir(me, b, s, opp_near, d_opp):
    """Shot-blocking goal-side defending & predictive ball interception."""
    if opp_near is not None and d_opp <= 11.5 and b.z <= 5:
        d_me_opp = me.dist(opp_near.x, opp_near.y)
        lead = min(6.0, d_me_opp * 0.14)
        tx = opp_near.x + opp_near.dx * lead
        ty = opp_near.y + opp_near.dy * lead

        g_anchor_x = max(308.0, min(364.0, tx))
        gx_v = g_anchor_x - tx
        gy_v = _Y1 - ty
        gn = math.hypot(gx_v, gy_v)
        if gn > 1.0:
            if me.y < opp_near.y + 4:
                offset = max(7.0, min(20.0, d_me_opp * 0.38))
            else:
                offset = max(2.5, min(9.0, d_me_opp * 0.15))
            if me.y >= opp_near.y and (d_me_opp < 14.0 or (opp_near.y > 520 and d_me_opp < 26.0)):
                offset = 0.0
            tx += (gx_v / gn) * offset
            ty += (gy_v / gn) * offset

        tx = max(_X0 + 4, min(_X1 - 4, tx))
        ty = max(_Y0 + 4, min(_Y1 - 4, ty))
        d = dir_to(me.x, me.y, tx, ty)
        return d if d >= 0 else dir_to(me.x, me.y, b.x, b.y)

    bx, by, bz = float(b.x), float(b.y), float(b.z)
    bdx, bdy, bdz = float(b.dx), float(b.dy), float(b.dz)
    spd = math.hypot(bdx, bdy)
    ux = bdx / spd if spd > 1e-4 else 0.0
    uy = bdy / spd if spd > 1e-4 else 0.0
    player_spd = 2.35

    best_tx, best_ty = bx, by
    for t in range(1, 28):
        fric = 0.020 if bz > 0 else 0.032
        spd = max(0.0, spd - fric)
        bx += ux * spd
        by += uy * spd
        if bz > 0 or bdz != 0:
            bdz -= 0.0703125
            bz += bdz
            if bz < 0:
                bz = 0.0
                spd *= 0.75
                bdz = -bdz * 0.625
                if bdz < 0.625:
                    bdz = 0.0
        cbx = max(_X0 + 2, min(_X1 - 2, bx))
        cby = max(_Y0 + 2, min(_Y1 - 2, by))
        best_tx, best_ty = cbx, cby
        if bz <= 8.0 and math.hypot(cbx - me.x, cby - me.y) <= player_spd * t + 4.0:
            break

    d = dir_to(me.x, me.y, best_tx, best_ty)
    return d if d >= 0 else dir_to(me.x, me.y, _CX, _Y0)


def _handle_restart(s, me, b):
    """Handle all dead-ball states cleanly with zero stalls and zero touchline loops."""
    global _mode, _mode_t, _mode_max, _act_dir, _spin_side, _spin_start, _cool, _wait_102
    global _restart_count, _last_restart_f, _last_restart_gs

    gs = s.game_state
    gspl = s.game_state_pl

    if gspl == 101:
        _reset_modes()
        _wait_102 = 0
        return -1, False

    if _mode == 4:
        _mode_t += 1
        if _mode_t >= _mode_max:
            _reset_modes()
            _cool = 18
            return _act_dir, False
        return _act_dir, True

    d_me = me.dist(b.x, b.y)
    if gspl != 102 and gs != 3:
        _wait_102 = 0
        d = dir_to(me.x, me.y, b.x, b.y)
        return (d if d >= 0 else -1), False

    if d_me > 11.0 and gs != 3:
        d = dir_to(me.x, me.y, b.x, b.y)
        return (d if d >= 0 else -1), False

    _wait_102 += 1
    if _cool > 0:
        return dir_to(me.x, me.y, _CX, _Y0), False

    # Anti-loop tracking: detect repeated identical restarts within 700 frames
    if gs == _last_restart_gs and (s.frame - _last_restart_f) < 700:
        _restart_count += 1
    else:
        _restart_count = 0
    _last_restart_f = s.frame
    _last_restart_gs = gs

    if gs == 14:  # Penalty
        gk = s.opp.players[0]
        gk_x = gk.x if gk is not None else _CX
        _act_dir = 7 if gk_x >= _CX else 1
        _spin_side = -1 if _act_dir == 7 else 1
        _spin_start = 2
        _mode, _mode_t, _mode_max = 1, 0, 11
        return _act_dir, True

    if gs in (4, 5):  # Corner: in-swinging cross into box
        if b.x < _CX:
            _act_dir = 3
            _spin_side = -1
        else:
            _act_dir = 5
            _spin_side = 1
        _spin_start = 1
        _mode, _mode_t, _mode_max = 1, 0, 11
        return _act_dir, True

    if gs == 0:  # Kick-off
        p = _find_pass_target(b, me, s, (1, 7, 2, 6, 0))
        _act_dir = p[1] if p is not None else 1
        _mode, _mode_t, _mode_max = 4, 0, 2
        return _act_dir, True

    if gs in (1, 2, 3):  # Goal kick / keeper holds ball: never punt into near touchline or pressing striker!
        if gs == 3 and 295 <= b.x <= 377:
            safe_dirs = (7, 0, 1)
        else:
            safe_dirs = (0, 1) if b.x < _CX else (0, 7)
        if _restart_count > 0:
            _act_dir = 0
            _mode, _mode_t, _mode_max = 4, 0, 10
            return _act_dir, True
        p = _find_pass_target(b, me, s, safe_dirs, safe_bounds=True)
        if p is not None and p[3] > 34.0 and _ray_blocked(b.x, b.y, p[1], s.opp.players, max_dist=55.0) < 1.0:
            _act_dir = p[1]
            dist_tm = math.hypot(p[2].x - b.x, p[2].y - b.y)
            _mode, _mode_t, _mode_max = 4, 0, (10 if dist_tm > 140 else 2)
        else:
            # Pick safest unblocked direction among safe_dirs
            best_d = safe_dirs[0]
            best_sc = -1e9
            for d in safe_dirs:
                blk = _ray_blocked(b.x, b.y, d, s.opp.players, max_dist=60.0)
                # Slight preference for across-field or straight up
                pref = 2.0 if ((b.x < _CX - 15 and d == 1) or (b.x > _CX + 15 and d == 7)) else 0.0
                sc = pref - blk * 3.0
                if sc > best_sc:
                    best_sc = sc
                    best_d = d
            _act_dir = best_d
            _mode, _mode_t, _mode_max = 4, 0, 10
        return _act_dir, True

    if 15 <= gs <= 20:  # Throw-in: strictly inward into safe pitch bounds!
        inward_legal = (1, 2, 3) if b.x < _CX else (7, 6, 5)
        if _restart_count > 0:
            _act_dir = 2 if b.x < _CX else 6
            _mode, _mode_t, _mode_max = 4, 0, 2
            return _act_dir, True
        p = _find_pass_target(b, me, s, inward_legal, safe_bounds=True)
        if p is not None:
            _act_dir = p[1]
        else:
            # Near top goal line, throw horizontally inward (2 or 6), else diagonally forward-inward
            if b.y < 230:
                _act_dir = 2 if b.x < _CX else 6
            else:
                _act_dir = 1 if b.x < _CX else 7
        _mode, _mode_t, _mode_max = 4, 0, 2
        return _act_dir, True

    if 6 <= gs <= 12 and b.y < 310:
        shot = _best_shot(me, b, s, from_current=True)
        if shot is not None:
            _act_dir, _spin_side, _spin_start = shot[1], shot[2], shot[3]
            _mode, _mode_t, _mode_max = 1, 0, 11
            return _act_dir, True

    p = _find_pass_target(b, me, s, (0, 1, 7, 2, 6), safe_bounds=True)
    if p is not None:
        _act_dir = p[1]
        _mode, _mode_t, _mode_max = 4, 0, 2
    else:
        _act_dir = dir_to(me.x, me.y, _CX, _Y0)
        if _act_dir < 0:
            _act_dir = 0
        _mode, _mode_t, _mode_max = 4, 0, (10 if b.y > 420 else 2)
    return _act_dir, True


def _start_aftertouch(me, b, s, b_spd):
    """Transition from shot charge to aftertouch, calibrating spin with LIVE launch speed."""
    global _mode, _mode_t, _mode_max, _spin_side, _spin_start, _cool
    global _est_finish_spd, _est_long_spd, _shot_samples

    live_spd = None
    if b_spd > 2.8:
        obs = max(1750.0, min(2900.0, b_spd * 512.0))
        live_spd = obs
        in_finish = (241.0 <= b.x <= 431.0) and (b.y < 204.0)
        alpha = 0.5 if _shot_samples < 3 else 0.25
        if in_finish:
            _est_finish_spd = (1.0 - alpha) * _est_finish_spd + alpha * obs
        else:
            _est_long_spd = (1.0 - alpha) * _est_long_spd + alpha * obs
        _shot_samples += 1

    if b.y < 330 and _act_dir in (0, 1, 7):
        shot_live = _best_shot(me, b, s, from_current=True, fixed_dir=_act_dir, live_speed=live_spd)
        if shot_live is not None:
            _spin_side = shot_live[2]
            _spin_start = shot_live[3]

    _mode = 2
    _mode_t = 0
    _mode_max = 18
    _cool = 16
    if _spin_side != 0 and _spin_start == 0:
        stick = (_act_dir - 1) & 7 if _spin_side < 0 else (_act_dir + 1) & 7
    else:
        stick = _act_dir
    return stick, (_keep_fire_at > 0)


def act(s):
    global _prev_frame, _mode, _mode_t, _mode_max, _act_dir
    global _spin_side, _spin_start, _keep_fire_at, _cool, _wait_102
    global _prev_bz, _last_drib_dir, _est_finish_spd, _est_long_spd, _shot_samples
    global _restart_count, _last_restart_f, _last_restart_gs

    try:
        if s.frame <= _prev_frame:
            _reset_modes()
            _cool = 0
            _wait_102 = 0
            _last_drib_dir = -1
            _est_finish_spd = 2300.0
            _est_long_spd = 2160.0
            _shot_samples = 0
            _restart_count = 0
            _last_restart_f = -1000
            _last_restart_gs = -1
        _prev_frame = s.frame

        b = s.ball
        me = s.me

        if _cool > 0:
            _cool -= 1

        b_spd = math.hypot(b.dx, b.dy)
        just_launched = (b.dz > 0.45 and _prev_bz <= 4.5) or (b_spd > 3.6 and b.z > 0)
        _prev_bz = b.z

        # 1. AFTERTOUCH MODE (exits immediately on deflection/parry to pounce on rebounds!)
        if _mode == 2:
            deflected = (_mode_t >= 2 and _act_dir in (0, 1, 7) and (b.dy > -0.25 or b_spd < 1.8))
            if s.game_state_pl != IN_PLAY or _mode_t >= _mode_max or b.y <= _Y0 + 1 or deflected:
                _reset_modes()
            else:
                st_now = _mode_t >> 1
                if _spin_side != 0 and st_now >= _spin_start:
                    stick = (_act_dir - 1) & 7 if _spin_side < 0 else (_act_dir + 1) & 7
                else:
                    stick = _act_dir
                fire_out = (_mode_t < _keep_fire_at)
                _mode_t += 1
                return stick, fire_out

        if me is None:
            if _mode == 1 and s.game_state_pl == IN_PLAY:
                return _start_aftertouch(None, b, s, b_spd)
            if s.game_state_pl != IN_PLAY:
                _reset_modes()
            return -1, False

        # 2. RESTARTS / DEAD BALL
        if s.game_state_pl != IN_PLAY:
            if _mode == 1 and s.game_state_pl == 102 and (s.game_state in (4, 5, 14) or 6 <= s.game_state <= 12):
                _mode_t += 1
                if _mode_t <= _mode_max:
                    return _act_dir, True
                _reset_modes()
                _cool = 18
            return _handle_restart(s, me, b)

        _wait_102 = 0

        # Mid-header steering: flat bullet header under the bar!
        if me.state in (8, 9):
            if b.y < 260:
                if me.state == 9 and me.dir in (7, 0, 1):
                    return me.dir, False
                gk = s.opp.players[0]
                gx = 314 if (gk is not None and gk.x > _CX) else 358
                hd = dir_to(me.x, me.y, gx, _Y0)
                return (hd if hd >= 0 else 0), False
            return (1 if me.x > _CX else 7), False

        # Mid-tackle: deflect won ball cleanly upfield
        if me.state == 1:
            _reset_modes()
            return (0 if me.y > 380 else dir_to(me.x, me.y, _CX, _Y0)), False

        d_me = me.dist(b.x, b.y)

        opp_near = None
        d_opp = 999.0
        for op in s.opp.players:
            if op is None or op.sent_off:
                continue
            od = op.dist(b.x, b.y)
            if od < d_opp:
                d_opp = od
                opp_near = op

        # 3. CONTINUE ACTIVE SHOT CHARGE
        if _mode == 1:
            if just_launched or (d_me > 11.5 and b_spd > 3.1):
                return _start_aftertouch(me, b, s, b_spd)
            _mode_t += 1
            if _mode_t > _mode_max or d_me > 14.0 or b.z > 6:
                _reset_modes()
                _cool = 10
            else:
                return _act_dir, True

        # 4. CONTINUE ACTIVE PASS TAP (clean 2-frame tap, no -1 freeze!)
        if _mode == 3:
            _mode_t += 1
            if _mode_t <= 2:
                return _act_dir, True
            if _mode_t <= 4 and d_me <= 11.0:
                return _act_dir, False
            _reset_modes()
            _cool = 10

        # 4b. CONTINUE CLEAN STAB TACKLE (2 frames fire ON -> release for 3-frame recovery!)
        if _mode == 5:
            _mode_t += 1
            if _mode_t <= 2:
                return _act_dir, True
            _reset_modes()
            _cool = 26
            return _act_dir, False

        # 5. POSSESSION / IN-PLAY LOGIC
        can_kick = (d_me <= 8.1 and b.z <= 4)
        i_have_ball = (d_me <= 8.6 and b.z <= 5 and (d_me <= d_opp + 1.5 or not s.opp.has_ball))

        # 5a. Airborne headers in either box
        if _cool == 0 and me.i != 0 and 9 <= b.z <= 17 and d_me <= 30.0:
            if b.y < 235 and 225 < b.x < 445:
                gk = s.opp.players[0]
                gx = 314 if (gk is not None and gk.x > _CX) else 358
                hd = dir_to(me.x, me.y, gx, _Y0)
                _cool = 20
                return (hd if hd >= 0 else 0), True
            if b.y > 650 and d_opp < 36.0:
                _cool = 20
                return (1 if me.x > _CX else 7), True

        # 5b. With the ball
        if i_have_ball:
            # Never dribble out with our own goalkeeper in live play!
            if me.i == 0 and can_kick and _cool == 0:
                p = _find_pass_target(b, me, s, (0, 1, 7), safe_bounds=True)
                if p is not None and p[3] > 28.0:
                    _mode, _mode_t, _act_dir = 3, 1, p[1]
                    return _act_dir, True
                _mode, _mode_t, _act_dir = 3, 1, _best_clear_dir(b, me, s)
                return _act_dir, True

            # Fast, lane-checked 2-frame own-box clearance under pressure
            if can_kick and _cool == 0 and me.y > 635 and d_opp < 34.0:
                p = _find_pass_target(b, me, s, (0, 1, 7, 2, 6), safe_bounds=True)
                if p is not None and p[3] > 28.0:
                    _mode, _mode_t, _act_dir = 3, 1, p[1]
                    return _act_dir, True
                _mode, _mode_t, _act_dir = 3, 1, _best_clear_dir(b, me, s)
                return _act_dir, True

            # Clinical Finish-Box & Keeper-Rush Shooting
            if can_kick and _cool == 0 and me.y <= 234:
                shot = _best_shot(me, b, s, from_current=False)
                if shot is not None:
                    sc, sdir, side, st, sep_gk, sep_goal, blk_pen, cx = shot
                    gk = s.opp.players[0]
                    gk_dist = me.dist(gk.x, gk.y) if gk is not None else 999.0
                    gk_rushing = (gk_dist < 46.0 and me.y <= 212)
                    in_finish = (me.y <= 206 and 236 <= me.x <= 436)
                    deep_box = (me.y <= 192 and 245 <= me.x <= 427)
                    very_close = (me.y <= 172)
                    pressured = (d_opp < 32.0)

                    if me.y <= 158 and d_opp < 10.5 and _teammate_in_dir(b, me, s, sdir) is None and sep_gk >= 8.0:
                        _mode, _mode_t, _act_dir = 3, 1, sdir
                        return _act_dir, True

                    should_shoot = (
                        very_close
                        or (gk_rushing and blk_pen < 12.0 and (sep_gk >= 9.0 or sep_goal >= 13.0))
                        or (deep_box and blk_pen < 12.0 and (sep_gk >= 8.5 or sep_goal >= 13.0))
                        or (in_finish and blk_pen < 10.0 and (sep_gk >= 12.0 or sep_goal >= 16.0 or pressured))
                        or (me.y <= 232 and blk_pen < 6.0 and (sep_gk >= 15.0 or (pressured and sep_gk >= 11.0)) and sc >= 44.0)
                    )
                    if should_shoot:
                        _mode = 1
                        _mode_t = 0
                        _mode_max = 11
                        _act_dir = sdir
                        _spin_side = side
                        _spin_start = st
                        _keep_fire_at = 6 if me.y < 198 else 0
                        return _act_dir, True

            # Selective Passing (cutbacks, press-breaking forward pass, pressure escape, big breaks)
            in_prime_shoot = (me.y <= 208 and 245 <= me.x <= 427)
            if can_kick and _cool == 0 and not in_prime_shoot and me.y > 165:
                p = _find_pass_target(b, me, s, (0, 1, 7, 2, 6))
                if p is not None:
                    psc, pdir, tm, opp_recv = p
                    pressured = (d_opp < 28.0 and opp_near is not None and opp_near.y < me.y + 12)
                    blocked_ahead = (
                        215 < me.y < 590
                        and opp_near is not None
                        and d_opp < 36.0
                        and opp_near.y < me.y - 2
                        and abs(opp_near.x - me.x) < 26
                        and tm.y < me.y - 35
                        and opp_recv > 28.0
                    )
                    wing_cutback = ((me.x < 225 or me.x > 447) and me.y < 245 and tm.y < 220 and 245 < tm.x < 427 and opp_recv > 20.0)
                    big_break = (tm.y < me.y - 70 and opp_recv > 34.0 and psc > 120.0)
                    if (pressured and opp_recv > 25.0 and psc > 52.0) or blocked_ahead or wing_cutback or big_break:
                        _mode = 3
                        _mode_t = 1
                        _act_dir = pdir
                        return _act_dir, True

            return _dribble_dir(me, b, s), False

        # 5c. Defending: ultra-clean head-on stab tackle (ball-first, zero box/red fouls)
        if _cool == 0:
            tdir = _can_clean_headon_stab_tackle(me, b, s, opp_near, d_me, d_opp)
            if tdir >= 0:
                _mode = 5
                _mode_t = 1
                _act_dir = tdir
                return _act_dir, True

        return _chase_dir(me, b, s, opp_near, d_opp), False

    except Exception:
        return -1, False
