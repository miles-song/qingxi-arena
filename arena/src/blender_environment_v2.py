"""Deterministic Blender 4.5 environment library for Qingxi Tea Wharf.

blender -b --factory-startup --python-exit-code 1 -P this_file -- --out arena/dist/detail-v2
Builders use game metres X east, Y up, Z south. Blender stores (x,-z,y).
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
import random
import struct
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
ARGS = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--out', type=Path, default=ROOT/'arena/dist/detail-v2')
parser.add_argument('--qa', type=Path, default=ROOT/'build/environment')
parser.add_argument('--skip-renders', action='store_true')
opts = parser.parse_args(ARGS)
OUT, QA = opts.out.resolve(), opts.qa.resolve()
OUT.mkdir(parents=True, exist_ok=True)
QA.mkdir(parents=True, exist_ok=True)
RNG = random.Random(20261201)
ASSETS, MATS = [], {}


def baked_detail_maps(role):
    """Tileable mineral grain and vertical bark relief, embedded in each GLB."""
    n = 512
    y, x = np.indices((n,n),dtype=np.float32)
    x, y = x/n, y/n
    rng = np.random.default_rng(317 if role == 'masonry' else 659)

    def smooth(scale_x, scale_y):
        lattice = rng.uniform(-1,1,(scale_y,scale_x)).astype(np.float32)
        u, v = x*scale_x, y*scale_y
        ix, iy = u.astype(int), v.astype(int)
        dx, dy = u-ix, v-iy
        dx, dy = dx*dx*(3-2*dx), dy*dy*(3-2*dy)
        a, b = lattice[iy,ix], lattice[iy,(ix+1)%scale_x]
        c, d = lattice[(iy+1)%scale_y,ix], lattice[(iy+1)%scale_y,(ix+1)%scale_x]
        return (a+(b-a)*dx)*(1-dy)+(c+(d-c)*dx)*dy

    if role == 'masonry':
        broad=smooth(5,6)
        bed=smooth(7,24)*.58+smooth(18,42)*.42
        grain=smooth(54,47)*.62+smooth(121,93)*.38
        pores=np.maximum(0,smooth(88,107)-.40)**1.4
        shell=np.maximum(0,bed+.18*grain-.33)
        # Interrupted bedding planes, pale inclusions and pinholes in split limestone.
        # A zero-contour of scalar noise creates the repeating closed, ink-like loops.
        height=.0026*broad+.0015*bed+.00115*grain-.0040*pores+.0018*shell
        relief=height*(n/1.56)/3.6
        luminance=np.clip(.91+.133*broad+.104*bed+.100*grain-.17*pores+.10*shell,.63,1.04)
    else:
        warp = .29*smooth(4,4)+.30*smooth(7,4)
        lines = (.5+.5*np.sin(math.tau*(x*20+warp)))**5
        secondary = (.5+.5*np.sin(math.tau*(x*37+.3*smooth(9,5))))**7
        field = smooth(29,5)*.60 + smooth(53,11)*.30 + smooth(87,31)*.10
        relief = field*.50-lines*.70-secondary*.19
        luminance = np.clip(.94+.19*field-.29*lines-.09*secondary,.5,1.06)

    def image(name, pixels, data=False):
        im = bpy.data.images.new(f'{role}-{name}', width=n, height=n, alpha=True, is_data=data)
        im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        im.pixels.foreach_set(np.ascontiguousarray(pixels,dtype=np.float32).ravel())
        im.update()
        im.pack()
        return im

    rgba = np.ones((n,n,4),dtype=np.float32)
    rgba[:,:,:3] = luminance[:,:,None]*np.array([1.,.975,.94])
    base = image('grain',rgba)
    dx = (np.roll(relief,-1,axis=1)-np.roll(relief,1,axis=1))*1.8
    dy = (np.roll(relief,-1,axis=0)-np.roll(relief,1,axis=0))*1.8
    normal = np.stack([-dx,-dy,np.ones_like(dx)],axis=-1)
    normal /= np.linalg.norm(normal,axis=-1)[:,:,None]
    rgba[:,:,:3] = normal*.5+.5
    return base,image('normal',rgba,True)


def game(v):
    return Vector((v[0], -v[2], v[1]))


def xyz(v):
    return [float(v[0]), float(v[2]), float(-v[1])]


def color(value):
    value = value.lstrip('#')
    channels = [int(value[k:k+2],16)/255 for k in (0,2,4)]
    return tuple(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in channels)


def material(name, value, roughness=.85, metallic=0., vertex=True):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = (*color(value),1.)
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = mat.diffuse_color
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    if vertex:
        attr = mat.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Color'
        mat.node_tree.links.new(attr.outputs['Color'],shader.inputs['Base Color'])
        if name in ('masonry','bark'):
            base,normal = baked_detail_maps(name)
            tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
            tex.image = base
            tint = mat.node_tree.nodes.new('ShaderNodeMixRGB')
            tint.blend_type = 'MULTIPLY'
            tint.inputs[0].default_value = 1
            mat.node_tree.links.new(tex.outputs['Color'],tint.inputs[1])
            mat.node_tree.links.new(attr.outputs['Color'],tint.inputs[2])
            mat.node_tree.links.new(tint.outputs['Color'],shader.inputs['Base Color'])
            relief = mat.node_tree.nodes.new('ShaderNodeTexImage')
            relief.image = normal
            decode = mat.node_tree.nodes.new('ShaderNodeNormalMap')
            decode.inputs['Strength'].default_value = .82 if name == 'masonry' else .72
            mat.node_tree.links.new(relief.outputs['Color'],decode.inputs['Color'])
            mat.node_tree.links.new(decode.outputs['Normal'],shader.inputs['Normal'])
    MATS[name] = mat
    return mat


class Builder:
    """Merged closed components grouped by surface role."""
    def __init__(self,name,role,palette):
        self.name,self.role,self.palette = name,role,palette
        self.vertices,self.faces,self.colors,self.wind = [],[],[],[]
        self.face_uv = []

    def component(self,vertices,faces,tint=None,wind=None,face_uv=None):
        start = len(self.vertices)
        self.vertices.extend([tuple(game(v)) for v in vertices])
        self.faces.extend([tuple(start+i for i in f) for f in faces])
        self.colors.extend([(*color(tint or self.palette),1.)]*len(vertices))
        self.wind.extend(wind or [(0.,0.)]*len(vertices))
        self.face_uv.extend(face_uv or [None]*len(faces))

    def leaf(self,base,tip,width,tint,phase=0.,grass=False):
        base,tip = Vector(base),Vector(tip)
        direction = (tip-base).normalized()
        side = direction.cross(Vector((0.,0.,1.)))
        if side.length<.1:
            side = direction.cross(Vector((1.,0.,0.)))
        side.normalize()
        ridge = side.cross(direction).normalized()
        mid = base.lerp(tip,.48)
        vertices = [base,mid-side*width,mid+ridge*width*.27,
                    mid+side*width,tip,mid-ridge*width*.12]
        faces = [(0,1,2),(0,2,3),(1,4,2),(2,4,3),
                 (0,5,1),(0,3,5),(1,5,4),(5,3,4)]
        wind = [(max(0.,min(1.,v.y/1.72)),phase) for v in vertices] if grass else None
        self.component(vertices,faces,tint,wind)

    def tube(self,points,radii,sides=7,tint=None,phase=0.,grass=False):
        points = [Vector(p) for p in points]
        verts = []
        previous_a = None
        for i,p in enumerate(points):
            tangent = points[min(i+1,len(points)-1)]-points[max(0,i-1)]
            tangent.normalize()
            if previous_a is None:
                ref = Vector((0,1,0)) if abs(tangent.y)<.9 else Vector((0,0,1))
                a = tangent.cross(ref).normalized()
            else:
                a = (previous_a-tangent*previous_a.dot(tangent)).normalized()
            b = tangent.cross(a).normalized()
            previous_a = a
            for j in range(sides):
                angle = j*math.tau/sides+.12*i
                verts.append(p+radii[i]*(a*math.cos(angle)+b*math.sin(angle)))
        faces = [tuple(range(sides-1,-1,-1))]
        for i in range(len(points)-1):
            for j in range(sides):
                a,b = i*sides+j,i*sides+(j+1)%sides
                faces.append((a,b,b+sides,a+sides))
        faces.append(tuple((len(points)-1)*sides+j for j in range(sides)))
        wind = [(max(0.,min(1.,v.y/1.72)),phase) for v in verts] if grass else None
        # Axial grain follows curved limbs and branches through every ring.
        fuv = [None]
        length = 0.
        for i in range(len(points)-1):
            delta = (points[i+1]-points[i]).length/.82
            for j in range(sides):
                fuv.append([(j/sides,length),((j+1)/sides,length),
                            ((j+1)/sides,length+delta),(j/sides,length+delta)])
            length += delta
        fuv.append(None)
        self.component(verts,faces,tint,wind,fuv)

    def object(self,col,grass=False):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices,[],self.faces)
        mesh.validate()
        mesh.update()
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        attr = mesh.color_attributes.new(name='Color',type='FLOAT_COLOR',domain='POINT')
        for i,value in enumerate(self.colors):
            attr.data[i].color = value
        mesh.color_attributes.active_color = attr
        uv = mesh.uv_layers.new(name='UVMap')
        for poly in mesh.polygons:
            dominant = max(range(3),key=lambda axis:abs(poly.normal[axis]))
            face_uv = self.face_uv[poly.index]
            uv_lookup = dict(zip(self.faces[poly.index],face_uv)) if face_uv else None
            for loop in poly.loop_indices:
                index = mesh.loops[loop].vertex_index
                if uv_lookup and index in uv_lookup:
                    uv.data[loop].uv = uv_lookup[index]
                    continue
                v = mesh.vertices[index].co
                if dominant==2:
                    uv.data[loop].uv = (v.x/1.60,-v.y/1.55)
                elif dominant==0:
                    uv.data[loop].uv = (-v.y/1.60,v.z/1.55)
                else:
                    uv.data[loop].uv = (v.x/1.60,v.z/1.55)
            poly.use_smooth = self.role in ('bark','foliage','grass')
        if grass:
            attr = mesh.attributes.new(name='_grass',type='FLOAT2',domain='POINT')
            for i,value in enumerate(self.wind):
                attr.data[i].vector = value
        ob = bpy.data.objects.new(self.name,mesh)
        col.objects.link(ob)
        ob.data.materials.append(MATS[self.role])
        ob['environmentDetailV2'] = True
        ob['materialRole'] = self.role
        ob['visualOnly'] = True
        if grass:
            ob['grassConcealment'] = 'existing-layout-trigger'
        return ob


def collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def stone(name,center,size,tint,bevel=.035,slope=0.):
    x,y,z = center
    w,h,d = size
    verts = []
    for sy in (-1,1):
        for sz in (-1,1):
            for sx in (-1,1):
                corner_loss = .065 if h>.18 and RNG.random()<.22 else .018
                if name.startswith('石砌'):
                    corner_loss=min(corner_loss,.018)
                vx = x+sx*(w/2-RNG.uniform(.0,min(w*.05,corner_loss)))
                vz = z+sz*(d/2-RNG.uniform(.0,min(d*.05,corner_loss)))
                vy = y+sy*(h/2-RNG.uniform(.0,min(h*.07,corner_loss*.4)))+slope*(vz-z)
                verts.append((vx,vy,vz))
    faces = [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
    builder = Builder(name,'masonry',tint)
    builder.component(verts,faces,tint)
    ob = builder.object(TEMP)
    for poly in ob.data.polygons:
        poly.use_smooth = True
    bevel_mod = ob.modifiers.new('Stone softened arris','BEVEL')
    bevel_mod.width = min(bevel,min(size)*.24)
    bevel_mod.segments = 2 if name.startswith('石砌') else 1
    bevel_mod.harden_normals = True
    normal = ob.modifiers.new('Area weighted mineral planes','WEIGHTED_NORMAL')
    normal.keep_sharp = True
    normal.weight = 50
    return ob


def append_evaluated(builder,ob,stone_uv=None):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = ob.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True,depsgraph=depsgraph)
    start = len(builder.vertices)
    builder.vertices.extend([tuple(v.co) for v in mesh.vertices])
    builder.faces.extend([tuple(start+i for i in p.vertices) for p in mesh.polygons])
    if stone_uv is None:
        builder.face_uv.extend([None]*len(mesh.polygons))
    else:
        du,dv=stone_uv
        for face in mesh.polygons:
            normal=face.normal
            axis=max(range(3),key=lambda index:abs(normal[index]))
            chart=[]
            for index in face.vertices:
                x,y,z=mesh.vertices[index].co
                u,v=((-y,z) if axis==0 else (x,z) if axis==1 else (x,-y))
                chart.append((u/1.56+du,v/1.56+dv))
            builder.face_uv.append(chart)
    colors = mesh.color_attributes.get('Color')
    builder.colors.extend([tuple(colors.data[i].color) if colors else (*color(builder.palette),1.)
                           for i in range(len(mesh.vertices))])
    builder.wind.extend([(0.,0.)]*len(mesh.vertices))
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(ob,do_unlink=True)


STONE_COLORS = ['#c6ad84','#bca179','#d2bb95','#c9b28e','#bba381','#d4bf9f']


def block(builder,name,center,size,bevel=.035,slope=0.):
    x,y,z=center
    seed=random.Random(f'{name}/{x:.3f}/{y:.3f}/{z:.3f}')
    append_evaluated(builder,stone(name,center,size,RNG.choice(STONE_COLORS),bevel,slope),
                     (seed.random(),seed.random()))


def sections(length,nominal,offset=0.):
    start,end = -length/2,length/2
    cuts = [start]
    cursor = start+nominal+offset+RNG.uniform(-.09,.09)*nominal
    while cursor<end-.25:
        cuts.append(cursor)
        cursor += nominal*RNG.uniform(.82,1.18)
    cuts.append(end)
    return list(zip(cuts,cuts[1:]))


def finish_stone(builder,col):
    ob = builder.object(col)
    for poly in ob.data.polygons:
        poly.use_smooth = True
    normal = ob.modifiers.new('Weighted final stone normals','WEIGHTED_NORMAL')
    normal.keep_sharp = True
    normal.weight = 50
    return ob


def moss_on_wall(b,width,length,along_x):
    for side in (-1,1):
        for _ in range(max(4,round(length*1.7))):
            seed_z=RNG.uniform(-length/2+.25,length/2-.25)
            for _ in range(RNG.randint(3,7)):
                height=RNG.uniform(.032,.14)
                z=seed_z+RNG.uniform(-.14,.14)
                w=RNG.uniform(.03,.085)
                surface=side*(width/2-.009)
                pts=[(surface-side*.023,.025,z-w),(surface-side*.023,.025,z+w),
                     (surface-side*.023,height,z),(surface,.025,z),(surface,height*.67,z)]
                if along_x:
                    pts=[(pz,py,px) for px,py,pz in pts]
                b.component(pts,[(0,1,2),(0,3,1),(0,2,4),(2,1,4),(1,3,4),(3,0,4)],
                            RNG.choice(['#566237','#728047','#838344']))


def wall(asset_id,name,width,height,length,along_x=False):
    col = collection(asset_id)
    b = Builder(name+'_Masonry','masonry','#c5ad88')
    bottom,cap = .16,.20
    courses = max(2,round((height-bottom-cap)/.45))
    course_h = (height-bottom-cap)/courses
    def put(cx,cy,cz,sx,sy,sz,bevel):
        if along_x:
            cx,cz,sx,sz = cz,cx,sz,sx
        block(b,'石砌'+name,(cx,cy,cz),(sx,sy,sz),bevel)
    for low,high in sections(length,1.24):
        put(0,.08,(low+high)/2,width,.16,high-low-.008,.025)
    for row in range(courses):
        for low,high in sections(length,1.10,.55 if row%2 else 0.):
            put(0,bottom+(row+.5)*course_h,(low+high)/2,
                width-.075,course_h-.006,high-low-.008,.027)
    for low,high in sections(length,1.34,.37):
        put(0,height-cap/2,(low+high)/2,width,cap,high-low-.008,.034)
    # Closed backing is physically recessed behind the quarried face and both end faces.
    # Without it the vertical and bed joints reveal bright sky and props behind the wall.
    sx,sz=(length-.24,width-.28) if along_x else (width-.28,length-.24)
    bx,bz=sx/2,sz/2
    b.component([(x,y,z) for y in (.028,height-.095) for z in (-bz,bz) for x in (-bx,bx)],
                [(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],
                '#a89c83')
    moss_on_wall(b,width,length,along_x)
    finish_asset(asset_id,name,col,[finish_stone(b,col)],'cover',
                 [width,height,length] if not along_x else [length,height,width])


def paving(b,name,width,length,top_y,slope=0.,tile=.90):
    for row,(z0,z1) in enumerate(sections(length,1.02)):
        for x0,x1 in sections(width,tile,tile*.5 if row%2 else 0.):
            z=(z0+z1)/2
            block(b,name,((x0+x1)/2,top_y+slope*z-.055,z),
                  (x1-x0-.015,.11,z1-z0-.015),.018,slope)


def ramp():
    col = collection('ramp-cladding')
    b = Builder('RampCladding_Masonry','masonry','#c4ac86')
    slope = 2.4/9
    paving(b,'RampPaver',9,9,1.2,slope)
    for side in (-1,1):
        for row in range(5):
            low,high = row*.47-.08,min((row+1)*.47-.10,2.29)
            minimum_z = max(-4.5,(low+.10-1.2)/slope)
            for z0,z1 in sections(9,1.07,.45 if row%2 else 0.):
                z0=max(z0,minimum_z)
                if z1-z0<.16:
                    continue
                y0,y1=min(high,1.2+slope*z0-.10),min(high,1.2+slope*z1-.10)
                if min(y0,y1)<=low+.01:
                    z0+=.05
                    y0=min(high,1.2+slope*z0-.10)
                if y0<=low or y1<=low:
                    continue
                x0,x1=side*4.5,side*4.5-side*.26
                vertices=[(x0,low,z0+.01),(x1,low,z0+.01),(x0,low,z1-.01),(x1,low,z1-.01),
                          (x0,y0-.01,z0+.01),(x1,y0-.01,z0+.01),
                          (x0,y1-.01,z1-.01),(x1,y1-.01,z1-.01)]
                tmp=Builder('RampSideStone','masonry',RNG.choice(STONE_COLORS))
                tmp.component(vertices,[(0,2,3,1),(4,5,7,6),(0,1,5,4),
                                        (2,6,7,3),(0,4,6,2),(1,3,7,5)])
                ob=tmp.object(TEMP)
                bevel=ob.modifiers.new('Soft chipped corner','BEVEL')
                bevel.width,bevel.segments=.015,1
                bevel.harden_normals=True
                append_evaluated(b,ob)
    finish_asset('ramp-cladding','青溪坡道石面',col,[finish_stone(b,col)],
                 'walkable-ramp',[9,2.4,9])


def terrace():
    col=collection('terrace-cladding')
    b=Builder('TerraceCladding_Masonry','masonry','#c5ad88')
    paving(b,'TerracePaver',9,12,2.4)
    for side in (-1,1):
        for row in range(5):
            for z0,z1 in sections(12,1.17,.57 if row%2 else 0.):
                block(b,'RetainingStone',(side*4.36,(row+.5)*.46,(z0+z1)/2),
                      (.28,.438,z1-z0-.024),.035)
    for side in (-1,1):
        for row in range(5):
            for x0,x1 in sections(8.46,1.18,.56 if row%2 else 0.):
                block(b,'TerraceEnd',((x0+x1)/2,(row+.5)*.46,side*5.86),
                      (x1-x0-.024,.438,.28),.035)
    finish_asset('terrace-cladding','青溪高台石面',col,[finish_stone(b,col)],
                 'walkable-platform',[9,2.4,12])

def hanging_foliage(leaves,origin,direction,fall,width,tint,distant):
    """A closed lobed cluster of overlapping willow sprigs for distant silhouettes."""
    origin=Vector(origin)
    across=Vector((-math.sin(direction),0,math.cos(direction)))
    out=Vector((math.cos(direction),0,math.sin(direction)))
    verts=[]
    rings=((0,.12),(.22,.84),(.39,.50),(.55,1.),(.77,.62))
    if not distant:
        rings=((0,.12),(.18,.73),(.33,.41),(.45,1.),(.60,.55),(.70,.77),(.83,.44),(.91,.39))
    for t,f in rings:
        p=origin+out*(.40*math.sin(t*math.pi*.84))-Vector((0,fall*t,0))
        verts.extend([p-across*(width*f),p+out*(width*.27)*f,p+across*(width*f),
                      p-out*(width*.19)*f])
    tip=len(verts)
    verts.append(origin+out*.20-Vector((0,fall,0)))
    faces=[(3,2,1,0)]
    for i in range(len(rings)-1):
        for j in range(4):
            a=i*4+j
            b=i*4+(j+1)%4
            faces.append((a,b,b+4,a+4))
    for j in range(4):
        faces.append((tip-4+j,tip-4+(j+1)%4,tip))
    leaves.component(verts,faces,tint)


def willow_crown_cluster(leaves,center,spread,tint):
    """Coarse multi-lobed masses supporting fine hanging leaves at game distance."""
    center=Vector(center)
    vertices=[center+Vector((0,-.36*spread,0)),center+Vector((0,.43*spread,0))]
    for ring, h in ((0,.01),(1,.25)):
        for j in range(7):
            a=j*math.tau/7+ring*.25
            radius=spread*(RNG.uniform(.77,1.06) if ring==0 else RNG.uniform(.42,.70))
            vertices.append(center+Vector((math.cos(a)*radius,h*spread,math.sin(a)*radius*.83)))
    faces=[(0,2+(j+1)%7,2+j) for j in range(7)]
    faces += [(2+j,2+(j+1)%7,9+(j+1)%7,9+j) for j in range(7)]
    faces += [(1,9+j,9+(j+1)%7) for j in range(7)]
    leaves.component(vertices,faces,tint)


def willow(distant=False):
    asset_id='willow-distant' if distant else 'willow-curved'
    col=collection(asset_id)
    bark=Builder('Willow_Bark','bark','#6e6447')
    leaves=Builder('Willow_Foliage','foliage','#75934a')
    trunk=[(0,-.80,0),(.13,-.53,.04),(.07,.50,.03),(-.23,1.35,.03),
           (-.32,2.10,.11),(-.06,2.80,.05),(.23,3.45,-.08),(.41,3.88,-.12)]
    trunk_radii=[.43,.35,.29,.24,.19,.15,.105,.028]
    bark.tube(trunk,trunk_radii,9 if distant else 13)
    for ridge in range(3 if distant else 8):
        angle=ridge*math.tau/(3 if distant else 8)
        points=[]
        radii=[]
        for i,(p,r) in enumerate(zip(trunk[:-1],trunk_radii[:-1])):
            a=angle+i*.13
            points.append((p[0]+math.cos(a)*r*.93,p[1],p[2]+math.sin(a)*r*.93))
            radii.append(.025*(1-i*.105))
        bark.tube(points,radii,4,'#887755' if ridge%2 else '#68563e')
    for i in range(7):
        a=i*math.tau/7+.2
        bark.tube([(.04,-.19,0),(math.cos(a)*.34,-.49,math.sin(a)*.34),
                   (math.cos(a)*.63,-.69,math.sin(a)*.63),
                   (math.cos(a)*1.02,-.79,math.sin(a)*1.02)],
                  [.14,.095,.055,.012],6,'#766b4d')
    bark.tube([(-.23,1.35,.03),(-.57,2.10,-.11),(-.88,2.95,-.20),(-.92,3.64,-.25)],
              [.18,.14,.095,.02],8,'#74684b')
    bark.tube([(-.23,1.35,.03),(.20,2.02,.27),(.65,2.75,.47),(.86,3.51,.58)],
              [.18,.13,.07,.012],8,'#766a4b')
    for limb in range(8 if distant else 15):
        a=limb*2.399963+.2
        height=3.58+1.38*RNG.random()
        radius=1.3+.95*RNG.random()
        origin=Vector((-.15+(limb%3)*.19,2.3+(limb%3)*.43,.02))
        elbow=Vector((math.cos(a)*radius*.62,height,math.sin(a)*radius*.62))
        end=Vector((math.cos(a)*radius,height-.16,math.sin(a)*radius))
        intermediate=origin.lerp(elbow,.61)+Vector((-.08,.18,.04))
        bark.tube([origin,intermediate,elbow,elbow.lerp(end,.45)+Vector((0,.10,0)),end],
                  [.082,.066,.046,.027,.009],5 if distant else 7)
        if distant:
            for place in (.32,.67,.95):
                center=elbow.lerp(end,place)+Vector((0,.13,0))
                willow_crown_cluster(leaves,center,RNG.uniform(.30,.51),
                                     RNG.choice(['#678434','#708a3b','#81943f']))
        for twig in range(3 if distant else 9):
            t=.06+twig*(.42 if distant else .111)
            crown=elbow.lerp(end,t)
            aa=a+RNG.uniform(-.70,.70)
            reach=RNG.uniform(.22,.78)
            fall=RNG.uniform(1.0,2.70)
            points=[crown,crown+Vector((math.cos(aa)*reach,.07,math.sin(aa)*reach)),
                    crown+Vector((math.cos(aa)*reach*1.16,-fall*.48,math.sin(aa)*reach*1.16)),
                    crown+Vector((math.cos(aa)*reach*.90,-fall,math.sin(aa)*reach*.90))]
            bark.tube(points,[.016,.012,.007,.0025],4,'#7c7950')
            hanging_foliage(leaves,points[1],aa,fall*.87,RNG.uniform(.08,.16),
                            RNG.choice(['#536e2e','#617e33','#6f8b3e','#748b39']),distant)
            for leaf_index in range(5 if distant else 11):
                u=.09+leaf_index*(.18 if distant else .079)
                segment=min(2,int(u*3))
                point=points[segment].lerp(points[segment+1],u*3-segment)
                side=-1 if leaf_index%2 else 1
                length=RNG.uniform(.32,.46) if distant else RNG.uniform(.24,.39)
                tip=point+Vector((math.cos(aa+side*.9)*length*.58,-length*.81,
                                  math.sin(aa+side*.9)*length*.58))
                leaves.leaf(point,tip,RNG.uniform(.054,.077) if distant else RNG.uniform(.033,.048),
                            RNG.choice(['#789540','#8da74c','#668337','#859d40','#a3b258']))
    finish_asset(asset_id,'远景曲柳' if distant else '河岸曲柳',col,[bark.object(col),leaves.object(col)],
                 'outside-arena-scenery')


def grass_strip():
    col=collection('grass-continuous')
    blades=Builder('ContinuousGrass_Grass','grass','#73934c')
    for row in range(26):
        for column in range(10):
            x=-1.47+(column+.5)*2.94/10+RNG.uniform(-.08,.08)
            z=-3.69+(row+.5)*7.38/26+RNG.uniform(-.09,.09)
            x=max(-1.48,min(1.48,x+.091*math.sin(2.38*z+.71*x)))
            z=max(-3.70,min(3.70,z+.13*math.sin(2.55*x-.49*z)))
            edge=min((1.65-abs(x))/.5,(3.878-abs(z))/.58,1.)
            patch=.5+.5*math.sin(1.8*z+.72*x)*math.cos(2.7*x-.47*z)
            height=min(1.67,(.48+1.10*max(.1,edge))*RNG.uniform(.80,1.10)*(.78+.28*patch))
            phase=RNG.random()
            if (abs(x) > 1.0 or (row+column)%4==0):
                stalk=Vector((x,.023,z))
                for leaf_index in range(5):
                    a=leaf_index*2.399963+phase*math.tau
                    reach=RNG.uniform(.19,.44)
                    tip=Vector((max(-1.54,min(1.54,x+math.cos(a)*reach)),
                                RNG.uniform(.19,.40),max(-3.75,min(3.75,z+math.sin(a)*reach))))
                    blades.leaf(stalk,tip,RNG.uniform(.023,.053),
                                RNG.choice(['#456431','#557238','#718442','#5d793e']),phase,True)
            for k in range(4):
                angle=k*2.399963+phase*math.tau+RNG.uniform(-.65,.65)
                h=height*RNG.uniform(.74,1.0)
                lean=RNG.uniform(.16,.42)
                dx,dz=math.cos(angle)*lean,math.sin(angle)*lean
                base=Vector((x,.015,z))
                bend=Vector((max(-1.60,min(1.60,x+dx)),h*.71,max(-3.83,min(3.83,z+dz))))
                tip=Vector((max(-1.62,min(1.62,x+dx*1.32)),h,max(-3.85,min(3.85,z+dz*1.32))))
                across=Vector((-math.sin(angle),0,math.cos(angle)))
                ridge=Vector((math.cos(angle),0,math.sin(angle)))
                width=RNG.uniform(.017,.037)
                vertices=[base]
                for center,factor in ((base.lerp(bend,.47),.71),(bend,1.0)):
                    vertices.extend([center-across*width*factor,center+ridge*width*.22,
                                     center+across*width*factor])
                vertices.append(tip)
                faces=[(0,2,1),(0,3,2),(0,1,3),(1,2,5,4),(2,3,6,5),
                       (3,1,4,6),(4,5,7),(5,6,7),(6,4,7)]
                wind=[(max(0,min(1,v.y/1.72)),phase) for v in vertices]
                blades.component(vertices,faces,
                    RNG.choice(['#72984f','#86a255','#668d49','#9aa95c','#8c9b4d']),wind)
                for i,v in enumerate(vertices):
                    t=max(0,min(1,v.y/h))
                    original=blades.colors[-len(vertices)+i]
                    blades.colors[-len(vertices)+i]=tuple(
                        channel*(.50+.58*t)*(.93+.13*patch) for channel in original[:3])+(1.,)
            if (row*10+column)%7==0:
                h=min(1.66,height*1.09)
                top=Vector((x+.04,h,z-.02))
                blades.tube([(x,.015,z),(x+.02,h*.65,z),top],
                            [.006,.004,.002],4,'#b3ad68',phase,True)
                for seed in range(5):
                    p=top+Vector((0,-seed*.043,0))
                    a=seed*2.399963
                    blades.leaf(p,p+Vector((math.cos(a)*.07,.06,math.sin(a)*.07)),
                                .012,'#c7bb78',phase,True)
                for stem in range(2):
                    a=phase*math.tau+stem*2.42
                    start=top-Vector((0,.31+stem*.12,0))
                    fan=start+Vector((math.cos(a)*.16,.13,math.sin(a)*.16))
                    blades.tube([start,fan],[.004,.002],3,'#b1a868',phase,True)
                    for k in range(3):
                        p=start.lerp(fan,.30+k*.28)
                        blades.leaf(p,p+Vector((math.cos(a+.5)*.045,.045,math.sin(a+.5)*.045)),
                                    .01,'#ceba6e',phase,True)
    finish_asset('grass-continuous','连续高草隐蔽带',col,[blades.object(col,True)],
                 'existing-concealment-trigger',[3.3,1.72,7.756])


def riverbank():
    col=collection('riverbank-rounded')
    b=Builder('Riverbank_Soil','soil','#79744b')
    rocks=Builder('Riverbank_Stone','masonry','#a69b7b')
    nx,nz=65,10
    vertices=[]
    for row in range(nz+1):
        t=row/nz
        for column in range(nx+1):
            x=-32.5+column
            shore=.72*math.sin(x*.36)+.42*math.sin(x*.79+.5)
            z=-10+20*t+shore*(abs(t-.5)*2)**2
            y=-1.52+.80*math.sin(t*math.pi)**.80+.05*math.sin(x*.57+z*.23)
            vertices.append((x,y,z))
    faces=[]
    for row in range(nz):
        for column in range(nx):
            a=row*(nx+1)+column
            faces.append((a,a+1,a+nx+2,a+nx+1))
    rim=list(range(nx+1))+[row*(nx+1)+nx for row in range(1,nz+1)]
    rim+=list(range(nz*(nx+1)+nx-1,nz*(nx+1)-1,-1))
    rim+=[row*(nx+1) for row in range(nz-1,0,-1)]
    bottom=len(vertices)
    vertices.extend([(vertices[i][0],-1.75,vertices[i][2]) for i in rim])
    for i,a in enumerate(rim):
        j=(i+1)%len(rim)
        faces.append((a,bottom+i,bottom+j,rim[j]))
    faces.append(tuple(bottom+i for i in range(len(rim)-1,-1,-1)))
    b.component(vertices,faces)
    for i,(x,y,z) in enumerate(vertices):
        tone = (y+1.55)/.95
        if i < (nx+1)*(nz+1):
            patch = .14*math.sin(x*.38+z*.61)+.10*math.sin(x*.92-z*.48)
            if tone+patch < .45:
                b.colors[i]=(*color('#847953'),1.)
            elif tone+patch < .79:
                b.colors[i]=(*color('#758044'),1.)
            else:
                b.colors[i]=(*color('#83964e'),1.)
    for i in range(135):
        x,z=RNG.uniform(-32.25,32.25),RNG.uniform(-9.7,9.7)
        y=-1.52+.80*math.sin((z+10)/20*math.pi)**.80+.06*math.sin(x*.57+z*.23)
        rx,rz,ry=RNG.uniform(.16,.49),RNG.uniform(.12,.36),RNG.uniform(.08,.17)
        points=[(x,y-ry*.3,z),(x,y+ry,z)]
        for a in range(7):
            angle=a*math.tau/7
            points.append((x+math.cos(angle)*rx,y+ry*.1,z+math.sin(angle)*rz))
        fs=[(0,2+(i+1)%7,2+i) for i in range(7)]
        fs += [(1,2+i,2+(i+1)%7) for i in range(7)]
        rocks.component(points,fs,RNG.choice(['#a59b7a','#8f9172','#b7ac8c']))
    finish_asset('riverbank-rounded','缓坡河岸',col,[b.object(col),rocks.object(col)],
                 'outside-arena-scenery')


def creek():
    col=collection('creek-waterbed')
    bed=Builder('Creek_Riverbed','soil','#52694e')
    water=Builder('Creek_Water','water','#4faaa5')
    edge=[(-50,-50),(50,-50),(50,50),(-50,50)]
    hole=[(-30.35,-30.35),(30.35,-30.35),(30.35,30.35),(-30.35,30.35)]
    ring=[(x,y,z) for y in (-1.49,-1.44) for boundary in (edge,hole) for x,z in boundary]
    ring_faces=[]
    for k in range(4):
        j=(k+1)%4
        ring_faces.extend([(8+k,8+j,12+j,12+k),(k,4+k,4+j,j),
                           (k,j,8+j,8+k),(4+k,12+k,12+j,4+j)])
    water.component(ring,ring_faces)
    for x0,x1,z0,z1 in [(-50,50,-50,-30.35),(-50,50,30.35,50),
                         (-50,-30.35,-30.35,30.35),(30.35,50,-30.35,30.35)]:
        verts=[(x,y,z) for y in (-2.04,-1.86) for z in (z0,z1) for x in (x0,x1)]
        bed.component(verts,[(0,1,3,2),(4,6,7,5),(0,4,5,1),
                             (2,3,7,6),(0,2,6,4),(1,5,7,3)])
    for side in (-1,1):
        for i in range(100):
            x,z=RNG.uniform(-48,48),side*RNG.uniform(31,49)
            if i%2:
                x,z=z,x
            r=RNG.uniform(.08,.31)
            points=[(x,-1.82-r*.1,z),(x,-1.66,z)]
            points += [(x+math.cos(a*math.tau/6)*r,-1.76,z+math.sin(a*math.tau/6)*r*.7)
                       for a in range(6)]
            faces=[(0,2+(a+1)%6,2+a) for a in range(6)]
            faces += [(1,2+a,2+(a+1)%6) for a in range(6)]
            bed.component(points,faces,RNG.choice(['#718064','#637860','#7b8768']))
    for i in range(70):
        side=1 if i%2 else -1
        x,z=RNG.uniform(-29,29),side*RNG.uniform(30.7,36.4)
        length=RNG.uniform(.35,1.6)
        width=RNG.uniform(.018,.050)
        verts=[(x-length,-1.429,z),(x,-1.427,z-width),(x+length,-1.429,z+.035),
               (x,-1.427,z+width),(x,-1.433,z)]
        if i%4<2:
            verts=[(vz,vy,vx) for vx,vy,vz in verts]
        water.component(verts,[(0,1,2),(0,2,3),(0,4,1),(1,4,2),(2,4,3),(3,4,0)],
                        RNG.choice(['#78c1ae','#82c5b1','#67b7ae']))
    finish_asset('creek-waterbed','环场浅溪与水床',col,[bed.object(col),water.object(col)],
                 'outside-arena-water')


def mesh_stats(objects):
    coords=[xyz(ob.matrix_world@v.co) for ob in objects for v in ob.data.vertices]
    low=[round(min(v[a] for v in coords),6) for a in range(3)]
    high=[round(max(v[a] for v in coords),6) for a in range(3)]
    triangles,nonmanifold=0,0
    for ob in objects:
        ob.data.calc_loop_triangles()
        triangles+=len(ob.data.loop_triangles)
        bm=bmesh.new()
        bm.from_mesh(ob.data)
        nonmanifold+=sum(not edge.is_manifold for edge in bm.edges)
        bm.free()
    return {'localBounds':{'min':low,'max':high},'triangles':triangles,
            'vertices':sum(len(ob.data.vertices) for ob in objects),
            'meshPrimitives':len(objects),'nonManifoldEdges':nonmanifold}


def finish_asset(asset_id,name,col,objects,usage,contract=None):
    ASSETS.append({'id':asset_id,'name':name,'collection':col,'objects':objects,
                   'usage':usage,'contractEnvelope':contract,'stats':mesh_stats(objects)})


def placements(layout):
    lookup={'innerspine-wall':'wall-inner','lanespine-wall':'wall-lane',
            'lanewing-wall':'wall-wing','spawn-wall':'wall-spawn','parapet':'wall-parapet',
            'ramp':'ramp-cladding','platform':'terrace-cladding','bank-tree':'willow-distant',
            'riverbank':'riverbank-rounded','creek':'creek-waterbed'}
    result=[]
    for item in layout['moduleInstances']:
        asset_id=lookup.get(item['assetId'])
        if asset_id:
            result.append({'id':item['node']+'DetailV2','assetId':asset_id,
                           'hideNodes':[item['node']],'position':item['position'],
                           'yawDegrees':item['yawDegrees'],'scale':item['scale'],
                           'sourceAssetId':item['assetId'],'visualOnly':True})
    for zone in layout['concealment']:
        result.append({'id':zone['id']+'DetailV2','assetId':'grass-continuous',
                       'hideNodes':zone['nodes'],'position':zone['center'],
                       'yawDegrees':90 if zone['footprint'][0]>zone['footprint'][1] else 0,
                       'scale':[1,1,1],'concealmentId':zone['id'],
                       'footprint':zone['footprint'],'visualHeight':zone['visualHeight'],
                       'visualOnly':True})
    return result


def complete_singular_uv_tangents(path):
    """Supply a normal-orthogonal axis at singular triangle UV corners."""
    raw=bytearray(path.read_bytes())
    json_length=struct.unpack_from('<I',raw,12)[0]
    doc=json.loads(raw[20:20+json_length])
    binary=28+json_length
    repaired=0
    for mesh in doc['meshes']:
        for primitive in mesh['primitives']:
            attrs=primitive['attributes']
            if 'TANGENT' not in attrs:
                continue
            def float_array(name,n):
                a=doc['accessors'][attrs[name]]
                view=doc['bufferViews'][a['bufferView']]
                start=binary+view.get('byteOffset',0)+a.get('byteOffset',0)
                return np.ndarray((a['count'],n),dtype='<f4',buffer=raw,offset=start,
                                  strides=(view.get('byteStride',n*4),4))
            tangents=float_array('TANGENT',4)
            normals=float_array('NORMAL',3)
            for i in np.where(np.linalg.norm(tangents[:,:3],axis=1)<.5)[0]:
                n=normals[i]
                axis=np.array([0.,1.,0.]) if abs(n[1])<.8 else np.array([1.,0.,0.])
                t=np.cross(axis,n)
                tangents[i,:3]=t/np.linalg.norm(t)
                repaired+=1
    if repaired:
        path.write_bytes(raw)
    return repaired


def export_all(layout_path):
    for asset in ASSETS:
        bpy.ops.object.select_all(action='DESELECT')
        need_tangents=any(ob['materialRole'] in ('masonry','bark') for ob in asset['objects'])
        for ob in asset['objects']:
            if need_tangents:
                triangulate=ob.modifiers.new('Triangulate for MikkTSpace','TRIANGULATE')
                triangulate.keep_custom_normals=True
            ob.select_set(True)
        bpy.context.view_layer.objects.active=asset['objects'][0]
        path=OUT/(asset['id']+'.glb')
        bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',use_selection=True,
            export_yup=True,export_apply=True,export_extras=True,export_attributes=True,
            export_animations=False,export_materials='EXPORT',export_cameras=False,
            export_lights=False,export_vertex_color='NAME',export_vertex_color_name='Color',
            export_all_vertex_colors=False,export_tangents=need_tangents)
        asset['singularUvTangents']=complete_singular_uv_tangents(path)
        asset['file']=path.name
        asset['bytes']=path.stat().st_size
        asset['sha256']=hashlib.sha256(path.read_bytes()).hexdigest()
    data=layout_path.read_bytes()
    layout=json.loads(data.decode('utf-8'))
    entries=[{k:v for k,v in a.items() if k not in ('objects','collection')} for a in ASSETS]
    manifest={'schemaVersion':'2.0','name':'青溪茶埠环境细节模块','units':'meters',
              'upAxis':'Y','forwardAxis':'+Z','sourceLayout':'arena/dist/layout.json',
              'sourceLayoutSha256':hashlib.sha256(data).hexdigest(),
              'referenceImages':['arena/art/refinement/aaa-wall-kit.png',
                'arena/art/refinement/material-vegetation.png','arena/art/refinement/map-shot.png'],
              'assets':entries,'editableSource':'environment-library.blend',
              'generator':'arena/src/blender_environment_v2.py','placementFile':'placements.json',
              'surfaceRoles':{'masonry':'embedded mineral basecolor and normal',
                'bark':'embedded axial bark basecolor and normal','foliage':'vertex-color',
                'grass':'_grass wind / vertex-color','soil':'vertex-color','water':'stylized water'},
              'placementStrategy':{'wallsPlatformsRamps':'share loaded geometry and materials',
                 'willow':'willow-distant for all bank placements, willow-curved for nearby reuse',
                 'grass':'one plain Mesh per concealmentId for the existing per-object wind shader',
                 'worldFrame':'source arena root, metre units, +Y up, +Z south'},
              'grassAttribute':{'name':'_grass','type':'VEC2','components':['heightWeight','phase']}}
    placed={'schemaVersion':'2.0','units':'meters','upAxis':'Y',
            'sourceLayoutSha256':manifest['sourceLayoutSha256'],
            'transforms':'Apply position, yawDegrees about +Y, and scale once to the GLB root.',
            'physicsSource':'arena/dist/layout.json','instances':placements(layout)}
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from environment_runtime_kit import write_runtime_kit
    manifest['runtime']=write_runtime_kit(OUT,manifest,placed)
    (OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (OUT/'placements.json').write_text(json.dumps(placed,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return manifest,placed


def look_at(ob,target):
    ob.rotation_euler=(game(target)-ob.location).to_track_quat('-Z','Y').to_euler()


def render_asset(asset_id,label,camera_pos,target,ortho,clay=False):
    selected=next(a for a in ASSETS if a['id']==asset_id)
    for asset in ASSETS:
        for ob in asset['objects']:
            ob.hide_render=asset is not selected
    camera.location=game(camera_pos)
    camera.data.type='ORTHO'
    camera.data.ortho_scale=ortho
    look_at(camera,target)
    floor.location.z=selected['stats']['localBounds']['min'][1]-.02
    original=[]
    if clay:
        for ob in selected['objects']:
            original.append((ob,ob.data.materials[0]))
            ob.data.materials[0]=MATS['clay']
    scene.render.filepath=str(QA/(label+'.png'))
    bpy.ops.render.render(write_still=True)
    for ob,mat in original:
        ob.data.materials[0]=mat


bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for col in list(bpy.data.collections):
    if not col.objects:
        bpy.data.collections.remove(col)
TEMP=collection('Construction')
material('masonry','#c5ad88',.88)
material('bark','#75674b',.94)
material('foliage','#87a25a',.86)
material('grass','#88a451',.90)
material('soil','#7c7856',.98)
water_material=material('water','#4faaa5',.24,.12)
water_material.node_tree.nodes.get('Principled BSDF').inputs['Alpha'].default_value=.72
water_material.surface_render_method='DITHERED'
material('clay','#b7b9b7',.62,vertex=False)
wall('wall-inner','内脊圆角石墙',1.35,1.86,9.6)
wall('wall-lane','边路圆角石墙',1.35,2.1,7.4)
wall('wall-wing','侧翼圆角石墙',1.3,2.1,4.9,True)
wall('wall-spawn','出生区圆角石屏',1.25,1.9,3.0,True)
wall('wall-parapet','高台短石栏',1.15,1.1,3.4)
ramp()
terrace()
willow()
willow(distant=True)
grass_strip()
riverbank()
creek()
manifest,placed=export_all(ROOT/'arena/dist/layout.json')

scene=bpy.context.scene
scene.unit_settings.system='METRIC'
scene.unit_settings.scale_length=1
scene.render.engine='BLENDER_EEVEE_NEXT'
scene.eevee.taa_render_samples=16
scene.render.resolution_x=1152
scene.render.resolution_y=864
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.render.film_transparent=False
scene.render.image_settings.color_mode='RGB'
scene.view_settings.view_transform='AgX'
world=scene.world
world.use_nodes=True
world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.55,.65,.78,1)
world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.45
bpy.ops.mesh.primitive_plane_add(size=500,location=(0,0,-1.9))
floor=bpy.context.object
floor.name='QA studio floor'
floor.data.materials.append(material('studio','#656e69',.9,vertex=False))
bpy.ops.object.light_add(type='AREA',location=(5,-4,12))
key=bpy.context.object
key.name='QA large softbox'
key.data.energy=2200
key.data.shape='DISK'
key.data.size=9
look_at(key,(0,1,0))
bpy.ops.object.light_add(type='SUN',location=(-8,6,10))
sun=bpy.context.object
sun.name='QA afternoon sun'
sun.data.energy=2.3
sun.data.angle=math.radians(12)
look_at(sun,(0,0,0))
bpy.ops.object.camera_add()
camera=bpy.context.object
camera.name='QA camera'
camera.data.clip_end=400
scene.camera=camera
if not opts.skip_renders:
    render_asset('wall-inner','01-wall-threequarter',(6,4.2,7),(0,.85,0),12)
    render_asset('wall-inner','02-wall-clay',(-5,3.3,6),(0,.9,0),11.8,True)
    render_asset('wall-spawn','03-wall-corner',(2.3,1.9,2.6),(0,1.25,.35),3.3)
    render_asset('ramp-cladding','04-ramp-threequarter',(10,7.5,-11),(0,1,0),15.5)
    render_asset('terrace-cladding','05-terrace',(11,8,12),(0,1,0),18)
    render_asset('willow-curved','06-willow-front',(8,4.6,10),(0,2.12,0),8.6)
    render_asset('willow-curved','07-willow-back',(-9,4,-8),(0,2.12,0),8.6)
    render_asset('willow-curved','08-willow-clay',(-8,3.3,10),(0,2.12,0),8.6,True)
    render_asset('grass-continuous','09-grass-threequarter',(7,4.5,8),(0,.55,0),10.2)
    render_asset('grass-continuous','10-grass-low',(5,2.0,8),(0,.65,0),9.6)
    render_asset('riverbank-rounded','11-riverbank',(24,19,24),(0,-.6,0),70)
    render_asset('creek-waterbed','12-waterbed',(100,85,100),(0,-1.4,0),152)
    render_asset('willow-distant','13-willow-distant',(8,4.6,10),(0,2.12,0),8.6)
for asset in ASSETS:
    asset['collection'].hide_viewport=asset['id']!='willow-curved'
    asset['collection'].hide_render=asset['id']!='willow-curved'
    for ob in asset['objects']:
        ob.hide_render=False
floor.hide_render=True
floor.hide_viewport=True
camera.location=game((8,4.6,10))
camera.data.ortho_scale=6.7
look_at(camera,(0,1.8,0))
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'environment-library.blend'),check_existing=False,compress=True)
report={'blenderVersion':bpy.app.version_string,'seed':20261201,
        'assetCount':len(ASSETS),'placementCount':len(placed['instances']),
        'totalLibraryTriangles':sum(a['stats']['triangles'] for a in ASSETS),
        'assets':manifest['assets'],'resources':{'servicePorts':[],'persistentProcesses':[],
        'retained':[str(OUT),str(QA)]}}
(QA/'geometry.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RESULT '+json.dumps({'manifest':str(OUT/'manifest.json'),
                          'placements':len(placed['instances']),'assets':len(ASSETS),
                          'qa':str(QA)},ensure_ascii=True))
