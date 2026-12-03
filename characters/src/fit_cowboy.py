"""Final fittings in the approved cowboy turnaround's pixel coordinates."""
from math import tau

import numpy as np
from PIL import Image

from geometry import ease


def _sleeves(c):
    # Profile extents of the shoulder, sleeve, cuff and bare forearm. The cuff
    # slopes down behind the wrist; a horizontal cuff bakes glass onto the arm.
    contour = np.array([
        (232, 787, 807), (243, 777, 819), (254, 768, 828), (270, 761, 836),
        (294, 758, 840), (322, 769, 839), (354, 770, 838), (380, 771, 844),
        (401, 773, 855), (416, 767, 849), (431, 762, 848), (440, 760, 849),
        (447, 760, 838), (457, 758, 833), (472, 750, 820),
        (488, 747, 797), (505, 741, 788), (518, 740, 784),
    ])
    # The actual rolled cuff descends along the inner arm. The side nearest
    # the waist is surveyed separately from the sleeve-to-bottle paper gap.
    inside = np.array([
        (352,189), (366,197), (377,199), (388,197), (400,192), (410,194),
        (418,192), (427,184), (439,187), (450,184), (460,177),
        (469,173), (475,154), (482,139), (495,131), (508,125), (518,122),
    ])
    for part in tuple(c.parts):
        if part.name not in ("Arm.L", "Arm.R"):
            continue
        tag = part.name[-1]
        y = c.spec["floor"] - part.xyz[:, 1] / c.scale
        x = c.spec["front"] + part.xyz[:, 0] / c.scale
        rows = []
        for row in np.unique(y.round(3)):
            xs = x[np.isclose(y, row, atol=.001)]
            near, far = (np.interp(row, contour[:, 0], col) for col in contour.T[1:])
            left, right = xs.min(), xs.max()
            rear_width = 1.6 * ease((row-243)/24) * (1-ease((row-357)/27))
            taper = ease((row-351)/17) * (1-ease((row-490)/26))
            target = np.interp(row, inside[:, 0], inside[:, 1])
            target += 2.2*ease((row-420)/14)*(1-ease((row-464)/13))
            # The turn-in over the roll continues the inner sleeve into the jacket.
            target += 3.6*np.exp(-.5*((row-449)/12)**2)
            target += (2.8*np.exp(-.5*((row-404)/4.9)**2) +
                       3.2*np.exp(-.5*((row-419)/5.4)**2) +
                       3.4*np.exp(-.5*((row-453)/4.5)**2))
            if tag == "R":
                left -= rear_width
                right += (target-right)*taper
            else:
                # The left arm sits slightly farther out through the rolled cuff.
                outward = 1.1*ease((row-295)/75)*(1-ease((row-416)/30))
                outward += 2.4*ease((row-479)/34)
                left += outward
                right += outward
                left += (590-target-left)*taper
                cuff_width = 1.4*ease((row-376)/32)*(1-ease((row-467)/20))
                right += rear_width+cuff_width
            rows.append((row, left, right, near, far))
        c.parts.remove(part)
        c.loft(part.name, rows, ["UpperArm."+tag, (385, 30, "Forearm."+tag),
               (537, 14, "Hand."+tag)], rect=(364,465), sides=36, step=12,
               fill=(143,111,91))


