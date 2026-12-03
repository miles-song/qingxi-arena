"""In-place locomotion with a planted rolling sole (+Z forward)."""
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Gait:
    period: int
    support: int
    speed: float
    compression: float
    recovery: float
    lean: float
    swing: float
    elbow: float
    toe_off: float
    step_width: float
    pelvis_drop: float


# Frames at 60 fps, meters, m/s, and degrees.
RUNS = {
    "saitama": Gait(38, 15, 2.65, .036, .300, 11.5, 38, 67, 30, .19, .027),
    "genos":   Gait(34, 13, 2.85, .032, .298, 13, 40, 71, 33, .19, .024),
    "cowboy":  Gait(44, 18, 2.05, .034, .252, 9.5, 34, 56, 33, .21, .029),
    "sijidou": Gait(32, 12, 2.27, .032, .240, 10.5, 38, 61, 36, .14, .017),
}

DIRECTIONS = {"Run": (0, 1), "Walk": (0, 1), "Backpedal": (0, -1),
              "StrafeL": (-1, 0), "StrafeR": (1, 0)}
SIDE_STRIDES = {"saitama": .75, "genos": .77, "cowboy": .69, "sijidou": .63}


# Directional clips keep the authored cycle lengths. Relative strides follow
# each hero's build, and the player supplies the travel distance in the game.
def gait_profile(hero, clip):
    run = RUNS[hero]
    if clip == "Run":
        return run
    if clip == "Walk":
        return Gait(60, 37, .63*np.sqrt(run.speed/2.65), .021, .085, 2.4,
                    run.swing*.39, 25, 23, run.step_width, .027)
    if clip == "Backpedal":
        return Gait(44, 23, .70*run.speed, .026, .125, -1.8,
                    run.swing*.67, 37, 12, run.step_width+.025, .050)
    stride = SIDE_STRIDES[hero]
    width = stride/2+.14  # The trailing foot closes to about a shoe's width.
    return Gait(30, 17, 2*stride, .028, .080, 2.5, 15, 40, 0, width, .064)


def contact_frame(s, tag, clip):
    first = "L" if clip == "StrafeR" else "R"
    return 0 if tag == first else s.period // 2


def metadata(hero, clip="Run"):
    s = gait_profile(hero, clip)
    return {"forwardAxis": "+Z", "speedMetersPerSecond": s.speed,
            "strideMeters": s.period / 60 * s.speed, "cycleFrames": s.period,
            "direction": list(DIRECTIONS[clip]), "supportFrames": s.support,
            "rightContact": contact_frame(s, "R", clip), "leftContact": contact_frame(s, "L", clip),
            "stepWidthMeters": s.step_width, "toeOutDegrees": 0,
            "kneePlane": "forward pole, hip-to-ankle aligned"}


