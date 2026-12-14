# /// script
# requires-python = ">=3.11"
# ///
"""Generate unique-solution sudokus, grade them by human solving technique,
and write extension/levels.js (100 levels + a pool of daily puzzles)."""
import json
import random
import time
from itertools import combinations
from multiprocessing import Pool
from pathlib import Path

N = range(81)
ROWS = [[r * 9 + c for c in range(9)] for r in range(9)]
COLS = [[r * 9 + c for r in range(9)] for c in range(9)]
BOXES = [[(br + r) * 9 + bc + c for r in range(3) for c in range(3)] for br in (0, 3, 6) for bc in (0, 3, 6)]
UNITS = ROWS + COLS + BOXES
PEERS = [set().union(*(u for u in UNITS if i in u)) - {i} for i in N]
ALL = 0x1FF


def count(grid, limit=2, rng=None):
    """Backtracking solver. Returns (number of solutions up to limit, first one)."""
    used = [0] * 27
    where = [(i // 9, 9 + i % 9, 18 + i // 27 * 3 + i % 9 // 3) for i in N]
    for i, v in enumerate(grid):
        if v:
            for u in where[i]:
                used[u] |= 1 << v - 1
    g, found = list(grid), []

    def rec():
        best, bm, bn = -1, 0, 10
        for i in N:
            if not g[i]:
                a, b, c = where[i]
                m = ALL & ~(used[a] | used[b] | used[c])
                n = m.bit_count()
                if n < bn:
                    best, bm, bn = i, m, n
                    if n <= 1:
                        break
        if best < 0:
            found.append(g[:])
            return len(found) >= limit
        bits = [1 << d for d in range(9) if bm >> d & 1]
        if rng:
            rng.shuffle(bits)
        for bit in bits:
            g[best] = bit.bit_length()
            for u in where[best]:
                used[u] |= bit
            stop = rec()
            for u in where[best]:
                used[u] &= ~bit
            g[best] = 0
            if stop:
                return True
        return False

    rec()
    return len(found), found[0] if found else None


def grade(puzzle):
    """Solve like a human. Returns (tier 0-4, score). Tier 4 = beyond these techniques."""
    g = list(puzzle)
    cand = [0 if g[i] else ALL & ~sum({1 << g[p] - 1 for p in PEERS[i] if g[p]}) for i in N]
    tier, score = 0, 0

    def place(i, d):
        g[i] = d
        cand[i] = 0
        for p in PEERS[i]:
            cand[p] &= ~(1 << d - 1)

    def drop(cells, mask):
        hit = False
        for c in cells:
            if cand[c] & mask:
                cand[c] &= ~mask
                hit = True
        return hit

    def naked_single():
        for i in N:
            if cand[i] and cand[i].bit_count() == 1:
                place(i, cand[i].bit_length())
                return True

    def hidden_single():
        for u in UNITS:
            for d in range(9):
                at = [i for i in u if cand[i] >> d & 1]
                if len(at) == 1:
                    place(at[0], d + 1)
                    return True

    def locked():
        for a in UNITS:
            for d in range(9):
                at = {i for i in a if cand[i] >> d & 1}
                if len(at) < 2:
                    continue
                for b in UNITS:
                    if b is not a and at <= set(b) and drop(set(b) - at, 1 << d):
                        return True

    def naked(k):
        def f():
            for u in UNITS:
                cells = [i for i in u if 2 <= cand[i].bit_count() <= k]
                for group in combinations(cells, k):
                    m = 0
                    for i in group:
                        m |= cand[i]
                    if m.bit_count() == k and drop(set(u) - set(group), m):
                        return True
        return f

    def hidden_pair():
        for u in UNITS:
            for a, b in combinations(range(9), 2):
                m = 1 << a | 1 << b
                at = [i for i in u if cand[i] & m]
                if len(at) == 2 and all(cand[i] & m == m for i in at) and drop(at, ALL & ~m):
                    return True

    def fish(k):
        def f():
            for d in range(9):
                for base, cover in ((ROWS, COLS), (COLS, ROWS)):
                    lines = [(u, {j for j, i in enumerate(u) if cand[i] >> d & 1}) for u in base]
                    lines = [(u, s) for u, s in lines if 2 <= len(s) <= k]
                    for group in combinations(lines, k):
                        pos = set().union(*(s for _, s in group))
                        if len(pos) != k:
                            continue
                        keep = {i for u, _ in group for i in u}
                        if drop({i for j in pos for i in cover[j]} - keep, 1 << d):
                            return True
        return f

    def xy_wing():
        two = [i for i in N if cand[i].bit_count() == 2]
        for p in two:
            for a, b in combinations([i for i in two if i in PEERS[p]], 2):
                z = cand[a] & cand[b]
                if z.bit_count() == 1 and not z & cand[p] and cand[a] ^ cand[b] == cand[p]:
                    if drop(PEERS[a] & PEERS[b], z):
                        return True

    steps = [
        (naked_single, 0, 1), (hidden_single, 0, 2), (locked, 2, 15),
        (naked(2), 2, 20), (hidden_pair, 2, 30), (naked(3), 3, 45),
        (fish(2), 3, 60), (xy_wing, 3, 80), (fish(3), 3, 100),
    ]
    while not all(g):
        for fn, t, cost in steps:
            if fn():
                tier, score = max(tier, t), score + cost
                break
        else:
            return 4, score + 1000 + g.count(0) * 10
    return tier, score


def make(seed):
    rng = random.Random(seed)
    _, sol = count([0] * 81, 1, rng)
    puz = sol[:]
    floor = rng.choice([40, 36, 32, 30, 28, 24, 22, 22, 22])
    order = list(range(41))
    rng.shuffle(order)
    for i in order:
        pair = {i, 80 - i}
        if sum(map(bool, puz)) - len(pair) < floor:
            continue
        saved = {j: puz[j] for j in pair}
        for j in pair:
            puz[j] = 0
        if count(puz)[0] != 1:
            for j, v in saved.items():
                puz[j] = v
    tier, score = grade(puz)
    clues = sum(map(bool, puz))
    # Singles-only puzzles split by clue count: plenty of clues = Easy, else Medium.
    if tier == 0 and clues < 34:
        tier = 1
    return tier, score, clues, "".join(map(str, puz)), "".join(map(str, sol))


if __name__ == "__main__":
    t0 = time.time()
    with Pool() as pool:
        found = pool.map(make, range(9000), chunksize=20)
    by_tier = [sorted((p for p in found if p[0] == t), key=lambda p: (p[1], -p[2])) for t in range(5)]
    print("per tier:", [len(x) for x in by_tier], f"{time.time() - t0:.0f}s")
    names = ["Easy", "Medium", "Hard", "Expert", "Evil"]
    levels, daily = [], []
    rng = random.Random(7)
    for t, items in enumerate(by_tier):
        assert len(items) >= 95, f"not enough puzzles for {names[t]}: {len(items)}"
        picked = items[:: len(items) // 20][:20]
        rest = [p for p in items if p not in picked]
        levels += [{"p": p[3], "s": p[4], "d": t} for p in picked]
        daily += [{"p": p[3], "s": p[4], "d": t} for p in rng.sample(rest, 75)]
    rng.shuffle(daily)
    out = Path(__file__).parent.parent / "extension" / "levels.js"
    out.write_text(
        "// generated by tools/generate.py\n"
        f"const TIERS={json.dumps(names)};\n"
        f"const LEVELS={json.dumps(levels, separators=(',', ':'))};\n"
        f"const DAILY={json.dumps(daily, separators=(',', ':'))};\n"
    )
    assert all(count([int(c) for c in x["p"]])[0] == 1 for x in levels + daily)
    print(len(levels), "levels,", len(daily), "daily, all unique")
