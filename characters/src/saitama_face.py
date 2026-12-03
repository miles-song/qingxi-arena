"""Calibrated continuous face and embedded eyes for the resolved head sheet."""
import numpy as np
from PIL import Image

from body_continuity import _hermite
from geometry import Part, ease


HEIGHTS = np.r_[20.4+54.6*np.linspace(0, 1, 37)**1.6,
                np.linspace(75, 99, 33)[1:],
                np.linspace(99, 123, 37)[1:],
                np.linspace(123, 138, 33)[1:],
                np.linspace(138, 153.5, 25)[1:],
                np.linspace(153.5, 170, 34)[1:],
                np.linspace(170, 192, 34)[1:]]
RESOLUTION = (112, len(HEIGHTS) - 1)
HEAD_ROWS = np.array([
    (20.4,.25,771,772),(22,13.5,755.5,789),(26,23,743.5,801),
    (35,35,730.5,813),(45,41.5,723.5,819),(56,45.5,719,822),
    (69,47,717.5,822.5),(80,46.5,717.5,822.5),(87,45.3,719,821.6),
    (95,44,721.5,820),(102,42,719,819.4),(111,39.5,714.7,819),
    (115.5,37.7,713.4,818),(119.5,35.8,719.3,817),
    (128,35.2,721.3,816),(132,34.5,723,815.5),(140,33.2,726.5,815),
    (147,32.1,728.1,814.7),(151,31.5,730,814.4),
    (152.1,31.3,731.8,814.2),(153.5,31.1,734,814),
    (154.5,30.9,742,814),(156,30.1,751.5,814),(159,28.4,753.6,814),
    (163,26.5,754,814),(170,27.7,754,813.6),
    (178,31,755,812),(192,22,750,802)])
CHEEK_PROFILE = HEAD_ROWS[:, 2].copy()
CHEEK_PROFILE[10:16] = [722.5, 723.3, 723.7, 724.1, 724.4, 725.0]
ANGLE_INPUT = [-np.pi, -np.pi/2, -.30*np.pi, 0, .30*np.pi, np.pi/2, np.pi]
ANGLE_OUTPUT = [-np.pi, -np.pi/2, -.46, 0, .46, np.pi/2, np.pi]
EYE_INNER = 11.1
EYE_WIDTH = 21.5
PUPIL_X = 20.14
PUPIL_H = 87.2


def _gauss(value, width):
    return np.exp(-.5 * (value / width) ** 2)


def face_parameters(a, v):
    """Keep enough samples around the lids, nasal walls and closed lips."""
    angle = np.interp(a, ANGLE_INPUT, ANGLE_OUTPUT)
    height = np.interp(v * (len(HEIGHTS)-1), np.arange(len(HEIGHTS)), HEIGHTS)
    return angle, height


def mouth_landmarks(x):
    seam = 128.12 + .76*(x/10.9)**2 - .06*_gauss(x, 2.6)
    width = 1 - ease((np.abs(x) - 9.3) / 2.0)
    return seam, width


def eye_landmarks(x):
    """Eye opening measured from the approved determined-expression front."""
    u = np.clip((np.abs(x) - EYE_INNER) / EYE_WIDTH, 0, 1)
    arc = np.maximum(0, np.sin(np.pi*u))
    corner = 87.55 - 2.29*u
    return u, corner-3.20*arc**.70, corner+9.70*arc**.48


def brow_landmarks(x):
    u = np.clip((np.abs(x) - 8.2)/25.8, 0, 1)
    along = np.array([0, .25, .50, .75, 1])
    row = np.array([79.2, 77.1, 75.35, 74.45, 75.65])
    height = _hermite(along, row[:, None], u.ravel()).reshape(u.shape)
    return u, height


def brow_width(u):
    return .08+1.52*(1-u)**.70


