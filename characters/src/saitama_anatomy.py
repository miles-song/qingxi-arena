"""Saitama's continuous stretch suit, measured in the approved drawing's pixels."""
import numpy as np
from PIL import Image

from geometry import Part, ease


# Height, distance from the center line to the inner/outer edges (signed
# for the trunk), and fore/aft profile edges. The cloak hides the back.
TRUNK = (
    (157,-14,14,762,798), (170,-35,35,760,808), (185,-78,78,755,819),
    (201,-91,91,743,824), (224,-89,89,730,825), (251,-85,85,722,823),
    (274,-81,81,714,821), (291,-79,79,716,819), (323,-76,76,714,816),
    (348,-71,71,715,814), (362,-70,70,716,814), (377,-71,71,715,815),
    (386,-71,71,714,815), (391,-71,71,714,815), (416,-72,72,714,816),
    (422,-73,73,714,816), (443,-78,78,713,822), (465,-82,82,713,826),
    (482,-83,83,713,826), (495,-78,78,715,823), (505,-65,65,714,821),
    (511,-35,35,717,814), (515,-12,12,738,798), (517,-2,2,755,783))
SLEEVE = (
    (184,84,92,785,799), (190,77,105,771,807), (204,75,113,757,817),
    (221,76,119,752,823), (243,79,122,752,825), (261,80,123,755,825),
    (284,81,126,758,825), (309,85,129,762,823), (331,90,132,768,820),
    (343,94,135,770,819), (355,96,139,769,820), (365,98,139,771,819),
    (380,97,144,767,818), (397,99,146,765,815), (411,102,147,764,812))
TROUSER = (
    (459,18,71,728,822), (479,8,84,715,826), (498,2,87,714,825),
    (516,3,89,718,822), (542,8,92,723,822), (579,14,94,731,820),
    (612,22,95,738,819), (648,31,95,745,819), (670,35,95,750,818),
    (681,35,98,751,821), (693,34,100,752,822), (705,36,98,754,820),
    (722,39,99,758,827), (744,39,108,761,833), (756,40,110,761,836),
    (766,44,106,765,835), (779,49,101,770,830))


def section_edges(rows, y):
    """Monotone cubic sections retain the measured edges with continuous slopes."""
    data = np.asarray(rows, dtype=float)
    levels, values = data[:, 0], data[:, 1:]
    spans = np.diff(levels)
    slopes = np.diff(values, axis=0) / spans[:, None]
    tangent = np.zeros_like(values)
    tangent[0], tangent[-1] = slopes[0], slopes[-1]
    before, after = slopes[:-1], slopes[1:]
    same_direction = before*after > 0
    a, b = (2*spans[1:]+spans[:-1])[:, None], (spans[1:]+2*spans[:-1])[:, None]
    denominator = np.divide(a, before, out=np.zeros_like(before), where=same_direction)
    denominator += np.divide(b, after, out=np.zeros_like(after), where=same_direction)
    tangent[1:-1] = np.divide(a+b, denominator, out=np.zeros_like(before),
                               where=same_direction)
    i = np.clip(np.searchsorted(levels, y)-1, 0, len(levels)-2)
    h = spans[i]
    t = np.clip((y-levels[i])/h, 0, 1)
    t2, t3 = t*t, t*t*t
    return [(2*t3-3*t2+1)*values[i, edge] + (t3-2*t2+t)*h*tangent[i, edge]
            + (-2*t3+3*t2)*values[i+1, edge] + (t3-t2)*h*tangent[i+1, edge]
            for edge in range(4)]


