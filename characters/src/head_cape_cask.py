"""Head-local meshes traced in the front (x, y) and profile (s, y) sheet planes."""
import numpy as np
from PIL import Image

from geometry import Part, ease


TAU = np.pi * 2

def _rings(c, name, surface, near_color, resolution, texture_size, painter=None, caps=True):
    """Tessellate a UV cylinder and sample the same continuous surface for its atlas."""
    segments, spans = resolution

    def grid(width, height):
        u, v = np.meshgrid(np.linspace(0, 1, width), np.linspace(0, 1, height))
        a = (u - .5) * TAU
        x, y, s = np.broadcast_arrays(*surface(a, v))
        return u, v, a, x, y, s

    u, v, _, x, y, s = grid(segments + 1, spans + 1)
    xyz = c.xyz(x, y, s).reshape(-1, 3)
    uv = np.stack((u, v), axis=-1).reshape(-1, 2)
    start = np.arange(spans * (segments + 1)).reshape(spans, -1)[:, :-1].ravel()
    end = start + segments + 1
    faces = np.vstack([np.stack((start, end, start + 1), 1),
                       np.stack((start + 1, end, end + 1), 1)])
    rims = [(0, np.arange(segments)), (-1, spans * (segments + 1) + np.arange(segments))]
    for row, indices in rims if caps else ():
        middle = len(xyz)
        xyz = np.vstack([xyz, c.xyz(x[row, :-1].mean(), y[row, :-1].mean(), s[row, :-1].mean())])
        uv = np.vstack([uv, [.5, float(row == -1)]])
        # Cross sections shrink to narrow cuffs, tips or poles at both ends.
        cap = np.stack((np.full(segments, middle), indices, indices + 1), 1)
        faces = np.vstack([faces, cap if row == 0 else cap[:, ::-1]])
    js, ws = c.weights(np.zeros(len(xyz)), ["Head"])
    _, vv, aa, tx, ty, ts = grid(*texture_size)
    colors = painter(aa, vv, tx, ty, ts) if painter else _project(c, aa, tx, ty, ts, near_color)
    c.parts.append(Part(name, xyz, faces, uv, js, ws, Image.fromarray(np.uint8(np.clip(colors, 0, 255)))))


def _project(c, a, x, y, s, fallback, *, profile_offset=0, back_offset=0):
    front = c.sample(x, y)
    side = c.sample(s, y + profile_offset)
    rear = c.sample(c.spec["back"] - (x - c.spec["front"]) + back_offset, y)
    for color in (front, side, rear):
        blank = np.max(np.abs(color - c.bg), axis=-1) < 25
        color[blank] = fallback
    co = np.cos(a)
    # Eyes and mouths have a single baked projection across the entire facial mask.
    front_mix = ease((co - .19) / .47)[..., None]
    back_mix = ease((-co - .2) / .47)[..., None]
    return side * (1 - front_mix - back_mix) + front * front_mix + rear * back_mix


def _gauss(value, width):
    return np.exp(-.5 * (value / width) ** 2)


