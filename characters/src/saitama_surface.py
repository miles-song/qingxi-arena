"""Saitama albedo preparation and physically lit material groups."""
from collections import OrderedDict

import numpy as np
from PIL import Image, ImageFilter


SKIN_COLOR = np.array([194, 135, 81])

SURFACES = {
    "skin": ((.95, .70, .60), .76, 0, .25),
    "eye": ((1.0, .95, .90), .50, 0, .10),
    "suit": ((.52, .52, .52), .86, 0, .30),
    "leather": ((.72, .72, .72), .68, 0, .32),
    "cape": ((.52, .52, .52), .91, 0, .26),
    "metal": ((1, 1, 1), .37, .62, .75),
}


def _save(part, colors):
    part.texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))


def _pigment(colors, base, residual):
    """Retain restrained pigment variation while removing drawn illumination."""
    luminance = colors @ np.array([.2126, .7152, .0722])
    median = np.median(luminance)
    variation = np.clip(luminance - median, -55, 35) * residual
    return np.asarray(base) + variation[..., None]


def _face_pigment(clean):
    from geometry import ease
    from saitama_face import brow_landmarks, brow_width, eye_landmarks, face_parameters, mouth_landmarks, surface

    height, width = clean.shape[:2]
    u, v = np.meshgrid(np.linspace(0, 1, width), np.linspace(0, 1, height))
    a = (u-.5)*2*np.pi
    angle, h = face_parameters(a, v)
    x, _, _ = surface(a, v, 0)
    front = ease((np.cos(angle)-.12)/.42)
    noise = np.random.default_rng(2917).integers(43, 213, (height, width), dtype=np.uint8)
    grain = np.asarray(Image.fromarray(noise).filter(ImageFilter.GaussianBlur(.72)), dtype=float)
    clean += (grain-128)[...,None]*.07
    cheek = np.exp(-.5*((np.abs(x)-24)/9)**2-.5*((h-105)/10)**2)
    nose = np.exp(-.5*(x/5.3)**2-.5*((h-113)/5.1)**2)
    temples = np.exp(-.5*((np.abs(x)-38)/9)**2-.5*((h-72)/19)**2)
    clean += (cheek + .51*nose)[...,None]*front[...,None]*[4,-2,-4]
    clean += temples[...,None]*[-4,-2,-.5]

    def paint(color, coverage):
        clean[:] += (color-clean) * coverage[...,None]

    # Skin margins share the same boundary as the embedded 3D eye surfaces.
    along, upper, lower = eye_landmarks(x)
    eye_ends = ease(along/.12)*ease((1-along)/.12)*front
    upper_ink = np.exp(-.5*((h-upper)/.28)**2)
    lower_ink = np.exp(-.5*((h-lower)/.26)**2)
    paint(np.array([103, 67, 43]), eye_ends*(upper_ink*.25+lower_ink*.10))

    along, brow = brow_landmarks(x)
    brow_ends = ease(along/.10)*ease((1-along)/.24)*front
    width = brow_width(along)
    brow = ease((width-np.abs(h-brow))/.34)*brow_ends
    paint(np.array([70,58,52]),brow*.90)
    glabella = np.exp(-.5*((np.abs(x)-4.65)/.40)**2-.5*((h-78.2)/2.0)**2)
    paint(np.array([184, 123, 83]), glabella*front*.12)
    seam, taper = mouth_landmarks(x)
    mouth = taper*front
    paint(np.array([162, 100, 78]), np.exp(-.5*((h-seam-.25)/1.18)**2)*mouth*.30)
    paint(np.array([72, 42, 27]), np.exp(-.5*((h-seam)/.26)**2)*mouth*.90)

    # The underside of the nose gets a small warm soft mark at each nostril.
    alar = np.exp(-.5*((np.abs(x)-3.7)/.85)**2-.5*((h-115.8)/.44)**2)
    paint(np.array([139, 91, 65]), alar*front*.22)


def _skin(part):
    colors = np.asarray(part.texture, dtype=float)
    clean = _pigment(colors, SKIN_COLOR, .035)
    if part.name == "Head":
        _face_pigment(clean)
    elif part.name == "Ear":
        # Concha pigmentation stays subtle on the raised helix/concha mesh.
        clean = _pigment(colors, SKIN_COLOR + [1,-3,-4], .14)
    _save(part, clean)


def _suit(part):
    colors = np.asarray(part.texture, dtype=float)
    clean = _pigment(colors, (219, 166, 57), .12)
    height, width = colors.shape[:2]
    x, y = np.meshgrid(np.arange(width), np.arange(height) + 151)
    # The continuous suit includes the source opening, zipper and black belt.
    belt = (y >= 387) & (y <= 420) & (colors.max(axis=-1) < 115)
    zipper = (x >= 151) & (x <= 180) & (y >= 194) & (y <= 260)
    skin = ((y < 194) & (colors[..., 0] - colors[..., 1] > 15)
            & (colors[..., 1] - colors[..., 2] < 48))
    clean[belt] = _pigment(colors, (46, 43, 37), .13)[belt]
    clean[zipper] = colors[zipper] * .78
    clean[skin] = _pigment(colors, SKIN_COLOR, .065)[skin]
    _save(part, clean)