def rounded_section(rows, x, y, z, region):
    levels = np.asarray(rows, dtype=float)[:, 0]
    left, right, near, far = section_edges(rows, y)
    rx, rz = (right-left)*.5, (far-near)*.5
    u = (x-(left+right)*.5)/rx
    v = (z-(near+far)*.5)/rz
    front = np.maximum(-v, 0)

    def bump(height, radius):
        return np.exp(-((y-height)/radius)**2)

    if region == "trunk":
        # Subtle pectoral lobes flank the sternum. The rib cage narrows above
        # the belt; abdominal volume remains visible below the chest.
        v = v + front * (
            .17*bump(242,43)*np.exp(-((np.abs(x)-41)/31)**2)
            - .055*bump(278,24)*np.exp(-(x/15)**2)
            - .030*bump(285,19)*np.exp(-((np.abs(x)-46)/33)**2)
            + .048*bump(329,36)*np.exp(-(x/48)**2)
            + .036*bump(463,37)*np.exp(-(x/58)**2))
        exponent = 2.25
    elif region == "sleeve":
        # Finish the deltoid above the biceps insertion. The olecranon
        # stays pronounced on the rear side when the elbow flexes.
        v = v + front*(.20*bump(227,32) + .14*bump(291,37) - .10*bump(354,21))
        v = v - np.maximum(v,0)*(.13*bump(301,35) + .21*bump(360,12))
        exponent = 2.05
    else:
        # The approved profile's patella edge is near x=745 at rows 670–690.
        # A broad cloth-covered knee keeps the tibial entry off a sharp ledge.
        v = v + front*(.12*bump(567,59) - .025*bump(711,21))
        v = v - np.maximum(v,0)*(.065*bump(583,58) - .14*bump(680,16))
        exponent = 2.12
    radial = ((np.abs(u)**exponent + np.abs(v)**exponent)**(1/exponent)-1)*np.minimum(rx,rz)
    return np.maximum(radial, np.maximum(levels[0]-y, y-levels[-1]))


def distances(x, y, z):
    ax = np.abs(x)
    trunk = rounded_section(TRUNK, x, y, z, "trunk")
    sleeve = rounded_section(SLEEVE, ax, y, z, "sleeve")
    # The two thigh fields blend through the perineum with a continuous normal.
    # Its hidden rear depth is inferred under the approved cape.
    leg = smooth_join(rounded_section(TROUSER, x, y, z, "leg"),
                      rounded_section(TROUSER, -x, y, z, "leg"), 8)
    return trunk, sleeve, leg


def smooth_join(a, b, radius):
    return np.minimum(a,b) - np.maximum(0, radius-np.abs(a-b))**2/(4*radius)


def surface():
    # Surface nets yield one vertex in every crossed cell. Neighbouring
    # branches share the same indexed mesh through the armpit and crotch.
    step = 6.25
    origin = np.array([-162.5, 151, 690])
    axes = [np.arange(lo, hi, step) for lo, hi in zip(origin, (168.75,789,853))]
    x, y, z = np.meshgrid(*axes, indexing="ij", sparse=True)
    trunk, sleeve, leg = distances(x,y,z)
    field = smooth_join(smooth_join(trunk,sleeve,13),leg,10)
    corners = np.array(list(np.ndindex(2,2,2)))
    shape = np.array(field.shape)-1
    values = np.stack([field[tuple(slice(k, k+n) for k,n in zip(c,shape))] for c in corners])
    cells = np.argwhere((values.min(0)<0) & (values.max(0)>=0))
    v = values[(slice(None),*cells.T)]
    points = np.zeros_like(cells, dtype=float)
    count = np.zeros(len(cells))
    for a, c in enumerate(corners):
        for axis in np.flatnonzero(c==0):
            b = a + (4,2,1)[axis]
            hit = (v[a]<0)!=(v[b]<0)
            fraction = v[a,hit]/(v[a,hit]-v[b,hit])
            points[hit] += c
            points[hit,axis] += fraction
            count[hit] += 1
    xyz = origin + step*(cells + points/count[:,None])
    index = np.full(shape, -1, dtype=int)
    index[tuple(cells.T)] = np.arange(len(cells))
    faces = []
    for axis in range(3):
        lo, hi = [slice(None)]*3, [slice(None)]*3
        lo[axis], hi[axis] = slice(None,-1), slice(1,None)
        start, end = field[tuple(lo)], field[tuple(hi)]
        edge = np.argwhere((start<0)!=(end<0))
        u,v = np.eye(3,dtype=int)[[(axis+1)%3,(axis+2)%3]]
        quads = np.stack([index[tuple((edge-d).T)] for d in (u+v,v,0,u)], axis=1)
        inward = start[tuple(edge.T)]>=0
        quads[inward] = quads[inward,::-1]
        faces.extend([quads[:,[0,1,2]],quads[:,[0,2,3]]])
    faces = np.vstack(faces)
    # Relax cell-to-cell waviness on joint transitions before splitting the
    # UV charts. Every neighbouring triangle shares the resulting 3D vertex.
    edges = np.unique(np.sort(faces[:,[0,1,1,2,2,0]].reshape(-1,2),axis=1),axis=0)
    source, target = np.concatenate((edges,edges[:,::-1])).T
    degree = np.bincount(source,minlength=len(xyz))
    blend = np.interp(xyz[:,1],[170,190,330,375,417,480,622,680,735,766],
                      [0,.8,.8,1,0,0,.6,1,.8,0])
    for _ in range(3):
        mean = np.stack([np.bincount(source,weights=axis[target])/degree for axis in xyz.T],axis=1)
        xyz += .34*blend[:,None]*(mean-xyz)
    # Broad fabric tension comes from the compact front and profile drawings.
    # Creases fade into the side planes, keeping one continuous cloth surface.
    x, y, z = xyz.T
    ax = np.abs(x)
    front = ease((779-z)/45)
    waist_line = 372 + .21*(72-ax)
    waist = np.exp(-((ax-63)/22)**2)
    folds = waist*(2.1*np.exp(-((y-waist_line)/8.5)**2)
                   - 1.4*np.exp(-((y-waist_line-10)/13)**2))
    crotch_line = 508-.24*ax
    folds += np.exp(-((ax-31)/32)**2)*(
        1.8*np.exp(-((y-crotch_line)/8)**2)
        - 1.0*np.exp(-((y-crotch_line-11)/13)**2))
    knee_line = 695+.30*(ax-65)
    knee = np.exp(-((ax-65)/31)**4)
    folds += knee*(3.8*np.exp(-((y-knee_line-9)/12)**2)
                   - 2.2*np.exp(-((y-knee_line+9)/14)**2))
    xyz[:,2] += front*folds
    return xyz, faces


