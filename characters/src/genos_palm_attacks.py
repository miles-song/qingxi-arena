"""Frozen Blender-author Genos palm attacks, sampled in rest-relative glTF space."""
import json
from pathlib import Path

import numpy as np


DATA = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
CLIP_IDS = tuple(DATA["clips"])


def sample_attack(clip_id, character):
    if not character.spec["sheet"].startswith("02-"):
        raise ValueError("Genos palm action requires the Genos skeleton")
    clip = DATA["clips"][clip_id]
    return (
        np.asarray(clip["frames"], dtype=np.float32),
        {name: np.asarray(values, dtype=np.float32) for name, values in clip["rotations"].items()},
        np.asarray(clip["root"], dtype=np.float32),
    )


def metadata(clip_id):
    result = json.loads(json.dumps({key: value for key, value in DATA["clips"][clip_id].items()
                                    if key in ("events","keyframes","upperBodyBones","firingSockets")}))
    for marker in result["keyframes"]:
        marker["time"] = marker["frame"] / 60
    return result