def _kerchief(c):
    from head_cape_cask import _rings

    def collar(a, v):
        cs, sn = np.cos(a), np.sin(a)
        fold = np.interp(v, [0, .42, .50, .58, 1], [0, .99, 1, .99, 0])
        lining = ease((v-.43)/.14) * (1-ease((v-.90)/.10))
        width = 40 + 10*np.sin(fold*2.1) + 2*np.sin(fold*np.pi*4) - 3.5*lining
        depth = 35 + 11*np.sin(fold*2.2) - 3.5*lining
        front = (cs + 1) * .5
        y = 179 + 46*front**1.45 + (30 - 9*front)*fold
        width -= 2.3*np.exp(-.5*((y-208)/11)**2)
        return 295 + sn*width, y, 785 - depth*cs - 16*front - 4*front**6

    def silk(a, v, x, y, s):
        front = c.sample(x, y)
        side = c.sample(s, y)
        back = c.sample(1254 - (x-295), y)
        fallback = np.array([99., 58., 81.]) * (.83+.15*np.sin(11*v + 2*a))[..., None]
        for color in (front, side, back):
            purple = (color[..., 2] > color[..., 1]+3) & (color[..., 0] < 170)
            color[~purple] = fallback[~purple]
        co = np.cos(a)
        weight = ease((np.abs(co)-.25)/.45)[..., None]
        return side*(1-weight) + np.where((co>0)[..., None], front, back)*weight

    _rings(c, "KerchiefFold", collar, None, (48,24), (270,118), silk, caps=False)
    p = c.parts[-1]
    p.joints, p.weights = c.weights(c.spec["floor"]-p.xyz[:, 1]/c.scale,
                                     ["Neck", (210,24,"Chest")])
    for sign in (-1,1):
        rows = []
        for y, dx, w, s, d in [(237,1,8,733,7),(247,4,11,722,8),(260,9,10,711,7),
                                (272,14,14,702,5),(288,19,15,695,4),
                                (306,24,11,690,3),(322,30,2.2,682.5,1.6)]:
            rows.append((y,295+sign*dx-w,295+sign*dx+w,s-d,s+d))
        c.loft("KerchiefTail", rows, ["Chest"], sides=20, step=5, rect=(110,180),
               back_front=True, side_front=True, fill=(87,53,72))


def _cask_paint(c, part):
    """Register oak and copper pigmentation to the fitted rear barrel."""
    width, height = part.texture.size
    u, v = np.meshgrid(np.linspace(0, 1, width), np.linspace(0, 1, height))
    rows = len(np.unique(part.uv[:, 1]))
    columns = len(np.unique(part.uv[:, 0]))
    ring_heights = c.spec["floor"] - part.xyz[:, 1].reshape(rows, columns)/c.scale
    vi = v*(rows-1)
    ui = u*(columns-1)
    lo = np.minimum(vi.astype(int), rows-2)
    left = np.minimum(ui.astype(int), columns-2)
    a = ui-left
    b = vi-lo
    low = ring_heights[lo, left]*(1-a) + ring_heights[lo, left+1]*a
    high = ring_heights[lo+1, left]*(1-a) + ring_heights[lo+1, left+1]*a
    fitted_y = low*(1-b) + high*b
    end = np.abs(2*v-1)
    x = c.spec["back"] - (2*v-1)*106.5
    y = np.clip(fitted_y, 229+25*end**2, 386-13*end**2)
    sampled = c.sample(x, y)
    old = np.asarray(part.texture)
    rear = ease((np.cos(tau*u)-.12)/.76)
    valid_color = ease((sampled[..., 0]-sampled[..., 2]-15)/28)
    amount = (rear*valid_color)[..., None]
    part.texture = Image.fromarray(np.uint8(old*(1-amount) + sampled*amount))


def _flask_paint(c, part, rows):
    dimensions = (180, 146)
    sampled = np.asarray(c.bake(rows, dimensions, {"fill": (112, 71, 95)}), dtype=float)
    angle, y = np.meshgrid(np.linspace(-np.pi/2, 3*np.pi/2, dimensions[0]),
                           np.linspace(rows[0, 0], rows[-1, 0], dimensions[1]))
    ceramic = ease((y-427.7)/3.3) * (1-ease((y-449.7)/3.4))
    light = .85 + .15*np.abs(np.cos(angle)) + .035*np.exp(-.5*((y-433)/1.35)**2)
    ivory = np.array([246, 236, 216]) * light[..., None]
    keep = (ease((sampled.min(axis=-1)-165)/38) *
            (1-ease((sampled.max(axis=-1)-sampled.min(axis=-1)-31)/19)))
    weight = (ceramic*(1-keep))[..., None]
    part.texture = Image.fromarray(np.uint8(np.clip(sampled*(1-weight)+ivory*weight, 0, 255)))


