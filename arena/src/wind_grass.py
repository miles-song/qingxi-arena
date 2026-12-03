"""Closed leaves and seed stems for the concealment grass on the wharf."""
import math
import numpy as np
from mesh import Mesh


def grass_clump(name):
    mesh = Mesh(name)
    mesh.grass_vertices = {}
    rng = np.random.default_rng(42013)
    forms = np.random.default_rng(1139)
    roots = np.array([43, 67, 37])
    middles = np.array([[91, 124, 54], [87, 128, 55], [103, 126, 56], [74, 115, 63]])
    tips = np.array([[151, 168, 77], [150, 175, 83], [173, 169, 82], [131, 157, 72]])

    def blade(base, angle, h, lean, width, phase, palette, light):
        stem = np.array([math.cos(angle), 0, math.sin(angle)])
        across = np.array([-stem[2], 0, stem[0]])
        curl = rng.uniform(-.25, .25) * h
        choice = forms.random()
        seed = h > 1.02 and choice < .10
        sedge = h < 1.16 and choice < .48
        roll = forms.uniform(-.61, .61)
        bend = forms.uniform(1.55, 2.32)
        arch = forms.uniform(.52, 1.06)
        middle, tip = middles[palette], tips[palette]
        levels = (0., .26, .57, .82, 1.)
        widths = (0., .63, .94, .46, 0.)
        if seed:
            levels = (0., .36, .71, .87, 1.)
            widths = (0., .18, .15, .30, 0.)
            middle, tip = np.array([122, 135, 66]), np.array([203, 180, 105])
            arch *= .45
        elif sedge:
            widths = (0., .76, 1.31, .81, 0.)
            lean *= 1.15

        def tint(t, edge=0):
            if t < .60:
                pigment = roots + (middle - roots) * (t / .60)
            else:
                pigment = middle + (tip - middle) * ((t - .60) / .40)
            return '#%02x%02x%02x' % tuple(np.clip(pigment + light + edge, 0, 255).astype(int))

        rings = []
        for t, factor in zip(levels, widths):
            spine = stem * (lean * t ** bend) + across * (curl * t * t)
            spine[1] = h * (t + arch * t * t * (1 - t))
            if not factor:
                rings.append(np.array([spine]))
                continue
            # Twist and roll accumulate towards the tip. The three corners
            # retain an enclosed ridge and asymmetric widths as the leaf bends.
            turn = angle + roll * t
            side = np.array([-math.sin(turn), roll * t, math.cos(turn)])
            side /= np.linalg.norm(side)
            ridge = np.array([math.cos(turn), 0, math.sin(turn)])
            half = factor * width
            rings.append(np.array([spine + side * half * (1 + roll * .26),
                                   spine + ridge * (half * .23),
                                   spine - side * half * (1 - roll * .26)]))

        # The local envelope is independent of blade posture and the placement
        # scale. Extending the roll cannot move rest geometry out of its band.
        points = np.concatenate(rings)
        reach = np.ones(3)
        for axis, limit in ((0, 1.34), (2, 1.16)):
            low, high = points[:, axis].min(), points[:, axis].max()
            if low < 0:
                reach[axis] = min(reach[axis], (-limit - base[axis]) / low)
            if high > 0:
                reach[axis] = min(reach[axis], (limit - base[axis]) / high)

        for ring, t in zip(rings, levels):
            ring *= reach
            ring += base
            for i, point in enumerate(ring):
                mesh.grass_vertices[tuple(point)] = (t, phase, tint(t, (0, 5, -3)[i]))

        # A fan closes each pointed end. One fewer cross-section saves four
        # triangles per blade while leaving both surfaces visible from any side.
        for i, (lo, hi) in enumerate(zip(rings, rings[1:])):
            edges = hi if i == 0 else lo
            center = edges.mean(axis=0)
            for j in range(3):
                k = (j + 1) % 3
                if i == 0:
                    face = [lo[0], hi[j], hi[k]]
                elif i == len(rings) - 2:
                    face = [lo[j], lo[k], hi[0]]
                else:
                    face = [lo[j], lo[k], hi[k], hi[j]]
                mesh.face(face, '#668448', (edges[j] + edges[k]) * .5 - center)

        if seed:
            for section, side in ((2, -1), (3, 1)):
                growth = levels[section]
                start = rings[section][2 if side < 0 else 0]
                end = start + across * side * (.030 * h) + [0, .044 * h, 0]
                if abs(end[0]) >= 1.34 - .009 or abs(end[2]) >= 1.16 - .009:
                    continue
                shoulder = start + (end - start) * .62
                seed_points = [start, end, shoulder + stem * .006,
                               shoulder - stem * .006 + across * side * .007]
                for point, t in zip(seed_points[1:], (growth + .10, growth + .06, growth + .06)):
                    mesh.grass_vertices[tuple(point)] = (t, phase, tint(t, 10))
                center = np.mean(seed_points, axis=0)
                for a, b, c in ((0, 1, 2), (0, 1, 3), (0, 2, 3), (1, 2, 3)):
                    face = [seed_points[k] for k in (a, b, c)]
                    mesh.face(face, '#a49653', np.mean(face, axis=0) - center)

    # Irregularly spaced tufts with fans of leaves sharing a crown and a phase.
    # The superellipse fills the rectangular trigger while rounding the corners.
    for j in range(133):
        a = j*2.399963+rng.uniform(-.22,.22)
        r = math.sqrt((j+.5)/133)*rng.uniform(.91,1.03)
        cx = math.copysign(abs(math.cos(a))**.80,math.cos(a))*1.27*r
        cz = math.copysign(abs(math.sin(a))**.80,math.sin(a))*1.09*r
        inner = max(0,1-max(0,(r-.58)/.47)**1.55)
        h = (.24+1.30*inner)*rng.uniform(.97,1.03)
        # Dense interiors rise to the standing fighter's shoulder line.
        h *= .99+.025*math.sin(4*cx-2*cz)+.018*math.cos(3*cz)
        direction = rng.uniform(0,math.tau)
        phase = rng.uniform(0,1)
        count = int(rng.integers(5,9))
        for k in range(count):
            a = direction+k*2.39996+rng.uniform(-.34,.34)
            variation = rng.uniform(.94,1.06)
            hh = h*variation
            # Except for a modest prevailing lean, leaves spread radially away
            # from their own crown. Each tuft reads from an arbitrary angle.
            length = hh*rng.uniform(.20,.49)/variation
            base = np.array([cx+math.cos(a)*.031, .018, cz+math.sin(a)*.031])
            width = (.019+.020*math.sqrt(hh))*rng.uniform(.80,1.25)
            blade(base,a,hh,length,width,(phase+rng.uniform(-.18,.18))%1,
                  int(rng.integers(0,4)),rng.uniform(-7,8)+4*(1-inner))
    return mesh
