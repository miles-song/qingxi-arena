"""Articulate the existing armour around the humanoid rig's pivots."""
import numpy as np
from PIL import Image

from geometry import Part, ease


def _loft(character, name, rings, row_uv, texture, chain, parameter):
    """Build a closed loft with a UV wrap and end-cap weights matching the rims."""
    rows, columns, _ = rings.shape
    rings[:, -1] = rings[:, 0]
    centers = rings[[0, -1], :-1].mean(axis=1)
    xyz = np.vstack((rings.reshape(-1, 3), centers))
    u, v = np.meshgrid(np.linspace(0, 1, columns), row_uv)
    uv = np.vstack((np.stack((u, v), axis=-1).reshape(-1, 2),
                    [[.25, row_uv[0]], [.25, row_uv[-1]]]))
    first = np.arange((rows - 1) * columns).reshape(-1, columns)[:, :-1].ravel()
    second = first + columns
    faces = [np.column_stack((first, second, first + 1)),
             np.column_stack((first + 1, second, second + 1))]
    for cap, row in enumerate((0, rows - 1)):
        rim = row * columns + np.arange(columns - 1)
        fan = np.column_stack((np.full(columns - 1, rows * columns + cap), rim, rim + 1))
        faces.append(fan[:, ::-1] if cap else fan)
    joints, weights = character.weights(np.r_[np.repeat(parameter, columns),
                                               parameter[[0, -1]]], chain)
    return Part(name, xyz, np.vstack(faces), uv, joints, weights, texture)


def _rings(character, part):
    columns = len(np.unique(part.uv[:, 0]))
    rings = part.xyz[:-2].reshape(-1, columns, 3)
    v = part.uv[:-2, 1].reshape(-1, columns)[:, 0]
    y = (character.spec["floor"] - rings.mean(axis=1)[:, 1] / character.scale).round(6)
    return rings, y, v


def _sample_rings(rings, source_y, rows):
    return np.column_stack([np.interp(rows, source_y, column)
                            for column in rings.reshape(len(rings), -1).T]).reshape(
                                len(rows), rings.shape[1], 3)


def _bearing(character, name, center, axis, profile, bone):
    """Turn a bevelled race around its physical axle in sheet-pixel units."""
    axis = np.asarray(axis, dtype=float)
    axis /= np.linalg.norm(axis)
    up = np.array([0., 1., 0.])
    across = np.cross(up, axis)
    across /= np.linalg.norm(across)
    angle = np.linspace(-np.pi / 2, 3 * np.pi / 2, 33)
    around = np.cos(angle)[:, None] * across + np.sin(angle)[:, None] * up
    profile = np.asarray(profile)
    rings = (center + character.scale * (
        profile[:, 0, None, None] * axis + profile[:, 1, None, None] * around))
    colors = profile[:, 2, None, None] + np.array([0, 1, 1])[None, None, :]
    texture = Image.fromarray(np.uint8(np.repeat(colors, 8, axis=1)))
    character.parts.append(_loft(character, name, rings, np.linspace(0, 1, len(rings)),
                                 texture, [bone], profile[:, 0]))