def _saitama_head(c):
    from saitama_face import RESOLUTION, face_parameters, surface
    cx=c.spec["front"]

    def skull(a,v):
        return surface(a,v,cx)

    def skin(a,v,x,y,s):
        co=np.cos(face_parameters(a,v)[0])
        front=c.sample(x,y)
        side=c.sample(s,y)
        back=c.sample(c.spec["back"]-2-(x-cx),y)
        # Remove paper and the collar below the jaw from the head's paint.
        for rgb in (front,side,back):
            paper=(np.max(abs(rgb-c.bg),axis=-1)<20)
            if rgb is front:
                paper &= (abs(x-cx)>32)|(y<77)|(y>98)
            collar=(y>126)&((rgb[...,0]-rgb[...,2])<20)
            rgb[paper|collar] = (215,165,135)
        # Prevent a profile eye being painted again on the temple. The one
        # continuous frontal eye pair occupies the model's two orbital planes.
        obscured=(s<746)&(y>70)&(y<102)
        side[obscured]=(239,196,163)
        fm=ease((co-.39)/.32)
        # A narrow side plane under the nose retains the line separating
        # the lips and the mandibular shadow from the approved profile.
        jaw=ease((y-116)/12)
        fm*=1-jaw*(1-ease((co-.58)/.24))
        fm=fm[...,None]
        bm=ease((-co-.18)/.48)[...,None]
        return front*fm+side*(1-fm-bm)+back*bm

    _rings(c,"Head",skull,None,RESOLUTION,(768,512),skin)
    for sign in (-1,1):
        # The ear's boundary is measured on the profile in clockwise order.
        # A raised helix and tragus surround a recessed concha; the posterior
        # leaf turns back into the skull and closes the ear solid.
        edge=np.array([(785,79),(791,82),(794,89),(795,96),(793,104),
                       (789,111),(784,117),(778,117),(778,112),(780,105),
                       (779,98),(777,94),(776,89),(779,83)],float)
        def ear(a,v):
            t=(a%TAU)*len(edge)/TAU
            i=t.astype(int)
            f=(t-i)[...,None]
            a0,b,d,e=[edge[(i+j)%len(edge)] for j in (-1,0,1,2)]
            rim=.5*(2*b+(-a0+d)*f+(2*a0-5*b+4*d-e)*f**2+(-a0+3*b-3*d+e)*f**3)
            radius=np.interp(v,[0,.42,.52,1],[.025,.985,1,.025])
            s=785+(rim[...,0]-785)*radius
            y=98+(rim[...,1]-98)*radius
            base=np.interp(y,[78,85,95,105,112,118],[43,46,47,46,44,40])
            front_face=v<=.52
            helix=6*_gauss(radius-.83,.16)
            tragus=2.8*_gauss(s-780,2.3)*_gauss(y-99,4.5)
            x=base+np.where(front_face,.7+helix*.80+tragus,2.5-16*ease((v-.52)/.35))
            return cx+sign*x,y,s
        def ear_skin(a,v,x,y,s):
            rgb=c.sample(s,y)
            front=c.sample(x,y)
            clean=np.max(abs(front-c.bg),axis=-1)>22
            back_leaf=np.where(clean[...,None],front,(216,167,138))
            return np.where((v<.55)[...,None],rgb,back_leaf)
        _rings(c,"Ear",ear,None,(42,20),(192,104),ear_skin)