def _cask_and_flasks(c):
    for p in c.parts:
        if p.name in ("CaskStavesAndHoops","CaskHead"):
            y = c.spec["floor"]-p.xyz[:, 1]/c.scale
            s = c.spec["side"]-p.xyz[:, 2]/c.scale
            # The side drawing's barrel spans y=236 to y=394. Keep both
            # heads, staves and hoops on the same loaded axis.
            height = y + 13 - 8.5*(y-301)/86
            curve = ease((s-852)/29)
            height -= 6.8*curve*(1-ease((height-235)/68))
            height += 3.6*curve*ease((height-354)/42)
            p.xyz[:, 1] = (c.spec["floor"]-height)*c.scale
            # Keep both heads and hoops on the loaded barrel's shallow bulge.
            rear_swell = 2.0*ease((s-869)/39)*(1-ease((s-913)/24))
            p.xyz[:, 2] -= (rear_swell+(2 if p.name=="CaskHead" else 0))*c.scale
            if p.name == "CaskStavesAndHoops":
                _cask_paint(c, p)
        elif p.name == "BeltFlask":
            # The flask cork sits just behind the jacket's leading edge.
            height = c.spec["floor"] - p.xyz[:, 1]/c.scale
            p.xyz[:,2] += (9 - 6*ease((height-481)/24))*c.scale
            depth = c.spec["side"]-p.xyz[:,2]/c.scale
            side_mount = ease((depth-704)/29)
            p.xyz[:,2] -= (21*side_mount + 5*ease((height-447)/16)*side_mount)*c.scale
            # The side elevation shows the full near flask. Rebuild the
            # longitudinal texture so only the owning bottle appears on it.
            y = c.spec["floor"] - p.xyz[:, 1]/c.scale
            x = c.spec["front"] + p.xyz[:, 0]/c.scale
            z = c.spec["side"] - p.xyz[:, 2]/c.scale
            rows = []
            for row in np.unique(y.round(3)):
                inds = np.isclose(y,row,atol=.001)
                rows.append((row,x[inds].min(),x[inds].max(),z[inds].min(),z[inds].max()))
            _flask_paint(c, p, np.asarray(rows))
        elif p.name.startswith("Leg."):
            # Source front toes turn out more than the rear toes; preserve an
            # intermediate yaw in the three-dimensional boot last.
            y = c.spec["floor"]-p.xyz[:, 1]/c.scale
            s = c.spec["side"]-p.xyz[:, 2]/c.scale
            extent = np.abs(p.xyz[:,0])/c.scale
            toe = ease((y-925)/42) * ease((extent-105)/64)
            p.xyz[:, 0] -= np.sign(p.xyz[:, 0]) * 5.5*toe*c.scale
            heel = ease((s-805)/36)
            p.xyz[:, 1] += (1-heel)*.5*c.scale*ease((y-980)/14)
            heel_contact = np.minimum(994-y,1.3*heel*ease((y-982)/12))
            p.xyz[:, 1] -= c.scale*heel_contact
            heel_flare = ease((y-938)/41) * ease((133-extent)/50)
            p.xyz[:, 0] -= np.sign(p.xyz[:, 0])*2.8*heel_flare*c.scale
            # Cloth settles outward at the knee and just above the gaiter.
            # Leave the shoe plinth and the inside bend of the other leg alone.
            offset = np.abs(p.xyz[:,0])/c.scale
            drape = (1.55*np.exp(-.5*((y-710)/15)**2) +
                     1.55*np.exp(-.5*((y-822)/12)**2))
            drape *= ease((offset-83)/48)
            p.xyz[:,0] += np.sign(p.xyz[:,0])*drape*c.scale
            _trouser_width(c,p,y)

    # Two curled leather keepers riveted to the flank of the belt. Each
    # wraps behind its flask neck to cradle the bulb on the outside.
    from body_gear import _path
    for sign in (-1,1):
        for z, width in ((716,3.5),(730,3)):
            path = [(100,454,z,2),(103,440,z,3),(106,432,z,3.6),
                    (106,429,z,3.5),(103,427,z,3.7),(99,430,z,4),
                    (98,440,z,4.5),(96,451,z,5)]
            _path(c,"FlaskLeatherKeeper",[(295+sign*x,y,s,r*width/3.5) for x,y,s,r in path],
                  ["Hips"],(93,65,44),10)