def _panel_details(character, tag, rings, rows):
    """Place the exposed shoulder axle and the forearm's recessed heat slit."""
    sign = -1 if tag == "R" else 1
    row = _sample_rings(rings, rows, np.array([226.]))[0]
    x = sign * 94 * character.scale
    cross = []
    for first, last in zip(row[:-1], row[1:]):
        if (first[0] - x) * (last[0] - x) <= 0 and abs(last[0] - first[0]) > 1e-12:
            t = (x - first[0]) / (last[0] - first[0])
            cross.append(first[2] + t * (last[2] - first[2]))
    center = np.array([x, (character.spec["floor"] - 226) * character.scale,
                       max(cross) - .7 * character.scale])
    _bearing(character, "ShoulderBearing." + tag, center, (sign * .48, 0, .88), [
        (-2.2, 12.9, 48), (-.9, 14.2, 74), (.2, 14.5, 170),
        (1.3, 13.4, 182), (1.5, 11.9, 129), (.5, 10.6, 75),
        (.6, 9.6, 116), (1.5, 9.0, 146), (2.1, 7.5, 157),
        (2.2, 1.8, 145), (1.1, 1.5, 45),
    ], "UpperArm." + tag)

    # Each channel is a closed, slender solid seated into the forearm plate.
    # The black socket remains wider than the warm glass and catches a bevel.
    columns = rings.shape[1]
    angle = np.linspace(-np.pi / 2, 3 * np.pi / 2, columns)
    azimuth = sign * 1.48
    ys = np.linspace(365, 417, 21)
    sampled = _sample_rings(rings, rows, ys)
    centerline = np.column_stack([
        np.array([np.interp(azimuth, angle, row[:, i]) for row in sampled])
        for i in range(3)
    ])
    outward = np.array([np.sin(azimuth), 0., np.cos(azimuth)])
    tangent = np.array([np.cos(azimuth), 0., -np.sin(azimuth)])
    theta = np.linspace(-np.pi / 2, 3 * np.pi / 2, 17)
    taper = np.sqrt(np.clip(1 - ((ys - 391) / 26.1) ** 8, .008, 1))
    for name, width, depth, offset, color in (
        ("ThermalSocket.", 4.1, 1.0, -.35, (41, 40, 37)),
        ("ThermalGlass.", 2.35, .7, .55, (219, 155, 56)),
    ):
        shape = centerline[:, None] + character.scale * (
            width * taper[:, None, None] * np.cos(theta)[None, :, None] * tangent +
            (offset + depth * taper[:, None] * np.sin(theta)[None, :])[:, :, None] * outward
        )
        texture = Image.new("RGB", (8, 8), color)
        character.parts.append(_loft(character, name + tag, shape,
                                     np.linspace(0, 1, len(ys)), texture,
                                     ["Forearm." + tag], ys))


def _arm_shells(character, part, wrist, tag):
    upper = "UpperArm." + tag
    forearm = "Forearm." + tag
    rings, y, old_v = _rings(character, part)
    # Fair the metal over four source pixels. Fine contour ink otherwise
    # becomes a succession of circumferential ridges in a specular material.
    uniform_rows = np.arange(y[0], y[-1] + .01)
    uniform = _sample_rings(rings, y, uniform_rows)
    distance = uniform_rows[None, :] - y[:, None]
    kernel = np.exp(-.5 * (distance / 4.0) ** 2)
    kernel /= kernel.sum(axis=1, keepdims=True)
    smooth = (kernel @ uniform.reshape(len(uniform_rows), -1)).reshape(rings.shape)
    rings[:, :, (0, 2)] += .75 * (smooth[:, :, (0, 2)] - rings[:, :, (0, 2)])
    pivots = {name: character.nodes[bone + "." + tag]
              for name, bone in (("shoulder", "UpperArm"), ("elbow", "Forearm"), ("wrist", "Hand"))}
    upper_axis = _unit(pivots["elbow"] - pivots["shoulder"])
    lower_axis = _unit(pivots["wrist"] - pivots["elbow"])
    shells = []
    for name, start, stop, bone, ends in (
        ("GenosUpperShell.", y[0], 316., upper, [
            (316., 280., 316., pivots["elbow"] - upper_axis * .028, upper_axis, .0205),
        ]),
        ("GenosForearmShell.", 336., wrist, forearm, [
            (336., 336., 374., pivots["elbow"] + lower_axis * .028, lower_axis, .0205),
            (wrist, 430., wrist, pivots["wrist"] - lower_axis * .020, lower_axis, .015),
        ]),
    ):
        rows = np.unique(np.r_[start, np.arange(start, stop, 3), stop]).astype(float)
        shape = _sample_rings(rings, y, rows)
        for terminal, first, last, target, axis, radius in ends:
            _seat_shell_rows(shape, rows, terminal, first, last, target, axis, radius)
        if bone == forearm:
            _wrist_relief(shape, pivots["wrist"], -lower_axis, 37.)
        shell = _loft(character, name + tag, shape, np.interp(rows, y, old_v),
                      part.texture, [bone], rows)
        shell.hit_region = "body"
        shells.append(shell)

    offset, faces = 0, []
    part.mechanical_sections = []
    for shell in shells:
        faces.append(shell.faces + offset)
        part.mechanical_sections.append(dict(name=shell.name, start=offset,
                                            end=offset + len(shell.xyz), hitRegion="body"))
        offset += len(shell.xyz)
    part.faces = np.vstack(faces)
    for attribute in ("xyz", "uv", "joints", "weights"):
        setattr(part, attribute, np.vstack([getattr(shell, attribute) for shell in shells]))
    part.hit_region = "body"

    start, stop = 219., 250.
    rows = np.unique(np.r_[start, y[(y > start) & (y < stop)], stop])
    shape = _sample_rings(rings, y, rows)
    centers = shape[:, :-1].mean(axis=1)
    shape[:, :, (0, 2)] = centers[:, None, (0, 2)] + (
        shape[:, :, (0, 2)] - centers[:, None, (0, 2)]
    ) * .96
    texture = Image.new("RGB", (8, 8), (53, 55, 57))
    character.parts.append(_loft(character, "ShoulderSeal." + tag, shape,
                                 (rows - start) / (stop - start), texture, [upper], rows))
    _panel_details(character, tag, rings, y)
    _spherical_core(character, "GenosElbowCore." + tag, pivots["elbow"],
                    .036, upper_axis, upper)
    _retaining_race(character, "GenosElbowUpperRace." + tag,
                    pivots["elbow"] - upper_axis * .027, upper_axis, .0237, upper)
    _retaining_race(character, "GenosElbowForeRace." + tag,
                    pivots["elbow"] + lower_axis * .027, lower_axis, .0237, forearm)