def build_cuffs(c, tag, fitted_leg, wrist, ankle):
    cuff = [(403,180,231,763,815), (410,178,231,762,815),
            (430,177,228,760,813), (452,177,221,757,806),
            (478,176,215,755,797), (489,176,215,752,794),
            (497,177,212,752,793), (505,175,215,748,790),
            (510,175,218,746,791)]
    boot_top = [(766,220,288,766,838),(774,220,288,767,838),
                (794,220,284,770,839),(816,220,281,772,840),
                (831,221,276,775,839)]
    def oriented(rows):
        return rows if tag=="R" else [(y,662-hi,662-lo,near,far) for y,lo,hi,near,far in rows]

    def leather(name, rows, bones, rect, boots=False):
        c.loft(name,rows,bones,rect=rect,sides=36,back_front=not boots,fill=(143,55,43))
        raw = np.array(c.parts[-1].texture,dtype=float)
        r,g,b = raw.transpose(2,0,1)
        valid = (r-g>17)&(g<142)&(b<126)
        if boots:
            valid |= (np.maximum.reduce((r,g,b))<84)
        # Side projections overlap the belt and cape in a few perimeter pixels.
        a=np.linspace(-np.pi/2,1.5*np.pi,raw.shape[1])
        shade=(1+.13*np.cos(a))[None,:,None]*np.array([151,58,47])
        c.parts[-1].texture=Image.fromarray(np.where(valid[:,:,None],raw,shade).astype("uint8"))
    leather("Arm."+tag,oriented(cuff),["Forearm."+tag,(wrist,14,"Hand."+tag)],(184,176))
    lower = [row for row in fitted_leg if row[0]>831]
    leather("Leg."+tag,oriented(boot_top)+lower,["Shin."+tag,(ankle,24,"Foot."+tag)],(274,322),True)
    # The front and back drawings place the feet at different lateral
    # positions. Keep the calf entry fixed and bring the boot under the knee.
    boot = c.parts[-1]
    y = c.spec["floor"]-boot.xyz[:,1]/c.scale
    x = boot.xyz[:,0]/c.scale
    boot.xyz[:,0] -= np.sign(x)*ease((y-765)/115)*(6+4*ease((np.abs(x)-95)/53))*c.scale