def _hat(c):
    cx, cs = 293, 768
    # Rim correspondences (front x, height, profile s) clockwise from the
    # forward lip, including the lopsided pinched left wing and high right wing.
    edge = np.array([
        [293,76,652], [334,47,656], [366,47.5,678], [396,54,717],
        [412,80,835], [401,110,876], [372,125,885], [338,138,882],
        [293,140,865], [249,129,841], [214,124,833], [187,106,805],
        [176,71,769], [189,85,728], [207,96,701], [247,69,678],
    ])

    def brim_shape(a, r):
        sn, co = np.sin(a), np.cos(a)
        step = (a % TAU) * len(edge) / TAU
        i = step.astype(int)
        t = (step - i)[..., None]
        p0, p1, p2, p3 = [edge[(i+j) % len(edge)] for j in (-1, 0, 1, 2)]
        pos = .5 * ((2*p1) + (-p0+p2)*t + (2*p0-5*p1+4*p2-p3)*t*t
                    + (-p0+3*p1-3*p2+p3)*t*t*t)
        x, ey, s = np.moveaxis(pos, -1, 0)
        base = 72 + 21 * (1 - co)
        # The center continues out from under the crown, then curls at the perimeter.
        y = base + (ey - base) * r**2.3
        y += 11*_gauss(r-.72,.14)*np.maximum(-sn,0)**3
        x = cx + (x - cx)*r
        y -= 5.4*_gauss(x-196,22)*(1-ease((y-90)/20))
        y += 3.1*_gauss(x-357,20)*(1-ease((y-59)/21))
        # The front curl has a taller side elevation than a flat radial lip.
        x_near = x - 301
        forward_roll = _gauss(s-670,22)*ease((r-.52)/.45)
        y += 8.1*forward_roll*_gauss(x_near,38) - 6.8*forward_roll*ease((x_near-9)/45)
        y += 2.5*_gauss(x-191,26)*ease((y-97)/29)*ease((r-.48)/.48)
        wing_crease = _gauss(x-356,27)*(1-ease((y-60)/19))
        y += 7.4*wing_crease*ease((r-.43)/.51)
        # The curled front edge rises in profile at the outer third.
        y -= 2.7*_gauss(s-683,15)*_gauss(x-337,25)*ease((r-.67)/.31)
        x += 2.4*_gauss(x-184,26)*_gauss(y-112,19)*ease((r-.55)/.40)
        return x, y, cs + (s - cs)*r

    def brim(a, v):
        # One continuous surface wraps from the crown opening across the top,
        # around the outer rolled leather edge, then inward under the brim.
        r = np.interp(v, [0, .42, .47, .53, .58, 1], [.33, .983, 1., 1.002, .983, .33])
        x, y, s = brim_shape(a, r)
        y += np.interp(v, [0, .42, .47, .53, .58, 1], [0, 0, 1.1, 2.6, 3.8, 3.8])
        return x, y, s

    def leather(a, v, x, y, s):
        # Warm leather with the lighter front wear and darker turned-under edge.
        palette = np.array([148, 98, 63])
        # Leather grain stays in the UV chart. No hair, cheek or background
        # is sampled into the brim where their projections overlap.
        grain = 1.8*np.sin(269*v+2*np.sin(5*a))+1.2*np.cos(103*a+27*v)
        color = palette + grain[...,None]*[1., .73, .56]
        edge = np.interp(v, [0,.36,.407,.42,.449,.473,.509,.54,.59,1],
                         [1.055,1.12,.97,.78,1.16,1.24,.90,.59,.79,.86])
        worn = .96+.07*np.cos(2*a-.5)+.024*np.sin(7*a+v)
        return color * (edge*worn)[..., None]

    _rings(c, "HatBrimRolled", brim, (112, 77, 51), (96, 40), (512, 128), leather, caps=False)

    # Seat the crown in the curved leather at the same polar position. This
    # keeps its lower cap within the hat when viewed from below.
    rim_angle = np.linspace(-np.pi, np.pi, 513)
    rim_x, _, rim_s = brim_shape(rim_angle, 1.)
    rim_direction = np.unwrap(np.arctan2(rim_x-cx, cs-rim_s))
    rim_direction -= rim_direction[0] + np.pi
    rim_radius = np.hypot(rim_x-cx, cs-rim_s)

    def brim_height(x, s):
        direction = np.arctan2(x-cx, cs-s)
        a = np.interp(direction, rim_direction, rim_angle)
        radius = np.hypot(x-cx, cs-s) / np.interp(direction, rim_direction, rim_radius)
        return brim_shape(a, radius)[1], radius

    def crown(a, v):
        # The tilted crown has a shallow saddle between two raised transverse
        # crests. Lower rings are surveyed horizontal cross sections.
        surface_rows = np.array([
            (22,  2, 748,760), (24,15,737,768), (27,24,733,782),
            (31,33,731,796), (36,39,730,808), (42,44,727,817),
            (48,45,724,826), (54,46,720,832), (59,47,717,834),
            (67,49,713,833), (77,52,708,832), (93,54,704,833),
            (111,56,701,834)])
        level = 22+89*v
        w, near, far = [np.interp(level,surface_rows[:,0],col) for col in surface_rows.T[1:]]
        sn, co = np.sin(a), np.cos(a)
        x = cx + sn*w
        s = .5*(near+far) - .5*(far-near)*co
        y = level + 5.1*_gauss(sn,.47)*np.exp(-v*13) - 2.2*_gauss(abs(x-cx)-17,4)*np.exp(-v*13)
        end_x = cx + sn * surface_rows[-1, 1]
        end_near, end_far = surface_rows[-1, 2:]
        end_s = .5*(end_near+end_far) - .5*(end_far-end_near)*co
        seat = brim_height(end_x, end_s)[0] + .9
        y += ease((v-.28)/.72) * (seat-111)
        return x, y, s

    def crown_paint(a, v, x, y, s):
        sampled = _project(c, a, x, y, s, (126, 89, 60))
        tone = np.clip(sampled[..., 0] - 125, -24, 25)[..., None]
        return np.array([125, 87, 58]) + tone * [1, .77, .53]

    _rings(c, "HatPinchedCrown", crown, (123, 85, 56), (64, 32), (336, 105), crown_paint)

    def band(a, v):
        x, y, s = crown(a, .53 + .37 * v)
        return cx + (x - cx) * 1.023, y, 766 + (s - 766) * 1.023

    def band_paint(a, v, x, y, s):
        color = np.zeros((*v.shape, 3)) + [124, 86, 59]
        stitching = np.exp(-((v-.82)/.026)**2) + np.exp(-((v-.15)/.025)**2)
        tone = (.86+.16*np.sin(np.pi*v)+.035*np.cos(2*a)
                -.11*stitching*(.5+.5*np.cos(120*a)))
        return color * tone[...,None]

    _rings(c, "HatBand", band, (106, 76, 53), (48, 4), (170, 24), band_paint, caps=False)
    return brim_height


