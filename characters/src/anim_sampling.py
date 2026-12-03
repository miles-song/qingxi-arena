"""Bake authored local angles and floor contact to 60 Hz glTF animation tracks."""
import numpy as np


def interpolate(keys, values, frames, loop):
    """Shape-preserving Hermite interpolation with a periodic tangent at loop seams."""
    dt = np.diff(keys)
    secants = np.diff(values, axis=0) / dt[:, None]
    tangents = np.zeros_like(values)

    def tangent(left, right, left_dt, right_dt):
        same = left * right > 0
        a, b = 2 * right_dt + left_dt, right_dt + 2 * left_dt
        denominator = a * right + b * left
        return np.divide((a + b) * left * right, denominator,
                         out=np.zeros_like(left), where=same)

    tangents[1:-1] = tangent(secants[:-1], secants[1:], dt[:-1, None], dt[1:, None])
    if loop:
        tangents[0] = tangents[-1] = tangent(secants[-1], secants[0], dt[-1], dt[0])

    i = np.clip(np.searchsorted(keys, frames, side="right") - 1, 0, len(dt) - 1)
    u = ((frames - keys[i]) / dt[i])[:, None]
    blend = u * u * (3 - 2 * u)
    return ((1 - blend) * values[i] + blend * values[i + 1] +
            dt[i, None] * u * (1 - u) * ((1 - u) * tangents[i] - u * tangents[i + 1]))


def quaternions(degrees):
    half = np.deg2rad(degrees) * .5
    sx, sy, sz = np.sin(half).T
    cx, cy, cz = np.cos(half).T
    return np.stack((sx*cy*cz - cx*sy*sz, cx*sy*cz + sx*cy*sz,
                     cx*cy*sz - sx*sy*cz, cx*cy*cz + sx*sy*sz), axis=1)


def matrices(quats):
    x, y, z, w = quats.T
    return np.stack((1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w),
                     2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w),
                     2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)), axis=1).reshape(-1, 3, 3)


def skinned_floor(char, rotations):
    """Exact minimum Y of the same weighted vertices and bind transforms as the GLB."""
    frames = len(next(iter(rotations.values())))
    positions = {}
    orientations = {}
    joints = list(char.nodes)
    skin_y = []
    for name in joints:
        parent = char.parents[name]
        bind = char.nodes[name]
        local = matrices(rotations[name]) if name in rotations else np.broadcast_to(np.eye(3), (frames, 3, 3))
        if parent is None:
            positions[name] = np.broadcast_to(bind, (frames, 3))
            orientations[name] = local
        else:
            positions[name] = positions[parent] + orientations[parent] @ (bind - char.nodes[parent])
            orientations[name] = orientations[parent] @ local
        row = orientations[name][:, 1, :]
        skin_y.append(np.column_stack((row, positions[name][:, 1] - row @ bind)))

    # Keep scratch space proportional to one mesh part. Each vertex may have
    # several influences, which must all be accumulated before taking the min.
    skin_y = np.asarray(skin_y)
    lowest = np.full(frames, np.inf)
    for part in char.parts:
        xyz1 = np.column_stack((part.xyz, np.ones(len(part.xyz))))
        heights = np.zeros((len(part.xyz), frames))
        for column in range(part.weights.shape[1]):
            weights = part.weights[:, column]
            indices = part.joints[:, column]
            for bone in np.unique(indices[weights > 0]):
                active = (weights > 0) & (indices == bone)
                weighted = xyz1[active] * weights[active, None]
                heights[active] += np.einsum("vi,fi->vf", weighted, skin_y[bone])
        lowest = np.minimum(lowest, heights.min(axis=0))
    return lowest


