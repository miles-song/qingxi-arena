"""Sijidou local skill poses fitted against the original action plates and cast anchors."""


def skill_pose(*, root=(0, 0, 0), hips=(0, 0, 0), spine=(0, 0, 0), chest=(0, 0, 0),
               neck=(0, 0, 0), head=(0, 0, 0), right_arm, left_arm, right_leg, left_leg):
    """Author local Euler degrees in the shared humanoid's bind axes."""
    pose = {"offset": (0, 0, 0), "Root": root, "Hips": hips, "Spine": spine, "Chest": chest,
            "Neck": neck, "Head": head}
    for side, arm, leg in (("R", right_arm, right_leg), ("L", left_arm, left_leg)):
        for bone, angles in zip(("UpperArm", "Forearm", "Hand", "Thigh", "Shin", "Foot"), arm + leg):
            pose[f"{bone}.{side}"] = angles
    return pose


# Hand raised near the shoulder. The free hand counters the winding torso.
SEED_READY = skill_pose(
    hips=(2, -5, -1), spine=(7, 0, 0), chest=(0, -13, -3), head=(-6, 12, 0),
    right_arm=((-35.99, -1.96, 9.54), (-134.28, 29.6, -19.89), (-51.36, -54.25, 3.79)),
    right_leg=((-34.68, -0.7, -7.04), (36.32, 3.28, 6.28), (-3.99, -8.37, 5.12)),
    left_arm=((3, -7, 17), (-36, 0, 0), (1, 11, -9)),
    left_leg=((-13.32, 8.66, 13.86), (35.55, -5.37, -7.58), (-23.4, 11.7, -12.41)),
)

# Right grip matches the existing projectile origin at F17.
SEED_RELEASE = skill_pose(
    hips=(1, 4, 0), spine=(10, 2, 1), chest=(2, 7, 1), head=(-11, -11, -1),
    right_arm=((-55.22, -2.25, -11.18), (-84.02, -4.05, 29.68), (-29.46, -47.33, 1.66)),
    right_leg=((-32.14, -8.93, -7.26), (29.94, 3.35, 4.32), (1.89, -6.46, 5.22)),
    left_arm=((26, -12, 36), (-24, 8, 2), (5, 11, -9)),
    left_leg=((-11.79, -0.86, 13.6), (30.24, -5.55, -6.55), (-20.89, 12, -13.18)),
)

# Gather the bell near the face, then ring it forward on the same planted stance.
BELL_READY = skill_pose(
    hips=(1, -6, -1), spine=(-3, 3, 1), chest=(2, -5, -2), head=(1, 9, 0),
    right_arm=((-36, -7.7, -1.54), (-126.75, 30.42, -12.12), (-15.72, -29.58, -9.37)),
    right_leg=((-28.61, 1.12, -7.63), (32.34, 3.71, 5.29), (-5.36, -6.46, 6.24)),
    left_arm=((11.47, 1.52, 23.24), (-112.41, -30.32, 20.02), (-29.76, -15.05, 2.16)),
    left_leg=((-11.42, 8.41, 10.87), (32.17, -4.52, -4.57), (-20.86, 8.08, -9.85)),
)

BELL_RING = skill_pose(
    hips=(1, -6, -1), spine=(5, 5, 0), chest=(0, 10, -2), head=(-4, -9, -1),
    right_arm=((-69.25, -13.66, 2.34), (-81.33, 21.2, -0.76), (0.3, -24.6, -22.01)),
    right_leg=((-28.61, 1.12, -7.63), (32.34, 3.71, 5.29), (-5.36, -6.46, 6.24)),
    left_arm=((25, -13, 23), (-39, 4, 0), (6, 8, 0)),
    left_leg=((-11.42, 8.41, 10.87), (32.17, -4.52, -4.57), (-20.86, 8.08, -9.85)),
)

# Both upward-facing palms cradle the bean before the forward offer.
REMEDY_READY = skill_pose(
    spine=(5, 0, 0), chest=(1, 2, 2), head=(7, 2, 1),
    right_arm=((-26.12, 42.99, -22.4), (-84.69, 21.72, -0.68), (-66.47, -48.81, 21.23)),
    right_leg=((-18.79, -0.39, -1.07), (24.78, 1.74, -1.86), (-6.08, -6.26, 4.08)),
    left_arm=((-24.8, -36.55, 21.03), (-79.73, -20.99, -1.45), (-73.3, 46.24, -30.09)),
    left_leg=((-12.18, 1.01, 4.15), (23.61, -2.74, 0.54), (-11.62, 7.33, -6.87)),
)

# Left grip matches the existing projectile origin at F24.
REMEDY_RELEASE = skill_pose(
    spine=(15, 0, 0), chest=(3, 4, 2), head=(-12, -4, 1),
    right_arm=((-90.29, 52.45, -46.62), (-34.52, -0.91, 2.87), (-70.07, -49.33, 3.63)),
    right_leg=((-10.39, -0.14, -0.69), (26.46, 1.39, -1.55), (-16.19, -5.99, 4.29)),
    left_arm=((-56.76, -16.41, 23.47), (-39.27, -1.27, -4.21), (-88.55, 24.54, -48.63)),
    left_leg=((-21.53, 2.07, 4.85), (25.63, -3.28, 0.03), (-4.23, 7.51, -6.65)),
)

