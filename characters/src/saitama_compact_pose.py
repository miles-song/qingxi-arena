"""Native rig defaults and baked airflow for the approved compact Saitama turnaround."""
from dataclasses import replace
import math

import numpy as np

from geometry import ease


UPPER = .94
LOWER = .87
DROP = -10 * 1.76 / 971
FOLD = .10
STANCE = -.025


def compact_local(node):
    name = node["name"]
    if name == "Cape":
        node["scale"] = [UPPER, 1, 1]
    if name == "CapeTip":
        node["scale"] = [LOWER / UPPER, 1, 1]
        node["translation"][1] += DROP
    axis, _, tag = name.partition(".")
    turns = {"CapeHem": FOLD, "Thigh": STANCE, "Foot": -STANCE}
    if axis in turns and tag in ("R","L"):
        half = turns[axis] * (1 if tag=="L" else -1) / 2
        node["rotation"] = [0,0,math.sin(half),math.cos(half)]


def idle_keys(clip):
    """Breath and head motion about the new relaxed stance."""
    if clip.id != "Idle":
        return clip
    keys = []
    for frame,label,pose,events in clip.keys:
        standing = {name:pose[name] for name in ("offset","Chest","Head")}
        for tag,sign in (("L",1),("R",-1)):
            standing["Thigh."+tag] = (0,0,math.degrees(sign*STANCE))
            standing["Foot."+tag] = (0,0,math.degrees(-sign*STANCE))
        keys.append((frame,label,standing,events))
    return replace(clip,keys=keys)


def cape_tracks(char,clip,frames,rotations):
    tracks = []
    # Non-idle authored leg and sole tracks are in the original bind axes.
    # Explicit neutral tracks prevent a narrowed standing leg from leaking
    # into a stationary foot during a kick, pivot or strafing movement.
    neutral = np.broadcast_to(np.array([0,0,0,1],np.float32),(len(frames),4))
    for tag in ("R","L"):
        for base in ("Thigh.","Foot."):
            rotations.setdefault(base+tag,neutral)
    if clip.id not in ("Run","Charge"):
        return tracks
    if clip.id == "Run":
        phase = 2*np.pi*frames/frames[-1]
        opening = .93+.07*np.sin(phase*2-.8)
    else:
        opening = ease((frames-19)/16)*(1-ease((frames-91)/23))
    upper = UPPER+(1.105-UPPER)*opening
    lower = LOWER+(1.13-LOWER)*opening
    one = np.ones(len(frames))
    for bone,width in (("Cape",upper),("CapeTip",lower/upper)):
        tracks.append((bone,"scale","VEC3",np.column_stack((width,one,one)).astype(np.float32)))
    offset = char.nodes["CapeTip"]-char.nodes["Cape"]
    positions = np.tile(offset,(len(frames),1))
    positions[:,1] += DROP+(11*char.scale-DROP)*opening
    tracks.append(("CapeTip","translation","VEC3",positions.astype(np.float32)))
    return tracks