def _leather(part):
    colors = np.asarray(part.texture, dtype=float)
    clean = _pigment(colors, (150, 37, 28), .10)
    # Very dark seam/sole marks remain restrained material pigmentation.
    seam = colors.max(axis=-1) < 63
    clean[seam] = _pigment(colors, (72, 27, 23), .10)[seam]
    _save(part, clean)


def _cape(part):
    colors = np.asarray(part.texture, dtype=float)
    clean = _pigment(colors, (215, 210, 198), .075)
    if part.name in ("CapeCloth", "CapeLining"):
        height = colors.shape[0]
        lower = np.arange(height)[:, None] > height * .84
        motif = lower & (colors[..., 2] - colors[..., 0] > 5)
        clean[motif] = np.array([164, 154, 181]) + np.clip(
            (colors[motif] @ [.2126, .7152, .0722] - 180)[:, None], -12, 12) * .2
    _save(part, clean)


def prepare(character):
    """Run once after clean_textures, before any atlas packing."""
    if character.spec["sheet"][:2] != "01" or getattr(character, "_physical_surface", False):
        return
    for part in character.parts:
        name = part.name
        if name in ("Head", "Neck", "Ear"):
            _skin(part)
        elif name == "Torso":
            _suit(part)
        elif name.startswith(("Arm.", "Leg.", "Palm.", "Index.", "Middle.",
                              "Ring.", "Little.", "Thumb.")):
            _leather(part)
        elif name.startswith("Cape") and name != "CapeClasp":
            _cape(part)
        elif name in ("CapeClasp", "BeltBuckle"):
            colors = np.asarray(part.texture, dtype=float)
            base = (83, 76, 59) if name == "CapeClasp" else (174, 125, 41)
            _save(part, _pigment(colors, base, .12))
    from saitama_face import build_details
    build_details(character, SKIN_COLOR)
    character._physical_surface = True


def _surface(part):
    if part.name.startswith("Eye."):
        return "eye"
    if part.name in ("Head", "Neck", "Ear") or part.name.startswith(("Eyelid.", "Brow.")):
        return "skin"
    if part.name == "Torso":
        return "suit"
    if part.name in ("CapeClasp", "BeltBuckle"):
        return "metal"
    if part.name.startswith("Cape"):
        return "cape"
    return "leather"


def apply_materials(binary, character, classes):
    """Split existing index ranges by surface without changing mesh identities."""
    if character.spec["sheet"][:2] != "01":
        return
    doc = binary.doc
    if doc["asset"]["extras"].get("surfaceTreatment"):
        return
    for mesh in doc["meshes"]:
        primitive = mesh["primitives"][0]
        material_index = primitive["material"]
        texture = doc["materials"][material_index]["pbrMetallicRoughness"]["baseColorTexture"]
        index_id = primitive["indices"]
        accessor = doc["accessors"][index_id]
        view = doc["bufferViews"][accessor["bufferView"]]
        dtype = np.dtype("<u2" if accessor["componentType"] == 5123 else "<u4")
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        indices = np.frombuffer(binary.data, dtype=dtype, count=accessor["count"],
                                offset=start).copy()
        grouped = OrderedDict()
        cursor = 0
        for part in character.parts:
            if classes[part.name] != mesh["name"]:
                continue
            count = len(part.faces) * 3
            grouped.setdefault(_surface(part), []).append(indices[cursor:cursor + count])
            cursor += count
        assert cursor == len(indices), (mesh["name"], cursor, len(indices))
        grouped = [(role, np.concatenate(values)) for role, values in grouped.items()]
        reordered = np.concatenate([values for _, values in grouped]).tobytes()
        binary.data[start:start + len(reordered)] = reordered
        mesh["primitives"] = []
        byte_offset = accessor.get("byteOffset", 0)
        for group_index, (role, values) in enumerate(grouped):
            color, roughness, metallic, specular = SURFACES[role]
            material = {
                "name": "SignatureEquipment" if role == "cape" else "Saitama " + role,
                "extras": {"surfaceRole": role},
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorTexture": dict(texture), "baseColorFactor": [*color, 1],
                    "metallicFactor": metallic, "roughnessFactor": roughness,
                },
                "extensions": {"KHR_materials_specular": {"specularFactor": specular}},
            }
            if group_index == 0:
                doc["materials"][material_index] = material
                accessor["count"] = len(values)
                current_index = index_id
            else:
                current_index = len(doc["accessors"])
                doc["accessors"].append({
                    "bufferView": accessor["bufferView"], "byteOffset": byte_offset,
                    "componentType": accessor["componentType"],
                    "type": "SCALAR", "count": len(values),
                })
                material_index = len(doc["materials"])
                doc["materials"].append(material)
            mesh["primitives"].append({
                **primitive, "indices": current_index, "material": material_index,
            })
            byte_offset += len(values) * dtype.itemsize
    extensions = [name for name in doc.get("extensionsUsed", [])
                  if name != "KHR_materials_unlit"]
    if "KHR_materials_specular" not in extensions:
        extensions.append("KHR_materials_specular")
    doc["extensionsUsed"] = extensions
    doc["asset"]["extras"]["surfaceTreatment"] = "delit albedo; separate physical surface roles"