# Start with the seedling cupped between the hands and the eyes on the ground.
GARDEN_READY = skill_pose(
    hips=(5, 0, 0), spine=(13, 0, 0), chest=(3, 0, 2), head=(5, 0, 1),
    right_arm=((-17.83, 35.72, -33.91), (-127.14, 30.07, -14.26), (-28.97, -48.47, -21.16)),
    right_leg=((-41.18, -5.28, -5.69), (43.75, 0.91, 7.13), (-7.36, -7.02, 1.84)),
    left_arm=((-18.24, -35.65, 29.68), (-122.15, -31.13, 11.48), (-34.86, 47.07, 16.86)),
    left_leg=((-26.11, 2.63, 5.01), (46.36, -2.08, -4.11), (-25.22, 3.83, -4.17)),
)

# Plant the right shoe and swing the left foot back to kneel.
GARDEN_LOWER = skill_pose(
    root=(3, 0, 0), hips=(9, 0, 0), spine=(32, 0, 1), chest=(8, 0, 2),
    neck=(-12, 0, 0), head=(-22, 0, 1),
    right_arm=((-49.7, 28.46, -36.86), (-81.48, 19.57, 1.7), (-31.79, -20.91, -12.08)),
    right_leg=((-97.17, -19.54, 2.92), (83.07, 4.09, 19.62), (1.67, -4.3, 3.45)),
    left_arm=((-53.12, -29.24, 30.47), (-70.84, -16.23, -4.37), (-37.42, 18.4, 1.21)),
    left_leg=((-0.99, 0.9, 19.79), (80.43, 4.78, -20.23), (-58.17, -0.58, -0.7)),
)

# Right fingers flank the stem 0.49 m forward. The left knee and rear toes support the reach.
GARDEN_PLANT = skill_pose(
    root=(6, 0, 0), hips=(8, 0, 0), spine=(55, 0, 1), chest=(4, 0, 2),
    neck=(-17, 0, 0), head=(-29, -4, 1),
    right_arm=((-67.81, 26.95, -8), (-52.74, 40.63, -14.05), (10.9, 19.29, 1.55)),
    right_leg=((-162.54, -6.74, 22.35), (130.68, 1.28, 23.98), (16.7, -3.92, -0.18)),
    left_arm=((-67.8, -17.36, 6.37), (-52.37, -41.04, 13.02), (-3.69, -27.99, 2.69)),
    left_leg=((43.63, -12.02, 12.97), (36.98, 1.78, -20.1), (-24.92, -0.6, 0.35)),
)

# Withdraw both wrists outward before turning the palms up.
GARDEN_WITHDRAW = {
    **GARDEN_PLANT, "Spine": (53.6, 0, .8), "Chest": (3, 0, 1.5), "Head": (-29, 0, 1),
    "UpperArm.R": (-54.38, 22.87, -40.32), "Forearm.R": (-85.77, 29.6, -15.05),
    "Hand.R": (.89, 11.79, -27.73),
    "UpperArm.L": (-51.65, -11.85, 27.59), "Forearm.L": (-83.18, -30.81, 13.94),
    "Hand.L": (-12.25, -11.18, 18.5),
}

GARDEN_UNCOVER = {
    **GARDEN_PLANT, "Spine": (47, 0, 0), "Chest": (-1, 0, 1), "Head": (-28, 1, 0),
    "UpperArm.R": (-51.41, 31.22, -82.26), "Forearm.R": (-97.46, 19.23, 15.02),
    "Hand.R": (-59.01, -13.34, -29.58),
    "UpperArm.L": (-44.38, -26.89, 83.35), "Forearm.L": (-96.31, -19.08, -18.19),
    "Hand.L": (-69.68, 14.93, 20.54),
}

# Stand through the forward leg, lifting both open palms toward the sprout.
GARDEN_RISE = skill_pose(
    root=(2, 0, 0), hips=(9, 0, 0), spine=(32, 0, 1), chest=(4, 0, 1),
    neck=(-13, 0, 0), head=(-20, 0, 1),
    right_arm=((-46.32, 18.42, -40.75), (-76.1, 18.86, 1.1), (-78.61, -20.9, 9.64)),
    right_leg=((-97, -18.12, 2.67), (82.39, 5.13, 18.08), (3.25, -4.39, 4.42)),
    left_arm=((-46.39, -14.63, 38.46), (-72.77, -18.43, -2.68), (-83.67, 19.52, -12.16)),
    left_leg=((-13.87, 4.83, 17), (89.63, 3.65, -17.32), (-36.96, .21, -3.87)),
)

# Open the arms apart and look up as the trellis blooms.
GARDEN_BLOOM = skill_pose(
    hips=(-1, 3, 1), spine=(4, 0, -1), chest=(-8, -5, 2), head=(-9, 6, -3),
    right_arm=((-28.16, -55.6, -43.98), (-78.97, 19.85, .56), (4.15, -47.36, -18.04)),
    right_leg=((-32.73, -6.79, -6.62), (25.01, 4.24, -0.29), (9.02, -7.6, 6.97)),
    left_arm=((-35.78, 60.69, 40.01), (-82.38, -21.91, -.9), (13.7, 45.61, 30.9)),
    left_leg=((-10.82, -1.33, 6.6), (35.23, -4.21, -3.08), (-24.21, 9.67, -10.26)),
)