def surface(a, v, centre):
    angle, h = face_parameters(a, v)
    rows = HEAD_ROWS
    measured = _hermite(rows[:, 0], rows[:, 1:], h.ravel()).reshape(*h.shape, 3)
    w, _, far = np.moveaxis(measured, -1, 0)
    baseline = _hermite(rows[:, 0], CHEEK_PROFILE[:, None], h.ravel()).reshape(h.shape)
    crown = np.sqrt(np.maximum(0, 1-((h-72.0)/51.6)**2))
    crown = np.maximum(crown, .0035)
    crown_mix = 1-ease((h-57)/12)
    w = w*(1-crown_mix)+47.0*crown*crown_mix
    baseline = baseline*(1-crown_mix)+(772.5-55.5*crown)*crown_mix
    far = far*(1-crown_mix)+(772.5+50.7*crown)*crown_mix
    nape_h = np.array([57, 68, 78, 90, 104, 120, 140, 158, 170, 178, 192])
    nape_s = np.array([821.9, 822.65, 822.45, 821.5, 819.6, 817.15,
                       814.75, 813.65, 813.0, 812.0, 802.0])
    nape = _hermite(nape_h, nape_s[:, None],
                    np.clip(h, 57, 192).ravel()).reshape(h.shape)
    nape_mix = ease((h-57)/11)
    far = far*(1-nape_mix)+nape*nape_mix
    # Place one longitudinal column on the measured mandibular corner.
    # This keeps the steep ramus continuous instead of stepping across rows.
    target_h = np.array([106.5, 111.0, 116.4, 123.5, 130.3, 133.0,
                         137.5, 141.9, 146.1, 150.25, 151.9, 152.5])
    target_s = np.array([783, 778, 775.2, 773, 770.5, 768,
                         761, 753, 744, 735, 731, 726.5])
    edge_side = _hermite(target_h, target_s[:, None],
                         np.clip(h, target_h[0], target_h[-1]).ravel()).reshape(h.shape)
    unprojected = edge_side+8*ease((780-edge_side)/48)
    unprojected = edge_side+8*ease((780-unprojected)/48)
    corner_angle = np.arccos(np.clip(1-2*(unprojected-baseline)/(far-baseline), -.99, .99))
    angular_mix = ease((h-105)/10)*ease((154-h)/6)
    angle += np.sign(angle)*np.sin(angle)**2*(corner_angle-.5*np.pi)*angular_mix
    co, sn = np.cos(angle), np.sin(angle)
    x = w*sn
    lateral = 1-np.maximum(co, 0)
    jaw = ease((h-108)/36)
    x *= 1 + .025*jaw*np.maximum(co, 0)*lateral
    front = ease(co/.7)
    s = baseline + .5*(far-baseline)*(1-co)
    # A tapered anterior jaw and a full posterior neck meet as two volumes.
    # The jaw's posterior extent rises toward the ear. This produces the
    # oblique mandibular border without folding a latitude through the cheek.
    section_h = np.array([100, 110, 120, 128, 133, 140, 147, 151,
                          153.5, 156, 159, 163, 170, 178, 192])
    section_rows = np.array([
        [42.6, 819.5, 41.0, 752.0], [39.5, 818.5, 38.0, 752.0],
        [35.0, 803.0, 35.2, 752.0], [32.0, 791.0, 33.4, 752.5],
        [29.0, 784.0, 32.5, 753.0], [24.0, 775.0, 31.8, 753.3],
        [18.0, 767.0, 31.5, 753.5], [13.3, 764.0, 31.4, 753.7],
        [9.0, 761.0, 31.4, 753.8], [4.2, 759.0, 31.4, 753.9],
        [3.0, 757.0, 31.45, 754.0], [.1, 755.0, 31.55, 754.0],
        [.1, 756.0, 31.8, 754.0], [.1, 757.0, 33.0, 755.0],
        [.1, 752.0, 22.0, 750.0]])
    section = _hermite(section_h, section_rows,
                       np.clip(h, 100, 192).ravel()).reshape(*h.shape, 4)
    jaw_width, jaw_rear, neck_width, neck_front = np.moveaxis(section, -1, 0)
    jaw_radius = np.maximum((jaw_rear-baseline)*.5, .1)
    jaw_centre = (jaw_rear+baseline)*.5
    jaw_squared = jaw_width**2*(1-((s-jaw_centre)/jaw_radius)**2)
    jaw_squared = np.where(h >= 163, -1e5, jaw_squared)
    neck_radius = (far-neck_front)*.5
    neck_centre = (far+neck_front)*.5
    # The anterior throat is narrower than the posterior cervical muscles.
    # Its maximum transverse width stays behind the mandibular angle.
    anterior_neck = _gauss(s-769.0, 9.5)*ease((h-103)/26)*ease((186-h)/16)
    neck_squared = (neck_width*(1-.215*anterior_neck))**2*(1-((s-neck_centre)/neck_radius)**2)
    # Paired front/profile landmarks from the approved portrait define the
    # actual mandibular border. At the gonion the lateral cheek rolls onto
    # the oblique inferior bony plane. The separate neck volume joins beneath.
    guide_side = np.array([722, 726.5, 731, 735, 744, 753, 761, 768,
                           770.5, 773, 775.2, 778, 783])
    guide_profile = np.array([
        [150.0, 4.4], [152.5, 6.6], [151.9, 7.9], [150.25, 10.3],
        [146.1, 15.3], [141.9, 19.8], [137.5, 24.25], [133.0, 28.4],
        [130.3, 30.2], [123.5, 33.4], [116.4, 35.8], [111.0, 37.6],
        [106.5, 39.2]])
    projected_side = s-8.0*ease((780-s)/48)
    border = _hermite(guide_side, guide_profile,
                      np.clip(projected_side, 722, 783).ravel()).reshape(*h.shape, 2)
    below = h-border[..., 0]
    edge_radius = 1.1
    rounded = .5*(below+np.sqrt(below**2+edge_radius**2))
    angular_width = np.maximum(0, border[..., 1]-.20*below-1.58*(rounded-.5*edge_radius))
    inner_body = .66*np.sqrt(np.maximum(jaw_squared, 0))
    angular_width = .5*(angular_width+inner_body+np.sqrt((angular_width-inner_body)**2+.40**2))
    plane_mix = (ease((projected_side-741)/10)*ease((782-projected_side)/7)*
                 ease((h-106)/15)*ease((below+10)/8)*ease((s-baseline)/5))
    jaw_squared = jaw_squared*(1-plane_mix)+angular_width**2*plane_mix
    smoothing = 36*ease((s-baseline)/6)*ease((far-s)/6)+1e-6
    blend = np.clip(.5+.5*(jaw_squared-neck_squared)/smoothing, 0, 1)
    combined = (neck_squared*(1-blend)+jaw_squared*blend+
                smoothing*blend*(1-blend))
    lower_x = np.sqrt(np.maximum(combined, 0))*np.sign(sn)
    lower_mix = ease((h-100)/15)
    x = x*(1-lower_mix)+lower_x*lower_mix
    # A continuous bridge, tip and alar base avoid the old sharp nasal pit.
    nasal_rows = np.array([88, 93, 98, 104, 110, 113, 115, 117, 119, 122, 125], float)
    nasal_projection = np.array([0, .9, 2.75, 5.1, 7.3, 8.25, 7.85, 5.9, 3.25, .9, 0], float)
    projection = _hermite(nasal_rows, nasal_projection[:, None],
                          np.clip(h, 88, 125).ravel()).reshape(h.shape)
    nasal_width = 3.7 + 2.35*_gauss(h-114.6, 5.0)
    # Dorsum, paired side walls and a rounded tip have separate section
    # slopes, with continuous tangents where those planes meet.
    nasal_section = np.array([0, .25, .50, .75, 1, 1.3])
    section_depth = np.array([1, .95, .64, .25, .04, 0])
    cross = _hermite(nasal_section, section_depth[:, None],
                     np.clip(np.abs(x)/nasal_width, 0, 1.3).ravel()).reshape(x.shape)
    s -= projection*cross*front
    s -= .58*_gauss(np.abs(x)-4.5, 2.2)*_gauss(h-116.8, 2.5)*front
    s -= .75*_gauss(x, 1.45)*_gauss(h-119.2, 1.9)*front
    s += .33*_gauss(np.abs(x)-3.55, .73)*_gauss(h-115.8, .62)*front
    # The orbit is shallow. The brow and malar planes contain the eye shell.
    orbit = _gauss(np.abs(x)-20.8, 12.5)*front
    s += .34*orbit*_gauss(h-88.5, 7.8)
    u, top, bottom = eye_landmarks(x)
    eye_gate = ease(u/.18)*ease((1-u)/.18)*front
    s -= eye_gate*(.54*_gauss(h-top, 1.8)
                   + .24*_gauss(h-bottom+.05, 2.2))
    s -= eye_gate*.44*_gauss(h-top+1.25, .95)
    s += eye_gate*.31*_gauss(h-top+3.1, .57)
    s -= eye_gate*.30*_gauss(h-bottom-.9, 1.45)
    u, brow = brow_landmarks(x)
    s -= 2.2*ease(u/.20)*ease((1-u)/.30)*_gauss(h-brow,3.9)*front
    furrow = 4.8-.23*(h-78.0)
    s += .46*_gauss(np.abs(x)-furrow, .90)*_gauss(h-76.7, 3.0)*front
    s -= .30*_gauss(np.abs(x)-furrow-1.6, 1.40)*_gauss(h-77.2, 3.9)*front
    s -= .82*_gauss(np.abs(x)-26.5, 11.8)*_gauss(h-105, 10.1)*front
    # Restrained, closed lips wrap around the muzzle. Their seam is only
    # 0.15 mm behind the adjoining lip, with a soft lower vermilion roll.
    seam, width = mouth_landmarks(x)
    lip_width = _gauss(x, 8.8) * width
    s -= .44*_gauss(x, 14.0)*_gauss(h-127.8, 6.7)*front
    upper = 1.32*_gauss(h-seam+.97, .90)
    lower = .65*_gauss(h-seam-1.30, 1.68)
    s += (.32*_gauss(h-seam, .30)-upper-lower)*lip_width*front
    s += .36*_gauss(x, 7.0)*_gauss(h-132.6, 1.65)*front
    s -= 1.00*_gauss(x, 14.0)*_gauss(h-145.5, 6.2)*front
    centre_offset = ease((h-170)/8)
    x += centre_offset
    return centre+x, h, s


