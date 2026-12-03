"""Genos head in the pixel coordinates of the three approved orthographic views."""

import numpy as np
from PIL import Image, ImageFilter

from body_continuity import _hermite
from geometry import Part


# y, face half-width, forward skin plane, rear contour.
# The final rings follow the underside of the jaw toward the forward chin.
FACE = np.array([
    (42, 6, 744, 771), (51, 22, 727, 785), (65, 33, 718, 798),
    (77, 36, 714, 801), (88, 37, 713, 801), (94, 37, 714, 799),
    (101, 36.5, 717, 797), (106, 35, 719, 796), (113, 33.5, 718.5, 792),
    (120, 31, 718, 785), (126, 29.5, 721, 778), (130, 27.2, 720, 772),
    (133, 25, 723, 767), (136, 22, 724, 762), (139, 19, 726.5, 755),
    (144, 13, 727, 747), (149, 7, 727.5, 737), (151.3, 1.4, 729, 732),
])

# Crown projection including outer sideburns and the tapered nape.
HAIR = np.array([
    (23, 3, 758, 765), (25, 13, 749, 778), (29, 23, 737, 787), (35, 35, 722, 799),
    (45, 42, 712, 805), (57, 47.6, 705, 813), (70, 50.1, 701, 815),
    (80, 50.6, 701, 815), (90, 47.7, 704.7, 813), (98, 44.5, 708, 809),
    (107, 40, 714, 805), (116, 34.8, 720, 801), (125, 30, 727, 797),
    (136, 24.8, 742, 792),
])

DEG = np.pi / 180
FACE_GRID = np.linspace(FACE[0, 0], FACE[-1, 0], 441)
FACE_SMOOTH = np.column_stack((FACE_GRID, _hermite(FACE[:, 0], FACE[:, 1:], FACE_GRID)))


