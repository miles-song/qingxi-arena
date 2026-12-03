"""Fit the clothed limbs and torso to the approved panels in sheet coordinates."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


WRIST = {"01": 510, "02": 481, "03": 518, "04": 476}


def foreground(image):
    distance = np.abs(image - np.median(image[:, :40], axis=(0, 1))).max(axis=2)
    # Close thin breaks in the pencilled outer contour; flood the paper through
    # the clear inter-view gutters. Pale cloth interiors belong to the mesh.
    line = Image.fromarray((distance > 13).astype("uint8") * 255)
    line = line.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    ImageDraw.floodfill(line, (0, 0), 128)
    return np.asarray(line) != 128


def fit_body(character):
    s = character.spec
    hero = s["sheet"][:2]
    mask = foreground(character.image)
    # A continuous boundary running behind a different garment cannot be traced
    # from its exterior. The hand-measured cross sections define those occlusions.
    splits = [(0, (s["front"]+s["side"])//2),
              ((s["front"]+s["side"])//2, (s["side"]+s["back"])//2)]
    if hero == "01":
        # The front cape crosses the midpoint between the front and profile axes.
        splits = [(0, 635), (635, 994)]
    panels = [mask[:, x0:x1] for x0, x1 in splits]

    def runs(view, y):
        line = panels[view][y]
        steps = np.diff(np.r_[False, line, False].astype("int8"))
        start = np.flatnonzero(steps > 0) + splits[view][0]
        end = np.flatnonzero(steps < 0) + splits[view][0] - 1
        return [(a-.35, b+.35) for a, b in zip(start, end) if b-a >= 2]

    def nearby(value, candidates, limit):
        if candidates:
            closest = min(candidates, key=lambda x: abs(x-value))
            if abs(closest-value) <= limit:
                return closest
        return value

    def sections(kind, left_side=True):
        source = np.asarray(s[kind], dtype=float)
        if not left_side:
            source[:, 1:3] = 2*s["front"]-source[:, [2, 1]]
        start = int(source[0, 0])
        stop = WRIST[hero] if kind == "arm" else int(source[-1, 0])
        if kind == "leg":
            # Both soles have an inked, rounded heel below the last measured ring.
            below = np.flatnonzero(panels[0][stop-3:stop+12].any(axis=1))
            if len(below):
                stop += int(below[-1]) - 3
        grid = np.unique(np.r_[np.arange(start, stop, 4), source[:, 0], stop])
        grid = grid[(grid >= start) & (grid <= stop)].astype(int)
        fitted = []
        for y in grid:
            x0, x1, z0, z1 = [np.interp(y, source[:, 0], source[:, j]) for j in range(1, 5)]
            fr, side = runs(0, y), runs(1, y)
            intersect = [(a,b) for a,b in fr if a<x1+4 and b>x0-4]
            if intersect:
                x0 = nearby(x0, [a for a,_ in intersect], 21)
                x1 = nearby(x1, [b for _,b in intersect], 21)
            if side:
                znear = min(a for a,_ in side)
                zfar = max(b for _,b in side)
                if kind == "leg" and y > {"01": 510,"02": 536,"03": 572,"04": 564}[hero]:
                    z0 = znear
                    z1 = min(zfar, z1 + 8) if hero == "01" and y < 822 else zfar
                elif kind == "arm":
                    # The single profile largely shows the outside arm. Its
                    # shoulder and biceps overlap chest, kit, and hanging cloth.
                    z0 = nearby(z0, [znear], 13)
                    z1 = nearby(z1, [zfar], 15)
                else:
                    z0 = nearby(z0, [znear], 21)
                    z1 = nearby(z1, [zfar], 12)
            if x0 + 1 >= x1:
                x0,x1 = (x0+x1)/2-.7,(x0+x1)/2+.7
            fitted.append((y, x0, x1, z0, max(z0+1, z1)))
        return fitted

    hips, spine, chest, neck, _, _, _, _, elbow, _, wrist, _, _, knee, _, ankle = s["skeleton"]
    character.loft("Neck", s["neck"], ["Head", (neck, 13, "Neck"), (neck+25, 8, "Chest")],
                   rect=(148, 92), fill=(172, 129, 98))
    if hero == "01":
        from saitama_anatomy import build_suit, build_cuffs
        from hands import build_hand
        build_suit(character)
        for tag in ("R", "L"):
            right = tag == "R"
            build_cuffs(character,tag,sections("leg",right),wrist,ankle)
            build_hand(character, tag)
        return
    torso = ["Chest", ((spine+chest)/2, 42, "Spine"), ((hips+spine)/2, 40, "Hips")]
    character.loft("Torso", sections("body"), torso, rect=(650,468), sides=48,
                   side_front=True, back_front=hero == "01", fill=(68,65,56))
    from hands import build_hand
    for tag in ("R", "L"):
        arm = ["UpperArm."+tag, (elbow, 30, "Forearm."+tag), (wrist, 14, "Hand."+tag)]
        character.loft("Arm."+tag, sections("arm", tag=="R"), arm, rect=(364,465), sides=36,
                       back_front=hero=="01", fill=(135,111,86))
        build_hand(character, tag)
        leg = ["Thigh."+tag, (knee, 53, "Shin."+tag), (ankle, 24, "Foot."+tag)]
        character.loft("Leg."+tag, sections("leg", tag=="R"), leg, rect=(384,664), sides=36,
                       back_front=hero=="01", fill=(68,64,54))