def face_at(x, h):
    """Evaluate the skin at a facial landmark in the shared source units."""
    shape = np.broadcast_arrays(np.asarray(x, float), np.asarray(h, float))
    x, h = shape
    width = _hermite(HEAD_ROWS[:, 0], HEAD_ROWS[:, 1:2], h.ravel()).reshape(h.shape)
    angle = np.arcsin(np.clip(x/width, -.99, .99))
    a = np.interp(angle, ANGLE_OUTPUT, ANGLE_INPUT)
    v = np.interp(h, HEIGHTS, np.arange(len(HEIGHTS))) / (len(HEIGHTS)-1)
    return surface(a, v, 0)


def _eyelid(character, tag, sign, lower, skin_color):
    u, v = np.meshgrid(np.linspace(.001, .999, 49), np.linspace(0, 1, 7))
    x = sign*(EYE_INNER+EYE_WIDTH*u)
    _, top, bottom = eye_landmarks(x)
    edge = bottom if lower else top
    extension = np.sin(np.pi*u)**.7
    spread = 1.8 if lower else 2.4
    overlap = .24 if lower else .48
    h = edge + (1 if lower else -1)*extension*(spread-(spread+overlap)*v)
    _, _, depth = face_at(x, h)
    depth -= extension*(.34*np.sin(np.pi*v)+.42*ease(v))
    xyz = character.xyz(character.spec["front"]+x, h, depth).reshape(-1, 3)
    uv = np.stack((u, v), axis=-1).reshape(-1, 2)
    a = np.arange(6*49).reshape(6, 49)[:, :-1].ravel()
    b = a+49
    faces = np.vstack((np.stack((a, b, a+1), 1),
                       np.stack((a+1, b, b+1), 1)))
    if (sign < 0) != lower:
        faces = faces[:, ::-1]
    joints, weights = character.weights(np.zeros(len(xyz)), ["Head"])
    tu, tv = np.meshgrid(np.linspace(0, 1, 256), np.linspace(0, 1, 64))
    colors = np.ones((*tu.shape, 3))*skin_color
    line = ease((tv-.79)/.16)*ease(tu/.035)*ease((1-tu)/.035)
    colors += (np.array([69, 44, 31])-colors)*(line*(.28 if lower else .92))[..., None]
    name = "Eyelid."+tag+(".lower" if lower else ".upper")
    character.parts.append(Part(name, xyz, faces, uv, joints, weights,
                                Image.fromarray(np.uint8(np.clip(colors, 0, 255)))))