def _mix(x, lo, hi):
    t = np.clip((x-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def _surface(angle, y, hair=False, lift=0):
    table = HAIR if hair else FACE_SMOOTH
    width, front, rear = (np.interp(y, table[:, 0], col) for col in table.T[1:])
    sn, cs = np.sin(angle), np.cos(angle)
    x = width*sn
    mid = (front+rear)/2
    if hair:
        # The upper dome rises into the folded blades; the off-centre whorl
        # comes forward of the posterior tips in the profile.
        x += np.interp(y,[23,30,44],[5,2,0],right=0)
        x += np.interp(y,[42,58,82,105,124,136],[0,.6,.7,1.3,1.5,0])
        x -= sn*np.interp(y,[52,61,87,99],[0,1,1,0],left=0,right=0)
        z = mid-(rear-front)*.5*cs
    else:
        # Flatten the cheek plane at the eyes, adding bridge, sockets and muzzle.
        z = mid-(rear-front)*.5*np.sign(cs)*np.abs(cs)**.71
        bridge = np.interp(y, [89, 99, 106, 112, 119, 120.5, 124.5, 127],
                           [0, 1.5, 2.0, 4.3, 7.0, 6.8, .4, 0], left=0, right=0)
        z -= bridge*np.exp(-(x/5.2)**2)*np.maximum(cs, 0)
        z += 13.5*np.exp(-((np.abs(x)-21)/14)**2-((y-99)/10)**2)*np.maximum(cs, 0)
        z -= 2.1*np.exp(-((np.abs(x)-26)/9)**2-((y-113)/8)**2)*np.maximum(cs, 0)
        eye_u = (np.abs(x)-17.5)/11
        eye_mid = 100.0-2.8*eye_u
        # Exposed globe inside the recessed orbit. Its ends pass under the
        # inner and outer canthi and the upper lid cuts across the iris.
        globe = np.clip(1-eye_u**2-((y-eye_mid)/4.4)**2,0,1)
        z -= 2.25*globe**1.4*np.maximum(cs,0)
        lids = np.exp(-(eye_u**4)) * (
            1.5*np.exp(-((y-eye_mid+3.1)/2.2)**2)
            + 1.1*np.exp(-((y-eye_mid-2.5)/1.9)**2))
        z -= lids*np.maximum(cs, 0)
        lips = (1.4*np.exp(-((y-132)/1.9)**2) + 1.0*np.exp(-((y-136)/1.8)**2))
        z -= lips*np.exp(-(x/7.1)**2)*np.maximum(cs, 0)
    return 349+x+lift*sn, y, z-lift*cs


def _pigment(char, angle, x, y, z, face=False):
    # Register image centers independently of the rig origin. Keep the eyes from
    # the frontal view through the temple, and the actual ears from the profile.
    cs = np.cos(angle)
    fore = char.sample(x, y)
    profile = char.sample(z, y)
    rear = char.sample(1195.7-(x-349), y)
    # Tracing noise at the outside of a lock must not bake paper into the head.
    for colors in (fore, profile, rear):
        paper = (colors[..., 1] > 230) & (colors[..., 2] > 207)
        colors[paper] = (206, 189, 156)
    f = _mix(cs, .30, .62)
    if face:
        # The frontal drawing inks its jaw silhouette. A side surface needs the
        # unoccluded profile skin before that ink projects across the cheek.
        jaw = _mix(y, 104, 112)
        # Keep the profile mouth line on the projecting muzzle; its painted
        # front edge would otherwise double on the oblique cheek.
        cleaned_profile = char.sample(np.maximum(z,737), y)
        cheek = _mix(y,125,131)*(1-_mix(y,140,145))*_mix(np.abs(x-349),8,15)
        profile = profile*(1-cheek[...,None])+cleaned_profile*cheek[...,None]
        f = f*(1-jaw) + _mix(cs, .53, .71)*jaw
        # A single eye wraps the recessed orbit. The profile's painted second
        # outer corner used to repeat along the temple in three-quarter view.
        orbital = _mix(y,89,94)*(1-_mix(y,105,111))*_mix(np.abs(x-349),28,33)
        skin = char.sample(np.minimum(z+14,753),np.maximum(y,108))
        profile = profile*(1-orbital[...,None])+skin*orbital[...,None]
        # At the oblique outer sclera the profile describes the swept-up
        # eyelid. Its outline meets the frontal pigment across the iris.
        corner = (_mix(z,723,730)*(1-_mix(z,742,745)) *
                  _mix(y,90,94)*(1-_mix(y,102,105))*_mix(cs,.28,.44))
        profile_eye = char.sample(z,y)
        profile = profile*(1-corner[...,None])+profile_eye*corner[...,None]
        f *= 1-corner*(1-_mix(cs,.5,.88))
    f = f[..., None]
    b = _mix(-cs, .34, .71)[..., None]
    return profile*(1-f-b) + fore*f + rear*b


def _part(char, name, shape, dimensions, samples, reverse=False):
    """Build a rectangular patch with its own continuous three-view UV chart."""
    nx, ny = dimensions
    tw, th = samples
    def evaluate(w, h):
        u, v = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
        angle, x, y, z, shade = shape(u, v)
        return u, v, angle, x, y, z, shade

    u, v, _, x, y, z, _ = evaluate(nx, ny)
    xyz = char.xyz(x, y, z).reshape(-1, 3)
    idx = np.arange(ny*nx).reshape(ny, nx)[:-1, :-1].ravel()
    faces = np.vstack((np.stack((idx, idx+nx, idx+1), 1),
                       np.stack((idx+1, idx+nx, idx+nx+1), 1)))
    if reverse:
        faces = faces[:, ::-1]
    ju, wt = char.weights(y.ravel(), ["Head"])
    _, _, a, x, y, z, shade = evaluate(tw, th)
    rgb = _pigment(char, a, x, y, z, face=name=="Head")*np.asarray(shade)[..., None]
    if name in ("GenosOcular", "GenosEyelid"):
        rgb = char.sample(x, y)
    tex = Image.fromarray(np.uint8(np.clip(rgb, 0, 255)))
    tex = tex.filter(ImageFilter.UnsharpMask(radius=.6, percent=35, threshold=4))
    uv = np.stack((u, v), -1).reshape(-1, 2)
    char.parts.append(Part(name, xyz, faces, uv, ju, wt, tex))


def _combed_lock(char, name, guide, halfwidth, thickness, shade):
    """A tapered lenticular cross-section follows a curved 3D scalp guide."""
    control = np.asarray(guide, dtype=float)
    def swept(u,v):
        t = v[...,None]
        center = (1-t)**3*control[0]+3*(1-t)**2*t*control[1]+3*(1-t)*t*t*control[2]+t**3*control[3]
        tangent = 3*((1-t)**2*(control[1]-control[0]) + 2*t*(1-t)*(control[2]-control[1])
                     + t*t*(control[3]-control[2]))
        tangent /= np.linalg.norm(tangent,axis=-1,keepdims=True)
        radial = (center-np.array([349,82,760]))/np.array([52,65,59])
        width_axis = np.cross(tangent,radial)
        width_axis /= np.maximum(.001,np.linalg.norm(width_axis,axis=-1,keepdims=True))
        normal = np.cross(width_axis,tangent)
        band = np.interp(v,[0,.22,.47,.7,.88,1],[.28,.88,1,.81,.44,.012])
        angle = 2*np.pi*u
        surface = center + (halfwidth*band*np.cos(angle))[...,None]*width_axis
        # The top ridge rolls outward. The underside slopes into the scalp so
        # these blades overlap like a mass of hair, including at grazing angles.
        profile = thickness*band*(np.sin(angle)-.85*np.maximum(-np.sin(angle),0))
        surface += profile[...,None]*normal
        x,y,z = surface.transpose(2,0,1)
        return np.arctan2(x-349,758-z),x,y,z,1.
    _part(char,name,swept,(11,13),(42,75))
    # Amber on the underside, warm pale gold across the upper plane. Sampled
    # shades follow the sheet's crown instead of projecting a second hairline.
    u,v = np.meshgrid(np.linspace(0,1,42),np.linspace(0,1,75))
    ridge = np.sin(2*np.pi*u)
    light = np.clip((ridge+.42)/1.24,0,1)
    colors = ((1-light[...,None])*np.array([148,128,94])
              +light[...,None]*np.array([213,193,153]))
    ink = np.exp(-((ridge+.06)/.13)**2)*(.45+.3*v)
    colors *= ((1-.41*ink)*(1-.07*v)*shade)[...,None]
    painted = np.asarray(char.parts[-1].texture)
    colors = .65*colors+.35*painted
    char.parts[-1].texture = Image.fromarray(np.uint8(np.clip(colors,0,255)))


def _tipline(angle):
    azimuth = ((angle/DEG+180) % 360)-180
    a = np.sign(azimuth)*np.interp(np.abs(azimuth), [0,31,55,76,101,122,180],
                                    [0,28,40,62,85,112,180])
    # Front fringe splits around the black sclera. The side cutout opens above
    # the ear, then the hair descends again behind it.
    keys = [
        (-180, 130), (-170, 135), (-163, 125), (-153, 134), (-148, 125),
        (-140, 131), (-135, 121), (-126, 130), (-119, 119), (-114, 126),
        (-109, 113), (-104, 117), (-99, 103), (-95, 96), (-89, 87),
        (-84, 85), (-79, 91), (-75, 102), (-70, 99), (-64, 119),
        (-59, 108), (-53, 111), (-48, 92), (-43, 99), (-37, 88),
        (-31, 94), (-27, 84), (-22, 93), (-15, 97), (-11, 91),
        (-7, 99), (0, 105), (5, 98), (11, 90), (13, 96),
        (22, 85), (27, 92), (32, 86), (37, 95), (43, 91),
        (47, 110), (55, 101), (60, 116), (65, 110), (70, 100),
        (74, 104), (79, 91), (84, 85), (90, 89), (95, 98),
        (100, 108), (106, 115), (111, 110), (118, 125), (123, 119),
        (129, 131), (137, 123), (144, 134), (150, 125), (159, 135),
        (165, 125), (173, 134), (180, 130)]
    angles, ys = np.asarray(keys).T
    return np.interp(a, angles, ys)


def build_head(character):
    def face(u, v):
        a = (u*2-1)*np.pi
        y = FACE[0, 0] + (FACE[-1, 0]-FACE[0, 0])*v
        x, y, z = _surface(a, y)
        return a, x, y, z, 1.
    _part(character, "Head", face, (97, 85), (748, 412))

    for sign in (-1, 1):
        def ocular(u, v):
            theta = 2 * np.pi * u
            radius = .002 + .998 * v
            x = 349 + sign * 17.5 + 11.4 * radius * np.cos(theta)
            local = sign * (x - 349 - sign * 17.5) / 11.4
            y = 100 - 2.8 * local + 3.7 * radius * np.sin(theta)
            width = np.interp(y, FACE[:, 0], FACE[:, 1])
            angle = np.arcsin(np.clip((x - 349) / width, -.99, .99))
            _, _, z = _surface(angle, y)
            z -= .24 + .8 * (1 - radius ** 2)
            return angle, x, y, z, 1.
        _part(character, "GenosOcular", ocular, (33, 9), (184, 72))

        def lid(u, v):
            theta = 2 * np.pi * u
            radius = 1 + .12 * v
            x = 349 + sign * 17.5 + 11.4 * radius * np.cos(theta)
            local = sign * (x - 349 - sign * 17.5) / 11.4
            y = 100 - 2.8 * local + 3.7 * radius * np.sin(theta)
            width = np.interp(y, FACE[:, 0], FACE[:, 1])
            angle = np.arcsin(np.clip((x - 349) / width, -.99, .99))
            _, _, z = _surface(angle, y)
            z -= .22 + .45 * np.sin(np.pi * v)
            return angle, x, y, z, 1.
        _part(character, "GenosEyelid", lid, (49, 5), (196, 24))

    # Elliptical pinnae have their own radial rise and a recessed concha.
    for side in (-1, 1):
        def ear(u, v):
            a = 2*np.pi*u
            r = .01+.99*v
            y = 99 + 13.5*r*np.cos(a)
            z = 771.0 + 6.9*r*np.sin(a) - .16*(y-99)
            bulge = 2.3*np.exp(-((r-.74)/.18)**2)
            x = 349+side*(36.1+bulge-3*r**3-.10*(y-99))
            return side*np.pi/2+0*a, x, y, z, 1.
        _part(character, "GenosEar", ear, (25, 8), (104, 37), reverse=side==1)

    def cap(u, v):
        a = (2*u-1)*np.pi
        y = 23 + (_tipline(a)-23)*v
        x, y, z = _surface(a, y, hair=True)
        return a, x, y, z, 1.
    _part(character, "HairCap", cap, (121, 24), (620, 210))

    # Convex, swept locks lie on the crown. Their points stand away from the
    # cap and break the contour at the temples, crown, and back of the head.
    def lock(start, end, top, bottom, halfwidth, depth, name):
        def tuft(u, v):
            along = v
            cross = u*2-1
            width = np.interp(along, [0, .24, .51, .72, 1],
                              [.07, .82, 1., .73, .014])
            a = DEG*(start+(end-start)*along + halfwidth*width*cross)
            y = top + (bottom-top)*along + 1.3*cross*width
            ridge = (1 - np.abs(cross-.10)/1.1).clip(0, 1)
            lift = -.6 + np.sin(np.pi*along)*(.55+ridge*depth) + 1.9*along**3
            x, y, z = _surface(a, y, hair=True, lift=lift)
            return a, x, y, z, 1.-.035*(cross+.15)**2*width
        _part(character, name, tuft, (6, 10), (27, 66), reverse=bottom<top)
        # Close the sculpted lock against an inset scalp surface. The convex
        # ridge and side walls are a volume in every viewing direction.
        part = character.parts[-1]
        u, v = np.meshgrid(np.linspace(0, 1, 6), np.linspace(0, 1, 10))
        a, _, y, _, _ = tuft(u, v)
        x, y, z = _surface(a, y, hair=True, lift=-1.0)
        underside = character.xyz(x, y, z).reshape(-1, 3)
        count = len(part.xyz)
        perimeter = np.r_[np.arange(6), np.arange(11, 60, 6),
                           np.arange(58, 53, -1), np.arange(48, 0, -6)]
        edge = np.column_stack((perimeter, np.roll(perimeter, -1)))
        walls = np.vstack((np.column_stack((edge[:, 0], edge[:, 1], edge[:, 1]+count)),
                           np.column_stack((edge[:, 0], edge[:, 1]+count, edge[:, 0]+count))))
        part.xyz = np.vstack((part.xyz, underside))
        part.faces = np.vstack((part.faces, part.faces[:, ::-1]+count, walls))
        for attribute in ("uv", "joints", "weights"):
            values = getattr(part, attribute)
            setattr(part, attribute, np.vstack((values, values)))

    for i, (top, tip, y0, y1, width) in enumerate([
        (-24,-64,41,109,11),(-12,-40,36,90,11),(4,-20,32,79,12),
        (18,-7,38,96,10),(22,3,37,104,11),(23,25,34,90,11),
        (28,72,39,105,12),(40,84,42,105,11),(-39,-85,35,82,12),
        (48,90,40,84,12),(62,110,40,92,12),(-53,-107,45,94,13),
        (83,125,36,98,14),(-90,-128,42,100,13),(115,140,40,93,13),
        (-116,-153,38,95,14),(143,165,39,96,16),(-145,-172,41,97,14),
        (169,184,36,103,12)]):
        lock(top, tip, y0, y1, width, 3.1 if i<8 else 3.6, "HairLock")
    # The anterior blades sweep left from the whorl; the two shorter posterior
    # ones open in the opposite direction over the nape.
    crown = (358,34,772)
    for mid, bend, tip, width, depth in [
        ((360,30,776),(361,21,770),(352,17.8,757), 3.5, 2.4),
        ((354,26,765),(348,24,766),(338,19.5,760), 4.1, 2.5),
        ((350,27,768),(335,26,767),(326,23.8,757), 5.3, 2.6),
        ((347,28,756),(331,30,741),(313,37.2,738), 5.9, 2.6),
        ((363,32,779),(368,26,783),(363.5,21.8,778), 3.3, 2.1),
        ((366,30,778),(375,26,776),(380.5,28.2,774), 4.0, 2.6),
        ((373,31,783),(385,35,782),(390,42.5,781), 5.5, 2.8),
        ((344,29,755),(333,28,740),(332,34.5,716), 5.4, 2.4),
    ]:
        _combed_lock(character,"HairWhorl",[crown,mid,bend,tip],width,depth,1.)

    # Two overlapping blades above each ear and a narrow temple point. Their
    # ends pass anterior to the pinna, leaving the bowl and the orbit visible.
    for sign in (-1,1):
        for offsets,width,deep,tone in [
            ([(38,60,751),(49,78,754),(44,99,751),(38,116,747)],3.7,2.4,.90),
            ([(39,55,759),(50,70,766),(47,97,762),(43.8,106,759)],4.6,2.9,.98),
            ([(44,65,770),(51,81,774),(47,98,770),(44,101,767)],3.2,2.0,.91),
        ]:
            guide=[(349+sign*x,y,z) for x,y,z in offsets]
            _combed_lock(character,"HairTemple",guide,width,deep,tone)
        for offsets,width in [
            ([(33,86,788),(35,96,800),(30,107,801),(26,119,798)],4.9),
            ([(25,92,798),(30,107,801),(23,118,801),(19,131,797)],4.4),
            ([(15,95,805),(20,110,805),(14,120,800),(12,134,795)],4.1),
        ]:
            guide=[(349+sign*x,y,z) for x,y,z in offsets]
            _combed_lock(character,"HairNape",guide,width,1.6,.86)

    for index, azimuth in enumerate(range(-165,181,45)):
        height = [48, 67, 50, 80, 60, 72, 54][index % 7]
        def feather(u,v):
            band = np.interp(v,[0,.30,.62,1],[.2,1,.79,.014])
            a = DEG*(azimuth + (8.5 if azimuth>=0 else -8.5)*v
                     + (u*2-1)*6.5*band)
            y = height+v*16-2.5*np.sin(v*np.pi)
            lift = -.4 + 4.1*v**1.9 + 1.5*np.sin(v*np.pi)*(1-np.abs(2*u-1))
            x,y,z = _surface(a,y,hair=True,lift=lift)
            return a,x,y,z,1.
        _part(character,"HairFeather",feather,(5,7),(19,32))

    # These secondary locks form the jagged edge in the three turnarounds.
    # Their roots spread over the scalp while a raised ridge turns out to the tip.
    for azimuth in (0, 85, 174, -88):
        for y0, y1, extension, drift in [
            (31, 39, 4.8, 20), (40, 55, 5.5, 15), (52, 73, 4.5, 12),
            (66, 86, 3.6, 14), (77, 99, 2.5, 16)]:
            def outer(u, v):
                cross = 2*u-1
                band = np.interp(v, [0, .32, .7, 1], [.55, 1, .65, .012])
                a = DEG*(azimuth + drift*(1-v) + 7.5*cross*band)
                y = y0+(y1-y0)*v - (1-cross**2)*1.8*np.sin(v*np.pi)
                lift = -1.0+(1+extension)*v**1.35 + (1-np.abs(cross))*band
                x,y,z = _surface(a,y,hair=True,lift=lift)
                return a,x,y,z,1.
            _part(character,"HairFringe",outer,(5,7),(22,34))
