"""Sijidou's head, in pixel coordinates of the approved 04 turnaround."""
import numpy as np
from PIL import Image, ImageFilter

from body_continuity import _hermite
from geometry import Part, ease


def _surface(character, name, shape, paint, rings, sectors, texture_size):
    def grid(rows, columns):
        return np.meshgrid(np.linspace(-np.pi, np.pi, columns),
                           np.linspace(0, 1, rows))

    a, t = grid(rings, sectors + 1)
    x, y, z = shape(a, t)
    xyz = character.xyz(x, y, z).reshape(-1, 3)
    top = np.arange((rings-1)*(sectors+1)).reshape(-1, sectors+1)[:, :-1].ravel()
    bottom = top + sectors+1
    faces = np.r_[np.stack([top, bottom, top+1], 1),
                  np.stack([top+1, bottom, bottom+1], 1)]
    uv = np.stack([(a+np.pi)/(2*np.pi), t], -1).reshape(-1, 2)
    joints, weights = character.weights(y.ravel(), ["Head"])
    a, t = grid(texture_size[1], texture_size[0])
    colors = paint(a, t, *shape(a, t))
    texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))
    if name in ("Head","HairScalp","HairBunCoil"):
        texture = texture.filter(ImageFilter.UnsharpMask(radius=1.25,percent=100,threshold=3))
    character.parts.append(Part(name, xyz, faces, uv, joints, weights, texture))


def _blend(first, second, weight):
    return first + (second-first)*weight[..., None]


def _project(c, a, x, y, z, kind):
    """Each orthographic view owns its near-normal sector of the surface."""
    front = c.sample(x, y)
    side = c.sample(z, y)
    back = c.sample(1225-(x-329), y+6)
    if kind == "skin":
        base = np.array([248, 212, 186])
        # The side drawing has its own eye and loose lock at the temple. Use
        # the front drawing for the eyes and leave the side cheeks as skin.
        bad = ((side[..., 0] < 165) | (side[..., 0]-side[..., 2] < 26))
        side = np.where(bad[..., None], base, side)
        side = _blend(side, np.broadcast_to(base, side.shape), np.full(a.shape, .45))
        back = np.broadcast_to(base*.94, front.shape)
        # Exclude the outside, hair and background from the cheeks and jaw.
        outer = (np.abs(x-329) > np.interp(y, [100, 132, 150, 160, 170, 178, 183],
                                           [49, 45, 36, 31, 22, 11, 1]))
        bad = outer & ((front[..., 0] < 193) | (front[..., 0]-front[..., 2] < 36))
        front = np.where(bad[..., None], base, front)
        # The facial paint stays inside the jaw. The loose temple hair is a
        # separate mesh, including the two tips below the ear.
        cheek_edge = np.interp(y,[130,139,151,164,179,185],[44,39,31,21,10,3])
        blend = ease((np.abs(x-329)-cheek_edge+2)/6)*ease((y-130)/8)
        front = _blend(front,np.broadcast_to(base,front.shape),blend)
        # A painted jaw contour should coincide with the mesh silhouette;
        # fade its outermost colour into clean skin through the cheek turn.
        clean = ease((np.abs(np.sin(a))-.71)/.25)*ease((y-144)/11)
        front = _blend(front, np.broadcast_to(base, front.shape), clean)
        weight = ease((np.abs(np.cos(a))-.12)/.47)
    elif kind == "ear":
        # Paint the helix and concha in ear space. A crop of the side
        # drawing otherwise drags the adjacent lock across the rim.
        h=(y-132)/14
        k=(z-767)/8
        bowl=np.exp(-((h+.08)/.64)**2-((k+.14)/.55)**2)
        ridge=np.exp(-((k-.28+.23*h)/.20)**2-(h/.72)**4)
        clean = np.array([242,196,168])-bowl[...,None]*[47,63,57]+ridge[...,None]*[10,13,10]
        source=c.sample(z,y)
        keep=ease((source[...,0]-125)/50)*ease((source[...,0]-source[...,2]-22)/20)
        return _blend(clean,source,.45*keep)
    else:
        for rgb in (front, side, back):
            if kind == "hair":
                invalid = ((rgb[..., 0] > 145) | (rgb[..., 1] > rgb[..., 0]*.97) |
                           (rgb[..., 2] < rgb[..., 1]*.54))
                rgb[invalid] = [63, 46, 35]
            else:
                invalid = (rgb[..., 0] > 200) | (rgb[..., 0] > rgb[..., 1]*1.10)
                rgb[invalid] = [145, 151, 79]
        weight = ease((np.abs(np.cos(a))-.42)/.38)
    return _blend(side, np.where((np.cos(a) >= 0)[..., None], front, back), weight)