def _sheet_rows(c,p):
    x = c.spec["front"] + p.xyz[:, 0]/c.scale
    y = c.spec["floor"] - p.xyz[:, 1]/c.scale
    s = c.spec["side"] - p.xyz[:, 2]/c.scale
    rows = []
    for row in np.unique(y.round(3)):
        inds = np.isclose(y,row,atol=.001)
        rows.append((row,x[inds].min(),x[inds].max(),s[inds].min(),s[inds].max()))
    return np.asarray(rows)


def _trouser_width(c,p,y):
    # Midpoints between the two printed widths. The lower boot keeps the
    # side-view length while making the smaller heel and toe widths legible.
    corrections = np.array([
        (594,0,0,0,0), (628,0,1.3,.5,.4), (662,.8,.5,.5,1.1),
        (690,1.5,.6,.7,.8), (718,.5,.4,.3,.8), (746,1.8,.4,.6,.8),
        (776,.3,1.2,.5,1.5), (794,1.1,.9,.5,.9), (818,.3,.6,.7,1.5),
        (848,.5,2.3,.1,1.1), (877,1.0,1.2,.8,.7), (908,1.7,1,1.1,.2),
        (938,2.0,.2,1.6,-.7), (957,3.4,-.5,2.,-.6), (976,6.5,-.2,1.6,-3.9),
        (986,7.4,-2.2,2.,-4.9), (994,5.7,-2.6,1.,-5.7),
    ])
    adjustment = corrections[:, 1:3] if p.name.endswith(".R") else corrections[:, 3:5]
    left, right = (np.interp(y,corrections[:, 0],column) for column in adjustment.T)
    columns = len(np.unique(p.uv[:,0]))
    rings = p.xyz[:-2,0].reshape(-1,columns)
    lower = np.r_[np.repeat(rings.min(axis=1),columns),rings[0].min(),rings[-1].min()]
    upper = np.r_[np.repeat(rings.max(axis=1),columns),rings[0].max(),rings[-1].max()]
    u = np.clip((p.xyz[:,0]-lower)/np.maximum(upper-lower,1e-6),0,1)
    p.xyz[:,0] += ((1-u)*left+u*right)*c.scale


def _hand_fit(c):
    for part in c.parts:
        name, _, hand = part.name.partition(".")
        if name not in ("Palm", "Index", "Middle", "Ring", "Little", "Thumb",
                        "IndexNail", "MiddleNail", "RingNail", "LittleNail", "ThumbNail"):
            continue
        x = c.spec["front"] + part.xyz[:, 0]/c.scale
        y = c.spec["floor"] - part.xyz[:, 1]/c.scale
        # The curled tips flare gently toward the palm, while the thumb
        # joins retain their existing contact around the bottle socket.
        fingers = ease((y-572)/22)
        if hand == "R":
            offset = 4.5*fingers*ease((x-95)/22)
            offset += 1.5*ease((y-530)/14)*(1-ease((y-567)/12))*ease((x-108)/16)
            offset += 2.1*ease((y-542)/19)*(1-ease((y-594)/10))*(1-ease((x-91)/14))
            offset -= 2.7*ease((y-577)/28)*ease((125-x)/21)
            p_drop = 1.4*ease((y-594)/10)*(1-ease((x-115)/14))
            offset -= 1.3*np.exp(-.5*((y-563)/7)**2)*ease((96-x)/13)
        else:
            offset = 2.8*ease((y-514)/21)*(1-ease((y-574)/18))*ease((x-487)/11)
            offset += 1.1*ease((y-502)/19)*ease((x-480)/19)
            offset -= 3.8*fingers*(1-ease((x-474)/20))
            offset -= 1.7*ease((y-549)/16)*(1-ease((y-588)/15))*ease((x-492)/9)
            offset -= 2.5*ease((y-593)/9)*ease((484-x)/11)
            offset += 1.4*(1-ease((y-520)/20))
            offset += 1.8*ease((y-555)/18)*(1-ease((y-604)/12))
            p_drop = 1.8*ease((y-594)/10)*ease((x-466)/18)
        if name in ("Thumb","ThumbNail"):
            p_drop += 2.9*ease((y-566)/14)
        part.xyz[:, 0] += offset*c.scale
        part.xyz[:, 1] -= p_drop*c.scale