def suit_weights(c, points):
    x,y,z = points.T
    trunk, sleeve, leg = distances(x,y,z)
    arm_share = ease(.5+(trunk-sleeve)/46)
    leg_share = ease(.5+(trunk-leg)/45) * ease((y-448)/72)
    hip = ease((y-365)/95)
    chest = 1-ease((y-251)/124)
    spine = 1-hip-chest
    base = (1-arm_share)*(1-leg_share)
    w = {"Hips":base*hip, "Spine":base*spine, "Chest":base*chest}
    for tag, side in (("R",x<0),("L",x>=0)):
        arm = arm_share*side
        clavicle = (1-ease((y-182)/66))*.30
        # More upper-arm influence near the outer shoulder cap. A strip of
        # collarbone remains driven by the chest when a punch is extended.
        clavicle *= 1-ease((np.abs(x)-60)/35)
        # The rear elbow point travels with the ulna. The anterior elbow
        # crease spans a broader blend to preserve a bend without a bulge.
        rear=ease((z-775)/36)
        forearm = ease((y-335+9*rear)/(51-11*rear))
        w["Clavicle."+tag] = arm*clavicle
        w["UpperArm."+tag] = arm*(1-clavicle)*(1-forearm)
        w["Forearm."+tag] = arm*(1-clavicle)*forearm
        # At the crotch both upper legs share influence continuously.
        lside = ease(.5+(x if tag=="L" else -x)/23)
        thigh = (1-arm_share)*leg_share*lside
        # Keep the visible patella in the centre of the knee rotation. The
        # rear crease transitions more quickly between femur and tibia.
        rear=ease((z-763)/48)
        shin = ease((y-650-12*rear)/(72-23*rear))
        w["Thigh."+tag] = thigh*(1-shin)
        w["Shin."+tag] = thigh*shin
    weights = np.stack(list(w.values()), axis=1)
    idx = np.argsort(weights,axis=1)[:,-4:][:,::-1]
    weights = np.take_along_axis(weights,idx,1)
    weights /= weights.sum(axis=1)[:,None]
    indices = np.array([list(c.nodes).index(n) for n in w])[idx]
    return indices.astype(np.uint16), weights.astype(np.float32)


def fit_arm_spread(c):
    """Set cuff and fist positions from both drawings, keeping sockets local."""
    bones = list(c.nodes)
    arm_joints = [i for i,name in enumerate(bones) if name.split(".")[0] in ("UpperArm","Forearm","Hand")]

    def offset(y):
        return c.scale*np.interp(y,[180,215,275,315,350,400,415,450,500,560],[0,3,10,13.7,15,14.5,13.8,16,16.3,15.6])

    for part in c.parts:
        w = np.sum(np.isin(part.joints,arm_joints)*part.weights,axis=1)
        if not np.any(w):
            continue
        y = c.spec["floor"]-part.xyz[:,1]/c.scale
        part.xyz[:,0] += np.sign(part.xyz[:,0])*w*offset(y)
    for index in arm_joints:
        point = c.nodes[bones[index]]
        point[0] += np.sign(point[0])*offset(c.spec["floor"]-point[1]/c.scale)


