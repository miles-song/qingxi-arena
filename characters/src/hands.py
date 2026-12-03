"""Hands traced in (front x, sheet y, profile x), in original sheet pixels."""
import numpy as np
from PIL import Image

from geometry import Part, ease


# Anatomical right. Ranges on a palm ring are front x and profile x.
PALMS = {
    "01": [(505,175,215,748,790), (510,175,218,746,791),
           (520,174,221,742,790), (530,174,221,740,790),
           (539,173,218,740,789), (546,180,213,744,786)],
    "02": [(477,176,209,754,789), (481,176,211,751,791),
           (490,176,206,748,791), (500,176,202,745,790),
           (507,175,198,745,790), (513,176,191,747,787)],
    "03": [(514,89,120,748,784), (518,89,119,746,782),
           (528,87,126,742,783), (540,84,130,735,786),
           (549,82,130,730,785), (556,80,122,726,782),
           (562,80,110,723,778), (566,83,102,724,772)],
    "04": [(472,164,188,809,833), (476,160,187,808,836),
           (483,156,184,807,840), (489,152,179,807,844),
           (494,151,172,809,846), (500,151,165,815,848)],
}

# Index, middle, ring, little, thumb. Each radius is in sheet pixels. Depth
# orders come from the profile: the index is anterior to the little finger.
DIGITS = {
    "01": [
        (8.1, [(189,534,748),(191,545,747),(198,553,751),(207,546,754)]),
        (8.2, [(184,536,759),(186,548,759),(198,555,762),(205,550,764)]),
        (7.8, [(184,535,771),(184,547,771),(194,551,772),(200,546,775)]),
        (6.7, [(182,531,783),(181,541,783),(190,546,784),(196,541,781)]),
        (8.1, [(208,520,753),(213,532,748),(216,543,752),(209,546,758)]),
    ],
    "02": [
        (5.3, [(181,512,752),(184,532,751),(193,542,752),(204,552,754)]),
        (5.6, [(180,513,764),(182,535,763),(190,545,764),(201,555,767)]),
        (5.3, [(183,514,776),(187,534,775),(196,541,776),(208,547,776)]),
        (4.7, [(186,513,786),(190,529,786),(196,535,786),(203,538,785)]),
        (5.4, [(201,481,754),(211,498,747),(215,514,745),(217,527,745)]),
    ],
    "03": [
        (7.1, [(87,560,729),(92,584,728),(102,594,733),(111,601,740)]),
        (7.4, [(86,561,741),(88,587,743),(104,598,750),(116,601,755)]),
        (6.8, [(90,561,755),(95,583,757),(105,590,762),(116,593,766)]),
        (5.7, [(96,558,770),(100,577,772),(107,584,777),(111,585,780)]),
        (7.2, [(116,537,736),(122,552,727),(125,568,724),(128,582,721)]),
    ],
    "04": [
        (3.7, [(157,492,817),(151,507,828),(154,517,836),(156,526,846)]),
        (3.8, [(160,493,824),(152,510,836),(156,521,845),(161,528,853)]),
        (3.5, [(162,492,832),(156,507,842),(162,518,849),(165,525,854)]),
        (3.1, [(165,490,839),(161,504,849),(164,513,854),(170,518,857)]),
        (3.9, [(176,479,812),(175,493,812),(173,504,816),(171,511,821)]),
    ],
}

# Interior hand colours sampled away from contour lines in each drawing.
SWATCH = {
    "01": ((193,530), (760,535), (1400,528)),
    "02": ((191,490), (757,489), (1365,490)),
    "03": ((99,546), (750,550), (1454,542)),
    "04": ((166,482), (824,490), (1380,487)),
}


