"""Saitama's planted, right-handed SeriousPunch poses."""

import numpy as np


def serious_punch():
    from motion import Clip, REST, ev, key, pose, with_pose

    # The hips turn first. The chest follows through the release as the
    # right elbow straightens and the free arm draws back for balance.
    set_stance = pose(
        body=(0,-.108,0), hips=(5,-20,5), spine=(5,-8,3), chest=(2,-9,-3), head=(-10,32,-3),
        ra=(-15,30,-23), la=(-47,15,0), re=-109, le=-99,
    )
    loaded = pose(
        body=(0,-.141,0), hips=(6,-32,7), spine=(7,-12,1), chest=(4,-10,-4), head=(-12,47,-3),
        ra=(15.211838,45.855863,-13.219522), la=(-64,18,-5), re=-121, le=-90,
    )
    impact = pose(
        body=(0,-.134,0), hips=(5,29,-5), spine=(13,10,-3), chest=(4,4,2), head=(-17,-35,6),
        ra=(-125.768630,-22.903036,19.829658), la=(-15,-34,28), le=-114,
    )
    follow = pose(
        body=(0,-.112,0), hips=(4,33,-6), spine=(13,7,-2), chest=(3,4,0), head=(-15,-38,5),
        ra=(-111.820060,-20.190489,20.558262), la=(-10,-34,29), le=-105,
    )
    stand = REST["saitama"]
    return Clip("SeriousPunch", "认真一拳", "Q", [
        key(0, "侧身", stand),
        key(14, "拧髋", with_pose(set_stance, Cape=(12,8,-5), CapeTip=(5,-6,2))),
        key(32, "蓄力顶点", with_pose(loaded, Cape=(18,14,-3), CapeTip=(8,-7,2),
                                    **{"Clavicle.R": (0,-6,2)})),
        key(39, "命中", with_pose(impact, Cape=(27,-16,4), CapeTip=(8,6,-3),
                                  **{"Forearm.R": (0,-.8,-18), "Clavicle.R": (0,7,-3)}),
            ev("heavy_hit", "grip.R")),
        key(51, "随挥", with_pose(follow, Cape=(32,-11,3), CapeTip=(12,5,-3),
                                  **{"Forearm.R": (-12,-.8,-18), "Clavicle.R": (0,5,-2)})),
        key(75, "收拳", stand),
    ])


def heavy_breakdowns(clip):
    """Recover the elbow toward the ribs before lowering the hand."""
    from motion import with_pose

    follow = clip.keys[4][2]
    return [
        (57,with_pose(follow, **{
            "Hips": (3,22,-3), "Spine": (10,4,-1), "Chest": (2,3,0), "Head": (-12,-25,3),
            "UpperArm.R": (-72,-17,8), "Forearm.R": (-67,3,-16), "Clavicle.R": (0,2,-1),
            "UpperArm.L": (-15,-22,22), "Forearm.L": (-95,-2,0),
        })),
        (64,with_pose(follow, **{
            "Hips": (1,8,-1), "Spine": (5,2,0), "Chest": (1,1,0), "Head": (-7,-10,1),
            "UpperArm.R": (-27,-7,-3), "Forearm.R": (-66,4,-12), "Clavicle.R": (0,0,0),
            "UpperArm.L": (-10,-9,13), "Forearm.L": (-51,-1,0),
        })),
        (70,with_pose(clip.keys[-1][2], **{
            "Spine": (2,0,0), "UpperArm.R": (-3,-2,-10), "Forearm.R": (-19,1,-3),
            "UpperArm.L": (-2,0,10), "Forearm.L": (-17,0,0),
        })),
    ]