def _lock(c, name, guide, width, paint, rim=(.24, .065)):
    """Sweep an elliptical lock in sheet coordinates around a 3-D comb guide."""
    guide = np.asarray(guide, dtype=float)
    tangent = np.gradient(guide, axis=0)

    def surface(a, v):
        stations = np.array([0, .19, .46, .74, 1])
        values = np.array([rim[0], .84, 1, .62, rim[1]])
        segment = np.clip(np.searchsorted(stations, v, side="right")-1, 0, 3)
        along = (v-stations[segment])/(stations[segment+1]-stations[segment])
        radius = (values[segment]+(values[segment+1]-values[segment])*ease(along))*width
        k = v*(len(guide)-1)
        i = np.minimum(k.astype(int),len(guide)-2)
        t = (k-i)[...,None]
        p0, p1, m0, m1 = guide[i],guide[i+1],tangent[i],tangent[i+1]
        centers = (2*t**3-3*t**2+1)*p0+(t**3-2*t**2+t)*m0+(-2*t**3+3*t**2)*p1+(t**3-t**2)*m1
        direction = (6*t**2-6*t)*p0+(3*t**2-4*t+1)*m0+(-6*t**2+6*t)*p1+(3*t**2-2*t)*m1
        direction /= np.maximum(np.linalg.norm(direction,axis=-1,keepdims=True),1.e-8)
        wide = np.cross(direction,[0.,0.,1.])
        wide /= np.maximum(np.linalg.norm(wide,axis=-1,keepdims=True),1.e-8)
        thin = np.cross(direction,wide)
        ring = wide*np.sin(a)[...,None]+.78*thin*np.cos(a)[...,None]
        return tuple(np.moveaxis(centers + radius[...,None]*ring,-1,0))

    _rings(c, name, surface, (55, 44, 38), (10, 16), (61, 45), paint)