def _brow(character, tag, sign, skin_color):
    u, v = np.meshgrid(np.linspace(.008, .992, 49), np.linspace(0, 1, 7))
    x = sign*(8.2+25.8*u)
    _, centre = brow_landmarks(x)
    halfwidth = brow_width(u)
    h = centre+(2*v-1)*halfwidth
    _, _, depth = face_at(x, h)
    depth -= .025+.12*np.sin(np.pi*v)*np.sin(np.pi*u)**.4
    xyz = character.xyz(character.spec["front"]+x, h, depth).reshape(-1, 3)
    uv = np.stack((u, v), axis=-1).reshape(-1, 2)
    a = np.arange(6*49).reshape(6, 49)[:, :-1].ravel()
    b = a+49
    faces = np.vstack((np.stack((a, b, a+1), 1),
                       np.stack((a+1, b, b+1), 1)))
    if sign < 0:
        faces = faces[:, ::-1]
    joints, weights = character.weights(np.zeros(len(xyz)), ["Head"])
    tu, tv = np.meshgrid(np.linspace(0, 1, 256), np.linspace(0, 1, 64))
    hair = 2*np.sin(93*tu+17*tv)+np.sin(179*tu-11*tv)
    pigment = np.array([70, 58, 52])+hair[..., None]*[1, .8, .55]
    feather = ease((1-np.abs(2*tv-1))/.22)*ease(tu/.035)*ease((1-tu)/.045)
    colors = np.asarray(skin_color)+(pigment-skin_color)*feather[..., None]
    texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))
    character.parts.append(Part("Brow."+tag, xyz, faces, uv, joints, weights, texture))


