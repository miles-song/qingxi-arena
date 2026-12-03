"""Registered cloth and equipment sections of the approved Sijidou turnaround."""
import numpy as np
from PIL import Image

from body_continuity import _hermite
from geometry import ease
from sijidou_hands import WRIST_BLEND, WRIST_SKIN, WRIST_Y, roll_grip, seat_remedy_grip, weld_palm

def _edges(mask):
    change = np.diff(np.r_[False, mask, False].astype(int))
    left, right = np.flatnonzero(change == 1), np.flatnonzero(change == -1)
    return [(a + .1, b - .1) for a, b in zip(left, right) if b - a >= 3]


def _boundary(runs, current, column, limit):
    if not runs:
        return current
    nearest = min((run[column] for run in runs), key=lambda point: abs(current - point))
    return nearest if abs(current - nearest) <= limit else current


def _clothing(c, part, outlines):
    # Rings keep their cross-sectional shape, texture coordinates and joint weights.
    # Opposite orthographic drawings disagree on the position of the wrapped calves.
    points = part.xyz
    x = points[:, 0] / c.scale + 330
    y = np.rint(985 - points[:, 1] / c.scale).astype(int)
    depth = 762 - points[:, 2] / c.scale
    for row in np.unique(y):
        indices = np.flatnonzero(y == row)
        front, rear, side = outlines[row]
        for axis, profiles in ((x, (front, rear)), (depth, (side,))):
            low, high = axis[indices].min(), axis[indices].max()
            if high - low < 1:
                continue
            if axis is x:
                fits = []
                for runs in profiles:
                    limit = 35 if part.name.startswith("Arm") and 315 <= row <= 357 else 19
                    left = _boundary(runs, low, 0, limit)
                    right = _boundary(runs, high, 1, limit)
                    # At the crotch the edges of the two legs meet behind the jacket.
                    if part.name.startswith("Leg") and row > 575:
                        if len(runs) == 1 and 328 < runs[0][1] and runs[0][0] < 328:
                            if part.name.endswith(".R"):
                                right = 330.4
                            else:
                                left = 329.6
                    fits.append((left, right))
                target = np.average(fits, axis=0, weights=(.40,.60))
                if part.name == "Torso":
                    # Tuck the jacket edge where both sleeve gaps show paper.
                    tuck = np.interp(row, [353, 361, 372, 381, 394], [0, .7, 2.4, 1.4, 0])
                    target += (tuck, -.85*tuck)
            else:
                left, right = low, high
                if side:
                    if part.name.startswith("Leg") and row >= 578:
                        left, right = side[0][0], side[-1][1]
                    elif part.name == "Torso" and 238 <= row <= 359:
                        left = side[0][0]
                    elif part.name == "Torso" and 375 <= row <= 485:
                        # Cloth under the pod reaches the visible trouser/pack meeting line.
                        right = np.interp(row, [375,412,455,485], [826,829,832,830])
                    elif part.name == "Torso" and 534 <= row <= 575:
                        left = side[-1][0]
                target = (left,right)
            if target[1] - target[0] > 1:
                axis[indices] = target[0] + (axis[indices]-low)*(target[1]-target[0])/(high-low)
    points[:,0] = (x-330)*c.scale
    points[:,2] = (762-depth)*c.scale