def _cow_hair(c, brim_height):
    cx = c.spec["front"]

    def paint(a, v, x, y, s):
        # Fine albedo variation follows combed fibers across rounded volumes.
        # Broad highlights and occlusion are supplied by the scene lighting.
        fibers = 1.3*np.sin(31*a+4*v)+.7*np.cos(57*a-9*v)
        fibers += 2.1*np.sin(.073*(s+x-cx)+.051*y)
        return np.array([61, 48, 41])+fibers[..., None]*[1, .82, .70]

    def cap(a, v):
        from cowboy_face import _head_at_height

        co, sn = np.cos(a), np.sin(a)
        outer = np.minimum(v/.80, 1)
        return_inward = ease((v-.80)/.20)
        hairline = np.interp(co, [-1, -.65, -.25, .02, .22, .45, .64, .76, 1],
                             [189, 183, 168, 144, 132, 122, 98, 79, 75])
        hairline += 1.7 * np.sin(7 * a + .5) + 1.2 * np.sin(11 * a)
        root = 67 + 19 * (1 - co)
        y = root + (hairline - root) * outer
        w = np.interp(y, [56, 76, 100, 126, 150, 172, 194], [32, 45, 54, 61, 57, 47, 29])
        d = np.interp(y, [56, 78, 110, 140, 165, 196], [43, 62, 74, 72, 63, 42])
        volume = .65 + .35 * ease(outer / .32)
        temple = 1 - .17 * ease((sn**2-.45)/.46) * ease((y-104)/20)
        nape = 17 * ease((y-154)/27) * np.maximum(-co,0)**2
        nape += 11 * _gauss(y-151,5.5) * np.maximum(-co,0)**4
        x = cx + w * sn * volume*temple
        s = 776 - d * co * volume - nape
        scalp = _head_at_height(a, np.clip(y, 67, 162), cx)
        temple_blend = 1-ease((np.abs(a)-1.5)/.53)
        comb = .5+.5*np.cos(12*np.abs(a)+5*outer)
        padding = 1.3+(2.4+3.1*comb)*np.sin(np.pi*outer)**.8
        x += (scalp[...,0]+padding*sn-x)*temple_blend
        s += (scalp[...,2]-padding*co-s)*temple_blend
        inner_y = np.clip(hairline-10, 78, 160)
        x += (cx+32*sn-x)*return_inward
        y += (inner_y-y)*return_inward
        s += (768-31*co-s)*return_inward
        return x, y, s

    _rings(c, "HairCrownAndNape", cap, (53, 44, 38), (60, 22), (348, 155), paint)

    for sign in (-1, 1):
        # Temple, rearward curls, sideburn in front of the ear, layered back tufts.
        guides = [
            ([(35, 76, 739), (48, 91, 747), (58, 106, 764), (68, 113, 778), (74, 106, 786)], 8),
            ([(42, 83, 750), (53, 100, 767), (65, 117, 788), (73, 119, 803), (79, 111, 814)], 7.1),
            ([(52, 97, 791), (57, 115, 811), (66, 127, 826), (76, 131, 837), (79, 124, 843)], 8.7),
            ([(49, 114, 805), (58, 127, 814), (69, 139, 824), (78, 139, 831), (82, 133, 834)], 8.1),
            ([(41, 86, 746), (47, 103, 756), (50, 118, 769), (50, 135, 774), (46, 149, 768)], 5.5),
            ([(39, 88, 741), (44, 105, 750), (46, 124, 763), (46, 142, 765), (42, 150, 762)], 4.9),
            ([(49, 122, 811), (52, 138, 815), (61, 147, 825), (72, 147, 836), (80, 140, 841)], 7.5),
            ([(41, 138, 810), (46, 154, 812), (53, 170, 819), (62, 169, 828), (64, 160, 839)], 7.0),
            ([(38, 147, 809), (39, 165, 810), (43, 178, 812), (47, 179, 817), (50, 175, 823)], 6.2),
            ([(31, 151, 822), (32, 169, 819), (37, 182, 820), (42, 187, 821)], 7),
            ([(19, 144, 833), (25, 159, 834), (22, 173, 821), (26, 186, 816)], 7),
            ([(6, 152, 836), (11, 163, 831), (7, 176, 820), (11, 185, 814)], 7.2),
        ]
        for pts, width in guides:
            # Rearward locks emerge only beneath the leather. That edge slopes
            # down across the back and up toward the temple.
            guide = []
            for x,y,s in pts:
                under = 93 + .41*(s-760) - .18*(x-43)
                height = max(y,under)
                roof, radius = brim_height(cx+sign*x, s)
                # Give the combed locks clearance beneath the descending
                # leather while retaining the loose tips outside the rim.
                if .43 < radius < 1.03 and s > 778:
                    clearance = max(0, roof + .88*width - height)
                    height += clearance * (1-ease((radius-.92)/.11))
                curl = ease((height-137)/12) * (1-ease((height-178)/12))
                x -= 2.9*curl*ease((x-44)/19)
                x -= 3.1*_gauss(height-153,7)*ease((x-60)/11)
                s -= 5.8*curl*ease((s-800)/29)
                guide.append((cx+sign*x,height,s))
            _lock(c, "HairSweptLock", guide, width, paint)

def build_head(character):
    """Append head-rigid geometry for Saitama (01) or the drunken cowboy (03)."""
    number = character.spec["sheet"][:2]
    if number not in ("01", "03"):
        raise ValueError("head_cape_cask supports sheets 01 and 03")
    cowboy = number == "03"
    if not cowboy:
        _saitama_head(character)
        return
    from cowboy_face import build_face

    build_face(character)
    brim_height = _hat(character)
    _cow_hair(character, brim_height)
