"""Hand-set limestone slabs at the arena's existing walkable elevations."""
from math import ceil


PAVING_BEDDING = '#978c78'
STONE = (
    ('#ece4d5', '#c8bca7'),
    ('#e2ddd2', '#bcb4a5'),
    ('#f0e9db', '#cfc2ad'),
    ('#d9d4c9', '#b8b09f'),
    ('#e9e2d7', '#c5b9a6'),
    ('#e5e2d9', '#bfbaaa'),
)
EDGING = (
    ('#d9d5ca', '#b9b09f'),
    ('#e1dccf', '#c0b6a4'),
    ('#d1cec3', '#b4ad9f'),
)
MOSS = ('#94936e', '#918b63', '#a29f76')


def _cuts(lo, hi, pitch, rng, offset=0, variation=.16):
    count = max(1, ceil((hi - lo) / pitch - .25))
    step = (hi - lo) / count
    first = 0 if offset else 1
    return [lo, *(lo + (i + offset + rng.uniform(-variation, variation)) * step
                  for i in range(first, count)), hi]


def _slab(mesh, rng, xa, xb, za, zb, level, slope, edging):
    # All relief is above the bedding and fits underneath the ground-contact
    # decal at 2.6 cm. XZ extents stay inside the slab's own joint boundaries.
    xgap, zgap = rng.uniform(.008, .018), rng.uniform(.008, .017)
    xa, xb, za, zb = xa + xgap, xb - xgap, za + zgap, zb - zgap
    width, depth = xb - xa, zb - za
    radius = rng.uniform(.016, .028)
    corners = [min(rng.uniform(.026, .103), min(width, depth) * .19) for _ in range(4)]
    top_height = rng.uniform(.0105, .013)
    roll_x, roll_z = [rng.uniform(-.0009, .0009) for _ in range(2)]
    surface, heel = rng.choice(EDGING if edging else STONE)
    moss_side = rng.randrange(8) if rng.random() < (.25 if edging else .13) else -1

    def rim(inset, height):
        a, b, c, d = xa + inset, xb - inset, za + inset, zb - inset
        sw, se, ne, nw = corners
        outline = ((a + sw, c), (b - se, c), (b, c + se), (b, d - ne),
                   (b - ne, d), (a + nw, d), (a, d - nw), (a, c + sw))
        return [(x, level + height + slope * z + roll_x * (x - xa) / width
                 + roll_z * (z - za) / depth, z) for x, z in outline]

    # The steep toe and shallower shoulder give the worn lip two bands of
    # light. The base is open against the continuous backing plane.
    base = rim(0, .00195)
    knee = rim(radius * .24, top_height * .66)
    top = rim(radius, top_height)
    for i, ((x, _, z), (nx, _, nz)) in enumerate(zip(base, base[1:] + base[:1])):
        next_i = (i + 1) % len(base)
        outward = (nz - z, 0, x - nx)
        foot_color = rng.choice(MOSS) if i == moss_side else heel
        mesh.face([base[i], base[next_i], knee[next_i], knee[i]], foot_color, outward)
        mesh.face([knee[i], knee[next_i], top[next_i], top[i]], surface, outward)
    mesh.face(top, surface, (0, 1, 0))


def lay_courses(mesh, rng, left, right, near, far, level, *,
                slab=(1.66, 1.04), edging=0, slope=0):
    """Lay a staggered rectangular run, with optional narrow edge courses."""
    edges = [(left, right, False)]
    if edging:
        edges = [(left, left + edging, True), (left + edging, right - edging, False),
                 (right - edging, right, True)]
    for xa, xb, is_edge in edges:
        rows = _cuts(near, far, slab[1], rng, variation=.20)
        for row, (za, zb) in enumerate(zip(rows, rows[1:])):
            cuts = _cuts(xa, xb, slab[0], rng, .48 if row % 2 and not is_edge else 0)
            for a, b in zip(cuts, cuts[1:]):
                stone_near = za
                if not is_edge and zb - za > .8 and rng.random() < .08:
                    repair = za + (zb - za) * rng.uniform(.38, .62)
                    _slab(mesh, rng, a, b, za, repair, level, slope, is_edge)
                    stone_near = repair
                _slab(mesh, rng, a, b, stone_near, zb, level, slope, is_edge)