def _hands(c, front, rear):
    """Fit both entire hands across their width, keeping the digits and nail beds together."""
    hand_names = ("Palm", "Thumb", "Index", "Middle", "Ring", "Little")
    for tag in ("R", "L"):
        parts = [p for p in c.parts if p.name.endswith("."+tag) and p.name.startswith(hand_names)]
        original = np.concatenate([p.xyz for p in parts])
        xx = 330+original[:,0]/c.scale
        yy = 985-original[:,1]/c.scale
        x_range = slice(140,200) if tag == "R" else slice(466,525)
        profiles = []
        for row in range(477,532):
            near = np.abs(yy-row) <= 1.5
            if not near.any():
                continue
            bounds = []
            for mask in (front,rear):
                active = np.flatnonzero(mask[row,x_range])+x_range.start
                if len(active):
                    bounds.append((active[0],active[-1]+1))
            if not bounds:
                continue
            left,right = xx[near].min(),xx[near].max()
            if right-left < 3:
                continue
            low,high = np.mean(bounds,axis=0)
            profiles.append((row,(low+high-left-right)/2,(high-low)/(right-left)))
        rows, offset, width = np.array(profiles).T
        centers = [np.median(xx[np.abs(yy-row)<=1.5]) for row in rows]
        for part in parts:
            y = 985-part.xyz[:,1]/c.scale
            x = 330+part.xyz[:,0]/c.scale
            factor = np.clip(np.interp(y,rows,width),.87,1.22)
            shift = np.clip(np.interp(y,rows,offset),-5,5)
            blend = np.clip((y-475)/4,0,1)
            part.xyz[:,0] += c.scale*blend*(shift+(x-np.interp(y,rows,centers))*(factor-1))


def _join_wrist(c, part):
    tag = part.name.rsplit(".",1)[1]
    node = "Hand."+tag
    y = 985-part.xyz[:,1]/c.scale
    amount = np.clip((y-385)/90,0,1)
    part.xyz[:,2] -= c.scale*33*amount**1.4
    palm = next(p for p in c.parts if p.name == "Palm."+tag)
    columns = len(np.unique(part.uv[:, 0]))
    arm_rings = part.xyz[:-2].reshape(-1, columns, 3)
    palm_rings = palm.xyz[:-2].reshape(-1, columns, 3)
    arm_rows = 985-arm_rings[:,0,1]/c.scale
    palm_rows = 985-palm_rings[:,0,1]/c.scale
    seam = np.abs(palm_rows-WRIST_Y).argmin()
    # Bring the distal forearm up to the shared ring before welding the palm.
    arm_rings += ease((arm_rows-WRIST_Y+17)/17)[:, None, None]*(palm_rings[seam]-arm_rings[-1])
    c_skin = c.weights(y, ["Forearm."+tag, (WRIST_Y, WRIST_BLEND, node)])
    adjust = y >= WRIST_Y-WRIST_BLEND
    part.joints[adjust], part.weights[adjust] = c_skin[0][adjust], c_skin[1][adjust]
    # Above the hand the profile drawing shows exposed skin against the dark
    # trousers. The superposed trouser colour must not follow the forearm.
    texture = np.asarray(part.texture, dtype=float)
    texture_rows, texture_columns = texture.shape[:2]
    angle, yy = np.meshgrid(np.linspace(-np.pi/2,3*np.pi/2,texture_columns),
                            np.linspace(y.min(),y.max(),texture_rows))
    skin = WRIST_SKIN*(1-.065*ease((WRIST_Y-yy)/75)[..., None]*(.6-.4*np.cos(angle))[..., None])
    cuff = 383+4*np.cos(angle)+1.5*np.sin(angle)
    weight = ease((yy-cuff)/13)[...,None]
    part.texture = Image.fromarray(np.uint8(texture*(1-weight)+skin*weight))
    old = c.nodes[node]
    pivot = c.xyz(174 if tag == "R" else 487,WRIST_Y,821)
    c.nodes[node] = pivot
    for name,(bone,offset) in c.sockets.items():
        if bone == node:
            c.sockets[name] = (bone,(np.asarray(offset)+old-pivot).tolist())
    weld_palm(part, palm, columns, seam, arm_rows[0], palm_rows[0], 500)
    c.parts.remove(palm)


def _fit_hair_outline(c, outlines):
    # Clip each solid at horizontal planes to find which edges are exposed.
    # The correction is baked into the existing forms in the bind pose.
    parts = [p for p in c.parts if p.name in ("Head","Ear") or
             p.name.startswith(("Hair","Leaf","BeanStem"))]
    _fit_head_projection(c, parts, outlines, profile=False)
    _fit_head_projection(c, parts, outlines, profile=True)