def sample_clip(clip, char):
    """Return frame numbers, local xyzw rotation tracks, and rest-relative Root XYZ."""
    from run_cycle import DIRECTIONS, sample_gait
    if clip.id in DIRECTIONS:
        return sample_gait(char, clip.id)
    if clip.id in ("JetLeft","JetRight","JetBack"):
        from genos_jet_motion import sample as sample_jet
        return sample_jet(clip,char)
    if clip.id in ("PalmFire", "HeatShot", "Incinerate"):
        from genos_palm_attacks import sample_attack
        return sample_attack(clip.id, char)
    sampling_poses = [(key[0],key[2]) for key in clip.keys]
    if clip.id == "PunchFlurry":
        from saitama_primary_pose import punch_breakdowns
        sampling_poses.extend(punch_breakdowns(clip))
    elif clip.id == "SeriousPunch":
        from saitama_heavy_punch import heavy_breakdowns
        sampling_poses.extend(heavy_breakdowns(clip))
    sampling_poses.sort(key=lambda item: item[0])
    keys = np.array([frame for frame,_ in sampling_poses])
    frames = np.arange(keys[0], keys[-1] + 1)
    poses = [pose for _,pose in sampling_poses]
    rotations = {}
    for name in char.nodes:
        angles = np.array([p.get(name, (0, 0, 0)) for p in poses], dtype=float)
        if angles.any():
            sampled = interpolate(keys, angles, frames, clip.loop)
            rotations[name] = quaternions(sampled).astype(np.float32)

    if clip.id == "Charge" and "Cape" in char.nodes:
        from cape_motion import charging_cape
        rotations.update(charging_cape(frames))

    root = np.zeros((len(frames), 3))
    lift = np.array([p["offset"][1] for p in poses])[:, None]
    if clip.id == "Jump":
        # The match authority owns flight height. Only anticipation and landing
        # compress the pelvis, while tucked legs move above the airborne root.
        from run_cycle import RUNS, leg_rotations, sole_points
        hero = {"01":"saitama","02":"genos","03":"cowboy","04":"sijidou"}[char.spec["sheet"][:2]]
        rotations["Hips"] = np.tile(np.array([0, 0, 0, 1], dtype=np.float32), (len(frames), 1))
        root[:, 1] = interpolate(keys, lift, frames, False)[:, 0]
        root[(frames >= 12) & (frames <= 31), 1] = 0
        leg_keys = np.array([0, 7, 12, 24, 31, 37, 40, 44])
        # The lead knee goes over the cover first, with the other foot
        # pushing off and trailing. Both soles then settle before recovery.
        # Values are sole heights/reaches in metres and pitch in degrees.
        sole_keys = {
            "R": [(0,0,0), (0,-.04,-3), (.08,.12,9), (.38,.30,-11),
                  (.15,.16,-9), (0,.042,-6), (0,.042,0), (0,0,0)],
            "L": [(0,0,0), (0,.015,-2), (0,-.10,30), (.32,-.25,22),
                  (.095,-.13,6), (0,-.047,-1), (0,-.047,0), (0,0,0)],
        }
        for tag, sign in (("R", -1), ("L", 1)):
            ankle = char.nodes["Foot."+tag]
            sole = sole_points(char, tag)
            height, reach, pitch = interpolate(leg_keys, np.array(sole_keys[tag]),
                                               frames, False).T
            height *= char.spec["height"]/1.76
            orientation = matrices(quaternions(np.column_stack((pitch, np.full(len(frames), sign*2),
                                                                 np.zeros(len(frames))))))
            rolled = np.einsum("fij,vj->fvi", orientation, sole)
            target = np.column_stack((
                sign*RUNS[hero].step_width/2-rolled[:, :, 0].mean(axis=1),
                -rolled[:, :, 1].min(axis=1)+height,
                reach+ankle[2],
            ))
            rotations.update(leg_rotations(char, tag, target, orientation, root))
    elif clip.id == "SeriousPunch":
        from saitama_heavy_punch import planted_legs
        root[:, 1] = interpolate(keys, lift, frames, False)[:, 0]
        for name in ("Shin.R", "Shin.L", "Foot.R", "Foot.L"):
            rotations.setdefault(name, np.tile([0., 0., 0., 1.], (len(frames), 1)))
        planted_legs(char, frames, rotations, root)
        root[:, 1] = -skinned_floor(char, rotations)
    elif clip.id == "PunchFlurry":
        from saitama_primary_pose import planted_primary
        root[:, 1] = interpolate(keys, lift, frames, False)[:, 0]
        for name in ("Thigh.R", "Thigh.L", "Shin.R", "Shin.L", "Foot.R", "Foot.L"):
            rotations.setdefault(name, np.tile([0., 0., 0., 1.], (len(frames), 1)))
        planted_primary(char, frames, rotations, root)
        root[:, 1] = -skinned_floor(char, rotations)
    elif clip.id.startswith("Jet") and np.any(lift):
        root[:, 1] = interpolate(keys, lift, frames, clip.loop)[:, 0]
    if clip.floor_lock and clip.id not in ("Jump", "SeriousPunch", "PunchFlurry"):
        root[:, 1] -= skinned_floor(char, rotations)
    return frames, rotations, root.astype(np.float32)