def _rings(y, rows):
    table = np.asarray(rows, dtype=float)
    samples = np.clip(y, table[0,0], table[-1,0])
    values = _hermite(table[:, 0], table[:, 1:], samples.ravel())
    return np.moveaxis(values.reshape(*y.shape, -1), -1, 0)


def _gaussian(x, width):
    return np.exp(-.5*(x/width)**2)


def _face(c):
    # Unadorned head sections through the forehead, cheekbone, jaw and chin.
    # The nose, orbital rims and lips occupy local areas of this same surface.
    rows = [
        (60, 2, 744, 750, 753), (70, 39, 716, 758, 800),
        (88, 53, 708, 760, 816), (106, 55, 707, 759, 820),
        (120, 54, 712, 757, 820), (130, 53, 714.3, 756, 815),
        (138, 52, 714.4, 754, 810), (145, 49, 712.9, 752, 806),
        (154, 40, 708.2, 750, 799), (163, 36, 712.8, 748, 790),
        (171, 26, 716.6, 745, 782), (177, 15.3, 716.7, 739, 773),
        (181.7, 6, 719, 732, 754), (184, .8, 725, 727, 733)]
    nose_rows = [(113,0), (122,.6), (130,2.6), (136,5.9), (141,10.8),
                 (143.5,12.6), (146.1,10.5), (149,4.3), (153,0)]
    heights = np.r_[np.linspace(60, 105, 23), np.linspace(105, 169, 76)[1:],
                    np.linspace(169, 184, 13)[1:]]

    def shape(a, t):
        y = np.interp(t*(len(heights)-1), np.arange(len(heights)), heights)
        width, near, centre, far = _rings(y, rows)
        sin, cos = np.sin(a), np.cos(a)
        front = ease(cos/.72)
        back = np.maximum(0,-cos)
        width *= 1-.18*back*ease((y-118)/31)
        x = 329+width*sin+1.0*_gaussian(y-165,10)
        # Smooth the transition from the forehead and cheekplanes to the temple.
        z = centre - .5*(far-near)*cos + (.5*(near+far)-centre)*cos*cos
        offset = x-329
        nose, = _rings(y, nose_rows)
        nasal_width = 3.4+1.6*_gaussian(y-143, 4.4)
        bridge = nose*_gaussian(offset, nasal_width)
        alae = 1.9*_gaussian(abs(offset)-4.7, 1.9)*_gaussian(y-145.4, 2.1)
        nostril = 1.2*_gaussian(abs(offset)-4.4, 1.35)*_gaussian(y-147.9, .90)
        philtrum = .55*_gaussian(abs(offset)-1.75, .85)*_gaussian(y-152.4, 2.6)

        eye_x = (np.abs(offset)-np.where(offset<0, 24.5, 25.4))/14.2
        lid_mask = ease((1.12-abs(eye_x))/.30)
        arch = np.maximum(0, 1-eye_x**2)**.54
        eye_y = np.where(offset<0, 127.2, 125.7)-1.6*eye_x
        upper, lower = eye_y-7.8*arch, eye_y+6.55*arch
        aperture = ease((y-upper)/2.3)*ease((lower-y)/2.6)
        globe = 3.75*arch*_gaussian(eye_x, .76)*aperture
        upper_lid = 1.58*_gaussian(y-upper+.25, 1.34)
        lower_lid = .82*_gaussian(y-lower-.32, 1.60)
        crease = .44*_gaussian(y-upper+2.9, 1.45)*_gaussian(eye_x, .57)
        eye = lid_mask*(globe+upper_lid+lower_lid-crease)
        socket = 3.9*_gaussian(y-124.5, 9)*_gaussian(np.abs(offset)-25, 11.3)
        cheek = 2.2*_gaussian(np.abs(offset)-30, 9.0)*_gaussian(y-141, 7.2)

        smile = 160.7-2.15*np.minimum(1.4,(offset/13)**2)
        lips = np.exp(-(offset/12.3)**4)*(1.25*_gaussian(y-smile+1.6, .90)
                                         -.72*_gaussian(y-smile, .61)
                                         +2.45*_gaussian(y-smile-2.1, 1.37))
        lip_chin = .80*_gaussian(offset,8.5)*_gaussian(y-166.8,1.42)
        z -= front*(bridge+alae-nostril+philtrum+eye+cheek+lips-lip_chin-socket)
        y -= (8*back+7*back**2)*ease((y-135)/35)
        return x, y, z

    _surface(c, "Head", shape, lambda a,t,x,y,z: _project(c,a,x,y,z,"skin"),
             len(heights), 92, (824, 416))


