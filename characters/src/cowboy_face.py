"""Sculpt the cowboy's face and neck in the approved turnaround's coordinates."""
import numpy as np

from body_continuity import _hermite
from geometry import ease
from head_cape_cask import _gauss, _rings


# Height, horizontal half-width, centre profile and rear of the cranium.
SKULL = np.array([
    (57, 13, 741, 794), (67, 30, 727, 802), (78, 41, 718, 805),
    (93, 43, 712, 811), (104, 45, 711, 819), (115, 45.5, 714, 824),
    (122, 45.5, 707, 827), (131, 46, 699, 828), (139, 45.5, 694, 826),
    (145, 44.5, 689.5, 824), (150, 43.5, 690.5, 822), (154, 42.5, 695, 819),
    (158, 42, 705.5, 816), (162, 41, 712, 812), (169, 40, 714.5, 805),
    (176, 37.5, 717, 798), (182, 34, 717.3, 789), (191, 28, 714.7, 774),
    (197, 23, 715.5, 761), (201, 18, 717, 751), (204, 11, 724, 741),
    (205.5, 3, 731, 736),
], dtype=float)

FACE_PLANE = np.array([
    (105, 711), (114, 714), (124, 715.5), (138, 715.8),
    (149, 715.7), (162, 715.9), (178, 716.6), (190, 716.8),
    (198, 717.2), (204, 720.3),
], dtype=float)

HEIGHTS = np.r_[np.linspace(57, 96, 13), np.linspace(96, 179, 76)[1:],
                np.linspace(179, 205.5, 21)[1:]]
NECK_SPANS = 26
HEAD_FRACTION = (len(HEIGHTS)-1) / (len(HEIGHTS)-1+NECK_SPANS)

# Azimuth, lateral extent, height and profile coordinate at the mandibular
# border. The front four stations form a broad mental body, then the lower
# border rises toward the gonial angle behind the masseter.
MANDIBLE = np.array([
    (0, 0, 203.5, 717.0), (.27, 9.2, 203.6, 717.9),
    (.48, 16.5, 202.5, 722.0), (.73, 25.0, 198.5, 733.0),
    (1.02, 33.5, 191.2, 749.0), (1.32, 38.8, 182.5, 768.0),
    (1.57, 39.5, 177.3, 785.0), (1.86, 35.3, 173.5, 800.0),
    (2.18, 28.8, 172.1, 809.0), (2.57, 17.1, 172.0, 815.0),
    (np.pi, 0, 172.0, 817.0),
], dtype=float)

# The floor of the mouth turns inward above a substantial neck. These are
# anatomical surface stations under the jaw, before the neck flares into
# the existing scarf opening.
UPPER_NECK = np.array([
    (0, 0, 211.2, 750.0), (.48, 12.4, 209.6, 753.0),
    (1.02, 23.2, 202.5, 765.0), (1.57, 27.0, 191.5, 784.0),
    (2.18, 23.1, 188.0, 802.0), (2.57, 13.9, 188.3, 813.0),
    (np.pi, 0, 188.8, 817.0),
], dtype=float)


def _sample_rows(rows, height):
    return _hermite(rows[:, 0], rows[:, 1:], height.ravel()).reshape(*height.shape, -1)


def _mix(base, color, weight):
    amount = weight[..., None]
    return base * (1 - amount) + color * amount


def _landmarks(x):
    """The squint curves and moustache ends follow the reference expression."""
    side = np.where(x < 0, -1, 1)
    distance = np.abs(x)
    eye = (distance - np.where(side < 0, 20.7, 20.2)) / 11.8
    eye_center = 120 + .19 * side + 1.25 * eye
    opening = np.maximum(0, 1 - eye**2)
    upper = eye_center - 2.75 * opening
    lower = eye_center + 4.1 * opening
    lip = 167.7 - 4.8 * (distance / 30)**2
    whisker = 159.4 - .009 * (distance - 11)**2 + .35 * side
    return eye, upper, lower, lip, whisker


def _face_angle(angle):
    # Densify at lids and nostrils while retaining even sampling on the cranium.
    return np.where(np.abs(angle) < np.pi/2,
                    angle - .37*np.sin(2*angle), angle)


