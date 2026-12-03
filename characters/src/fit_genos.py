"""Final tailoring of Genos's articulated metal arms and fitted suit."""
import numpy as np
from PIL import Image, ImageFilter


# Outer metal shell, from the shoulder cup to the cuff, in profile sheet pixels.
# The inside edge of the upper arm is visible against the black shirt.
ARM_PROFILE = np.array([
    (173,781,803), (177,772,818), (184,764,831), (194,756,837),
    (204,752,840), (218,749,842), (231,751,842), (243,755,841),
    (254,760,837), (269,760,835), (281,762,833), (297,767,830),
    (310,777,830), (316,779,832), (323,777,835), (332,774,836),
    (341,778,835), (349,771,832), (354,767,829), (357,765,834),
    (366,762,834), (381,758,831), (393,757,826), (410,756,818),
    (425,755,812), (442,753,804), (455,751,800), (465,748,796),
    (470,749,795), (476,752,791), (481,754,789),
], dtype=float)


def _reference_spans(character):
    # The near-white paper is clearly separated from the body linework. Use
    # both registered drawings when their ankle or trouser cut disagrees.
    dark = np.max(abs(character.image-character.bg), axis=2) > 15
    def spans(y, back):
        start, stop = (966, 1536) if back else (0, 600)
        changes = np.diff(np.r_[False, dark[int(y),start:stop], False].astype(int))
        runs = [(a+start,b+start) for a,b in zip(np.flatnonzero(changes==1),
                                                 np.flatnonzero(changes==-1)) if b-a>3]
        return [(1547-b,1547-a) for a,b in runs[::-1]] if back else runs
    return spans


def _color_sections(character, part, rows):
    # Resolve the shirt underneath the arm from its visible front/back fabric.
    # The actual side painting belongs to the lateral face of the metal shell.
    h, w = part.texture.height, part.texture.width
    yy, angle = np.meshgrid(np.linspace(rows[0,0], rows[-1,0], h),
                            np.linspace(-np.pi/2, 1.5*np.pi, w), indexing="ij")
    left, right, near, far = [np.interp(yy,rows[:,0],column) for column in rows.T[1:]]
    x = (left+right)/2 + (right-left)*.484*np.sin(angle)
    z = (near+far)/2 - (far-near)*.482*np.cos(angle)
    front = character.sample(x,yy)
    rear = character.sample(1547-x,yy)
    profile = character.sample(z,yy)
    cloth = part.name == "Torso"
    for sample in (front,rear,profile):
        paper = np.max(abs(sample-character.bg),axis=-1)<27
        sample[paper] = (41,40,44) if cloth else (102,99,90)
    ca = np.cos(angle)
    face = np.where(ca[...,None]>=0,front,rear)
    if part.name.startswith("Leg."):
        # In the bind drawing the resting hand covers the outside thigh. Both
        # trouser panels still show the unobstructed cloth at the same height.
        # Repaint that hidden band before the character starts lifting its arms.
        left_leg = part.name.endswith(".R")
        cloth_x = np.clip(x,317,324) if left_leg else np.clip(x,376,383)
        cloth_color=character.sample(cloth_x,yy)
        replace = np.clip((557-yy)/8,0,1)*np.clip((z-732)/8,0,1)
        profile=profile*(1-replace[...,None])+cloth_color*replace[...,None]
    if cloth:
        # Across the axilla and waist the lateral chart sits under the arm.
        # Use the dark flank visible just anterior to the metal at this height.
        flank = np.interp(yy, [155,175,205,250,290,335,390,440,520],
                          [754,754,733,717,720,724,719,717,727])
        profile = character.sample(flank, yy)
        profile[profile.max(axis=-1)>100] = (43,42,46)
    blend = np.clip((abs(ca)-(.33 if cloth else .65))/(.33 if cloth else .22),0,1)[...,None]
    rgb = profile*(1-blend) + face*blend
    part.texture = Image.fromarray(np.uint8(np.clip(rgb,0,255))).filter(
        ImageFilter.UnsharpMask(radius=.85, percent=75, threshold=3))


