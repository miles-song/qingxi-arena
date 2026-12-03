"""Repair source-view occlusions on cloth without changing the mesh or its rig."""
import numpy as np
from PIL import Image, ImageFilter

from geometry import ease


def _grid(character, part):
    """Recover the existing loft's registered projection at texture resolution."""
    scale = character.scale
    spec = character.spec
    x = spec["front"] + part.xyz[:, 0] / scale
    y = spec["floor"] - part.xyz[:, 1] / scale
    z = spec["side"] - part.xyz[:, 2] / scale
    rows = []
    for height in np.unique(y.round(3)):
        ring = np.isclose(y, height, atol=.001, rtol=0)
        rows.append((height, x[ring].min(), x[ring].max(), z[ring].min(), z[ring].max()))
    rows = np.asarray(rows)
    yy, angle = np.meshgrid(
        np.linspace(rows[0, 0], rows[-1, 0], part.texture.height),
        np.linspace(-np.pi/2, 3*np.pi/2, part.texture.width), indexing="ij")
    left, right, near, far = (np.interp(yy, rows[:, 0], column) for column in rows.T[1:])
    xf = (left+right)/2 + (right-left)*.484*np.sin(angle)
    profile = (near+far)/2 - (far-near)*.482*np.cos(angle)
    return yy, angle, xf, profile, (left+right)/2, right-left


def _mix(first, second, weight):
    weight = np.asarray(weight)[..., None]
    return first*(1-weight) + second*weight


def _save(part, colors):
    part.texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))


def _saitama(character):
    # The bottom of the source neck includes yellow cloth and the cape collar.
    # Those objects have separate surfaces and must not paint the bare neck.
    neck = next(part for part in character.parts if part.name == "Neck")
    colors = np.asarray(neck.texture, dtype=float)
    height, width = colors.shape[:2]
    y, angle = np.meshgrid(np.linspace(99, 192, height),
                           np.linspace(-np.pi/2, 3*np.pi/2, width), indexing="ij")
    source_y = np.clip(y, 145, 159)
    skin = character.sample(330 + 5*np.sin(angle), source_y)
    skin *= (.96 + .04*np.cos(angle))[..., None]
    invalid = ((colors[..., 1]-colors[..., 2] > 65) |
               (colors[..., 0]-colors[..., 1] < 13) |
               (colors[..., 1] < 110))
    mask = Image.fromarray(np.uint8(invalid)*255).filter(ImageFilter.GaussianBlur(.8))
    _save(neck, _mix(colors, skin, np.asarray(mask)/255))
    # The continuous suit starts under the open collar. Retain the skin visible
    # in the source opening before the yellow torso chart begins.
    torso = next(part for part in character.parts if part.name == "Torso")
    colors = np.asarray(torso.texture, dtype=float).copy()
    x, y = np.meshgrid(np.arange(332)+166, np.arange(634)+151)
    source = character.sample(x, y)
    skin = ((source[..., 0]-source[..., 1] > 15) &
            (source[..., 1]-source[..., 2] > 14) &
            (source[..., 1]-source[..., 2] < 47) &
            (source[..., 1] > 120) & (y < 193))
    colors[:, :332] = _mix(colors[:, :332], source, skin.astype(float))
    _save(torso, colors)


def _genos(character):
    for part in character.parts:
        if part.name != "Torso" and not part.name.startswith("Leg."):
            continue
        colors = np.asarray(part.texture, dtype=float)
        y, angle, _, _, center, width = _grid(character, part)
        if part.name.startswith("Leg."):
            # The profile hand covers the thigh through frame-sheet y=556.
            # Continue an unobstructed front cloth panel around that surface.
            cloth = character.sample(center + .20*width*np.sin(angle), np.maximum(y, 480))
            cloth[cloth.max(axis=-1) > 110] = (46, 45, 49)
            lateral = 1-ease((abs(np.cos(angle))-.20)/.48)
            covered = 1-ease((y-565)/55)
            colors = _mix(colors, cloth, lateral*covered)
        # The narrow paper gap between the source thighs becomes the torso cap.
        # Cloth contains no metallic or paper-white pixels in this height range.
        bright = colors.max(axis=-1) > 110
        colors[bright] = (44, 43, 47)
        _save(part, colors)


def _cowboy(character):
    for part in character.parts:
        if part.name != "Torso" and not part.name.startswith("Leg."):
            continue
        colors = np.asarray(part.texture, dtype=float)
        y, angle, x, _, center, width = _grid(character, part)
        cosine = np.cos(angle)
        if part.name.startswith("Leg."):
            # The side-view hand reaches y=609. The front's inside trouser panel
            # remains visible at the same height, including its painted folds.
            cloth = character.sample(center + .22*width*np.sin(angle), np.maximum(y, 526))
            front = character.sample(x, np.maximum(y, 526))
            rear = character.sample(1254-(x-295), np.maximum(y, 526))
            face = np.where((cosine >= 0)[..., None], front, rear)
            clean = _mix(cloth, face, ease((abs(cosine)-.38)/.50))
            covered = ease((y-498)/12)*(1-ease((y-620)/28))
            colors = _mix(colors, clean, covered)
        else:
            # Bottles, their keepers, the cask and hands have their own meshes.
            # Sample the clean waist between the two bottle silhouettes.
            half = np.interp(y, [205, 399, 422, 465, 500, 523, 542, 582],
                             [80, 80, 50, 48, 48, 55, 78, 42])
            inner = np.clip(x, 295-half, 295+half)
            front = character.sample(inner, y)
            rear = character.sample(1254-(inner-295), y)
            face = np.where((cosine >= 0)[..., None], front, rear)
            # An unobstructed inside panel crosses jacket, belt and trousers.
            side = character.sample(np.full_like(y, 252), y)
            face_weight = ease((abs(cosine)-.16)/.40)
            waist = _mix(side, face, face_weight)
            lower = ease((y-400)/13)
            colors = _mix(colors, waist, lower)
            rear_cloth = character.sample(236 + 8*np.sin(angle), np.clip(y, 238, 400))
            cask_shadow = ease((y-218)/17)*(1-ease((y-387)/18))*ease((-cosine-.05)/.40)
            colors = _mix(colors, rear_cloth*.94, cask_shadow)
        _save(part, colors)


def _sijidou(character):
    for part in character.parts:
        if not part.name.startswith("Leg."):
            continue
        colors = np.asarray(part.texture, dtype=float)
        y, angle, _, _, center, width = _grid(character, part)
        cosine = np.cos(angle)
        # Preserve the complete source harness on the upper body. Only the
        # hand-occluded trouser profile uses an unobstructed cloth sample.
        cloth = character.sample(center + .15*width*np.sin(angle), np.maximum(y, 484))
        lateral = 1-ease((abs(cosine)-.20)/.48)
        covered = 1-ease((y-565)/35)
        colors = _mix(colors, cloth, lateral*covered)
        _save(part, colors)


def clean_textures(character):
    """Run after final hero fitting and before atlas packing."""
    handlers = {"01": _saitama, "02": _genos, "03": _cowboy, "04": _sijidou}
    handlers[character.spec["sheet"][:2]](character)
