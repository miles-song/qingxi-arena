"""Signature clothing and carried equipment traced in approved sheet pixels."""
from math import pi

import numpy as np
from PIL import Image

from geometry import Part, ease


def _surface(c, name, shape, paint, chain, subdivisions, texture_size, flip=False):
    """Sample one parametric patch twice, at mesh and texture resolution."""
    def grid(width, height):
        return np.meshgrid(np.linspace(0, 1, width), np.linspace(0, 1, height))

    nx, ny = subdivisions
    u, v = grid(nx + 1, ny + 1)
    x, y, z = shape(u, v)
    xyz = c.xyz(x, y, z).reshape(-1, 3)
    ids = np.arange(u.size).reshape(u.shape)
    a, b = ids[:-1, :-1].ravel(), ids[1:, :-1].ravel()
    faces = np.vstack((np.stack((a, b, a + 1), 1), np.stack((a + 1, b, b + 1), 1)))
    if flip:
        faces = faces[:, ::-1]
    joints, weights = c.weights(y.ravel(), chain)
    uvs = np.stack((u, v), axis=-1).reshape(-1, 2)
    u, v = grid(*texture_size)
    colors = paint(u, v, *shape(u, v))
    texture = Image.fromarray(np.uint8(np.clip(colors, 0, 255)))
    c.parts.append(Part(name, xyz, faces, uvs, joints, weights, texture))


def _mix(a, b, fraction):
    fraction = np.asarray(fraction)[..., None]
    return a * (1 - fraction) + b * fraction


