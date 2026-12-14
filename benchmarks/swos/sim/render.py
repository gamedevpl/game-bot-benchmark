"""ASCII and animated-GIF top-down views of a swossim match (stdlib only)."""
import math, struct

W, H = 84, 50          # ASCII grid (one cell = 8 x 18 px)


def ascii_frame(m):
    g = [[" "] * W for _ in range(H)]
    cx = lambda x: min(max(int((x - 70) / 532 * (W - 1)), 0), W - 1)
    cy = lambda y: min(max(int((y - 110) / 678 * (H - 1)), 0), H - 1)
    for x in range(cx(81), cx(590) + 1):
        g[cy(129)][x] = g[cy(769)][x] = "-"
        g[cy(449)][x] = "."
    for y in range(cy(129), cy(769) + 1):
        g[y][cx(81)] = g[y][cx(590)] = "|"
    for x in range(cx(302), cx(366) + 1):
        g[cy(129) - 1][x] = g[cy(769) + 1][x] = "#"
    for ti, ch in ((0, "abcdefghijk"), (1, "ABCDEFGHIJK")):
        for i, p in enumerate(m.t[ti].pl):
            c = ch[i] if i != m.t[ti].ctrl else "*" if ti == 0 else "@"
            g[cy(p.y)][cx(p.x)] = c
    g[cy(m.by)][cx(m.bx)] = "o" if m.bz < 4 else "O"
    head = (f"frame {m.frame} half {m.half} min {m.minute} state {m.gs}/{m.gspl} score {m.t[0].goals}:{m.t[1].goals}"
            f"  P1=a..k (*=controlled, attacks {'up' if m.t[0].up else 'down'})  P2=A..K (@)  ball z={m.bz:.0f}")
    return head + "\n" + "\n".join("".join(r) for r in g)


def _lzw(px, mcs=4):
    """GIF LZW encoder for a list of palette indices (< 2**mcs)."""
    clear, eoi = 1 << mcs, (1 << mcs) + 1
    dic = {bytes([i]): i for i in range(clear)}
    nxt, size = eoi + 1, mcs + 1
    out, acc, nb = bytearray(), 0, 0

    def emit(code):
        nonlocal acc, nb
        acc |= code << nb
        nb += size
        while nb >= 8:
            out.append(acc & 255)
            acc >>= 8
            nb -= 8
    emit(clear)
    w = b""
    for p in px:
        wc = w + bytes([p])
        if wc in dic:
            w = wc
            continue
        emit(dic[w])
        if nxt < 4096:
            dic[wc] = nxt
            nxt += 1
            if nxt > (1 << size) and size < 12:
                size += 1
        else:
            emit(clear)
            dic = {bytes([i]): i for i in range(clear)}
            nxt, size = eoi + 1, mcs + 1
        w = bytes([p])
    if w:
        emit(dic[w])
    emit(eoi)
    if nb:
        out.append(acc & 255)
    return bytes(out)


PAL = [(40, 120, 40), (60, 140, 60), (235, 235, 235), (220, 40, 40), (60, 90, 230), (255, 230, 0), (250, 250, 250),
       (20, 20, 20), (255, 140, 140), (140, 170, 255), (0, 0, 0), (0, 0, 0), (0, 0, 0), (0, 0, 0), (0, 0, 0), (0, 0, 0)]


class GifWriter:
    """168 x 222 px (1/3 scale) animated GIF, 16 colours. P1 red, P2 blue, controlled lighter, ball yellow."""
    S = 3

    def __init__(self, path):
        self.f = open(path, "wb")
        self.w, self.h = 672 // self.S, 900 // self.S
        self.f.write(b"GIF89a" + struct.pack("<HHBBB", self.w, self.h, 0xF3, 0, 0))
        for c in PAL:
            self.f.write(bytes(c))
        self.f.write(b"!\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00")
        base = bytearray(self.w * self.h)
        for y in range(self.h):
            for x in range(self.w):
                base[y * self.w + x] = 1 if (y * self.S // 40) % 2 else 0
        self._line(base, 81, 129, 590, 129); self._line(base, 81, 769, 590, 769)
        self._line(base, 81, 129, 81, 769); self._line(base, 590, 129, 590, 769); self._line(base, 81, 449, 590, 449)
        for x0, x1, y in ((193, 478, 216), (193, 478, 682)):
            self._line(base, x0, y, x1, y)
        self._line(base, 193, 129, 193, 216); self._line(base, 478, 129, 478, 216)
        self._line(base, 193, 682, 193, 769); self._line(base, 478, 682, 478, 769)
        self._line(base, 302, 125, 366, 125, 6); self._line(base, 302, 773, 366, 773, 6)
        self.base = bytes(base)

    def _line(self, buf, x0, y0, x1, y1, c=2):
        n = int(max(abs(x1 - x0), abs(y1 - y0)) / self.S) + 1
        for k in range(n + 1):
            x = int((x0 + (x1 - x0) * k / n) / self.S); y = int((y0 + (y1 - y0) * k / n) / self.S)
            if 0 <= x < self.w and 0 <= y < self.h:
                buf[y * self.w + x] = c

    def _dot(self, buf, x, y, c, r=1):
        x, y = int(x / self.S), int(y / self.S)
        for yy in range(y - r, y + r + 1):
            for xx in range(x - r, x + r + 1):
                if 0 <= xx < self.w and 0 <= yy < self.h:
                    buf[yy * self.w + xx] = c

    def add(self, m):
        buf = bytearray(self.base)
        for ti, (c, cc) in enumerate(((3, 8), (4, 9))):
            for i, p in enumerate(m.t[ti].pl):
                self._dot(buf, p.x, p.y, cc if i == m.t[ti].ctrl else c, 1)
        self._dot(buf, m.bx, m.by - m.bz, 5, 1 if m.bz < 6 else 2)
        self.f.write(b"!\xf9\x04\x00" + struct.pack("<H", 4) + b"\x00\x00")     # 40 ms per image
        self.f.write(b"," + struct.pack("<HHHHB", 0, 0, self.w, self.h, 0))
        data = _lzw(buf, 4)
        self.f.write(bytes([4]))
        for i in range(0, len(data), 255):
            blk = data[i:i + 255]
            self.f.write(bytes([len(blk)]) + blk)
        self.f.write(b"\x00")

    def close(self):
        self.f.write(b";")
        self.f.close()