def _unit(vector):
    vector = np.asarray(vector, dtype=float)
    return vector / np.linalg.norm(vector)


def _wrist_relief(rings, pivot, axis, half_angle):
    """Round the collar into its rigid swept clearance around the ball joint."""
    local = rings - pivot
    axial = local @ axis
    radial = local - axial[..., None] * axis
    radius = np.linalg.norm(radial, axis=-1)
    slope = np.tan(np.deg2rad(half_angle))
    excess = radius - axial * slope
    # A rounded tangent transition leaves the drawn armour unchanged once
    # it clears the sweep. Project both radially and axially to keep its edge.
    fillet = .003
    relief = np.maximum(excess, 0.)
    edge = np.abs(excess) < fillet
    relief[edge] = (excess[edge] + fillet) ** 2 / (4 * fillet)
    direction = radial / np.maximum(radius[..., None], 1e-12)
    rings += relief[..., None] / (1 + slope ** 2) * (slope * axis - direction)


def _axial_basis(axis):
    across = np.array([1., 0., 0.])
    across = _unit(across - axis * (across @ axis))
    return across, _unit(np.cross(axis, across))


def _seat_shell_rows(shape, rows, terminal, first, last, target, axis, radius):
    """Close a rigid shell around a cap seated inside its spherical bearing."""
    selected = (rows >= first) & (rows <= last)
    terminal_row = np.argmin(np.abs(rows - terminal))
    shift = target - shape[terminal_row, :-1].mean(axis=0)
    amount = ease((rows[selected] - first) / (last - first))
    if terminal == first:
        amount = ease((last - rows[selected]) / (last - first))
    angle = np.linspace(-np.pi / 2, 3 * np.pi / 2, shape.shape[1])
    across, depth = _axial_basis(axis)
    radial = radius * (np.sin(angle)[:, None] * across + np.cos(angle)[:, None] * depth)
    centers = shape[selected, :-1].mean(axis=1)
    source = shape[selected] - centers[:, None]
    shape[selected] = (centers[:, None] + shift * amount[:, None, None]
                       + source * (1 - amount[:, None, None])
                       + radial * amount[:, None, None])