def _scalp(c):
    # The part is just off centre. The irregular lower edge is the fringe
    # itself, tracing the long left sweep, temple and raised ear opening.
    angles = [-180,-158,-129,-108,-98,-88,-76,-64,-54,-45,-34,-27,-20,
              -15,-10,-6,-1,3,7,12,18,26,34,45,54,65,75,86,97,109,130,156,180]
    ends = [170,168,157,123,117,119,126,134,131,119,114,118,111,
            110,115,106,92,75,75,84,98,111,121,127,133,132,126,119,
            116,123,157,169,170]
    rows = [(42,.4,755,756),(46,24,732,781),(55,43,716,801),
            (70,55,697,814),(87,60,690,822),(101,62,688,828),
            (114,61,690,829),(125,57,698,825),(136,53,704,821),
            (146,49,712,815),(158,40,732,801),(170,22,753,779)]

    def shape(a, t):
        angle = np.degrees(a)
        hem, = _rings(angle, list(zip(angles, ends)))
        # The wedge above the outside eye turns under, revealing the brow in profile.
        hem -= 12*np.exp(-((np.abs(angle)-51)/18)**2)
        # Eyebrow-length fringe from the approved front: the left sweep
        # breaks into three tips beside the short centre part.
        projected = 329+58*np.sin(a)
        measured, = _rings(projected, [(287,124),(292,113),(296,113),(300,109),
            (304,105),(308,110),(312,105),(316,111),(320,110),(324,99),(328,85),
            (332,77),(336,78),(340,77),(344,81),(348,91),(352,101),(356,101),
            (360,107),(364,111),(368,116),(373,125)])
        influence = ease((41-np.abs(angle))/10)
        hem += (measured-hem)*influence
        y = 42+(hem-42)*t
        width, near, far = _rings(y, rows)
        # Direction of the raised locks follows the part down to each temple.
        sweep = a-.37*np.sin(a)*t**1.6
        ripple = (.85*np.sin(11*sweep)+.19*np.sin(23*sweep+.55*np.sin(3*a)))*np.sin(np.pi*t)**1.4
        x = 329+(width+ripple)*np.sin(a)
        z = (far+near)/2-((far-near)/2+ripple)*np.cos(a)
        z += 10*np.exp(-((np.abs(angle)-65)/27)**2)*t**2
        z -= 3.1*_gaussian(angle+39, 10)*_gaussian(y-105, 10)*ease((t-.59)/.35)
        return x, y, z

    _surface(c, "HairScalp", shape, lambda a,t,x,y,z: _project(c,a,x,y,z,"hair"),
             32, 100, (680, 258))


def _lock(c, name, rows, kind):
    # Cross sections preserve both the thickness and taper when seen edge-on.
    def shape(a, t):
        y = rows[0][0]+(rows[-1][0]-rows[0][0])*t
        cx, cz, rx, rz = _rings(y, rows)
        return cx+rx*np.sin(a), y, cz-rz*np.cos(a)

    def paint(a,t,x,y,z):
        rgb = _project(c,a,x,y,z,kind)
        variation = (1+.065*np.cos(3*a-3*t)+.035*np.cos(8*a-t))[..., None]
        return rgb*variation

    _surface(c, name, shape, paint, 15, 10, (78, 114))


def _ear(c, sign):
    rows = [(117,47,769,1,1.5), (122,50.5,769,4.9,5.1),
            (129,52.3,767.7,5.3,8.2), (136,51.8,766.5,4.9,8.0),
            (142,50.5,763.6,4.2,5.7), (146,48,761.9,2.4,3.6),
            (149,47.5,760,.45,.75)]

    def shape(a, t):
        y = 117+32*t
        cx, cz, rx, rz = _rings(y, rows)
        z = cz-rz*np.cos(a)
        outer = np.maximum(0, sign*np.sin(a))
        bowl = 2.75*_gaussian(y-133.3,5.6)*_gaussian(z-766.2+.24*(y-133),3.1)
        ridge = .66*_gaussian(y-134.2,5.6)*_gaussian(z-770.6+.22*(y-133),1.1)
        x = 329+sign*cx+rx*np.sin(a)+sign*outer**2*(ridge-bowl)
        return x, y, z

    _surface(c, "Ear", shape, lambda a,t,x,y,z: _project(c,a,x,y,z,"ear"),
             23, 24, (114, 130))