def run_clip(hero):
    from motion import Clip, key
    s = RUNS[hero]
    keys = []
    for start, side in ((0, "右"), (s.period // 2, "左")):
        for offset, label in ((0, "跟着地"), (s.support // 3, "腿承重"),
                              (s.support * 2 // 3, "跟提起"), (s.support, "脚蹬离"),
                              ((s.support+s.period//2)//2, "侧腾空")):
            keys.append(key(start+offset, side+label, {}))
    keys.append(key(s.period, "右跟着地", {}))
    return Clip("Run", "奔跑", "move", keys, True, False)


def blend(x):
    x = np.clip(x, 0, 1)
    return x*x*(3-2*x)


def segment_frame(direction):
    """Orient a segment with its bend plane facing forward, including rest splay."""
    direction = np.atleast_2d(direction)
    down = direction / np.linalg.norm(direction, axis=1, keepdims=True)
    # Keep the lateral axis stable when a tucked thigh goes above horizontal.
    # A cross with world forward flips the knee frame at that transition.
    right = np.array([1., 0., 0.]) - down * down[:, :1]
    right /= np.linalg.norm(right, axis=1, keepdims=True)
    forward = np.cross(right, -down)
    return np.stack((right, -down, forward), axis=-1)


def matrix_quaternions(matrix):
    """Convert orthonormal matrices to continuous glTF xyzw samples."""
    diagonal = np.diagonal(matrix, axis1=1, axis2=2)
    trace = diagonal.sum(axis=1)
    values = np.column_stack((
        1+2*diagonal[:, 0]-trace,
        1+2*diagonal[:, 1]-trace,
        1+2*diagonal[:, 2]-trace,
        1+trace,
    ))
    values = .5*np.sqrt(np.maximum(values, 0))
    values[:, 0] *= np.where(matrix[:, 2, 1]-matrix[:, 1, 2] < 0, -1, 1)
    values[:, 1] *= np.where(matrix[:, 0, 2]-matrix[:, 2, 0] < 0, -1, 1)
    values[:, 2] *= np.where(matrix[:, 1, 0]-matrix[:, 0, 1] < 0, -1, 1)
    values /= np.linalg.norm(values, axis=1, keepdims=True)
    # All these anatomical rotations are below 180 degrees.
    return values.astype(np.float32)


def leg_segments(char, tag, pelvis):
    hip, knee, ankle = [char.nodes[name+"."+tag] for name in ("Thigh", "Shin", "Foot")]
    upper, lower = knee-hip, ankle-knee
    if pelvis is not None:
        center = char.nodes["Hips"]
        hip = center + pelvis @ (hip-center)
    return hip, upper, lower


def leg_rotations(char, tag, target, foot_orientation, root, pelvis=None):
    """Solve the rest-offset chain against the chosen ankle position and pitch."""
    hip, upper, lower = leg_segments(char, tag, pelvis)
    length_upper, length_lower = np.linalg.norm(upper), np.linalg.norm(lower)
    delta = target-hip-root
    distance = np.linalg.norm(delta, axis=1)
    if np.max(distance) > length_upper+length_lower:
        raise ValueError(f"{tag}: gait target beyond reach by {max(distance)-length_upper-length_lower:.5f} m")
    axis = delta/distance[:, None]
    along = (length_upper**2+distance**2-length_lower**2)/(2*distance)
    bend = np.sqrt(np.maximum(length_upper**2-along**2, 0))
    pole = np.array([0., 0., 1.])-axis*axis[:, 2, None]
    pole /= np.linalg.norm(pole, axis=1, keepdims=True)
    posed_upper = along[:, None]*axis+bend[:, None]*pole
    posed_lower = delta-posed_upper
    orientation_upper = segment_frame(posed_upper) @ segment_frame(upper).transpose(0, 2, 1)
    orientation_lower = segment_frame(posed_lower) @ segment_frame(lower).transpose(0, 2, 1)
    local_thigh = orientation_upper if pelvis is None else pelvis.transpose(0, 2, 1) @ orientation_upper
    return {
        "Thigh."+tag: matrix_quaternions(local_thigh),
        "Shin."+tag: matrix_quaternions(orientation_upper.transpose(0, 2, 1) @ orientation_lower),
        "Foot."+tag: matrix_quaternions(orientation_lower.transpose(0, 2, 1) @ foot_orientation),
    }


def sole_points(char, tag):
    """Rigid outsole vertices in the same bind axes used by the exported skin."""
    ankle = char.nodes["Foot."+tag]
    mesh = next(p for p in char.parts if p.name == "Leg."+tag)
    index = list(char.nodes).index("Foot."+tag)
    rigid = ((mesh.joints == index) & (mesh.weights > .9999)).any(axis=1)
    return mesh.xyz[rigid & (mesh.xyz[:, 1] < ankle[1]-.025)]-ankle


def foot_path(char, tag, s, frames, clip="Run"):
    """Roll the support polygon without sliding, then recover the foot on a C1 arc."""
    from anim_sampling import matrices, quaternions

    sole = sole_points(char, tag)
    # Measure the shoe itself. Toe bone offsets in the illustration rig include
    # lateral splay and do not describe the painted outsole's forward axis.
    heel_z, toe_z = np.quantile(sole[:, 2], [.15, .85])
    heel = sole[sole[:, 2] <= heel_z].mean(axis=0)
    toe = sole[sole[:, 2] >= toe_z].mean(axis=0)
    shoe_heading = np.rad2deg(np.arctan2(*(toe-heel)[[0, 2]]))
    straight = matrices(quaternions(np.array([[0, -shoe_heading, 0]])))[0]
    side = -1 if tag == "R" else 1
    contact = np.arange(s.support+1)
    u = contact / s.support
    dx, dz = DIRECTIONS[clip]
    velocity = s.speed*np.array([dx, dz])
    heels = 17 if dz < 0 else -10
    toe_off = -s.toe_off if dz < 0 else s.toe_off
    settle = 1-blend(u/.28)
    push = blend((u-.44)/.56)
    pitch = abs(dz)*(heels*settle + toe_off*push)
    roll = dx*(-4*settle + 6*push)

    def orientation(pitch, roll):
        return matrices(quaternions(np.column_stack((pitch, np.zeros_like(pitch), roll)))) @ straight

    rolled = np.einsum("fij,vj->fvi", orientation(pitch, roll), sole)
    pivot = rolled[:, :, 1].argmin(axis=1)
    ankle = np.zeros((len(contact), 3))
    ankle[:, 1] = -rolled[:, :, 1].min(axis=1)
    stance_center = -.068 if clip == "Run" else -.025
    ankle[0, [0, 2]] = velocity*s.support/120 + [side*s.step_width/2, stance_center]
    ankle[0, 0] -= rolled[0, :, 0].mean()
    if dx:
        ankle[0, 2] += dx*side*.032
    for i in range(1, len(ankle)):
        # Same material vertex before and after the roll, even when the next
        # lowest vertex changes. This permits a heel-to-ball pressure transfer.
        j = pivot[i-1]
        ankle[i, [0, 2]] = ankle[i-1, [0, 2]] - velocity/60 + (rolled[i-1, j]-rolled[i, j])[[0, 2]]

    phase = (frames-contact_frame(s, tag, clip)) % s.period
    swing = np.clip((phase-s.support)/(s.period-s.support), 0, 1)
    swing_time = (s.period-s.support)/60
    mix = blend(swing)
    airborne = (1-mix[:, None])*ankle[-1] + mix[:, None]*ankle[0]
    # At both ends the ankle moves backwards relative to the actor, matching
    # the stance velocity even when the incoming stride is lateral or reversed.
    tangent = swing_time*swing*(1-swing)*(1-2*swing)
    airborne[:, [0, 2]] -= tangent[:, None]*velocity
    airborne[:, 0] -= abs(dz)*side*.006*np.sin(np.pi*swing)**2
    airborne[:, 1] += s.recovery*np.sin(np.pi*swing)**1.2*(1.23-.46*swing)
    swing_pitch = (1-mix)*pitch[-1]+mix*pitch[0]
    swing_pitch += (19 if clip == "Run" else 8)*dz*np.sin(2*np.pi*swing)*np.sin(np.pi*swing)
    swing_roll = (1-mix)*roll[-1]+mix*roll[0]

    idx = np.minimum(phase, s.support)
    support = phase <= s.support
    target = np.where(support[:, None], ankle[idx], airborne)
    return target, orientation(np.where(support, pitch[idx], swing_pitch),
                               np.where(support, roll[idx], swing_roll))


def sample_gait(char, clip):
    from anim_sampling import matrices, quaternions, skinned_floor
    hero = {"01":"saitama","02":"genos","03":"cowboy","04":"sijidou"}[char.spec["sheet"][:2]]
    s = gait_profile(hero, clip)
    dx, dz = DIRECTIONS[clip]
    frames = np.arange(s.period+1)
    cycle = 2*np.pi*frames/s.period
    rotations = {}

    def rotate(name, x=0, y=0, z=0):
        if name in char.nodes:
            angles = np.column_stack(np.broadcast_arrays(x,y,z,frames)[:3])
            rotations[name] = quaternions(angles).astype(np.float32)

    pulse = np.sin(2*cycle-.4)
    twist = np.cos(cycle-.22)
    rock = np.sin(cycle+.35)
    shoulder = 6 if clip == "Run" else 3
    pelvis_pitch = .80*s.lean+.6*pulse
    pelvis_yaw = 3*dz*twist
    rotate("Hips", pelvis_pitch, pelvis_yaw, 1.2*rock)
    rotate("Spine", s.lean-pelvis_pitch+.6*pulse, -shoulder*.4*twist, -1.2*rock-3*dx)
    rotate("Chest", .7, -shoulder*.6*twist, .55*rock)
    rotate("Head", -s.lean-.7-.6*pulse, (shoulder*twist-pelvis_yaw)*.95, -.55*rock+3*dx)

    # Raise the pelvis towards a tall relaxed posture except where the actual
    # support geometry requires extra flexion. Blend into the reach constraint
    # so the hip does not pop when the supporting leg changes.
    root = np.zeros((len(frames), 3))
    root[:, 1] = -s.pelvis_drop-.5*s.compression*(1+np.cos(2*cycle-1.52))
    if clip == "Run":
        push_phase = 4*np.pi*(s.support-1)/s.period
        extension = np.maximum(np.cos(2*cycle-push_phase), 0)
        root[:, 1] += .034*extension**2
    pelvis = matrices(rotations["Hips"])
    feet = {tag: foot_path(char, tag, s, frames, clip) for tag in ("R", "L")}
    for tag, (target, _) in feet.items():
        hip, upper, lower = leg_segments(char, tag, pelvis)
        reach = np.linalg.norm(upper)+np.linalg.norm(lower)-.008
        lateral = target[:, [0, 2]]-hip[:, [0, 2]]
        ceiling = target[:, 1]-hip[:, 1]+np.sqrt(reach**2-(lateral**2).sum(axis=1))
        smoothing = np.maximum(.018-np.abs(root[:, 1]-ceiling), 0)/.018
        root[:, 1] = np.minimum(root[:, 1], ceiling)-.0045*smoothing**2

    if "Cape" in char.nodes:
        if clip == "Run":
            from cape_motion import running_cape
            rotations.update(running_cape(cycle))
        else:
            cape = (12 if clip == "Walk" else 8)+2*pulse
            rotate("Cape", cape, dx*3)
            rotate("CapeTip", cape*.46)
    for tag, sign in (("R", 1), ("L", -1)):
        target, orientation = feet[tag]
        rotations.update(leg_rotations(char, tag, target, orientation, root, pelvis))
        phase = cycle-2*np.pi*contact_frame(s, tag, clip)/s.period
        arm = (dz or 1)*np.cos(phase+.24)
        spread = 5+2*arm**2+6*abs(dx)
        rotate("UpperArm."+tag, (1 if clip == "Run" else -4)+s.swing*arm, -4*sign, -spread*sign)
        rotate("Forearm."+tag, -s.elbow+(22 if clip == "Run" else 8)*arm)
        rotate("Hand."+tag, -4+5*arm, -4*sign)
    if clip != "Run":
        # These cycles always have a support leg. Include the weighted cuff
        # and shoe vertices in the final correction, as in other floor locks.
        root[:, 1] = -skinned_floor(char, rotations)
    return frames, rotations, root.astype(np.float32)


def sample_run(char):
    return sample_gait(char, "Run")