def projected_paint(c, points, faces):
    from saitama_suit_paint import rear_cloth
    # Front, profile, and rear charts have separate islands and match the
    # absolute projections. Mask the white cape and hanging gloves in the
    # source before they can become paint on a moving sleeve or trouser.
    charts = []
    for index, (offset,width) in enumerate(((166,332),(690,164),(166,332))):
        xx,yy = np.meshgrid(np.arange(width)+offset, np.arange(634)+151)
        raw = c.sample(xx,yy)
        gold = ((raw[:,:,0]-raw[:,:,2])>57) & ((raw[:,:,1]-raw[:,:,2])>29)
        zipper = (index==0) & (abs(xx-331)<16) & (yy>195) & (yy<262)
        mid = (yy>387)&(yy<420)
        if index != 1:
            mid &= abs(xx-331)<84
        belt = mid & (np.max(raw,axis=2)<115)
        keep = gold | zipper | belt
        # Gold and dark umber folds from the approved neutral jumpsuit.
        fallback = np.zeros_like(raw) + (234,190,91)
        fallback[mid] = (46,44,42)
        if index==2:
            keep = np.zeros_like(keep)
            painted = rear_cloth(c, points, faces, offset-331, 151, width, raw.shape[0])
            fallback[~mid] = painted[~mid]
        chart = np.where(keep[:,:,None],raw,fallback)
        # A belt crossing UV projections has one physical top and bottom edge.
        # Mask the source forearm/cape occlusion at the side chart boundary.
        belt_band = (yy >= 388) & (yy <= 419)
        if index != 1:
            belt_band &= abs(xx-331) < 84
        chart[belt_band] = (46,44,42)
        charts.append(chart)
    # An anterior arm covers the hip in profile. Use clean neighbouring areas
    # of trouser fabric across that occlusion, retaining the true hip edge.
    profile=charts[1]
    px,py=np.meshgrid(np.arange(profile.shape[1])+690,np.arange(profile.shape[0])+151)
    mix=ease((px-724)/15)*ease((827-px)/15)*ease((py-422)/22)*ease((584-py)/22)
    # Sample an uninterrupted region of the front reference's upper thigh.
    fabric=np.median(c.image[550:572,260:284],axis=(0,1))
    profile[:]=profile*(1-mix[:,:,None])+fabric*mix[:,:,None]
    return Image.fromarray(np.concatenate(charts,axis=1).clip(0,255).astype("uint8"))


def build_suit(c):
    # The nape joins the occiput above the ears' lower edge in profile. Flesh
    # continues behind the jaw down to the existing collar and neck joint.
    neck = next(part for part in c.parts if part.name=="Neck")
    c.parts.remove(neck)
    neck_rows = [(99,318,345,775,799),(108,311,350,765,805),
                 (119,306,355,756,808),(130,304,357,753,808),
                 (141,304,357,753,811),(155,304,358,756,815),
                 (178,301,363,755,812),(192,310,354,750,802)]
    neck_y=c.spec["skeleton"][3]
    c.loft("Neck",neck_rows,["Head",(neck_y,13,"Neck"),(neck_y+25,8,"Chest")],
           rect=(200,142),sides=40,fill=(214,166,138))
    neck = c.parts[-1]
    rgb=np.asarray(neck.texture).copy()
    cloth=(rgb[:,:,0].astype(float)-rgb[:,:,2]<27)|(rgb[:,:,1]<95)
    rgb[cloth]=(218,168,139)
    neck.texture=Image.fromarray(rgb)
    p, faces = surface()
    xyz = c.xyz(p[:,0]+331,p[:,1],p[:,2])
    tri = xyz[faces]
    normals = np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
    side = abs(normals[:,0]) > 1.5*abs(normals[:,2])
    chart = np.where(side,1,np.where(normals[:,2]>=0,0,2))
    # The belt, hidden in profile by the forearm, must stay on the waist.
    # Route the cuff end of each sleeve to its clean frontal fabric chart.
    cx,cy,_ = p[faces].mean(axis=1).T
    chart[(abs(cx)>92)&(cy>378)&(cy<419)] = 0
    # Duplicate only where a triangle crosses between texture charts.
    keys, remap = np.unique((faces*3+chart[:,None]).ravel(),return_inverse=True)
    vertex, which = keys//3, keys%3
    points = p[vertex]
    xx,yy,zz = points.T
    u = np.where(which==1,332+zz-690,xx+331-166+np.where(which==2,496,0))
    uv = np.column_stack((u/(828-1),(yy-151)/(634-1)))
    joints, weights = suit_weights(c, points)
    c.parts.append(Part("Torso",xyz[vertex],remap.reshape(-1,3),uv,joints,weights,projected_paint(c,p,faces)))
    # An oval metal boss protrudes beyond the cloth at belt height in profile.
    c.capsule("BeltBuckle",(331,404,716),(25,24,11),"Hips",
              rect=(96,96),side_color=(179,129,53),back_front=True,fill=(195,150,70))