def finish(character):
    """Adjust the existing skinned sections after body, hand and gear assembly."""
    spans = _reference_spans(character)
    scale = character.scale
    for part in character.parts:
        arm = part.name.startswith("Arm.")
        leg = part.name.startswith("Leg.")
        torso = part.name == "Torso"
        if part.name == "Neck":
            # In profile the high collar rises behind the jaw, while its front
            # opening dips to clear the chin and exposes the side of the neck.
            height = 983-part.xyz[:,1]/scale
            profile = 782-part.xyz[:,2]/scale
            tilt = np.clip((148-height)/22,0,1)*np.clip((797-profile)/48,0,1)
            part.xyz[:,1]-=7*scale*tilt
        if not (arm or leg or torso):
            continue
        x = part.xyz[:,0]/scale+350
        y = 983-part.xyz[:,1]/scale
        z = 782-part.xyz[:,2]/scale
        rows = []
        for yi in np.unique(np.round(y,4)):
            ids = np.isclose(y,yi,atol=.0001,rtol=0)
            x0, x1 = x[ids].min(), x[ids].max()
            z0, z1 = z[ids].min(), z[ids].max()
            a,b,c,d = x0,x1,z0,z1
            front = spans(yi,False)
            back = spans(yi,True)
            for i,old in enumerate((x0,x1)):
                # Only fit a visible boundary within the original anatomical
                # interval. Inner edges occluded by another part remain authored.
                def nearest(runs):
                    values = [run[i] for run in runs]
                    return min(values,key=lambda v:abs(v-old)) if values else old
                f,r = nearest(front),nearest(back)
                if abs(f-old)>13: f=old+.5
                if abs(r-old)>(30 if leg and yi>940 else 13): r=old+1
                target = f*.42+r*.58
                if i==0: a=target
                else: b=target
            if arm:
                c,d = (np.interp(yi,ARM_PROFILE[:,0],col) for col in ARM_PROFILE.T[1:])
                # The bicep meets the ribcage just above the open armpit.
                tuck=np.interp(yi,[213,239,259,271,283],[0,5,12,9,0],left=0,right=0)
                if part.name.endswith("R"): b+=tuck
                else: a-=tuck
            elif torso or leg and yi<=550:
                # Outside the elbow the seat is visible. The old rear thigh
                # and seat protruded through its contour by up to 22 pixels.
                max_depth=np.interp(yi,[158,180,200,245,280,320,370,397,422,
                    452,482,508,531,550],[809,828,836,837,829,815,811,812,
                    811,810,807,804,804,805])
                d=min(d,max_depth)
            if yi>974 and leg:
                # The drawings disagree on the turned-out toes and heel.
                # Preserve a taper at the shared sole instead of a flat cap.
                a=max(a,x0+1); b=min(b,x1-1)
            if b <= a+1 or d <= c+1:
                a,b,c,d=x0,x1,z0,z1
            x[ids]=a+(x[ids]-x0)*(b-a)/(x1-x0)
            z[ids]=c+(z[ids]-z0)*(d-c)/(z1-z0)
            rows.append([yi,a,b,c,d])
        if arm:
            # The upper ring starts at the top of the metal cup, outside the collar.
            y-=3*np.clip((199-y)/23,0,1)
            rows=np.array(rows)
            rows[:,0]-=3*np.clip((199-rows[:,0])/23,0,1)
        if leg:
            # The trouser tops overlap the pelvis above the hip pivot. Keep
            # that overlap on the pelvis while the quadriceps follow the thigh.
            tag = part.name[-1]
            upper = y < 534
            joints, weights = character.weights(y[upper], ["Hips", (492,42,"Thigh."+tag)])
            part.joints[upper], part.weights[upper] = joints, weights
        part.xyz=character.xyz(x,y,z)
        _color_sections(character,part,np.asarray(rows))