def _fit_head_projection(c, parts, outlines, profile, refine=False):
    col,origin,direction = (2,762,-1) if profile else (0,330,1)
    triangles = []
    for part in parts:
        corners = part.xyz[part.faces]
        x = corners[:,:,col]*direction/c.scale+origin
        y = 985-corners[:,:,1]/c.scale
        triangles.append((x,y,y.min(axis=1),y.max(axis=1)))
    width = 240
    rows = np.arange(23.5,211,2)
    correction = np.zeros((len(rows),width))
    axis = np.arange(width)+(648 if profile else 211)
    for k,row in enumerate(rows):
        coverage = np.zeros(972,bool)
        for x,y,low,high in triangles:
            cut = (low < row) & (high >= row)
            if not np.any(cut):
                continue
            xx, yy = x[cut], y[cut]
            ey, ex = np.roll(yy,1,axis=1),np.roll(xx,1,axis=1)
            active = (ey<row) != (yy<row)
            start, end = xx[active], ex[active]
            hit = start+(end-start)*(row-yy[active])/(ey[active]-yy[active])
            coverage[int(np.floor(hit.min())):int(np.ceil(hit.max()))] = True
        runs = _edges(coverage)
        front,rear,side = outlines[int(row)]
        points, shifts = [axis[0]],[0.]
        for left,right in runs:
            for i,edge in enumerate((left,right)):
                a = _boundary(front,edge,i,12)
                b = _boundary(rear,edge,i,12)
                # The more distant of two edges may belong to a separate lock
                # or bow. Use a bounded adjustment at such occlusions.
                target = _boundary(side,edge,i,14) if profile else edge+.92*(.48*a+.52*b-edge)
                points.append(edge)
                shifts.append(np.clip(target-edge,-7,7))
        points.append(axis[-1])
        shifts.append(0)
        correction[k] = np.interp(axis,points,shifts)
    if profile:
        # Paper/ink changes within a strand are smaller than a visible tuft.
        padded = np.pad(correction,((2,2),(0,0)),mode="edge")
        correction = sum(w*padded[i:i+len(rows)] for i,w in enumerate([1,4,6,4,1]))/16
    # Surface contours are sampled every two pixels. Fair the displacement
    # before it reaches the jaw and crown, preserving the broad outline.
    padded = np.pad(correction,((3,3),(0,0)),mode="edge")
    correction = sum(w*padded[i:i+len(rows)] for i,w in enumerate([1,6,15,20,15,6,1]))/64
    if refine:
        padded=np.pad(correction,((3,3),(0,0)),mode="edge")
        correction=.55*sum(padded[i:i+len(rows)] for i in range(7))/7
    for part in parts:
        x = (origin+direction*part.xyz[:,col]/c.scale-axis[0]).clip(0,width-1.001)
        y = ((985-part.xyz[:,1]/c.scale-rows[0])/2).clip(0,len(rows)-1.001)
        i, j = x.astype(int), y.astype(int)
        u,v = x-i,y-j
        first = correction[j,i]*(1-u)+correction[j,i+1]*u
        second = correction[j+1,i]*(1-u)+correction[j+1,i+1]*u
        offset = first*(1-v)+second*v
        angle = 2*np.pi*part.uv[:,0]-np.pi
        if part.name == "Head":
            # The centre of the face is already sculpted. The little offsets
            # from the pencilled contours belong to the side of the jaw.
            if profile:
                offset = np.clip(offset,-1,1)*np.abs(np.cos(angle))**5
                sheet_y = 985-part.xyz[:,1]/c.scale
                features = ease((sheet_y-115)/9)*(1-ease((sheet_y-172)/9))
                offset *= (1-.56*features)*np.exp(-(part.xyz[:,0]/(8*c.scale))**2)
            else:
                offset *= np.clip((np.abs(np.sin(angle))-.80)/.16,0,1)
        else:
            # Leave the interior guide flow smooth. Only the corresponding
            # near-tangent sectors own each projection's silhouette.
            offset *= np.abs(np.cos(angle) if profile else np.sin(angle))**4
        part.xyz[:,col] += direction*c.scale*offset


