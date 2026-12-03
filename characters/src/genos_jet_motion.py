"""Directional jet poses baked on the Genos rig in Blender at 60 Hz."""
import json
from pathlib import Path

import numpy as np


DATA=json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf8"))


def clips():
    from motion import Clip,key
    result=[]
    for name,info in DATA.items():
        keys=[]
        for pose in info["keys"]:
            markers=[{k:v for k,v in marker.items() if k not in ("frame","time","label")}
                     for marker in info["markers"] if marker["frame"]==pose["frame"]]
            angles=dict(pose["euler"],offset=pose["offset"])
            keys.append(key(pose["frame"],pose["label"],angles,*markers))
        result.append(Clip(name,info["displayName"],"Shift",keys))
    return result


def sample(clip,character):
    if not character.spec["sheet"].startswith("02-"):
        raise ValueError("Genos jet action requires the Genos rig")
    info=DATA[clip.id]
    return (np.asarray(info["frames"],dtype=np.float32),
            {name:np.asarray(values,dtype=np.float32) for name,values in info["rotations"].items()},
            np.asarray(info["root"],dtype=np.float32))