def _whisker_boundary(distance):
    stations = [0, 5, 11, 18, 24, 28, 31.5, 33]
    top = np.interp(distance, stations, [155.7,153,151.5,154,154.8,152.5,151,155])
    bottom = np.interp(distance, stations, [158.5,161.6,164.6,164.5,162.6,161.7,158.5,154])
    return top, bottom


def _head_at_height(angle, h, center):
    width, profile, rear = np.moveaxis(_sample_rows(SKULL, h), -1, 0)
    pace = ease((h - 102) / 12) * (1 - ease((h - 191) / 14))
    plane = _sample_rows(FACE_PLANE, np.clip(h, 105, 204))[..., 0]
    near = profile + (plane - profile) * pace
    co, sn = np.cos(angle), np.sin(angle)
    under_hat = 1 - ease((h-72)/12)
    x = (width - 3.4*under_hat) * sn
    dx = np.abs(x)
    frontal = ease((co - .16) / .67)
    y = h
    # Front planes are flatter across the cheekbones. The ramus rounds into
    # the skull above, and tapers into a squarer chin below.
    contour = np.where(co > 0, 1 - (1 - co)**1.37, co)
    s = near + .5 * (rear - near) * (1 - contour)
    eye, upper, lower, lip, _ = _landmarks(x)
    eye_edge = np.exp(-.5 * (eye / 1.06)**6)
    orbital = 4.6 * _gauss(eye, .94) * _gauss(y - 116.5, 9.6)
    ocular = 4.2 * _gauss(eye, .75) * _gauss(y - (upper + lower) / 2, 3.6)
    lids = (1.85 * _gauss(y - upper, 1.23) + 1.15 * _gauss(y - lower, 1.37)) * eye_edge
    fold = 1.1 * _gauss(y - upper + 4.2, 1.35) * eye_edge
    brow = 3.75 * _gauss(dx - 20, 11) * _gauss(y - (93 + .29 * dx), 4.8)
    cheek = 5.4 * _gauss(dx - 29, 10.6) * _gauss(y - (132 + .14 * dx), 8.5)
    cheek += 1.6 * _gauss(dx - 35, 7.8) * _gauss(y - 145, 13.5)
    relief = orbital - ocular - lids + fold - brow - cheek
    relief += 1.25 * _gauss(dx - 32, 7.5) * _gauss(y - 162, 12)
    # The cheek turns into a distinct, softer plane at the ramus and beard.
    relief -= 1.6*_gauss(dx-23,8)*_gauss(y-(183.5+.32*(dx-23)),6)
    # One continuous bridge, bulb and alar plane, including the hollows just
    # below the bulb. Only the central septum owns the measured nose profile.
    nose_width = 3.8 + 3.9 * _gauss(y - 144.7, 7.4)
    nose = (profile - near) * _gauss(x, nose_width) * (1-ease((y-157)/6))
    wings = 6.3 * _gauss(dx - 10.4, 3.7) * _gauss(y - 146.3, 4.6)
    alar_crease = 1.05 * _gauss(dx - 14.7, 1.4) * _gauss(y - 147.2, 4.2)
    nostrils = 2.15 * _gauss(dx - 8.4, 1.75) * _gauss(y - 151.2, 1.2)
    septum = 1.65 * _gauss(x, 2.8) * _gauss(y - 151.6, 3.2)
    philtrum_columns = 1.7 * _gauss(dx - 3.1, 1.45) * _gauss(y - 160.6, 3.7)
    philtrum_groove = .75 * _gauss(x, 1.4) * _gauss(y - 160.4, 3.3)
    relief += nose - wings + alar_crease + nostrils - septum
    relief += philtrum_groove - philtrum_columns
    fold_line = 15.3 + .59 * (y - 147)
    fold_gate = ease((y - 143) / 5) * (1 - ease((y - 163) / 6))
    relief += .9 * _gauss(dx - fold_line, 1.7) * fold_gate
    relief -= .75 * _gauss(dx - fold_line - 3.3, 3.1) * fold_gate
    # The moustache grows out of the upper-lip surface. Taper its two swept
    # lobes into the muzzle so profile highlights follow the curl.
    left_right = (1 - ease((dx - 28) / 5.3)) * (.22 + .78 * ease(dx / 5))
    top, bottom = _whisker_boundary(dx)
    half_height = np.maximum(1.3,.33*(bottom-top))
    beard_volume = (4.1 + 2.2*_gauss(dx-11,7.5) + 1.2*_gauss(dx-26,4))
    beard_volume *= _gauss(y-(top+bottom)*.5, half_height)
    mouth_edge = np.maximum(0, 1 - (dx/28)**2)**1.25
    muzzle = 1.1 * _gauss(x, 19) * _gauss(y - 165.7, 8)
    cupid = 1.05 * _gauss(dx - 5.2, 3) - .2 * _gauss(x, 2)
    upper_lip = (2.1+cupid) * _gauss(y - lip + 1.25, 1.15)
    lower_lip = 3.65 * _gauss(y - lip - 1.85, 1.65)
    lower_lip *= .75+.25*_gauss(x, 13)
    parting = 1.2 * _gauss(y - lip, .48)
    corners = .7 * _gauss(dx - 26.2, 2) * _gauss(y - lip, 1.5)
    mental_fold = .7 * _gauss(dx, 11) * _gauss(y - 175.8, 2.6)
    chin = 2.05 * _gauss(dx, 16) * _gauss(y - 192, 6.5)
    relief += (parting - upper_lip - lower_lip) * mouth_edge + corners
    relief += mental_fold - chin - muzzle
    relief -= beard_volume * left_right
    return np.stack((center+x, y, s + relief*frontal + 5.5*under_hat*frontal), axis=-1)