def planted_legs(char, frames, rotations, root, *, stances=None, pushes=None, boundary_blend=True):
    from anim_sampling import matrices, quaternions, skinned_floor
    from geometry import ease
    from run_cycle import leg_rotations, leg_segments, matrix_quaternions, sole_points

    pelvis = matrices(rotations["Hips"])
    initial = {name: track[:1] for name, track in rotations.items()}
    root[:, 1] -= skinned_floor(char, initial)[0]
    targets = {}
    if stances is None:
        stances = [
            ("R", -.245, -.272, -38, (0, 6), (66, 75)),
            ("L",  .255,  .334,  11, (6,14), (56, 66)),
        ]
    if pushes is None:
        pushes = {"R": (32,39,46,56,28,24)}
    for side, width, reach, yaw, step_in, step_out in stances:
        names = [f"{bone}.{side}" for bone in ("Thigh", "Shin", "Foot")]
        hip, knee, foot = (char.nodes[name] for name in names)
        thigh, shin, ankle = (matrices(rotations[name][[0]])[0] for name in names)
        rest_ankle = hip + thigh @ (knee-hip) + (thigh @ shin) @ (foot-knee)
        rest_ankle[1] += root[0, 1]
        rest_shoe = matrix_quaternions((thigh @ shin @ ankle)[None, ...])[0]
        sole = sole_points(char, side)

        start, end = step_in
        forward = ease((frames-start)/(end-start))
        start, end = step_out
        back = ease((frames-start)/(end-start))
        stance = forward*(1-back)
        lifted = .041 * (np.sin(np.pi*forward) + np.sin(np.pi*back))
        push = pushes.get(side)
        pitch = np.zeros_like(frames, dtype=float)
        twist = np.zeros_like(frames, dtype=float)
        if push:
            start, peak, release, end = push[:4]
            pressure = ease((frames-start)/(peak-start))*(1-ease((frames-release)/(end-release)))
            pitch = (push[4] if len(push)>4 else 14)*pressure
            twist = (push[5] if len(push)>5 else 0)*pressure
        initial_swivel = matrices(quaternions([[0, yaw, 0]]))[0]
        swivel = matrices(quaternions(np.column_stack((np.zeros(len(frames)),yaw+twist,np.zeros(len(frames))))))
        toe_roll = matrices(quaternions(np.column_stack((pitch, np.zeros((len(frames),2))))))
        posed_shoe = matrix_quaternions(swivel @ toe_roll)
        blend = (1-stance[:,None])*rest_shoe + stance[:,None]*posed_shoe
        blend /= np.linalg.norm(blend, axis=1, keepdims=True)
        orientation = matrices(blend)

        # During the strike the rear heel lifts around the same outsole point.
        target = (1-stance[:,None])*rest_ankle + stance[:,None]*np.array([width,0,reach])
        if push:
            lowest_at_push = ((swivel @ toe_roll) @ sole.T)[np.argmax(pitch),1].argmin()
            target[:, [0,2]] += (initial_swivel @ sole[lowest_at_push] -
                                 orientation @ sole[lowest_at_push])[:, [0,2]] * stance[:,None]
        target[:,1] = -np.min(orientation[:,1,:] @ sole.T, axis=1) + lifted
        targets[side] = target, orientation

        # Keep enough knee bend to reach the planted foot during setup and recovery.
        hip, upper, lower = leg_segments(char, side, pelvis)
        reach = np.linalg.norm(upper) + np.linalg.norm(lower) - .001
        horizontal = (target-hip)[:,[0,2]]
        height_limit = target[:,1] - hip[:,1] + np.sqrt(reach**2-np.sum(horizontal**2,axis=1))
        root[:,1] = np.minimum(root[:,1],height_limit)

    for side, (target,orientation) in targets.items():
        solved = leg_rotations(char, side, target, orientation, root, pelvis)

        # At the clip boundaries retain the original breathing-stance joint angles.
        enter = ease(frames/4) if boundary_blend else np.ones(len(frames))
        leave = ease((frames[-1]-frames)/4) if boundary_blend else np.ones(len(frames))
        weight = (enter*leave)[:,None]
        for name, rig in solved.items():
            rest = rotations[name]
            aligned = np.where(np.sum(rig*rest,axis=1,keepdims=True)<0, -rig, rig)
            blended = rest + weight*(aligned-rest)
            rotations[name] = (blended/np.linalg.norm(blended,axis=1,keepdims=True)).astype(np.float32)
