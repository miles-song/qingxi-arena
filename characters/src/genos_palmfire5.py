"""Blender-authored 60 Hz Genos PalmFire samples and firing socket metadata."""
from copy import deepcopy
import json
from pathlib import Path

import numpy as np


_DATA = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
FIRE_EVENTS = tuple(_DATA["events"])
UPPER_BODY_BONES = tuple(_DATA["upperBodyBones"])
KEYFRAMES = tuple(_DATA["keyframes"])
SOURCE_MODEL_SHA256 = _DATA["sourceModelSHA256"]
AUTHORING_MODEL_SHA256 = _DATA["authoringModelSHA256"]


def sample_palmfire(character):
    """Return frames, rest-relative local xyzw rotations and Root XYZ metres."""
    assert character.spec["sheet"].startswith("02-"), character.spec["sheet"]
    missing = set(_DATA["rotations"]) - set(character.nodes)
    assert not missing, missing
    frames = np.asarray(_DATA["frames"], dtype=np.int32)
    rotations = {
        name: np.asarray(values, dtype=np.float32)
        for name, values in _DATA["rotations"].items()
    }
    root = np.asarray(_DATA["root"], dtype=np.float32)
    return frames, rotations, root


def firing_sockets():
    """Return measured model-space muzzle origins and axes at each fire marker."""
    return deepcopy(_DATA["firingSockets"])