def build_hand(character, tag):
    c = character
    s = c.spec
    hero = s["sheet"][:2]
    hand = "Hand." + tag
    forearm = "Forearm." + tag
    reflected = tag == "L"
    # The actual front drawings are slightly asymmetric.
    left_shift = {"01": -2, "02": -3, "03": -2, "04": 0}[hero]

    def front(x):
        return 2*s["front"] - x + left_shift if reflected else x

    def point(p):
        x, y, side = p
        return c.xyz(front(x), y, side)

    if hero == "04":
        import sijidou_hands as bean
        dorsal, radial = bean.hand_frame(point, DIGITS[hero], tag)

    palette = []
    for x,y in SWATCH[hero]:
        rgb = c.image[y-1:y+2, x-1:x+2]
        palette.append(np.median(rgb.reshape(-1, 3), axis=0))

    def paint(part, tone):
        """Angular sampling from three actual views; keep clothing out of hands."""
        u = np.linspace(-np.pi/2, 3*np.pi/2, 64)
        cos = np.cos(u)[:, None]
        color = palette[1] + np.abs(cos) * (
            np.where(cos > 0, palette[0], palette[2]) - palette[1])
        color *= .95 + .05 * (1+np.sin(u)[:,None]) / 2
        part.texture = Image.fromarray(np.clip(color[None,:,:] * tone,0,255).astype("uint8"))

    def loft(name, rows, chain, tone=1, sides=16):
        if reflected:
            rows = [(y,front(x1),front(x0),z0,z1) for y,x0,x1,z0,z1 in rows]
        c.loft(name+"."+tag,rows,chain,sides=sides,step=50,color=(255,255,255))
        paint(c.parts[-1], tone)

    palm_rows = PALMS[hero]
    # Match the forearm weighting on the portion embedded into its last ring.
    wrist_y = bean.WRIST_Y if hero == "04" else s["skeleton"][10]
    wrist_blend = bean.WRIST_BLEND if hero == "04" else 15
    loft("Palm", palm_rows, [forearm, (wrist_y,wrist_blend,hand)], sides=36 if hero == "04" else 32)
    palm_part = c.parts[-1]
    # Project small surface details and keep the sampled end of each projection
    # bounded to hand colours when another object occludes this view.
    if hero == "04":
        bean.paint_palm(palm_part, dorsal, radial)
    elif hero != "02":
        rows = np.array(palm_rows)
        if reflected:
            rows[:, 1:3] = front(rows[:, [2, 1]])
        back_offset = 29 if hero == "01" else -6
        tex = np.asarray(c.bake(rows,(144,96),{
            "back_offset": -back_offset if reflected else back_offset,
            "fill": palette[0], "back_front": hero == "01",
        })).astype(float)
        base = np.asarray(palm_part.texture.resize((144,96))).astype(float)
        delta = np.linalg.norm(tex - base, axis=2, keepdims=True)
        keep = np.clip((105-delta)/50, 0, 1)
        palm_part.texture = Image.fromarray(np.uint8(tex*keep + base*(1-keep)))

    def solid(name, centers, radii, bones, blend, tone, sides=12, metal=False, surface_axis=None):
        """Oriented sectional rings with end caps; no collapsed polar vertices."""
        centers = np.array([point(p) for p in centers])
        direction = np.gradient(centers,axis=0)
        direction /= np.linalg.norm(direction,axis=1,keepdims=True)
        if surface_axis is None:
            surface_axis = np.array([1.,0.,0.])
            if np.abs(direction @ surface_axis).max() > .97:
                surface_axis = np.array([0.,0.,1.])
        axis_b = np.cross(direction, surface_axis)
        axis_b /= np.linalg.norm(axis_b,axis=1,keepdims=True)
        axis_a = np.cross(axis_b, direction)
        angles = np.linspace(0,2*np.pi,sides,endpoint=False)
        edges = axis_a[:,None,:]*np.cos(angles)[None,:,None]
        edges += axis_b[:,None,:]*np.sin(angles)[None,:,None]
        if hero == "02" and metal:
            # Broad dorsal face and bevelled corners of a phalanx armour plate.
            across, depth = np.sin(angles), np.cos(angles)
            across = np.sign(across) * np.abs(across)**.64
            depth = .86 * np.sign(depth) * np.abs(depth)**.64
            edges = axis_a[:,None,:]*depth[None,:,None] + axis_b[:,None,:]*across[None,:,None]
        vertices = centers[:,None,:] + np.asarray(radii)[:,None,None]*c.scale*edges
        vertices = np.vstack((vertices.reshape(-1,3),centers[[0,-1]]))
        n = len(centers)
        i = np.arange((n-1)*sides)
        j = i - i%sides + (i+1)%sides
        k = np.arange(sides)
        k1 = (k+1)%sides
        faces = np.vstack((np.stack((i,j,j+sides),1),np.stack((i,j+sides,i+sides),1),
                           np.stack((k1,k,np.full(sides,n*sides)),1),
                           np.stack((k+(n-1)*sides,k1+(n-1)*sides,np.full(sides,n*sides+1)),1)))
        uv = np.tile(np.column_stack((.5+.48*np.sin(angles),np.full(sides,.5))),(n,1))
        uv = np.vstack((uv,[[.5,.5],[.5,.5]]))
        joint_ids = np.zeros((len(vertices),4),dtype=np.uint16)
        weights = np.zeros((len(vertices),4),dtype=np.float32)
        t = np.r_[np.repeat(blend,sides),blend[0],blend[-1]]
        joint_ids[:,0] = list(c.nodes).index(bones[0])
        joint_ids[:,1] = list(c.nodes).index(bones[-1])
        if bones[0] == bones[-1]:
            t.fill(0)
        weights[:,0],weights[:,1] = 1-t,t
        if hero == "04":
            hand_y = s["floor"] - vertices[:,1]/c.scale
            hand_weight = ease((hand_y-wrist_y+wrist_blend)/(2*wrist_blend))
            weights[:, :2] *= hand_weight[:, None]
            weights[:, 2] = 1-hand_weight
            joint_ids[:, 2] = list(c.nodes).index(forearm)
            across = np.tile(.5+.5*np.cos(angles), n)
            along = np.repeat(np.linspace(0, 1, n), sides)
            uv = np.vstack((np.column_stack((across, along)), [[.5, 0], [.5, 1]]))
        joint_ids[weights==0] = 0
        part = Part(name+"."+tag,vertices,faces,uv,joint_ids,weights,None)
        if hero == "04":
            bean.paint_finger(part, tone)
        else:
            paint(part,tone)
        if metal:
            glare = np.linspace(0,1,64)
            value = .79 + .16*glare + .16*np.exp(-((glare-.73)/.13)**2)
            rgb = np.asarray(part.texture)*value[None,:,None]
            part.texture = Image.fromarray(np.uint8(np.clip(rgb,0,255)))
        c.parts.append(part)
        return part

    for digit,(radius,path) in zip(("Index","Middle","Ring","Little","Thumb"),DIGITS[hero]):
        a,b,d,e = np.asarray(path,dtype=float)
        bones = [hand,hand]
        if hero != "01":
            bones = [digit+".1."+tag,digit+".2."+tag]
            for name,parent,pivot in zip(bones,[hand,bones[0]],[a,b]):
                c.nodes[name] = point(pivot)
                c.parents[name] = parent
        if hero == "02":
            # The metacarpal side of the dark connector is seated inside the
            # palm. The outer knuckle and the three plates follow the digits.
            anchor = np.array([188., 494., 765.]) if digit == "Thumb" else np.array([
                186.5, 504., .65*a[2] + .35*767.5])
            link = solid(digit+"Link",[anchor,a-.09*(b-a),a,a+.09*(b-a),b,d,d+.85*(e-d)],
                         radius*np.array([.53,.66,.78,.64,.62,.55,.38]),
                         bones,[0,0,0,0,.5,1,1],.23)
            sides = 12
            anchored = np.r_[np.arange(sides), len(link.xyz)-2]
            link.joints[anchored] = 0
            link.joints[anchored,0] = list(c.nodes).index(hand)
            link.weights[anchored] = [1,0,0,0]
            for i,(p,q) in enumerate(zip([a,b,d],[b,d,e])):
                base,tip = (p+.058*(q-p), q-.066*(q-p))
                rr = radius * (1-.1*i)
                centers = [base,base+.12*(tip-base),base+.77*(tip-base),tip]
                bone = bones[min(i,1)]
                solid(digit+"Plate"+str(i+1),centers,[.75*rr,rr,rr*.90,(.47 if i==2 else .68)*rr],
                      [bone,bone],[0]*4,1.05 if i==0 else .87,metal=True)
        else:
            centers = [a-.10*(b-a),a,a+.42*(b-a),b,b+.40*(d-b),d,d+.67*(e-d),e]
            sizes = [.48,.94,1.,.96,.85,.83,.75,.27]
            axis = None
            if hero == "04":
                axis = .86*dorsal+.51*radial if digit == "Thumb" else dorsal
            finger = solid(digit,centers,radius*np.asarray(sizes),bones,[0,0,0,.48,.96,1,1,1],
                           .99 if hero=="04" else (.97 if digit!="Little" else .92),
                           surface_axis=axis)
            if hero == "04":
                tip = point(e) - point(d)
                tip /= np.linalg.norm(tip)
                normal = axis - tip*(axis@tip)
                bean.add_nail(c, digit+"Nail."+tag, finger, 12, bones[1],
                              normal/np.linalg.norm(normal))
            elif hero == "03":
                axis = (e-d) / np.linalg.norm(e-d)
                normal = np.array([-.75,.1,-.6] if digit=="Thumb" else [-.95,-.04,-.25])
                normal -= axis * (normal@axis)
                normal /= np.linalg.norm(normal)
                across = np.cross(axis, normal)
                center = d + .68*(e-d) + .73*radius*normal
                angles = np.linspace(0,2*np.pi,12,endpoint=False)
                rim = (center + .56*radius*np.cos(angles)[:,None]*across
                       + min(radius,.25*np.linalg.norm(e-d))*np.sin(angles)[:,None]*axis)
                xyz = np.array([point(p) for p in [center+normal*.13*radius,*rim]])
                indices = np.arange(1,13)
                faces = np.column_stack((np.zeros(12,int),indices,indices%12+1))
                if reflected:
                    faces = faces[:,::-1]
                joints,weights = c.weights(np.zeros(13),[bones[1]])
                color = np.clip(palette[0]*np.array([1.03,.945,.965]),0,255).astype(int)
                c.parts.append(Part(digit+"Nail."+tag,xyz,faces,np.full((13,2),.5),
                                    joints,weights,Image.new("RGB",(4,4),tuple(color))))

    if hero=="02":
        from genos_cannon import build_cannon
        build_cannon(c, tag, point)
    else:
        palm = {"01":(201,535,740),"03":(108,550,728),"04":(168,488,813)}[hero]
        c.sockets["palm."+tag] = (hand,(point(palm)-c.nodes[hand]).tolist())
    grip = {"01":(202,544,759),"02":(201,511,756),
            "03":(107,569,740),"04":(165,503,822)}[hero]
    c.sockets["grip."+tag] = (hand,(point(grip)-c.nodes[hand]).tolist())