def _angular_stations(rows, angle, center):
    points = _sample_rows(rows, np.abs(angle))
    points[..., 0] = center + np.sign(angle) * points[..., 0]
    return points


def _bezier(p0, p1, p2, p3, t):
    return (1-t)**3*p0 + 3*(1-t)**2*t*p1 + 3*(1-t)*t**2*p2 + t**3*p3


def _face_surface(a, v, center):
    angle = _face_angle(a)
    co, sn = np.cos(angle), np.sin(angle)
    front = np.maximum(co, 0)
    jaw = _angular_stations(MANDIBLE, angle, center)
    throat = _angular_stations(UPPER_NECK, angle, center)
    h = np.interp(v / HEAD_FRACTION * (len(HEIGHTS)-1), np.arange(len(HEIGHTS)), HEIGHTS)
    lower = np.clip((h-155)/(HEIGHTS[-1]-155), 0, 1)
    face_height = np.where(h > 155, 155 + lower*(jaw[..., 1]-155), h)
    head = _head_at_height(angle, face_height, center)
    old_border = _head_at_height(angle, jaw[..., 1], center)
    head += (jaw-old_border) * lower[..., None]**2
    # The mandibular body meets the cheek in a broad masseter plane. Its
    # posterior width persists under the ear instead of tapering into the chin.
    masseter = _gauss(np.abs(angle)-1.30, .28) * np.sin(np.pi*lower)**2
    head[..., 0] += np.sign(angle) * 1.7*masseter
    head[..., 2] += 1.8*masseter

    t = np.clip((v-HEAD_FRACTION)/(1-HEAD_FRACTION), 0, 1)
    underside = np.clip(t/.34, 0, 1)[..., None]
    inset = throat-jaw
    p1 = jaw + .13*inset
    p1[..., 1] += 1.8
    p2 = throat - .27*inset
    p2[..., 1] += 1.2*front
    floor = _bezier(jaw, p1, p2, throat, underside)

    descent = np.clip((t-.34)/.66, 0, 1)[..., None]
    collar = np.stack((center+40*sn, 230+16*front, 787-35*co), axis=-1)
    n1 = throat + np.stack((2*sn, 7+4*front, .8*co), axis=-1)
    n2 = collar - np.stack((6*sn, 12+4*front, -1.5*co), axis=-1)
    neck = _bezier(throat, n1, n2, collar, descent)
    # Sternomastoid volume runs from the ear base toward the clavicular
    # insertion, with a soft anterior groove at the larynx.
    ridge_angle = 1.47-.77*descent[..., 0]
    ridge = 1.9*_gauss(np.abs(angle)-ridge_angle, .19)*np.sin(np.pi*descent[..., 0])**2
    neck[..., 0] += np.sign(angle)*ridge
    neck[..., 2] -= ridge*front
    neck[..., 2] += 1.4*front**7*np.sin(np.pi*descent[..., 0])**2
    lower_head = np.where((t < .34)[..., None], floor, neck)
    return tuple(np.moveaxis(np.where((t > 0)[..., None], lower_head, head), -1, 0))


