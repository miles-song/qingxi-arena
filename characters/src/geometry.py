"""Three-view lofting, texture baking and weighted humanoid rig in glTF axes."""
from dataclasses import dataclass
from math import pi

import numpy as np
from PIL import Image


@dataclass
class Part:
    name: str
    xyz: np.ndarray
    faces: np.ndarray
    uv: np.ndarray
    joints: np.ndarray
    weights: np.ndarray
    texture: Image.Image


def ease(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


class Character:
    def __init__(self, spec, image):
        self.spec = spec
        self.image = np.asarray(image.convert("RGB"), dtype=np.float32)
        self.scale = spec["height"] / (spec["floor"] - spec["top"])
        self.bg = np.median(self.image[:10], axis=(0, 1))
        self.parts = []
        self.nodes = {}
        self.parents = {}
        self.sockets = {}
        self.make_rig()

    def xyz(self, x, y, side):
        s = self.spec
        return np.stack(np.broadcast_arrays((x-s["front"])*self.scale, (s["floor"]-y)*self.scale,
                                             (s["side"]-side)*self.scale), axis=-1)

    def joint(self, name, parent, offset_x, y, offset_z=0):
        s = self.spec
        self.nodes[name] = self.xyz(s["front"] + offset_x, y, s["side"] - offset_z)
        self.parents[name] = parent

    def make_rig(self):
        s = self.spec
        hips, spine, chest, neck, head, ax, ay, ex, ey, wx, wy, hx, kx, ky, fx, fy = s["skeleton"]
        self.joint("Root", None, 0, s["floor"])
        self.joint("Hips", "Root", 0, hips)
        self.joint("Spine", "Hips", 0, spine)
        self.joint("Chest", "Spine", 0, chest)
        self.joint("Neck", "Chest", 0, neck)
        self.joint("Head", "Neck", 0, head)
        for tag, sign in [("R", -1), ("L", 1)]:
            self.joint("Clavicle."+tag, "Chest", sign*24, ay)
            self.joint("UpperArm."+tag, "Clavicle."+tag, sign*ax, ay, -2)
            self.joint("Forearm."+tag, "UpperArm."+tag, sign*ex, ey, -4)
            self.joint("Hand."+tag, "Forearm."+tag, sign*wx, wy, 6)
            self.joint("Thigh."+tag, "Hips", sign*hx, hips)
            self.joint("Shin."+tag, "Thigh."+tag, sign*kx, ky, 5)
            self.joint("Foot."+tag, "Shin."+tag, sign*fx, fy, -15)
            self.joint("Toe."+tag, "Foot."+tag, sign*(fx+10), s["floor"]-15, 45)
            self.sockets["grip."+tag] = ("Hand."+tag, [0, -.052, .022])
            self.sockets["palm."+tag] = ("Hand."+tag, [0, -.076, .023])
        self.sockets.update(back=("Chest", [0, -.10, -.12]), feet=("Root", [0, .015, 0]))
        if s["sheet"].startswith("01"):
            self.joint("Cape", "Chest", 0, 190, -39)
            self.joint("CapeTip", "Cape", 0, 498, -69)

    def weights(self, ys, chain):
        """The transition widths localize deformation at real joint centers."""
        js = np.zeros((len(ys), 4), dtype=np.uint16)
        ws = np.zeros((len(ys), 4), dtype=np.float32)
        names = list(self.nodes)
        indices = np.full(len(ys), names.index(chain[0]))
        js[:, 0], ws[:, 0] = indices, 1
        for pivot, radius, joint in chain[1:]:
            t = ease((ys - pivot + radius) / (2 * radius))
            transitioning = (t > 0) & (t < 1)
            js[transitioning, 1] = names.index(joint)
            ws[transitioning, 0] = 1-t[transitioning]
            ws[transitioning, 1] = t[transitioning]
            past = t >= 1
            js[past, 0], ws[past, 0] = names.index(joint), 1
            js[past, 1], ws[past, 1] = 0, 0
        return js, ws

    def sample(self, x, y):
        x = np.clip(x, 0, self.image.shape[1]-1.001)
        y = np.clip(y, 0, self.image.shape[0]-1.001)
        ix, iy = x.astype(int), y.astype(int)
        fx, fy = (x-ix)[..., None], (y-iy)[..., None]
        return ((1-fx)*(1-fy)*self.image[iy, ix] + fx*(1-fy)*self.image[iy, ix+1] +
                (1-fx)*fy*self.image[iy+1, ix] + fx*fy*self.image[iy+1, ix+1])

    def bake(self, rows, rect, options):
        s = self.spec
        w, h = rect
        # The unwrapped seam is on the inner lateral surface, away from the face.
        ys, angles = np.meshgrid(np.linspace(rows[0, 0], rows[-1, 0], h),
                                 np.linspace(-pi/2, 3*pi/2, w), indexing="ij")
        left, right, near, far = [np.interp(ys, rows[:, 0], rows[:, i]) for i in range(1, 5)]
        sin, cos = np.sin(angles), np.cos(angles)
        xf = (left+right)/2 + (right-left)*.486*sin
        xs = (near+far)/2 - (far-near)*.478*cos
        xb = s["back"]-(xf-s["front"])*options.get("back_scale", 1) + options.get("back_offset", 0)
        front = self.sample(xf, ys)
        back = self.sample(xb, ys + options.get("back_y", 0))
        side = self.sample(xs, ys)
        fallback = options.get("fill")
        if fallback is not None:
            for samples in (front, back, side):
                empty = np.max(abs(samples-self.bg), axis=2) < options.get("threshold", 22)
                samples[empty] = fallback
        if options.get("back_front"):
            back = front * .92
        if options.get("side_front"):
            side = front * .94
        if "side_color" in options:
            side[:] = options["side_color"]
        if options.get("side_as_back"):
            front = back * .97
        # Each projection owns the nearly perpendicular surface. Using narrow blends
        # keeps pupils, buttons and folds from doubling in a three-quarter view.
        k = ease((np.abs(cos)-options.get("blend_start", .39))/.38)[..., None]
        colors = side*(1-k) + np.where((cos>=0)[..., None], front, back)*k
        return Image.fromarray(np.clip(colors, 0, 255).astype("uint8"))

    def loft(self, name, source, chain, rect=(256, 256), sides=32, **options):
        rows = np.array(source, dtype=float)
        ys = rows[:, 0]
        # Intermediate rings also carry weights through elbows, knees and the waist.
        grid = np.unique(np.r_[ys, np.arange(ys[0], ys[-1], options.get("step", 12))])
        left, right, near, far = [np.interp(grid, ys, rows[:, i])[:, None] for i in range(1, 5)]
        ang = np.linspace(-pi/2, 3*pi/2, sides+1)[None, :]
        xx = (left+right)/2 + (right-left)/2*np.sin(ang)
        sx = (near+far)/2 - (far-near)/2*np.cos(ang)
        yy = np.broadcast_to(grid[:, None], xx.shape).copy()
        if options.get("brim"):
            yy -= 13*np.abs(np.sin(ang))**4
            yy += 5*np.sin(2*ang)
        coords = self.xyz(xx, yy, sx).reshape(-1, 3)
        u, v = np.meshgrid(np.linspace(0, 1, sides+1), (grid-ys[0])/(ys[-1]-ys[0]))
        uv = np.stack([u, v], axis=-1).reshape(-1, 2)
        start = np.arange((len(grid)-1)*(sides+1)).reshape(-1, sides+1)[:, :-1].reshape(-1)
        end = start+sides+1
        tris = np.vstack([np.stack([start, end, start+1], axis=1),
                          np.stack([start+1, end, end+1], axis=1)])
        vertex_y = yy.ravel()
        for j, edge in [(0, 0), (len(grid)-1, 1)]:
            cap_index = len(coords)
            cap_pos = self.xyz((left[j, 0]+right[j, 0])/2, grid[j], (near[j, 0]+far[j, 0])/2)
            coords = np.vstack([coords, cap_pos])
            uv = np.vstack([uv, [.25, edge]])
            vertex_y = np.r_[vertex_y, grid[j]]
            rim = j*(sides+1)+np.arange(sides)
            fill = np.stack([np.full(sides, cap_index), rim, rim+1], axis=1)
            tris = np.vstack([tris, fill if j == 0 else fill[:, ::-1]])
        joints, weights = self.weights(vertex_y, chain)
        if "color" in options:
            texture = Image.new("RGB", (12, 12), options["color"])
        else:
            texture = self.bake(rows, rect, options)
        self.parts.append(Part(name, coords, tris, uv, joints, weights, texture))

    def capsule(self, name, center, radii, bone, **options):
        x, y, z = center
        rx, ry, rz = radii
        rows = []
        for a in np.linspace(0, pi, 13):
            t = max(.035, np.sin(a))
            rows.append([y-ry*np.cos(a), x-rx*t, x+rx*t, z-rz*t, z+rz*t])
        self.loft(name, rows, [bone], sides=24, **options)

    def bake_body(self):
        from body_forms import fit_body
        from body_gear import build_gear
        from body_continuity import finish as smooth_body
        from texture_cleanup import clean_textures

        hero = self.spec["sheet"][:2]
        if hero == "02":
            from head_genos import build_head
        elif hero == "04":
            from head_bean import build_head
        else:
            from head_cape_cask import build_head
        build_head(self)
        fit_body(self)
        build_gear(self)
        if hero == "02":
            from fit_genos import finish
        elif hero == "03":
            from fit_cowboy import finish
        elif hero == "04":
            from fit_sijidou import finish
        else:
            clean_textures(self)
            return
        finish(self)
        smooth_body(self)
        clean_textures(self)
        if hero == "02":
            from cyborg_joints import refine
            refine(self)

    def cape(self):
        # Two thin curved surfaces. Rear coordinates follow the drape in the rear
        # drawing; the inner lining is deliberately clean under the moving limbs.
        rows = np.array([(174,64,808), (190,105,821),(213,119,833),(260,125,847),
                        (360,139,864),(500,151,886),(645,170,912),(797,193,940)],float)
        grid = np.unique(np.r_[rows[:,0], np.arange(174,797,17)])
        u = np.linspace(-1,1,37)
        us, ys = np.meshgrid(u,grid)
        half = np.interp(ys,rows[:,0],rows[:,1])
        depth = np.interp(ys,rows[:,0],rows[:,2])
        drop = 25*(1-us**2)*ease((ys-660)/137)
        x = self.spec["front"]+us*half
        z = depth - (18+36*(ys-174)/623)*us**2 + 5*np.cos(4*pi*us)
        for lining in [False,True]:
            xyz = self.xyz(x,ys+drop,z-(4 if lining else 0)).reshape(-1,3)
            a = np.arange((len(grid)-1)*len(u)).reshape(-1,len(u))[:,:-1].ravel()
            b = a+len(u)
            tri=np.vstack([np.stack([a,a+1,b],1),np.stack([a+1,b+1,b],1)])
            uv=np.stack([(us+1)/2,(ys-174)/623],-1).reshape(-1,2)
            ju,we=self.weights(ys.ravel(),["Cape",(500,93,"CapeTip")])
            xx,yy=np.meshgrid(np.linspace(-1,1,408),np.linspace(174,797,650))
            hw=np.interp(yy,rows[:,0],rows[:,1])
            # Align hem details even though the source side and back differ a little.
            rgb=self.sample(self.spec["back"]-xx*hw*.987,yy+25*(1-xx**2)*ease((yy-660)/137))
            if lining:
                base=np.ones_like(rgb)*np.array([216,212,207])
                rgb=base*(.95+.035*np.cos(xx[...,None]*pi*4))
            self.parts.append(Part("CapeLining" if lining else "CapeCloth",xyz,tri[:,::-1] if lining else tri,
                                   uv,ju,we,Image.fromarray(np.uint8(np.clip(rgb,0,255)))))

    def hair_spikes(self):
        # Individual tapered tufts preserve the broken silhouette of the Genos sheet.
        rng=np.random.default_rng(47)
        for n in range(19):
            a=2*pi*n/19
            cx=350+40*np.sin(a)
            cz=764-48*np.cos(a)
            height=rng.uniform(18,29)
            base=57+rng.uniform(-12,14)
            if a>2.2 and a<4.0: base+=10
            dx=np.sin(a)*12-4
            dz=-np.cos(a)*12
            rows=[(base-height,cx+dx-1,cx+dx+1,cz+dz-1,cz+dz+1),
                  (base-6,cx-8,cx+8,cz-9,cz+9),(base+4,cx-9,cx+9,cz-10,cz+10)]
            self.loft("HairTuft",rows,["Head"],sides=6,step=50,
                      color=tuple(np.array([189,175,133])+rng.integers(0,23)))

    def cowboy_kit(self):
        self.loft("HatCrown",[(23,280,309,743,787),(30,266,324,727,808),(47,250,341,714,827),
                  (71,232,355,703,839),(81,229,360,700,845),(89,229,358,698,844)],
                  ["Head"],rect=(318,76),sides=40,fill=(116,73,43))
        self.loft("HatBrim",[(82,187,404,662,873),(89,176,409,651,884),(99,180,405,657,881),
                  (104,215,377,684,855)],["Head"],rect=(320,48),sides=50,brim=True,fill=(107,67,42))
        # Cask stands perpendicular to the spine. The circular cap is visible in profile.
        self.loft("Cask",[(218,238,352,872,893),(225,193,397,853,912),(245,179,411,840,925),
                  (275,178,412,824,938),(312,177,413,827,941),(348,179,411,836,930),
                  (375,188,402,855,911),(388,221,369,872,899)],
                  ["Chest"],rect=(360,190),sides=40,side_as_back=True,fill=(130,91,57))
        for sign in [-1,1]:
            x=295+sign*92
            self.loft("BeltFlask",[(412,x-8,x+8,707,722),(422,x-12,x+12,701,723),
                      (437,x-11,x+11,698,725),(450,x-20,x+20,687,733),
                      (471,x-32,x+32,680,742),(492,x-31,x+31,683,741),
                      (508,x-17,x+17,693,732),(514,x-6,x+6,700,725)],
                      ["Hips"],rect=(128,130),sides=24,back_front=True,side_front=True,fill=(111,69,102))

    def garden_kit(self):
        for sign in [-1,1]:
            self.capsule("HairBun",(330+sign*60,55,808),(31,29,30),"Head",
                         rect=(130,80),back_front=True,fill=(66,47,39))
            x=330+sign*68
            self.loft("LeafRibbon",[(66,x-4,x+4,800,809),(80,x-9,x+9,798,812),
                      (97,x-12,x+4,800,809),(120,x-4,x+4,797,804),(136,x,x+2,795,797)],
                      ["Head"],sides=12,color=(111,130,63))
        self.loft("BeanPack",[(173,371,378,841,846),(192,357,372,838,851),
                  (208,311,379,821,854),(235,291,384,810,865),(274,275,387,810,876),
                  (321,267,387,808,891),(368,270,375,807,889),(406,277,361,812,878),
                  (444,278,339,818,861),(472,285,316,822,846),(485,293,304,828,839)],
                  ["Chest"],rect=(236,323),sides=36,side_as_back=True,back_offset=9,fill=(122,147,84))
        self.capsule("Bell",(330,394,692),(14,17,11),"Hips",rect=(92,58),
                     back_front=True,side_front=True,fill=(173,132,53))


def pack_atlas(parts):
    """Extrude a 3 px gutter around each island before remapping its UVs."""
    width, pad, x, y, rowheight = 2048, 4, 0, 0, 0
    items=[]
    for part in sorted(parts,key=lambda p:-p.texture.height):
        w,h=part.texture.size
        if x+w+2*pad>width:
            x,y,rowheight=0,y+rowheight,0
        items.append((part,x+pad,y+pad))
        x+=w+2*pad
        rowheight=max(rowheight,h+2*pad)
    required_height=max(y+rowheight, 1)
    height=1 << (required_height-1).bit_length()
    atlas=Image.new("RGB",(width,height),(108,98,87))
    for part,x,y in items:
        w,h=part.texture.size
        padded=np.pad(np.asarray(part.texture),((pad,pad),(pad,pad),(0,0)),mode="edge")
        atlas.paste(Image.fromarray(padded),(x-pad,y-pad))
        part.uv=(part.uv*np.array([w-1,h-1])+np.array([x+.5,y+.5]))/np.array([width,height])
    return atlas