def _ear(character, part):
    """An outer helix, branched antihelix, concha and tragus share one shell."""
    columns = 97
    u, v = np.meshgrid(np.linspace(0, 1, columns), np.linspace(0, 1, 33))
    part.uv = np.stack((u, v), axis=-1).reshape(-1, 2)
    a, v = (part.uv[:, 0]-.5)*2*np.pi, part.uv[:, 1]
    edge = np.array([(785,81),(791,84),(794,90),(795,97),(793,104),
                     (789,111),(784,116.7),(778,116),(778,111.5),(780,105),
                     (779,98),(777,94),(776,89),(779,84)], float)
    t = (a % (2*np.pi))*len(edge)/(2*np.pi)
    index, f = t.astype(int), (t-t.astype(int))[:, None]
    before, first, second, after = [edge[(index+j) % len(edge)] for j in (-1, 0, 1, 2)]
    rim = .5*(2*first+(-before+second)*f
              +(2*before-5*first+4*second-after)*f*f
              +(-before+3*first-3*second+after)*f*f*f)
    radius = .025+.975*np.sin(np.pi*v)
    s = 785+(rim[:, 0]-785)*radius
    h = 99+(rim[:, 1]-99)*radius
    base = _hermite(np.array([81,85,95,105,112,117]),
                    np.array([42,43.6,43.2,42.3,41.3,40.0])[:, None],
                    np.clip(h,81,117).ravel()).reshape(h.shape)
    helix = 5.6*_gauss(radius-.85, .105)
    antihelix = 4.2*_gauss(radius-.49, .12)*ease((111-h)/9)*ease((s-778.5)/4)
    branch = 2.60*_gauss(s-782, 1.35)*_gauss(h-90.5, 3.8)*(1-ease((radius-.78)/.18))
    concha = -3.2*_gauss(radius-.27, .17)
    tragus = 3.35*_gauss(s-779.5, 1.55)*_gauss(h-100.5, 3.2)
    antitragus = 1.85*_gauss(s-782, 1.8)*_gauss(h-110, 2.8)
    front = .25+helix+antihelix+branch+concha+tragus+antitragus
    rim_depth = .25+5.6*_gauss(.15, .105)
    rear = rim_depth-(rim_depth+12.0)*ease((v-.5)/.5)
    sign = np.sign(np.mean(part.xyz[:, 0]))
    x = sign*(base+np.where(v <= .5, front, rear))
    # Rotate the pinna outward around its root. Its open bowl is visible
    # from the front as well as in profile, as in the approved head turn.
    x += sign*.62*(s-782)
    s -= .56*(np.abs(x)-42)
    xyz = character.xyz(character.spec["front"]+x, h, s)
    cap_top = xyz[:columns-1].mean(axis=0)
    cap_bottom = xyz[-columns:-1].mean(axis=0)
    part.xyz = np.vstack((xyz, cap_top, cap_bottom))
    part.uv = np.vstack((part.uv, [.5, 0], [.5, 1]))
    a = np.arange(32*columns).reshape(32, columns)[:, :-1].ravel()
    b = a+columns
    faces = np.vstack((np.stack((a, b, a+1), 1),
                       np.stack((a+1, b, b+1), 1)))
    top = np.arange(columns-1)
    bottom = 32*columns+top
    faces = np.vstack((faces, np.stack((np.full(columns-1, len(xyz)), top, top+1), 1),
                       np.stack((np.full(columns-1, len(xyz)+1), bottom+1, bottom), 1)))
    part.faces = faces
    part.joints, part.weights = character.weights(np.zeros(len(part.xyz)), ["Head"])
    # Mirroring a closed ear reverses its orientation.
    triangles = part.xyz[part.faces]
    volume = np.sum(triangles[:, 0]*np.cross(triangles[:, 1], triangles[:, 2]))/6
    if volume < 0:
        part.faces = part.faces[:, ::-1]