def seat_projector(character, part, tag):
    """Seat the outer housing while leaving the glass and its optical axis intact."""
    scale = character.scale
    bone, muzzle = character.sockets["palm." + tag]
    _, axis_tip = character.sockets["palmAxis." + tag]
    axis = np.subtract(axis_tip, muzzle)
    axis /= np.linalg.norm(axis)
    origin = character.nodes[bone] + muzzle - 7.1 * scale * axis
    delta = (part.xyz - origin) / scale
    depth = delta @ axis
    radial = delta - depth[:, None] * axis
    radius = np.linalg.norm(radial, axis=1)
    # Feather only the flange, keeping the vented lip and all inner steps.
    flange = np.clip((radius - 9.3) / 3.2, 0, 1)
    rear = np.clip(-depth / 1.6, 0, 1)
    part.xyz -= scale * (.045 * flange[:, None] * radial + (1.35 * rear)[:, None] * axis)
    # These per-face rows precede common atlas packing.
    part.projector_glass = part.uv[part.faces[:, 0], 1] >= 8 / 11
    colors = np.asarray(part.texture, dtype=float).copy()
    # The approved incineration lens is amber around a warm white core.
    # Keep its existing three stepped physical surfaces and optical axis.
    theta = np.linspace(0, 2*np.pi, colors.shape[1])
    glint = .91 + .09*np.cos(theta-.75)
    for band, pigment in enumerate(((231,160,55), (255,216,116), (255,248,203)), start=8):
        first = round(band * len(colors) / 11)
        last = round((band+1) * len(colors) / 11)
        colors[first:last] = np.asarray(pigment)[None, :] * glint[:, None]
    part.texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))


def arm_pigment(character):
    """Remove the broad painted reflections from the PBR surfaces."""
    for part in character.parts:
        name = part.name.split(".", 1)[0]
        plated_digit = name.startswith(("Index", "Middle", "Ring", "Little", "Thumb")) and "Plate" in name
        if name not in ("Arm", "Palm") and not plated_digit:
            continue
        colors = np.asarray(part.texture, dtype=float)
        luma = colors @ np.array([.2126, .7152, .0722])
        alloy = np.array([181, 177, 161]) + np.clip(luma - 148, -115, 90)[..., None] * .40
        # Retain the graphite panel divisions while compressing the painted
        # silver highlights into a neutral, reflectance-bearing pigment.
        dark = np.clip((104 - luma) / 65, 0, 1)[..., None]
        alloy += (np.array([43, 45, 46]) - alloy) * dark * .88
        amber = np.clip((colors[..., 0] - colors[..., 2] - 24) / 52, 0, 1)
        amber *= np.clip((colors[..., 0] - colors[..., 1] - 6) / 27, 0, 1)
        accent = np.array([182, 135, 66]) + np.clip(luma - 130, -52, 52)[..., None] * .45
        pigment = alloy + (accent - alloy) * amber[..., None]
        part.texture = Image.fromarray(np.uint8(np.clip(pigment, 0, 255)))


ARM_FINISHES = {
    "Satin titanium": (.64, .38),
    "Graphite joint": (.32, .59),
    "Anodized projector housing": (.70, .32),
    "Projector glass": (.12, .26),
    "Machined bearing": (.76, .35),
    "Amber thermal glass": (.25, .30),
    "Dark titanium bearing": (.88, .31),
    "Recessed bearing seam": (.72, .42),
    "Machined retaining ring": (.78, .29),
}


