"""Fair the cloth lofts after silhouette fitting, before the texture cleanup.

The image contour fitter gives each horizontal ring an independent extent.
Small ink or occlusion changes then become full circumferential ledges. Work
in the source sheet's pixel units so the fairing radius has a consistent,
measurable size. Only the continuous cloth panels are included here.
"""
import numpy as np


def _hermite(rows, values, samples):
    """Shape-preserving cubic interpolation along a measured loft."""
    spacing = np.diff(rows)
    secants = np.diff(values, axis=0) / spacing[:, None]
    tangents = np.zeros_like(values)
    tangents[0], tangents[-1] = secants[0], secants[-1]
    before, after = secants[:-1], secants[1:]
    same_direction = before * after > 0
    weight_before = (2 * spacing[1:] + spacing[:-1])[:, None]
    weight_after = (spacing[1:] + 2 * spacing[:-1])[:, None]
    denominator = np.ones_like(before)
    np.divide(weight_before, before, out=denominator, where=same_direction)
    other = np.zeros_like(after)
    np.divide(weight_after, after, out=other, where=same_direction)
    np.divide(weight_before + weight_after, denominator + other,
              out=tangents[1:-1], where=same_direction)
    indices = np.clip(np.searchsorted(rows, samples, side="right") - 1, 0, len(rows)-2)
    span = spacing[indices, None]
    t = ((samples - rows[indices]) / spacing[indices])[:, None]
    return ((2*t**3 - 3*t**2 + 1) * values[indices] +
            (t**3 - 2*t**2 + t) * span * tangents[indices] +
            (-2*t**3 + 3*t**2) * values[indices+1] +
            (t**3 - t**2) * span * tangents[indices+1])


def _cloth_region(hero, name, rows):
    """Return smoothing radii and an envelope which preserves garment edges."""
    torso = name == "Torso"
    leg = name.startswith("Leg.")
    sleeve = hero == "04" and name.startswith("Arm.")
    if not (torso or leg or sleeve):
        return None
    radius = np.full(len(rows), 6.0)
    if torso:
        radius[:] = 7.0 if hero == "04" else 6.0
        start = 205 if hero == "04" else rows[0]
        stop = rows[-1]
    elif leg:
        # Cloth above the boots/calf cuffs is a single sewn panel. The wrapped
        # calf, boot opening, sole and heel retain their original construction.
        start = rows[0]
        stop = {"02": 909, "03": 849, "04": 810}[hero]
        upper = {"02": 582, "03": 620, "04": 607}[hero]
        radius += 4 * np.clip((upper - rows) / 30, 0, 1)
    else:
        # Retain the green sleeve edge and cream cuff. The bare wrist is fitted
        # by its own hand join and must keep that interface.
        start, stop = rows[0], 390
        radius[:] = 3.2
    fade = np.minimum(np.clip((rows-start)/9, 0, 1), np.clip((stop-rows)/9, 0, 1))
    fade = fade * fade * (3 - 2*fade)
    return radius, fade


def _fair_part(character, part, hero):
    columns = len(np.unique(part.uv[:, 0]))
    rings = (len(part.xyz)-2) // columns
    if rings * columns + 2 != len(part.xyz):
        raise ValueError(f"{part.name}: expected capped loft topology")
    original = part.xyz[:-2].reshape(rings, columns, 3) / character.scale
    rows = character.spec["floor"] - original[:, :, 1].mean(axis=1)
    region = _cloth_region(hero, part.name, rows)
    if region is None:
        return
    radius, envelope = region
    # A uniform parameter avoids overweighting densely spaced authored rings.
    grid = np.arange(np.ceil(rows[0]), np.floor(rows[-1])+1)
    values = original[:, :, (0, 2)].reshape(rings, -1)
    uniform = np.column_stack([np.interp(grid, rows, column) for column in values.T])
    distances = grid[None, :] - rows[:, None]
    kernel = np.exp(-.5 * (distances / radius[:, None])**2)
    kernel[np.abs(distances) > 3.5*radius[:, None]] = 0
    kernel /= kernel.sum(axis=1, keepdims=True)
    fair = kernel @ uniform
    if hero == "04":
        # The blouse's narrow waist seam and trouser pleats need a smaller
        # lateral feature radius than the broad anterior/posterior drape.
        width_radius = radius * .2
        width_kernel = np.exp(-.5 * (distances / width_radius[:, None])**2)
        width_kernel[np.abs(distances) > 3.5*width_radius[:, None]] = 0
        width_kernel /= width_kernel.sum(axis=1, keepdims=True)
        fair[:, 0::2] = width_kernel @ uniform[:, 0::2]
    fair = values + (fair-values) * envelope[:, None]
    # Keep the original rings at all retained seams. Intermediate samples turn
    # the formerly piecewise-linear side profile into a continuous tangent.
    midpoints = (rows[:-1]+rows[1:])/2
    continuous_cloth = (envelope[:-1] > 0) & (envelope[1:] > 0)
    target_rows = np.unique(np.r_[rows, midpoints[continuous_cloth]])
    target_values = _hermite(rows, fair, target_rows).reshape(-1, columns, 2)
    xyz = np.empty((len(target_rows), columns, 3))
    xyz[:, :, (0, 2)] = target_values
    for column in range(columns):
        xyz[:, column, 1] = np.interp(target_rows, rows, original[:, column, 1])
    xyz *= character.scale
    xyz[:, -1] = xyz[:, 0]

    old_uv = part.uv[:-2].reshape(rings, columns, 2)
    uv = np.empty((len(target_rows), columns, 2))
    uv[:, :, 0] = old_uv[0, :, 0]
    uv[:, :, 1] = np.interp(target_rows, rows, old_uv[:, 0, 1])[:, None]

    old_joints = part.joints[:-2].reshape(rings, columns, 4)[:, 0]
    old_weights = part.weights[:-2].reshape(rings, columns, 4)[:, 0]
    palette = np.zeros((rings, len(character.nodes)))
    np.add.at(palette, (np.arange(rings)[:, None], old_joints), old_weights)
    skin = np.column_stack([np.interp(target_rows, rows, column) for column in palette.T])
    joints = np.argsort(-skin, axis=1, kind="stable")[:, :4]
    weights = np.take_along_axis(skin, joints, axis=1)
    weights /= weights.sum(axis=1, keepdims=True)
    joints = np.repeat(joints[:, None, :], columns, axis=1).reshape(-1, 4)
    weights = np.repeat(weights[:, None, :], columns, axis=1).reshape(-1, 4)

    start = np.arange((len(target_rows)-1)*columns).reshape(-1, columns)[:, :-1].ravel()
    end = start + columns
    faces = np.vstack([np.stack([start, end, start+1], axis=1),
                       np.stack([start+1, end, end+1], axis=1)])
    caps = part.xyz[-2:].copy()
    caps[0, (0, 2)] = xyz[0, :-1][:, (0, 2)].mean(axis=0)
    caps[1, (0, 2)] = xyz[-1, :-1][:, (0, 2)].mean(axis=0)
    for i, ring in enumerate((0, len(target_rows)-1)):
        rim = ring*columns + np.arange(columns-1)
        triangles = np.stack([np.full(columns-1, len(xyz)*columns+i), rim, rim+1], axis=1)
        faces = np.vstack([faces, triangles if i == 0 else triangles[:, ::-1]])
    part.xyz = np.vstack([xyz.reshape(-1, 3), caps])
    part.faces = faces.astype(np.uint32)
    part.uv = np.vstack([uv.reshape(-1, 2), part.uv[-2:]])
    part.joints = np.vstack([joints, part.joints[-2:]]).astype(np.uint16)
    part.weights = np.vstack([weights, part.weights[-2:]]).astype(np.float32)