def _bun(c, sign):
    cx, cy, cz = 329+sign*61, 56.5 if sign>0 else 58.5, 821

    def shape(a,t):
        b = np.pi*(.002+.996*t)
        # A single winding of thick hair revolves around the bun core.
        phase = a+3.8*b+sign*.45
        coil = 1+.025*np.cos(3*phase)+.006*np.cos(6*phase+.2)
        radius = np.sin(b)*coil
        # The wrapped hair narrows at the high, inboard loop and flares
        # out at the temples below it in both drawings.
        x = cx+28.4*radius*np.sin(a)-sign*9.8*np.cos(b)
        y = cy-29*np.cos(b)+2.5*sign*np.sin(a)*np.sin(b)
        z = cz-30*radius*np.cos(a)-4*np.cos(b)
        return x,y,z

    def paint(a,t,x,y,z):
        # A coiled loop catches the main highlight across its upper arc.
        # Its direction continues around the core in three dimensions.
        phase = a+3.8*np.pi*t+sign*.45
        light = .63+.25*np.sin(np.pi*t)-.18*np.sin(a-sign*.6)
        crest = .10*np.cos(3*phase)+.032*np.cos(9*phase)
        sheen = .18*np.exp(-((t-.32-.08*np.sin(a))/.13)**2)
        rgb = (light+crest+sheen)[...,None]*np.array([82.,61.,47.])
        return .52*rgb+.48*_project(c,a,x,y,z,"hair")

    _surface(c,"HairBunCoil",shape,paint,30,48,(236,136))


def build_head(character):
    """Append the complete head; the caller omits legacy Head/Bun/Ribbon."""
    c = character
    _face(c)
    _scalp(c)
    # The silhouette of the outward flick rises back into the forward sweep.
    _lock(c,"HairSweptTip",[(69,310,704,2,2),(73,309,699,3.8,3),
          (76,307,690,2.1,3.8),(78,305,684,1.1,2.4),(79.5,305,688,.45,.55)],"hair")
    # Seat the fringe guides inside the crown before their visible sweep, so
    # the thin tips emerge from a lock rather than from the bare forehead.
    _lock(c,"HairPartWisp",[(65,336,715,1.8,2.8),(74,335,705,3.8,4.2),
          (83,332,701,2.55,3.5),(94,328,699,1.95,2.4),
          (103,326,700,1.45,1.7),(111,327,702,.78,1.08),
          (117,331,707,.19,.22)],"hair")
    _lock(c,"HairBrowWisp",[(75,320,710,2.6,3.3),(88,315,701,2.65,2.7),
          (98,311,697.5,2.3,1.85),(108,309,697.8,1.45,1.26),
          (116,311,701,.29,.28)],"hair")
    for sign in (-1, 1):
        def mirror(rows):
            return [(y,329+sign*x,z,rx,rz) for y,x,z,rx,rz in rows]

        _bun(c, sign)
        _lock(c,"HairBunRoot",mirror([(44,45,803,2,6),(51,46,803,12,17),
              (61,47,802,14,20),(72,49,804,12,15),(82,49,803,3,5)]),"hair")
        _ear(c, sign)
        _lock(c,"HairTemple",mirror([(74,41,742,3,6),(85,47,731,5.5,8),
              (100,51,731,7,9),
              (115,55,738,6,8),(131,53,739,4,7),(144,49,737,3,5),
              (152,43,732,.5,.6)]),"hair")
        _lock(c,"HairTendril",mirror([(92,46,746,2.3,4),(104,51,745,4.7,5.3),
              (118,55,749,5,5),
              (138,57,749,5,3.3),(153,49.8,746,4.2,3),(158,50.5,744,3.2,2.5),
              (171,49.1,737,3,2),(180,45.6,732,2.3,1.2),
              (187,40.2,730,.35,.4)]),"hair")
        _lock(c,"HairLooseTip",mirror([(131,57,753,.8,.9),(145,59,752,1.4,1.7),
              (155,57,750,1.2,1.6),(162,54,746,.25,.35)]),"hair")
        _lock(c,"HairNapeWisp",mirror([(149,20,799,2.4,2.2),(159,19,792,3,3),
              (165,17,794,2.4,2),(169,16,800,1.5,1.5),(175,17,803,.4,.5)]),"hair")

        # Folded loops sit underneath the bun, then split into a little wing
        # and a long, bent ribbon with a shallow two-pronged tip.
        _lock(c,"LeafBunBand",mirror([(48,44,782,.6,1),(51,47,780,4.8,4.2),
              (61,52,779,6,5),(72,56,782,5.1,5),(80,58,790,2,2)]),"leaf")
        _lock(c,"LeafRibbonWing",mirror([(72,58,812,1,1),(76,62,817,5,4),
              (84,68,824,8,5),(92,70,830,10,5),(99,74,835,5,3),(100,80,839,.6,.6)]),"leaf")
        _lock(c,"LeafRibbonTail",mirror([(72,54,813,3,2),(82,62,819,7,4),
              (98,63,827,7.8,5.5),(116,72,832,7.9,5),(128,75,836,6,4),
              (136,78,841,3.7,2),(141,80,844,.3,.45)]),"leaf")
        _lock(c,"LeafRibbonFork",mirror([(113,75,817,2,3),(121,77,819,3,4),
              (129,75,822,.35,.45)]),"leaf")
