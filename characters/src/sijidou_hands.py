"""Palm, finger and nail surfaces in Sijidou's anatomical hand frame."""
import numpy as np
from PIL import Image

from geometry import Part, ease


WRIST_Y = 476
WRIST_BLEND = 11
WRIST_SKIN = np.array([248., 216., 192.])
PALM_SKIN = np.array([230., 181., 154.])
BACK_SKIN = np.array([251., 222., 197.])
GRIP_ROLL_DEGREES = 7
REMEDY_GRIP_OFFSET_M = np.array([-.0581, -.035, .000])


def hand_frame(point, digits, tag):
    thumb_root = point(digits[-1][1][0])
    little_root = point(digits[-2][1][0])
    length = point(digits[1][1][-1]) - point((174, WRIST_Y, 821))
    length /= np.linalg.norm(length)
    radial = thumb_root - little_root
    radial -= length * (radial @ length)
    radial /= np.linalg.norm(radial)
    dorsal = np.cross(length, radial)
    if tag == "L":
        dorsal = -dorsal
    return dorsal, radial


def _mix(a, b, t):
    return a + (b - a) * t[..., None]


def _texture(colors):
    return Image.fromarray(np.uint8(np.clip(colors, 0, 255)))


def _skin(dorsal):
    return _mix(PALM_SKIN, BACK_SKIN, ease((dorsal + 1) / 2))


def paint_palm(part, dorsal, radial):
    """Wrap the thenar pad and flexion creases around the volar surface."""
    angle, t = np.meshgrid(np.linspace(-np.pi/2, 3*np.pi/2, 144), np.linspace(0, 1, 96))
    x, z = np.sin(angle), np.cos(angle)
    back = x*dorsal[0] + z*dorsal[2]
    side = x*radial[0] + z*radial[2]
    volar = ease((-back-.16)/.52)
    # The illuminated ulnar edge is visible from behind on both hands.
    edge = ease((-z-.20)/.53)*(1-ease((-back-.63)/.33))
    pigment = _mix(_skin(back), BACK_SKIN, .85*edge)
    colors = _mix(WRIST_SKIN, pigment, ease((t-.12)/.48))
    thenar = np.exp(-((side-.37)/.29)**2-((t-.49)/.28)**2)
    life_line = np.exp(-((side-.28+.48*np.sin(np.pi*(t-.18)/.68))/.083)**2)
    life_line *= ease((t-.22)/.13)*(1-ease((t-.67)/.13))
    flexion = np.exp(-((t-.73+.16*side+.24*side**2)/.029)**2)
    flexion *= ease((.57-abs(side))/.20)
    colors += (thenar*volar)[..., None]*[8, 7, 5]
    colors -= (volar*(.64*life_line+.45*flexion))[..., None]*[32, 51, 49]
    part.texture = _texture(colors)


def paint_finger(part, tone):
    dorsal, along = np.meshgrid(np.linspace(-1, 1, 88), np.linspace(0, 1, 112))
    colors = _skin(dorsal) * tone
    bend = np.exp(-((along-.445)/.023)**2) + .70*np.exp(-((along-.70)/.019)**2)
    colors -= (bend*ease((-dorsal-.15)/.60))[..., None]*[12, 16, 14]
    part.texture = _texture(colors)


def add_nail(c, name, finger, sides, bone, dorsal):
    """Lay the nail into the actual distal mesh with a low, beveled crown."""
    rings = finger.xyz[:-2].reshape(-1, sides, 3)
    vertices = []
    across_count, along_count = 7, 7
    for row in np.linspace(0, 1, along_count):
        longitudinal = .29 + .66*row
        ring = 5 + np.interp(longitudinal, [0, .67, 1], [0, 1, 2])
        low = int(ring)
        v = ring-low
        # Round the proximal cuticle and the corners at the free edge.
        width = .81*(.52+.48*np.sin(np.pi*row)**.42)
        for u in np.linspace(-1, 1, across_count):
            sector = (u*width*sides/(2*np.pi)) % sides
            col = int(sector)
            next_col = (col+1) % sides
            s = sector-col
            a, b = rings[low, [col, next_col]]
            d, e = rings[low+1, [col, next_col]]
            # Follow the same triangle split as the finger and raise the nail.
            base = a+s*(b-a)+v*(e-b) if v <= s else a+s*(e-d)+v*(d-a)
            crown = .24+.22*np.cos(.5*np.pi*u)*np.sin(np.pi*row)
            vertices.append(base + crown*c.scale*dorsal)
    start = np.arange((along_count-1)*across_count).reshape(-1, across_count)[:, :-1].ravel()
    far = start+across_count
    faces = np.vstack((np.stack((start,start+1,far+1),1), np.stack((start,far+1,far),1)))
    u, v = np.meshgrid(np.linspace(0, 1, across_count), np.linspace(0, 1, along_count))
    uv = np.column_stack((u.ravel(), v.ravel()))
    u, v = np.meshgrid(np.linspace(0, 1, 28), np.linspace(0, 1, 28))
    sheen = .92+.07*np.sin(np.pi*u)+.055*ease((v-.80)/.17)
    joints, weights = c.weights(np.zeros(len(vertices)), [bone])
    c.parts.append(Part(name, np.array(vertices), faces, uv, joints, weights,
                        _texture(sheen[..., None]*[250, 200, 187])))