def _tuck_pelvis(character):
    """Place the concealed lower pelvis shell within the actual thigh volumes."""
    torso = next(part for part in character.parts if part.name == "Torso")
    columns = len(np.unique(torso.uv[:, 0]))
    surface = torso.xyz[:-2].reshape(-1, columns, 3)
    rows = character.spec["floor"] - surface[:, :, 1].mean(axis=1) / character.scale
    legs = []
    for part in character.parts:
        if not part.name.startswith("Leg."):
            continue
        leg_columns = len(np.unique(part.uv[:, 0]))
        vertices = part.xyz[:-2].reshape(-1, leg_columns, 3) / character.scale
        leg_rows = character.spec["floor"] - vertices[:, :, 1].mean(axis=1)
        legs.append((leg_rows, vertices[:, :, (0, 2)]))
    start = max(leg_rows[0] for leg_rows, _ in legs) + 8

    for index, row in enumerate(rows):
        blend = np.clip((row-start)/38, 0, 1)
        if blend == 0:
            continue
        blend = blend*blend*(3-2*blend)
        x = surface[index, :, 0] / character.scale
        z = surface[index, :, 2] / character.scale
        candidates, distances = [], []
        for leg_rows, vertices in legs:
            profile = np.column_stack([
                np.interp(row, leg_rows, values)
                for values in vertices.reshape(len(leg_rows), -1).T
            ]).reshape(-1, 2)
            first, last = profile[:-1], profile[1:]
            dx = last[:, 0] - first[:, 0]
            t = np.full((columns, len(first)), np.nan)
            np.divide(x[:, None]-first[:, 0], dx, out=t, where=np.abs(dx)>1e-9)
            crossings = first[:, 1] + t*(last[:, 1]-first[:, 1])
            valid = (t >= 0) & (t <= 1)
            lower = np.min(np.where(valid, crossings, np.inf), axis=1)
            upper = np.max(np.where(valid, crossings, -np.inf), axis=1)
            # A small inset makes the upper shell fully concealed at the
            # overlap's end, without coincident surfaces or exposed cap rims.
            contained = upper-lower > .5
            target = np.clip(z, lower+.2, upper-.2)
            candidates.append(target)
            distances.append(np.where(contained, abs(target-z), np.inf))
        distances = np.asarray(distances)
        nearest = np.argmin(distances, axis=0)
        target = np.asarray(candidates)[nearest, np.arange(columns)]
        hidden = np.isfinite(distances[nearest, np.arange(columns)])
        surface[index, hidden, 2] += (target[hidden]-z[hidden])*character.scale*blend
        surface[index, -1] = surface[index, 0]
    # The terminal disk follows its final rim and stays inside the trousers.
    torso.xyz[-1, (0, 2)] = surface[-1, :-1][:, (0, 2)].mean(axis=0)


def finish(character):
    """Fair Genos, Cowboy and Sijidou's fitted cloth in the existing bind pose."""
    hero = character.spec["sheet"][:2]
    if hero not in ("02", "03", "04"):
        return
    for part in character.parts:
        if part.name == "Torso" or part.name.startswith(("Leg.", "Arm.")):
            _fair_part(character, part, hero)
    _tuck_pelvis(character)
