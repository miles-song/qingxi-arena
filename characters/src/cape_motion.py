"""Local Saitama cloth rotations. +X hinge travel blows the cape toward -Z."""
import numpy as np

from anim_sampling import quaternions
from geometry import ease


def _track(x, y, z):
    return quaternions(np.column_stack(np.broadcast_arrays(x, y, z))).astype(np.float32)


def running_cape(phase):
    # Shoulders are rigidly bound to Chest. The stride loads the yoke twice,
    # while the two free corners catch the shoulder twist on opposite feet.
    return {
        "Cape": _track(31+4*np.sin(2*phase-.45), 2*np.sin(phase-.4), 0),
        "CapeTip": _track(16+6*np.sin(2*phase-1.3), -2*np.sin(phase-.85), 0),
        **{"CapeHem."+tag: _track(6+7*np.sin(2*phase-2.3)+sign*7*np.sin(phase-1.0),
                                   sign*3*np.sin(phase-1.7), sign*(3*np.cos(phase-.85)+3))
           for tag, sign in (("R", -1), ("L", 1))},
    }


def charge_angles(frames, compact=True):
    from saitama_compact_pose import FOLD
    # The wind-up shifts the shoulders ahead of the feet from the first frames.
    # The cloth starts trailing during this lean, then settles after heel strike.
    phase = (frames - 30) * np.pi / 11

    def envelope(delay):
        release = 89 + delay
        return ease((frames - delay*.45) / (14+delay)) * (1-ease((frames-release)/(114-release)))

    upper, middle, lower = (envelope(i) for i in (0, 3, 6))
    # The earlier neutral-bind rig has no lateral corner fold at rest or load.
    lateral = (np.degrees(FOLD)*(1-lower)+lower*(3*np.cos(phase-1.3)-6.9)
               if compact else lower*3*np.cos(phase-1.3))
    return {
        "Cape": (upper*(30+4*np.sin(2*phase)), upper*np.sin(phase)*1.8, 0),
        "CapeTip": (middle*(17+5*np.sin(2*phase-1.0)), 0, 0),
        **{"CapeHem."+tag: (lower*(8+7*np.sin(2*phase-1.8)+sign*6*np.sin(phase-.8)),
                            lower*sign*3*np.sin(phase-.9),
                            sign*lateral)
           for tag, sign in (("R", -1), ("L", 1))},
    }


def charging_cape(frames):
    return {bone: _track(*angle) for bone, angle in charge_angles(frames).items()}