def _path(c, name, rows, chain, color, sides=8):
    """Small cords have a round section perpendicular to the traced centreline."""
    rows = np.asarray(rows, dtype=float)
    centers = rows[:, :3]
    tangent = np.gradient(centers, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    across = np.cross(tangent, [0., 0., 1.])
    across /= np.maximum(1e-8, np.linalg.norm(across, axis=1, keepdims=True))
    depth = np.cross(tangent, across)
    angles = np.linspace(0, 2 * pi, sides + 1)
    verts = centers[:, None] + rows[:, 3, None, None] * (
        across[:, None] * np.cos(angles)[None, :, None]
        + depth[:, None] * np.sin(angles)[None, :, None])
    x, y, z = verts.transpose(2, 0, 1)
    ids = np.arange(x.size).reshape(x.shape)
    a, b = ids[:-1, :-1].ravel(), ids[1:, :-1].ravel()
    faces = np.vstack((np.stack((a, b, a+1), 1), np.stack((a+1, b, b+1), 1)))
    u, v = np.meshgrid(np.linspace(0, 1, sides+1), np.linspace(0, 1, len(rows)))
    texture = Image.new("RGB", (8, 8), color)
    joints, weights = c.weights(y.ravel(), chain)
    c.parts.append(Part(name, c.xyz(x, y, z).reshape(-1, 3), faces, np.stack((u, v), -1).reshape(-1, 2),
                        joints, weights, texture))


def _chest_depth(c, x, y):
    rows = np.asarray(c.spec["body"])
    left, right, near, far = [np.interp(y, rows[:, 0], rows[:, i]) for i in range(1, 5)]
    t = np.clip((2*x-left-right)/(right-left), -.98, .98)
    return (near+far)/2 - (far-near)*.5*np.sqrt(1-t*t)


def _harness(c, name, rows):
    """Raised leather webbing sampled at the actual position on the front drawing."""
    rows = np.asarray(rows, dtype=float)
    for sign in (-1, 1):
        def shape(u, v):
            y = rows[0, 0]+v*(rows[-1, 0]-rows[0, 0])
            cx, half = [np.interp(y, rows[:, 0], rows[:, i]) for i in (1, 2)]
            x = c.spec["front"] + sign * cx + (2*u-1)*half
            z = _chest_depth(c, x, y) - (2+2.7*np.sin(pi*u))
            return x, y, z

        _surface(c, name+(".R" if sign < 0 else ".L"), shape,
                 lambda u,v,x,y,z: c.sample(x, y), ["Chest", (335, 50, "Spine")],
                 (5, 25), (32, 192))


def _cape(c):
    from saitama_anatomy import fit_arm_spread

    fit_arm_spread(c)
    # Front and rear illustrations disagree in spread by 86 px at the hem.
    # Use one intermediate half-width; each paint projection uses its own drawing.
    rows = np.array([
        # y, physical half-width, back half-width, front half-width, near/far in side view
        [172, 67, 71, 65, 771, 833], [192, 112, 110, 110, 754, 842],
        [213, 119, 118, 119, 803, 849], [265, 124, 122, 132, 815, 859],
        [360, 132, 123, 152, 811, 874], [450, 145, 129, 169, 812, 890],
        [500, 157, 133, 177, 813, 896], [550, 170, 145, 190, 809, 904],
        [645, 194, 159, 207, 810, 918], [795, 222, 193, 236, 818, 939],
    ])
    # Keep the entire shoulder seam fixed to the same bone as both clasps.
    chain = ["Chest", (247, 36, "Cape"), (476, 82, "CapeTip")]
    for tag, sign in (("R", -1), ("L", 1)):
        c.joint("CapeHem."+tag, "CapeTip", sign*104, 625, -113)

    def chart(u, v):
        t = np.abs(2*u-1)
        y = 172+623*v
        width, bw, fw, near, far = [np.interp(y, rows[:, 0], rows[:, i]) for i in range(1, 6)]
        horiz = np.interp(t, [0,.25,.52,.69,.82,1], [0,.34,.67,.85,1,.73])
        depth = np.interp(t, [0,.25,.52,.69,.82,1], [1,.96,.82,.65,.42,0])
        crest = 2.5*np.sin(t*5*pi) * np.sin(pi*t)
        z = near+(far-near)*depth+crest
        shoulder = np.interp(t, [0,.46,.69,.82,1], [-8,-4,3,12,34])*(1-v)**9
        hem = np.interp(t, [0,.26,.52,.69,.82,1], [15,14,11,6,-2,19])*v**8
        z -= np.maximum(0, hem) * (1.3 * depth)
        signed = np.sign(u-.5)*horiz
        return y, width, bw, fw, z, signed, shoulder, hem, t

    for outer in (True, False):
        def shape(u, v):
            y, width, bw, fw, z, signed, shoulder, hem, t = chart(u, v)
            # Wrap the turned edge into the front plane at either hip.
            return 331+signed*(width+(0 if outer else -.9)), y+shoulder+hem, z+(0 if outer else -1.6)

        def paint(u, v, x, yy, zz):
            y, width, bw, fw, z, signed, shoulder, hem, t = chart(u, v)
            rear_y = y+shoulder+np.interp(t, [0,.25,.52,.69,.82,1], [34,31,18,10,-2,13])*v**8
            rear = c.sample(1237-signed*(bw-2), rear_y-1)
            front_y = y+shoulder+np.interp(t, [0,.25,.52,.69,.82,1], [-5,-9,-15,-15,-2,17])*v**8
            front = c.sample(331+signed*(fw-2), front_y-2)
            # Only the turned-back white hem and its smoke embroidery are visible
            # without foreground arms, gloves or legs in the front drawing.
            gray = (174+9*np.cos(t*8*pi)+4*np.cos(t*3*pi))[..., None] * np.array([1.02,1,.99])
            visible = ease((t-.81)/.04)*ease((v-.65)/.15)
            lining = _mix(gray, front, visible)
            if outer:
                # The panel turned forward around the side has a cloud on both hems.
                painted = _mix(rear, _mix(rear, front, ease((v-.65)/.13)), ease((t-.825)/.045))
                side = c.sample(np.clip(z,839,932), np.minimum(yy,802))
                side_window = ease((t-.52)/.16)*(1-ease((t-.90)/.09))*ease((v-.82)/.12)
                return _mix(painted,side,side_window)
            return lining

        _surface(c, "CapeCloth" if outer else "CapeLining", shape, paint, chain,
                 (64, 45), (504, 664), flip=outer)
        patch = c.parts[-1]
        px = patch.xyz[:, 0] / c.scale
        row = c.spec["floor"] - patch.xyz[:, 1] / c.scale
        hem = ease((row - 560) / 150)
        left = ease((px + 105) / 210)
        patch.weights[:, 0] *= 1-hem
        patch.joints[:, 2] = list(c.nodes).index("CapeHem.R")
        patch.joints[:, 3] = list(c.nodes).index("CapeHem.L")
        patch.weights[:, 2] = hem * (1-left)
        patch.weights[:, 3] = hem * left

    # Collar wraps behind the neck and opens over both collarbones.
    for sign in (-1, 1):
        def shape(u, v):
            # From the split at the front of the neck, over the clavicle,
            # around the outside shoulder and back to the centre nape.
            stations = [0,.19,.38,.55,.74,1]
            inner = ([37,37,34,31,23,0], [184,155,148,144,142,140], [753,760,778,799,816,821])
            outer = ([40,64,90,106,73,0], [206,213,202,195,177,171], [740,746,765,790,823,837])
            x,y,z = [np.interp(u,stations,i)*(1-v)+np.interp(u,stations,o)*v for i,o in zip(inner,outer)]
            # Tuck the stand collar around the neck; open the outer seam
            # across the shoulder cap at the end of the clavicle.
            y -= 2*np.sin(pi*v)
            x += (-5*np.exp(-((y-159)/8)**2)+4.5*np.exp(-((y-188)/7)**2))*ease((x-33)/20)
            return 331+sign*x,y,z

        def paint(u,v,x,y,z):
            front = c.sample(x,y)
            rear = c.sample(1237-(x-331),y)
            side = c.sample(z,y)
            # Paper or skin visible through the opening must not be painted on cloth.
            for color in (front,rear,side):
                invalid=(color[...,0]-color[...,2]>26) | (np.min(color,-1)>240) | (np.max(color,-1)<145)
                color[invalid] = (225,220,213)
            return _mix(_mix(front,rear,ease((u-.42)/.17)),side,.48*np.sin(pi*u)**4)

        _surface(c,"CapeCollar",shape,paint,["Chest"],(32,8),(172,62), flip=sign>0)
        x = 331+sign*64
        c.capsule("CapeClasp",(x,195,745),(11.5,9.5,5),"Chest",rect=(48,32),
                  back_front=True,side_front=True,fill=(56,56,57))


def _exchanger(c):
    # Rectangular stamped metal grille. Rear face samples the printed slot array.
    for rim, depth in [(True, 1.), (False, 2.3)]:
        hw, hh = (17.5, 12.5) if rim else (15.4, 9.9)
        def shape(u,v):
            y=150+(2*v-1)*hh
            x=350+(2*u-1)*(hw-2*np.abs(2*v-1)**5)
            z=801+.21*(y-138)+depth+1.5*(1-(2*u-1)**6)
            return x,y,z
        _surface(c,"HeatExchangerFrame" if rim else "HeatExchangerGrille",shape,
                 lambda u,v,x,y,z:c.sample(1197-(x-350),y),["Neck"],(10,5),(70,50),flip=True)
    c.loft("HeatExchangerHousing",[(137.5,335,365,792,801.5),(140,333,367,793,802.6),
                                   (157,333,367,796,806.2),(162,335,365,798,806.8)],
           ["Neck"],sides=22,step=8,color=(66,62,54))


def _cask(c):
    # Barrel is coopered across the shoulders. The raised hoops run around its X axis.
    hoops = [(-102,5),(-60,10),(58,10),(102,5)]

    def body(u,v):
        dx=(2*v-1)*109
        f=np.abs(dx/109)
        band=sum(2.5*(1-ease((np.abs(dx-k)-w+1.5)/3)) for k,w in hoops)
        ang=2*pi*u
        ry=87-17*f**2.2+band
        rz=77-15*f**2.2+band
        # The crown falls toward the shoulder on the near side of the load.
        z=864+10*f**2+rz*np.cos(ang) - 16*(1-f)*np.maximum(-np.sin(ang),0)**3
        return 295+dx, 301+9*f**2+ry*np.sin(ang), z

    def paint(u,v,x,y,z):
        # Rear projection identifies each stave, ring and rivet even on the reverse.
        f=np.abs(2*v-1)
        source_x=1254-(x-295)*.973
        color=c.sample(source_x,np.clip(y,222+26*f**2,383-15*f**2))
        paper=(color.min(-1)>193)&(color.max(-1)-color.min(-1)<24)
        color[paper]=c.sample(source_x[paper],np.full(paper.sum(),252.))
        return color
    _surface(c,"CaskStavesAndHoops",body,paint,["Chest"],(40,72),(424,250))
    # Closed barrel heads use the unobstructed half of the end-on illustration.
    for sign in (-1,1):
        def shape(u,v):
            rad=.006+.994*v
            angle=u*2*pi
            y=310+70*rad*np.sin(angle)
            z=874+62*rad*np.cos(angle)
            x=295+sign*(109-1.1*(1-rad)+1.8*np.exp(-((rad-.96)/.04)**2))
            return np.broadcast_to(x,y.shape),y,z
        def cap_paint(u,v,x,y,z):
            sample_x=np.where(z < 852, 869+(869-z)*.91, z)
            sample_y=314+(y-310)*1.01
            color=c.sample(sample_x,sample_y)
            paper=(color.min(-1)>183)&(color.max(-1)-color.min(-1)<30)
            color[paper]=c.sample(872+.86*(sample_x[paper]-872),314+.87*(sample_y[paper]-314))
            return color
        _surface(c,"CaskHead",shape,cap_paint,["Chest"],(48,12),(200,80),flip=sign>0)
    _harness(c,"CaskHarness",[(225,60,5),(235,78,10),(251,86,9),(283,92,8),
                              (315,94,7),(350,92,5),(375,92,1.2)])
    for sign in (-1,1):
        # The cork and glass neck lean towards the centre on both hips.
        rows=[(411,78,6,8),(414,77,12,11),(418,78,11,10),(429,80,8,8),
              (432,81,15,14),(437,82,15,15),(440,83,10,10),(449,85,12,12),
              (455,88,20,18),(465,90,30,25),(475,91,34,28),(492,92,35,30),
              (506,93,30,26),(513,95,20,19),(517,99,16,14),(523,103,9,8)]
        source=[(y,295+sign*dx-w,295+sign*dx+w,724-d,724+d) for y,dx,w,d in rows]
        c.loft("BeltFlask",source,["Hips"],rect=(180,146),sides=36,step=7,
               back_offset=0,fill=(104,70,92),side_front=True)


def _bean(c):
    # Rear bounds in source coordinates including the taper below the fifth bean.
    rows=np.array([(206,1274,1284,820,847),(216,1246,1286,814,852),
                   (231,1224,1287,810,861),(249,1209,1289,808,871),
                   (275,1193,1290,810,879),(303,1182,1291,812,886),
                   (340,1174,1291,814,890),(371,1174,1288,817,888),
                   (401,1181,1283,820,879),(428,1190,1276,822,869),
                   (449,1204,1265,825,851),(464,1223,1253,827,837),
                   (478,1239,1254,830,834),(489,1249,1254,831,833)])
    peas=[(1254,253,19),(1240,296,22),(1234,339,20),(1234,382,21),(1236,428,19)]
    def shape(u,v):
        y=206+283*v
        lx,rx,near,far=[np.interp(y,rows[:,0],rows[:,i]) for i in range(1,5)]
        a=2*pi*u
        xr=(lx+rx)/2 + (rx-lx)*np.sin(a)/2
        side=np.cos(a)
        bumps=np.zeros_like(xr)
        for px,py,r in peas:
            r2=((xr-px)/r)**2+((y-py)/(r*1.07))**2
            bumps+=np.maximum(0,1-r2)**.95
        edge=2*np.exp(-((np.abs(np.sin(a))-.96)/.045)**2)
        # Keep the side drawing's measured bean depth by reserving space for the relief.
        z=(near+far)/2 + ((far-near)/2)*side + ease(side)*np.minimum(1,(rx-lx)/40)*(6.2*bumps-3.2+edge)
        return 330+(1225-xr),y,z
    def paint(u,v,x,y,z):
        xr=1225-(x-330)
        left,right=[np.interp(y,rows[:,0],rows[:,i]) for i in (1,2)]
        xr=np.clip(xr,left+.9,right-.9)
        back=c.sample(xr,np.clip(y,207,487))
        # Retain the raised tan binding around the perimeter in rear and profile.
        ridge=np.interp(y, [206,230,270,305,350,390,435,465],[837,833,843,849,851,846,835,831])
        # The arm hides the inboard half in the profile drawing.
        visible_z=np.where(z<ridge-2, ridge+(ridge-2-z)*.55,z)
        far=np.interp(y, rows[:,0], rows[:,4])
        side=c.sample(np.clip(visible_z,ridge-2,np.maximum(ridge-1,far-2)),np.minimum(y,461))
        covered=(side[...,1]<side[...,0]*.92) | (side[...,2]>.86*side[...,1])
        side[covered]=[121,130,65]
        return _mix(side,back,ease((np.cos(2*pi*u)+.25)/.60))
    _surface(c,"BeanPod",shape,paint,["Chest"],(64,65),(306,364),flip=False)
    _path(c,"BeanStem",[(276,215,831,6),(276,207,835,6),(273,201,839,4.5),
                         (267,192,843,3.8),(258,183,850,4),(256,182,851,1)],["Chest"],(125,124,62))
    _harness(c,"BeanShoulderStrap",[(205,40,3),(214,52,8),(235,60,7),
                                   (258,65,6),(288,68,4),(319,67,2),(337,66,1)])
    for name,points,color in [
        ("BellShortTie",[(327,373,707,2),(318,384,695,2.4),(316,411,690,2.3),
                         (315,449,689,2),(315,473,689,1.7)],(184,162,114)),
        ("BellLongTie",[(329,374,707,2.6),(341,386,697,3),(344,414,691,2.9),
                        (342,468,688,2.7),(342,526,687,2.4),(341,577,688,1.7)],(175,151,105)),
        ("BeanSashTail",[(268,373,743,3),(246,400,736,4),(232,430,733,3.7),
                         (221,466,737,4.5),(208,512,738,3.4)],(142,112,79))]:
        _path(c,name,points,["Hips"],color)
    rows=[(372,326,330,699,705),(376,324,332,695,702),(381,323,332,688,698),
          (385,318,336,683,700),(393,313,341,677,704),(401,314,340,679,704),
          (406,318,337,682,700),(409,324,332,687,695)]
    c.loft("BellBrass",rows,["Hips"],rect=(110,68),sides=32,step=3,
           side_front=False,back_front=True,fill=(166,120,56))


def build_gear(character):
    """Append equipment to a loaded geometry.Character before atlas compilation."""
    {"01":_cape, "02":_exchanger, "03":_cask, "04":_bean}[character.spec["sheet"][:2]](character)