def _rigid_part(character, name, xyz, faces, bone):
    joints, weights = character.weights(np.zeros(len(xyz)), [bone])
    part = Part(name, np.asarray(xyz), np.asarray(faces), np.full((len(xyz), 2), .5),
                joints, weights, Image.new("RGB", (8, 8), (255, 255, 255)))
    part.hit_region = "body"
    character.parts.append(part)
    return part


def _spherical_core(character, name, center, radius, axis, bone):
    """Closed dark-titanium ball with four physically recessed meridians."""
    across, depth = _axial_basis(axis)
    angles = sorted(set([2 * np.pi * i / 64 for i in range(64)] + [
        (sector * np.pi / 2 + offset) % (2 * np.pi)
        for sector in range(4) for offset in (-.022, .022)]))
    xyz = [center + axis * radius]
    for row in range(1, 32):
        latitude = np.pi * row / 32
        for angle in angles:
            inset = .00055 if abs(np.sin(2 * angle)) < .015 else 0
            direction = (axis * np.cos(latitude)
                         + (across * np.cos(angle) + depth * np.sin(angle)) * np.sin(latitude))
            xyz.append(center + direction * (radius - inset))
    south = len(xyz)
    xyz.append(center - axis * radius)
    columns = len(angles)
    faces = []
    for column in range(columns):
        a, b = 1 + column, 1 + (column + 1) % columns
        faces.extend(((0, a, b), (south, 1 + 30 * columns + (column + 1) % columns,
                                 1 + 30 * columns + column)))
    for row in range(30):
        for column in range(columns):
            a = 1 + row * columns + column
            b = 1 + row * columns + (column + 1) % columns
            faces.extend(((a, a + columns, b + columns), (a, b + columns, b)))
    part = _rigid_part(character, name, xyz, faces, bone)
    centers = part.xyz[part.faces].mean(axis=1) - center
    azimuth = np.arctan2(centers @ depth, centers @ across)
    part.bearing_finishes = np.where(
        np.abs(centers @ axis) / radius > .94, 2,
        np.where(np.abs(np.sin(2 * azimuth)) < .025, 1, 0))


def _retaining_race(character, name, center, axis, radius, bone):
    across, depth = _axial_basis(axis)
    profile = [(-.0024, radius - .002), (-.0024, radius - .0007),
               (-.0017, radius), (.0017, radius), (.0024, radius - .0007),
               (.0024, radius - .002), (.0014, radius - .003), (-.0014, radius - .003)]
    angle = np.arange(48) * 2 * np.pi / 48
    radial = np.cos(angle)[:, None] * across + np.sin(angle)[:, None] * depth
    xyz = np.concatenate([center + axis * offset + radial * r for offset, r in profile])
    faces = []
    for row in range(len(profile)):
        for column in range(48):
            a = row * 48 + column
            b = row * 48 + (column + 1) % 48
            c = ((row + 1) % len(profile)) * 48 + (column + 1) % 48
            d = ((row + 1) % len(profile)) * 48 + column
            faces.extend(((a, b, c), (a, c, d)))
    _rigid_part(character, name, xyz, faces, bone)


def _wrist_bearing(character, tag):
    hand, forearm = "Hand." + tag, "Forearm." + tag
    pivot = character.nodes[hand]
    axis = _unit(pivot - character.nodes[forearm])
    distal, _ = _palm_frame(character, tag)
    _spherical_core(character, "GenosWristCore." + tag, pivot, .027, axis, forearm)
    _retaining_race(character, "GenosWristCuffRace." + tag,
                    pivot - axis * .024, axis, .0183, forearm)
    _retaining_race(character, "GenosWristPalmRace." + tag,
                    pivot + distal * .024, distal, .0183, hand)