def apply_arm_materials(binary, character, classes):
    """Reuse the exported atlas and partition only the mechanical surface faces."""
    doc = binary.doc
    extras = doc["asset"]["extras"]
    if extras.get("surfaceTreatment"):
        return
    for mesh in doc["meshes"]:
        category = mesh["name"]
        if category in ("FaceAndBody", "Metal", "CostumeAndSilhouette"):
            mesh.setdefault("extras", {})["hitRegion"] = "body"
        if category not in ("Metal", "CostumeAndSilhouette"):
            continue
        primitive = mesh["primitives"][0]
        material_id, index_id = primitive["material"], primitive["indices"]
        base = doc["materials"][material_id]
        texture = base["pbrMetallicRoughness"]["baseColorTexture"]
        accessor = doc["accessors"][index_id]
        view = doc["bufferViews"][accessor["bufferView"]]
        dtype = np.dtype("<u2" if accessor["componentType"] == 5123 else "<u4")
        start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        indices = np.frombuffer(binary.data, dtype=dtype, count=accessor["count"], offset=start).copy()
        grouped = {}
        cursor = 0
        for part in character.parts:
            if classes[part.name] != category:
                continue
            count = len(part.faces) * 3
            triangles = indices[cursor:cursor + count].reshape(-1, 3)
            cursor += count
            name = part.name.split(".", 1)[0]
            if name == "PalmCannon":
                lens = part.projector_glass
                grouped.setdefault("Anodized projector housing", []).append(triangles[~lens].ravel())
                grouped.setdefault("Projector glass", []).append(triangles[lens].ravel())
            elif hasattr(part, "bearing_finishes"):
                for finish, role in enumerate(("Dark titanium bearing", "Recessed bearing seam",
                                               "Machined retaining ring")):
                    grouped.setdefault(role, []).append(triangles[part.bearing_finishes == finish].ravel())
            else:
                role = ("Satin titanium" if category == "Metal" else
                        "Machined retaining ring" if name.startswith("Genos") and "Race" in name else
                        "Graphite joint" if name in ("ShoulderSleeve", "ShoulderSeal", "ElbowJoint", "WristJoint", "WristRace")
                        or name == "ThermalSocket" else
                        "Machined bearing" if name == "ShoulderBearing" else
                        "Amber thermal glass" if name == "ThermalGlass"
                        else None)
                grouped.setdefault(role, []).append(triangles.ravel())
        assert cursor == len(indices), category
        if len(grouped) == 1 and None in grouped:
            continue
        groups = [(role, np.concatenate(slices)) for role, slices in grouped.items()]
        reordered = np.concatenate([values for _, values in groups]).tobytes()
        binary.data[start:start + len(reordered)] = reordered
        mesh["primitives"] = []
        byte_offset = accessor.get("byteOffset", 0)
        for i, (role, values) in enumerate(groups):
            target_material = material_id
            if role:
                metallic, roughness = ARM_FINISHES[role]
                material = {"name": role, "doubleSided": True,
                            "pbrMetallicRoughness": {
                                "baseColorTexture": dict(texture), "metallicFactor": metallic,
                                "roughnessFactor": roughness}}
                bearing_colors = {
                    "Dark titanium bearing": [.13, .125, .112, 1],
                    "Recessed bearing seam": [.038, .036, .031, 1],
                    "Machined retaining ring": [.28, .265, .235, 1],
                }
                if role in bearing_colors:
                    material["pbrMetallicRoughness"].pop("baseColorTexture")
                    material["pbrMetallicRoughness"]["baseColorFactor"] = bearing_colors[role]
                if role == "Projector glass":
                    material.update(emissiveTexture=dict(texture), emissiveFactor=[.35, .20, .02])
                elif role == "Amber thermal glass":
                    material.update(emissiveTexture=dict(texture), emissiveFactor=[.32, .16, .02])
                if i == 0 and None not in grouped:
                    doc["materials"][material_id] = material
                else:
                    target_material = len(doc["materials"])
                    doc["materials"].append(material)
            target_index = index_id
            if i:
                target_index = len(doc["accessors"])
                doc["accessors"].append({"bufferView": accessor["bufferView"], "byteOffset": byte_offset,
                    "componentType": accessor["componentType"], "count": len(values), "type": "SCALAR"})
            else:
                accessor["count"] = len(values)
            mesh["primitives"].append({**primitive, "indices": target_index, "material": target_material})
            byte_offset += values.nbytes

    clearcoat = "KHR_materials_clearcoat"
    if clearcoat in doc["extensionsUsed"] and not any(clearcoat in material.get("extensions", {})
                                                     for material in doc["materials"]):
        doc["extensionsUsed"].remove(clearcoat)
    extras["surfaceTreatment"] = "Satin arm shells with articulated graphite bearings"