def _jacket(c):
    from cowboy_face import collar_skin

    p = next(part for part in c.parts if part.name == "Torso")
    rows = _sheet_rows(c,p)
    u,v = np.meshgrid(np.linspace(-np.pi/2,3*np.pi/2,650),np.linspace(rows[0,0],rows[-1,0],468))
    left,right,near,far = (np.interp(v,rows[:,0],col) for col in rows.T[1:])
    xf = (left+right)/2 + (right-left)*.487*np.sin(u)
    z = (near+far)/2 - (far-near)*.484*np.cos(u)
    f,r,side = c.sample(xf,v),c.sample(1254-(xf-295),v),c.sample(z,v)
    # Use clean shirt/waist/denim where the carried barrel, sleeve or glass
    # hides the cloth in the original view. Accessories have their own meshes.
    inner = np.clip(xf,219,371)
    bare = ease((np.abs(xf-295)-56)/18)*ease((v-402)/24)
    f = f*(1-bare[...,None])+c.sample(inner,v)*bare[...,None]
    r = r*(1-bare[...,None])+c.sample(1254-(inner-295),v)*bare[...,None]
    color = np.where((np.cos(u)>0)[...,None],f,r)
    swatch = np.where((v<410)[...,None], [76,77,84], [170,140,112])
    side_mix = ease((np.abs(np.cos(u))-.14)/.37)
    side = np.where(((v>411)&(v<530))[...,None],swatch,side)
    fabric = color*side_mix[...,None] + side*(1-side_mix[...,None])
    fabric = collar_skin(c, u, xf, v, z, fabric)
    p.texture = Image.fromarray(np.uint8(np.clip(fabric,0,255)))


def _trouser_sides(c):
    # In the profile drawing the hands and flasks cover the top of the trousers.
    # Carry the painted trouser folds around this hidden part of each thigh.
    for p in c.parts:
        if not p.name.startswith("Leg."):
            continue
        rows = _sheet_rows(c,p)
        tex = np.array(p.texture, dtype=float)
        height,width = tex.shape[:2]
        a,y = np.meshgrid(np.linspace(-np.pi/2,3*np.pi/2,width),
                          np.linspace(rows[0,0],rows[-1,0],height))
        xl,xr = (np.interp(y,rows[:,0],col) for col in rows.T[1:3])
        center = (xl+xr)/2
        # The clean interior of the front thigh is visible immediately below
        # the bottle. Copy its continuous fabric into the occluded hip region.
        sample_y = np.maximum(y,537+3*np.cos(a))
        cloth = c.sample(center+.32*(xr-xl)*np.sin(a),sample_y)
        w = np.maximum(1-ease((y-511)/18),
                       (1-ease((y-590)/20))*(1-ease((abs(np.cos(a))-.26)/.45)))
        tex = tex*(1-w[...,None]) + cloth*w[...,None]
        p.texture = Image.fromarray(tex.clip(0,255).astype("uint8"))


def finish(character):
    """Dress the existing cowboy rig after body, head, hands and gear."""
    # The continuous head surface supplies the weighted neck.
    character.parts[:] = [part for part in character.parts if part.name != "Neck"]
    _sleeves(character)
    _jacket(character)
    _kerchief(character)
    _cask_and_flasks(character)
    _trouser_sides(character)
    _hand_fit(character)