def _shoulder_sleeve(character, tag):
    upper = "UpperArm." + tag
    pivot = character.nodes[upper]
    side = np.sign(pivot[0])
    # The sleeve is anchored inside the chest and wraps the arm-side bearing.
    # The two furthest rings follow the socket inside the rigid shoulder cup.
    rows = np.array([-43., -34, -25, -18, -12, -7, -2, 3, 8])
    vertical = np.array([17, 22, 23, 23, 20, 19, 18, 17, 14])
    depth = np.array([19, 24, 25, 25, 24, 22, 21, 19, 16])
    angle = np.linspace(-np.pi / 2, 3 * np.pi / 2, 25)
    x = np.broadcast_to(side * rows[:, None], (len(rows), len(angle)))
    y = side * vertical[:, None] * np.sin(angle)
    z = depth[:, None] * np.cos(angle)
    rings = pivot + np.stack((x, y, z), axis=-1) * character.scale
    gray = np.array([48, 50, 54, 60, 53, 57, 51, 54, 48])
    rgb = np.uint8(gray[:, None, None] + np.array([0, 2, 5])[None, None, :])
    rubber = Image.fromarray(np.repeat(rgb, 8, axis=1))
    character.parts.append(_loft(character, "ShoulderSleeve." + tag, rings,
                                 np.linspace(0, 1, len(rows)), rubber,
                                 ["Chest", (-15, 20, upper)], rows))


def _palm_root(character, part, tag, wrist):
    rings, rows, _ = _rings(character, part)
    bone = "Hand." + tag
    distal, _ = _palm_frame(character, tag)
    # Both lofts were traced using increasing sheet x and +z at azimuth
    # zero. Retain that rim order while curving into the wrist plane.
    across, depth = _axial_basis(distal)
    target = character.nodes[bone] + distal * .020
    shift = target - rings[0, :-1].mean(axis=0)
    angle = np.linspace(-np.pi / 2, 3 * np.pi / 2, rings.shape[1])
    rounded = .0155 * (np.sin(angle)[:, None] * across + np.cos(angle)[:, None] * depth)
    amount = 1 - ease((rows - 477) / 13)
    centers = rings[:, :-1].mean(axis=1)
    delta = rings - centers[:, None]
    rings[:] = (centers[:, None] + shift * amount[:, None, None]
                + delta * (1 - amount[:, None, None]) + rounded * amount[:, None, None])
    _wrist_relief(rings, character.nodes[bone], distal, 39.)
    rings[:, -1] = rings[:, 0]
    part.xyz[-2] = target
    part.joints, part.weights = character.weights(np.zeros(len(part.xyz)), [bone])
    part.hit_region = "body"


def _palm_frame(character, tag):
    wrist = character.nodes["Hand." + tag]
    knuckles = [character.nodes[digit + ".1." + tag]
                for digit in ("Index", "Middle", "Ring", "Little")]
    distal = _unit(np.mean(knuckles, axis=0) - wrist)
    normal = _unit(np.cross(knuckles[0] - knuckles[3], distal))
    if normal[0] * (1 if tag == "R" else -1) < 0:
        normal = -normal
    return distal, normal


def _seat_neck(character, part):
    rings, _, v = _rings(character, part)
    # Use the original loft coordinate because the front lip already has a dip.
    start, end = (character.spec["neck"][i][0] for i in (0, -1))
    source = start + (end - start) * v
    rows = np.union1d(source, (132, 144, 156, 168, 179, 183))
    joined = _sample_rings(rings, source, rows)
    # The skirt of the neck is concealed below the opening of the torso.
    # Its upper edge continues to follow Head while Neck leads into Chest.
    joined[:, :, (0, 2)] *= (1 - .15 * ease((rows - 159) / 17))[:, None, None]
    return _loft(character, part.name, joined, (rows - start) / (end - start), part.texture,
                 ["Head", (144, 16, "Neck"), (173, 12, "Chest")], rows)


def refine(character):
    from fit_genos import arm_pigment, seat_projector

    parts = {part.name: part for part in character.parts}
    neck = parts["Neck"]
    character.parts[character.parts.index(neck)] = _seat_neck(character, neck)
    wrist = character.spec["skeleton"][10]
    for tag in ("R", "L"):
        _arm_shells(character, parts["Arm." + tag], wrist, tag)
        _palm_root(character, parts["Palm." + tag], tag, wrist)
        seat_projector(character, parts["PalmCannon." + tag], tag)
        _wrist_bearing(character, tag)
        _shoulder_sleeve(character, tag)
    arm_pigment(character)