def _join_neck(c):
    """Continue the jaw toward the base of the neck through the high collar."""
    rows = np.array([
        (151,319,341,756,784), (159,314,347,748,791),
        (168,308.7,350.9,743.8,786.8), (177,308.4,351.1,744.9,791),
        (187,310.0,352.0,746.7,793), (194,310.3,351.5,748.5,795),
        (203,304,356,741.8,798), (218,297,363,738,800),
    ], dtype=float)
    y = np.linspace(rows[0,0], rows[-1,0], 38)
    sections = np.column_stack((y, _hermite(rows[:,0], rows[:,1:], y)))
    c.parts.remove(next(p for p in c.parts if p.name == "Neck"))
    c.loft("Neck", sections, ["Head", (187,16,"Neck"), (212,10,"Chest")],
           rect=(192,160), sides=48, step=100, color=(238,198,174))
    neck = c.parts[-1]
    angle, y = np.meshgrid(np.linspace(-np.pi/2,3*np.pi/2,192), np.linspace(151,218,160))
    cosine = np.cos(angle)
    left,right,near,far = [np.interp(y, sections[:,0], sections[:,i]) for i in range(1,5)]
    x = (left+right)/2+(right-left)*.49*np.sin(angle)
    depth = (near+far)/2-(far-near)*.49*cosine
    # Use the painted jaw shadow in its corresponding sector of the neck.
    # Reject collar, hair and paper at the occlusion boundaries.
    base = np.array([245,199,175])
    shadow = (1-ease((depth-761)/18))*(1-.18*ease((y-192)/13))
    colors = base-shadow[...,None]*[44,65,67]
    front, side, rear = c.sample(x,y), c.sample(depth,y), c.sample(1225-(x-330),y)
    weight = ease((abs(cosine)-.34)/.41)[...,None]
    source = side*(1-weight)+np.where((cosine>=0)[...,None],front,rear)*weight
    red,green,blue = np.moveaxis(source,-1,0)
    clean = ease((red-155)/23)*ease((red-green-20)/15)*ease((green-blue-13)/9)
    colors += (source-colors)*clean[...,None]*.83
    neck.texture = Image.fromarray(np.uint8(np.clip(colors,0,255)))


def _shape_collar(c, part):
    """Follow the open front of the standing cloth collar."""
    angle = part.uv[:,0]*2*np.pi-np.pi/2
    y = 985-part.xyz[:,1]/c.scale
    cosine = np.cos(angle)
    split = np.maximum(0, cosine)**14
    stand = np.maximum(0, -cosine)**1.55
    delta = 23*split*(1-ease((y-191)/37))-6.4*stand*(1-ease((y-191)/23))
    part.xyz[:,1] -= c.scale*delta
    part.xyz[-2,1] = part.xyz[0,1] - 8*c.scale
    texture = np.asarray(part.texture, dtype=float)
    height, width = texture.shape[:2]
    angle, y = np.meshgrid(np.linspace(-np.pi/2,3*np.pi/2,width),
                           np.linspace(191,575,height))
    split = np.maximum(0,np.cos(angle))**14
    source = c.sample(330+np.sin(angle)*np.interp(y,[191,205,229],[24,47,72]),
                      y+24*split*(1-ease((y-191)/40)))
    blend = (split*(1-ease((y-208)/24)))[...,None]
    part.texture = Image.fromarray(np.uint8(np.clip(texture*(1-blend)+source*blend,0,255)))


def _paint_pack_side(c, part):
    """Register the olive panel and tan binding to the final curved pack."""
    width, height = part.texture.size
    columns = len(np.unique(part.uv[:,0]))
    vertices = part.xyz.reshape(-1, columns, 3)
    u, v = np.linspace(0,1,width), np.linspace(0,1,height)
    rows = np.linspace(0,1,len(vertices))
    cols = np.linspace(0,1,columns)
    depth = 762-vertices[:,:,2]/c.scale
    values = np.array([np.interp(v, rows, col) for col in depth.T]).T
    placed = np.array([np.interp(u, cols, row) for row in values])
    y = 206+283*v[:,None]
    source = c.sample(placed, y)
    red,green,blue = np.moveaxis(source,-1,0)
    olive = ease((green-70)/24)*ease((green-blue-17)/20)*ease((green-red+15)/13)
    tan = ease((red-green-8)/15)*ease((green-blue-23)/16)*ease((154-red)/22)
    side = ease((abs(np.sin(2*np.pi*u))-.65)/.30)[None,:]
    influence = (side*np.maximum(olive,tan))[...,None]
    original = np.asarray(part.texture, dtype=float)
    part.texture = Image.fromarray(np.uint8(np.clip(original+(source-original)*influence,0,255)))


