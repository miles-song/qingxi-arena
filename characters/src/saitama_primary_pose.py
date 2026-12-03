"""Saitama's guarded, alternating ordinary punches at the authored hit frames."""


def punch_flurry():
    from motion import Clip, ev, key, pose, with_pose

    ready = pose(
        body=(0,-.085,0), spine=(4,0,0), head=(-4,0,0),
        ra=(-30.395,-.063,-.111), la=(-30.395,.063,.111),
    )
    ready = with_pose(ready, **{
        "Forearm.R": (-117.999,31.155,-17.788),
        "Forearm.L": (-117.999,-31.155,17.788),
        "Cape": (21,0,0), "CapeTip": (9,0,0),
    })
    loaded = pose(
        body=(0,-.09,0), hips=(0,-6,0), spine=(4,-2,-.5), chest=(2,-5,-1), head=(-6,13,1.5),
        ra=(-29.367,15.605,-3.816), la=(-32.389,12.107,1.597),
    )
    loaded = with_pose(loaded, **{
        "Forearm.R": (-119.341,30.298,-15.349),
        "Forearm.L": (-117.999,-31.155,17.788),
        "Clavicle.R": (0,-4,1.5), "Clavicle.L": (0,1,-1),
        "Cape": (24,5,-2), "CapeTip": (10,-3,1),
    })
    strike = pose(
        body=(0,-.088,0), hips=(0,11,0), spine=(6,3,0), chest=(1,8,0), head=(-7,-22,0),
        ra=(-97.681,-9.208,2.599), la=(-46.113,-15.778,5.319),
    )
    strike = with_pose(strike, **{
        "Forearm.R": (-8.241,1.340,-14.882),
        "Forearm.L": (-117.822,-35.072,13.818),
        "Clavicle.R": (0,7,-3), "Clavicle.L": (0,-2,1),
        "Cape": (29,-6,2), "CapeTip": (13,4,-1),
    })
    left_loaded = pose(
        body=(0,-.092,0), hips=(0,5,0), spine=(5,1,.5), chest=(2,4,1), head=(-7,-10,-1),
        ra=(-33.387,-9.117,-1.734), la=(-31.061,-10.521,3.267),
    )
    left_loaded = with_pose(left_loaded, **{
        "Forearm.R": (-117.999,31.155,-17.788),
        "Forearm.L": (-119.341,-30.298,15.349),
        "Clavicle.R": (0,-1,1), "Clavicle.L": (1,2,-1),
        "Cape": (25,-3,1), "CapeTip": (11,2,-1),
    })
    left_strike = pose(
        body=(0,-.083,0), hips=(0,-6,0), spine=(5,-2,-1), chest=(1,-10,-1), head=(-6,18,1),
        ra=(-36.809,15.840,-2.756), la=(-94.635,4.285,.769),
    )
    left_strike = with_pose(left_strike, **{
        "Forearm.R": (-118.292,33.286,-17.031),
        "Forearm.L": (-11.990,-1.327,15.113),
        "Clavicle.R": (0,1,2), "Clavicle.L": (-1,-5,2),
        "Cape": (28,5,-1), "CapeTip": (12,-3,1),
    })
    return Clip("PunchFlurry", "连续普通拳", "LMB", [
        key(0, "起手", ready),
        key(9, "收拳", loaded),
        key(14, "右拳", strike, ev("hit", "grip.R")),
        key(23, "换肩", left_loaded),
        key(28, "左拳", left_strike, ev("hit", "grip.L")),
        key(44, "收式", ready),
    ])


def planted_primary(char, frames, rotations, root):
    from saitama_heavy_punch import planted_legs

    planted_legs(char, frames, rotations, root, stances=[
        ("R", -.46, -.07, -20, (-4,-1), (45,48)),
        ("L",  .46,  .07,  20, (-4,-1), (45,48)),
    ], pushes={"R": (9,14,17,23), "L": (23,28,31,38,8,-5)}, boundary_blend=False)


def punch_breakdowns(clip):
    """Retract the elbow before the next shoulder turns into its punch."""
    from motion import with_pose

    ready = clip.keys[0][2]
    left_loaded = clip.keys[3][2]
    right_return = with_pose(left_loaded, **{
        "Hips": (0,6,0), "Spine": (5,2,0), "Chest": (1,3,0),
        "UpperArm.R": (-35,-9,-1.7), "Forearm.R": (-117,31,-17),
        "UpperArm.L": (-32,-8,3.5), "Forearm.L": (-119,-30,15),
        "Clavicle.R": (0,0,1), "Clavicle.L": (0,1,-1),
    })
    left_return = with_pose(ready, **{
        "Hips": (0,-3,0), "Spine": (5,-1,-.5), "Chest": (1,-4,0),
        "UpperArm.R": (-30,3,-.1), "Forearm.R": (-118,31,-18),
        "UpperArm.L": (-35,5,2), "Forearm.L": (-116,-31,17),
        "Clavicle.R": (0,0,1), "Clavicle.L": (0,-1,1),
    })
    settled = with_pose(ready, **{
        "Spine": (4.4,0,0), "UpperArm.R": (-30.9,-.1,-.1),
        "UpperArm.L": (-30.7,.1,.1),
    })
    return [(19,right_return), (35,left_return), (40,settled)]


def attack_cape_tracks(char, clip, frames):
    """Open the pinned cloth during the stance and pressure follow-through."""
    import numpy as np
    from geometry import ease
    from saitama_compact_pose import DROP, LOWER, UPPER

    if clip.id == "PunchFlurry":
        pressure = np.maximum(ease((frames-9)/5)*(1-ease((frames-14)/9)),
                              ease((frames-23)/5)*(1-ease((frames-28)/16)))
        opening = .62+.26*pressure
    elif clip.id == "SeriousPunch":
        opening = ease((frames-3)/11)*(1-ease((frames-51)/24))
    else:
        return []
    upper = UPPER+(1.12-UPPER)*opening
    lower = LOWER+(1.27-LOWER)*opening
    one = np.ones(len(frames))
    offset = char.nodes["CapeTip"]-char.nodes["Cape"]
    positions = np.tile(offset,(len(frames),1))
    positions[:,1] += DROP+.028*opening
    return [
        ("Cape","scale","VEC3",np.column_stack((upper,one,one)).astype(np.float32)),
        ("CapeTip","scale","VEC3",np.column_stack((lower/upper,one,one)).astype(np.float32)),
        ("CapeTip","translation","VEC3",positions.astype(np.float32)),
    ]