def build_details(character, skin_color):
    """Create embedded, curved ocular surfaces with one Head influence."""
    character.parts[:] = [part for part in character.parts if part.name != "Neck"]
    head = next(part for part in character.parts if part.name == "Head")
    heights = character.spec["floor"]-head.xyz[:, 1]/character.scale
    neck_height = character.spec["skeleton"][3]
    head.joints, head.weights = character.weights(
        heights, ["Head", (neck_height, 13, "Neck"), (neck_height+25, 8, "Chest")])
    for part in character.parts:
        if part.name == "Ear":
            _ear(character, part)
    for tag, sign in (("R", -1), ("L", 1)):
        u, v = np.meshgrid(np.linspace(.001, .999, 49), np.linspace(0, 1, 17))
        x = sign*(EYE_INNER+EYE_WIDTH*u)
        along, top, bottom = eye_landmarks(x)
        h = top+(bottom-top)*v
        _, _, depth = face_at(x, h)
        convexity = np.sin(np.pi*u)**.8 * np.sin(np.pi*v)
        depth -= .10 + 1.55*convexity
        xyz = character.xyz(character.spec["front"]+x, h, depth).reshape(-1, 3)
        uv = np.stack((u, v), axis=-1).reshape(-1, 2)
        a = np.arange(16*49).reshape(16, 49)[:, :-1].ravel()
        b = a+49
        faces = np.vstack((np.stack((a, b, a+1), 1),
                           np.stack((a+1, b, b+1), 1)))
        if sign < 0:
            faces = faces[:, ::-1]
        joints, weights = character.weights(np.zeros(len(xyz)), ["Head"])
        tu, tv = np.meshgrid(np.linspace(0, 1, 384), np.linspace(0, 1, 192))
        tx = EYE_INNER+EYE_WIDTH*tu
        _, upper, lower = eye_landmarks(tx)
        th = upper+(lower-upper)*tv
        colors = np.ones((*tu.shape, 3))*[249, 241, 223]
        iris = np.hypot((tx-PUPIL_X)/2.22, (th-PUPIL_H)/2.26)
        ring = ease((1.07-iris)/.12)
        pupil = ease((.94-iris)/.10)
        pigment = np.array([48, 47, 39])*(1-pupil[..., None])
        pigment += np.array([22, 24, 21])*pupil[..., None]
        colors += (pigment-colors)*ring[..., None]
        catchlight = np.exp(-.5*((tx-PUPIL_X+.55)/.31)**2-.5*((th-PUPIL_H+.6)/.31)**2)
        colors += (np.array([213, 213, 200])-colors)*(catchlight*ring*.77)[..., None]
        # The upper lash line is carried by the curved ocular surface and
        # terminates at the same inner and outer canthi as the skin margin.
        ends = ease(tu/.045)*ease((1-tu)/.045)
        upper_line = np.exp(-.5*((th-upper)/.30)**2)*ends
        lower_line = np.exp(-.5*((lower-th)/.16)**2)*ends*.70
        colors += (np.array([62, 45, 33])-colors)*(upper_line+lower_line)[..., None]
        texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))
        character.parts.append(Part("Eye."+tag, xyz, faces, uv, joints, weights, texture))
        _eyelid(character, tag, sign, False, skin_color)
        _eyelid(character, tag, sign, True, skin_color)
        _brow(character, tag, sign, skin_color)