def finish(character):
    """Fit the existing skinned forms in their bind pose after adding body gear."""
    c = character
    # Inked outline on the paper, including the fine split between the two legs.
    mask = np.abs(c.image-c.bg).max(axis=2) >= 14
    # Give front and mirrored rear the same abscissa before fitting either edge.
    front = mask[:, :584]
    rear = np.zeros_like(front)
    rear[:, 19:583] = mask[:, 972:1536][:, ::-1]
    outlines = []
    for y in range(mask.shape[0]):
        side = [(a+584,b+584) for a,b in _edges(mask[y,584:972])]
        outlines.append((_edges(front[y]),_edges(rear[y]),side))
    groom = [p for p in c.parts if p.name.startswith(("Hair","LeafRibbon"))]
    guides = [p.xyz.copy() for p in groom]
    _fit_hair_outline(c,outlines)
    # The rear crown in the sheet sits lower and is gently offset from the
    # frontal part. Ease just the upper arc into their shared volume.
    for part in c.parts:
        if part.name == "HairScalp":
            x = part.xyz[:,0]/c.scale
            y = 985-part.xyz[:,1]/c.scale
            part.xyz[:,1] -= c.scale*1.0*np.exp(-(x/28)**4)*np.clip((68-y)/24,0,1)
    head_parts = [p for p in c.parts if p.name in ("Head","Ear") or
                  p.name.startswith(("Hair","Leaf","BeanStem"))]
    _fit_head_projection(c,head_parts,outlines,profile=False,refine=True)
    _fit_head_projection(c,head_parts,outlines,profile=True,refine=True)
    # Fair the deformation perpendicular to the visible edges, retaining the
    # crown, temple and profile outlines at their respective turning points.
    for part,original in zip(groom,guides):
        angle = (2*np.pi*part.uv[:,0]-np.pi)
        n = len(np.unique(part.uv[:,0]))
        delta = (part.xyz-original).reshape(-1,n,3)
        padded = np.pad(delta,((4,4),(0,0),(0,0)),mode="edge")
        kernel = [1,8,28,56,70,56,28,8,1]
        fair = sum(w*padded[i:i+len(delta)] for i,w in enumerate(kernel))/256
        change=.90*(fair-delta).reshape(-1,3)
        part.xyz[:,0] += change[:,0]*(1-np.abs(np.sin(angle))**10)
        part.xyz[:,2] += change[:,2]*(1-np.abs(np.cos(angle))**10)
    for tag in ("R", "L"):
        roll_grip(c, tag)
    _hands(c,front,rear)
    _join_neck(c)
    for part in tuple(c.parts):
        if part.name.startswith(("Leg.", "Arm.")) or part.name == "Torso":
            _clothing(c,part,outlines)
            if part.name.startswith("Arm."):
                _join_wrist(c,part)
            elif part.name == "Torso":
                _shape_collar(c,part)
        elif part.name in {"BeanPod","BellLongTie","BellShortTie","BeanSashTail"}:
            y = 985-part.xyz[:,1]/c.scale
            if part.name == "BeanPod":
                depth = 762-part.xyz[:,2]/c.scale
                # Slightly thinner binding around the central and lower peas.
                part.xyz[:,2] += c.scale*np.interp(y,[206,280,350,410,462,489],
                    [0,2,0,1,3,0])*np.clip((depth-826)/32,0,1)
                _paint_pack_side(c,part)
            elif "Tie" in part.name:
                part.xyz[:,2] -= c.scale*np.interp(y,[373,415,500,577],[0,3,4,2])
            else:
                part.xyz[:,0] += c.scale*np.interp(y,[373,410,450,512],[0,5,6,3])
    seat_remedy_grip(c)