def _skin_color(a, y, x, s):
    """Smooth skin pigment wraps across the face, jaw, ears and neck."""
    cheek = _gauss(np.abs(x) - 29, 17) * _gauss(y - 140, 24) * ease((781 - s) / 31)
    temple = cheek * ease((.84 - np.cos(a)) / .55)
    nose = _gauss(x, 12) * _gauss(y - 139, 16) * ease((712 - s) / 24)
    under = ease((y - 181) / 28) * (.2 + .64 * ease((s - 728) / 43))
    return (np.array([219, 169, 134], dtype=float) +
            cheek[..., None] * [27, 13, 12] +
            temple[..., None] * [20, 16, 20] +
            nose[..., None] * [13, -18, -16] -
            under[..., None] * [25, 28, 24] -
            (1 - np.cos(a))[..., None] * [6, 7, 7])


def _face_paint(c, a, v, x, y, s):
    dx = x - c.spec["front"]
    angle = _face_angle(a)
    co = np.cos(angle)
    skin = _skin_color(angle, y, dx, s)
    color = skin
    source = c.sample(x, y)
    eye, upper, lower, lip, _ = _landmarks(dx)
    face = ease((co - .22) / .55)
    eye_detail = ((1 - ease((np.abs(eye) - .88) / .31)) *
                  ease((y - upper + 2.6) / 2.15) * (1 - ease((y - lower - .2) / 2.8)))
    brow_center = 91.4 + .18*(np.abs(dx)-12) + .009*(np.abs(dx)-12)**2
    brow = 1 - ease((np.abs(y-brow_center) - 4.6) / 2.2)
    brow *= ease((np.abs(dx) - 10) / 3) * (1 - ease((np.abs(dx) - 34) / 7))
    ink = 1 - ease((source[..., 0] - 104) / 73)
    soft_ink = (1 - ease((source[..., 0] - 139) / 68)) * _gauss(y - 122, 17)
    valid_skin = ease((source[..., 0] - source[..., 2] - 26) / 31)
    # Retain the approved eye color and narrow linework from the frontal
    # drawing. The adjoining UVs share the same pigment, including at grazing angles.
    color = _mix(color, source, face * np.maximum(.26 * valid_skin, .39 * soft_ink))
    features = np.maximum(eye_detail, brow * ink * 1.4).clip(0, 1)
    color = _mix(color, source, face * features)
    red = _gauss(y - 147, 9) * _gauss(dx, 8.2) * ease((725 - s) / 22)
    color = _mix(color, np.array([230, 149, 113]), red * .47)
    nostril = _gauss(np.abs(dx) - 7.7, 2) * _gauss(y - 151.7, 1.3) * face
    color = _mix(color, np.array([118, 67, 47]), .76 * nostril)

    distance = np.abs(dx)
    beard_y = 177 - 20 * ease((distance - 17) / 21)
    beard = ease((y - beard_y) / 15.5) * ease((791 - s) / 29)
    beard *= ease((distance - 17) / 13) + (1 - ease((distance - 17) / 13)) * ease((y - 175) / 10)
    color = _mix(color, np.array([156, 136, 109]), beard * .45)
    # Irregular follicle dots on the jaw wrap through the side plane. Use
    # repeatable cell offsets to avoid projected line breaks at the temples.
    u = a * 15.8 + .29 * np.sin(.69*y)
    w = y / 2.35 + .4 * np.sin(a*18 + 1.7)
    cell_u, cell_w = np.floor(u), np.floor(w)
    phase = cell_u * 23.71 + cell_w * 31.73
    dot = _gauss(u - cell_u - .5 - .26*np.sin(phase), .115)
    dot *= _gauss(w - cell_w - .5 - .28*np.cos(phase * 1.83), .16)
    color = _mix(color, np.array([89, 75, 61]), beard * dot * (.39 + .22 * np.sin(phase)))

    mouth = (1 - ease((distance - 22) / 8)) * face
    vermilion = _gauss(y - lip - 1.6, 1.42) * mouth
    division = _gauss(y - lip, .59) * mouth
    color = _mix(color, np.array([190, 131, 108]), vermilion * .50)
    color = _mix(color, np.array([87, 54, 40]), division * .73)
    # Pigment over the raised moustache includes the reference's irregular rim,
    # but high values on the face never become painted lights on the hair.
    top, bottom = _whisker_boundary(distance)
    moustache = ease((y-top+.8)/1.6) * (1-ease((y-bottom+.8)/1.6))
    moustache *= (1 - ease((distance - 30) / 4)) * face
    strands = (np.sin(2.4*dx + 1.8*y + .11*dx**2) + np.cos(1.2*dx + 3.8*y)) * 2.3
    grain = strands + .29 * np.clip(source[..., 0]-95, -44, 74)
    shaded_root = .66 + .34*ease((distance-2)/8)
    fringe = np.array([99, 84, 70])*shaded_root[..., None] + grain[..., None]*[1, .89, .80]
    color = _mix(color, fringe, moustache)
    neck = ease((v-HEAD_FRACTION)/.07)
    color = _mix(color, skin, neck)
    return color