def roll_grip(c, tag):
    """Turn the distal hand around its length, easing into the wrist."""
    from hands import DIGITS

    mirror = 1 if tag == "R" else -1
    center = c.spec["front"]

    def point(pixels):
        x, y, depth = pixels
        return c.xyz(center + mirror*(x-center), y, depth)

    dorsal, radial = hand_frame(point, DIGITS["04"], tag)
    origin = point((174, WRIST_Y, 821))
    digits = ("Thumb", "Index", "Middle", "Ring", "Little")

    def turn(points):
        y = c.spec["floor"] - points[..., 1] / c.scale
        angle = np.deg2rad(GRIP_ROLL_DEGREES) * ease((y - WRIST_Y) / 16)
        vector = points - origin
        along_back, across = vector @ dorsal, vector @ radial
        back_offset = (np.cos(angle) - 1) * along_back + np.sin(angle) * across
        radial_offset = (np.cos(angle) - 1) * across - np.sin(angle) * along_back
        return points + back_offset[..., None]*dorsal + radial_offset[..., None]*radial

    for part in c.parts:
        if part.name.endswith("." + tag) and part.name.startswith(("Palm", *digits)):
            part.xyz = turn(part.xyz)
    for name in c.nodes:
        if name.startswith(digits) and name.endswith("." + tag):
            c.nodes[name] = turn(c.nodes[name])


def seat_remedy_grip(c):
    """Seat the upright healing bean above the left finger pads in metres."""
    bone, offset = c.sockets["grip.L"]
    c.sockets["grip.L"] = (bone, (np.asarray(offset) + REMEDY_GRIP_OFFSET_M).tolist())


def weld_palm(arm, palm, columns, seam, first_y, palm_start_y, last_y):
    """Share the wrist ring and its normals on one closed, textured loft."""
    arm_side = len(arm.xyz) - 2
    palm_start = seam * columns
    palm_side = len(palm.xyz) - 2
    palm_tail = slice(palm_start + columns, palm_side)
    assert arm_side % columns == palm_side % columns == 0
    assert palm_tail.start < palm_tail.stop
    count = arm_side + palm_side - palm_tail.start
    arm_faces = arm.faces[np.all(arm.faces != arm_side+1, axis=1)].copy()
    arm_faces[arm_faces == arm_side] = count
    palm_faces = palm.faces[np.all(palm.faces >= palm_start, axis=1)].copy()
    tip_cap = palm_faces == palm_side+1
    palm_faces += arm_side - columns - palm_start
    palm_faces[tip_cap] = count+1
    arm.faces = np.vstack((arm_faces, palm_faces))

    arm_u, palm_u = arm.uv.copy(), palm.uv.copy()
    arm_u[:, 1] *= (WRIST_Y-first_y)/(last_y-first_y)
    palm_u[:, 1] = (palm_start_y-first_y + palm_u[:, 1]*(last_y-palm_start_y))/(last_y-first_y)
    arm.uv = np.vstack((arm_u[:-2], palm_u[palm_tail], arm_u[-2:-1], palm_u[-1:]))
    for name in ("xyz", "joints", "weights"):
        first, second = getattr(arm, name), getattr(palm, name)
        setattr(arm, name, np.vstack((first[:-2], second[palm_tail], first[-2:-1], second[-1:])))

    width, height = arm.texture.size
    density = (height-1)/(WRIST_Y-first_y)
    y = np.linspace(first_y, last_y, round((last_y-first_y)*density)+1)
    palm_texture = palm.texture.resize((width, palm.texture.height), Image.Resampling.BILINEAR)
    rgb = np.empty((len(y), width, 3), dtype=float)
    for texture, start, stop, select in (
        (arm.texture, first_y, WRIST_Y, y <= WRIST_Y),
        (palm_texture, palm_start_y, last_y, y > WRIST_Y),
    ):
        source = np.asarray(texture, dtype=float)
        row = ((y[select]-start)/(stop-start))*(source.shape[0]-1)
        lo = np.minimum(row.astype(int), source.shape[0]-2)
        rgb[select] = _mix(source[lo], source[lo+1], row[:, None]-lo[:, None])
    arm.texture = _texture(rgb)