def _ear(c, sign):
    # The helix folds forward around the concha. The earlobe lies closer to
    # the ramus than the upper rim, and the buried side closes inside the skull.
    rim = np.array([
        (49, 121, 783), (54, 121, 790), (59, 125, 798), (60.5, 132, 802),
        (59, 142, 800), (55, 150, 796), (50, 157, 787), (45, 159, 781),
        (42.5, 154, 776), (43, 147, 775), (44.5, 140, 777), (45, 130, 777),
    ])
    center = np.array([47, 139, 786])

    def ear(a, v):
        t = (sign * a % (2 * np.pi)) * len(rim) / (2 * np.pi)
        i = t.astype(int)
        f = (t - i)[..., None]
        p, q, r, s = [rim[(i + j) % len(rim)] for j in (-1, 0, 1, 2)]
        edge = .5 * (2*q + (r-p)*f + (2*p-5*q+4*r-s)*f**2 + (s-p+3*q-3*r)*f**3)
        radius = .025 + .975 * np.sin(np.pi * v)
        x, y, side = np.moveaxis(center + (edge-center)*radius[..., None], -1, 0)
        outer = 2.45 * _gauss(radius - .78, .15) * ease((.56 - v) / .16)
        tragus = 1.8 * _gauss(side - 779, 2.4) * _gauss(y - 137, 4.2)
        bowl = 2.6 * _gauss(side-788, 3.5) * _gauss(y-139, 6.5) * ease((.57-v)/.28)
        x += 3.0 + outer + tragus - bowl - 23 * ease((v - .46) / .48)
        return c.spec["front"] + sign*x, y, side

    def pigment(a, v, x, y, s):
        skin = _skin_color(np.full_like(a, np.pi/2), y, x-c.spec["front"], s)
        concha = _gauss(s-788, 4.6) * _gauss(y-139, 7.5) * ease((.55-v)/.28)
        return _mix(skin, np.array([157, 101, 75]), concha * .75)

    _rings(c, "Ear", ear, None, (40, 24), (160, 112), pigment)


def build_face(c):
    def surface(a, v):
        return _face_surface(a, v, c.spec["front"])

    def painter(a, v, x, y, s):
        return _face_paint(c, a, v, x, y, s)

    spans = len(HEIGHTS)-1+NECK_SPANS
    _rings(c, "Head", surface, None, (108, spans), (768, 464), painter)
    part = c.parts[-1]
    length = np.maximum(0, (part.uv[:, 1]-HEAD_FRACTION)/(1-HEAD_FRACTION))
    part.joints, part.weights = c.weights(length, ["Head", (.36,.31,"Neck"), (.87,.13,"Chest")])
    for sign in (-1, 1):
        _ear(c, sign)


def collar_skin(c, a, x, y, s, color):
    """The small opening below the bare neck uses the adjoining skin pigment."""
    distance = np.abs(x-c.spec["front"])
    width = np.interp(y, [205, 214, 224, 233], [27, 27, 19, 7])
    bare = ((1-ease((distance-width)/7)) * ease((233-y)/8) *
            ease((np.cos(a)-.34)/.31))
    skin = _skin_color(a, y, x-c.spec["front"], s)
    return _mix(color, skin, bare)
