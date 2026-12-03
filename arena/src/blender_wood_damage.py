"""Blender authoring, glTF threshold clips and renders for Qingxi wooden cover.

Run with ``blender -b --factory-startup --python-exit-code 1 -P this_file -- --out PATH``.
The path is an isolated candidate directory containing modules, meshes.json and renders.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import random
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--out',type=Path,default=ROOT/'build/environment/wood')
p.add_argument('--skip-renders',action='store_true')
args = p.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
out = args.out.resolve()
modules, renders = out/'modules', out/'renders'
modules.mkdir(parents=True,exist_ok=True)
renders.mkdir(parents=True,exist_ok=True)
STATES = ('intact','chipped','cracked','damaged','critical','destroyed')
NAMES = ('完好','掉角','裂开','破损','将塌','残骸')
WOOD = ['#a97748','#b88652','#97683e','#ac7847','#ac7b50']
TIMBER = ['#795031','#855a36','#90603a']
EXPOSED, CHAR, IRON, BRASS = '#d4a16b','#4b382a','#54544c','#ae9868'
BLUE, CREAM = '#435e82','#d4bd8d'
PARTS = {
    'WoodPlanks':'panel', 'WoodBraces':'brace','WoodSplinters':'splinter',
    'WoodHardware':'hardware','PowerEmblem':'emblem','StallCloth':'cloth',
}
materials={}
sets=[]


def xyz(v):
    return Vector((v[0],-v[2],v[1]))


def game(v):
    return [float(v.x),float(v.z),float(-v.y)]


def rgb(hex_color):
    channels=[int(hex_color[i:i+2],16)/255 for i in (1,3,5)]
    return tuple(c/12.92 if c<.04045 else ((c+.055)/1.055)**2.4 for c in channels)


def make_materials():
    n=256
    y,x=np.indices((n,n),dtype=np.float32)/n
    warp=.20*np.sin(math.tau*(x*2+y))+ .11*np.sin(math.tau*(x+y*3))
    growth=(.5+.5*np.sin(math.tau*(y*12+warp)))**7
    pores=(.5+.5*np.sin(math.tau*(y*45+warp*.9+x*3)))**11
    knot=.045*np.sin(math.tau*(x*2+y*7))+.035*np.sin(math.tau*(x+y*3))
    grain=np.clip(.96-.17*growth-.065*pores+knot,.65,1.)
    im=bpy.data.images.new('Long cedar grain',width=n,height=n,alpha=True)
    pix=np.ones((n,n,4),np.float32)
    pix[:,:,:3]=grain[:,:,None]*np.array([1.,.98,.95])
    im.pixels.foreach_set(pix.ravel())
    im.update()
    im.pack()
    for name in ('Cedar','Iron','Canvas','Pigment'):
        mat=bpy.data.materials.new(name)
        mat.use_nodes=True
        node=mat.node_tree.nodes.get('Principled BSDF')
        node.inputs['Roughness'].default_value=.56 if name=='Iron' else .84
        node.inputs['Metallic'].default_value=.51 if name=='Iron' else 0.
        tint=mat.node_tree.nodes.new('ShaderNodeVertexColor')
        tint.layer_name='Color'
        if name=='Cedar':
            tex=mat.node_tree.nodes.new('ShaderNodeTexImage')
            tex.image=im
            mix=mat.node_tree.nodes.new('ShaderNodeMixRGB')
            mix.blend_type='MULTIPLY'
            mix.inputs[0].default_value=1.
            mat.node_tree.links.new(tint.outputs['Color'],mix.inputs[1])
            mat.node_tree.links.new(tex.outputs['Color'],mix.inputs[2])
            mat.node_tree.links.new(mix.outputs['Color'],node.inputs['Base Color'])
        else:
            mat.node_tree.links.new(tint.outputs['Color'],node.inputs['Base Color'])
        materials[name]=mat


class Part:
    def __init__(self,name,role):
        self.name,self.role=name,role
        self.vertices,self.faces,self.colors,self.uvs=[],[],[],[]

    def solid(self,points,faces,colors,uv=None):
        base=len(self.vertices)
        self.vertices.extend([tuple(xyz(v)) for v in points])
        self.faces.extend([tuple(base+i for i in f) for f in faces])
        self.colors.extend([colors]*len(faces) if isinstance(colors,str) else colors)
        self.uvs.extend(uv or [None]*len(faces))

    def board(self,a,b,w,d,normal,tint,broken=0,bend=0):
        """Bevelled timber cross-section with irregular, physically missing end grain."""
        a,b=Vector(a),Vector(b)
        axis=(b-a).normalized()
        length=(b-a).length
        n=Vector(normal)
        n=(n-axis*n.dot(axis)).normalized()
        if n.length<.8:
            n=axis.cross(Vector((.4,.7,.3))).normalized()
        across=axis.cross(n).normalized()
        width=min(w*.12,d*.21)
        cross=[(-w/2+width,-d/2),(w/2-width,-d/2),(w/2,-d/2+width),
               (w/2,d/2-width),(w/2-width,d/2),(w*.20,d/2),(w*.01,d/2),
               (-w*.17,d/2),(-w/2+width,d/2),(-w/2,d/2-width),(-w/2,-d/2+width)]
        verts=[]
        for t in (0,.50,1):
            p=a.lerp(b,t)+n*(bend*math.sin(t*math.pi))
            for j,(cw,cd) in enumerate(cross):
                cut=0.
                if broken and t==1:
                    cut=min(.38*length,broken*w)*(.39+.37*math.sin(j*2.48+.60)+.23*math.cos(j*1.37))
                verts.append(p+across*cw+n*cd-axis*max(0,cut))
        m=len(cross)
        faces=[tuple(range(m-1,-1,-1))]
        colors=[EXPOSED if broken else tint]
        uv=[None]
        for ring in range(2):
            for j in range(m):
                k=(j+1)%m
                faces.append((ring*m+j,ring*m+k,(ring+1)*m+k,(ring+1)*m+j))
                colors.append(tint)
                a0=(cross[j][0]+cross[j][1])/.38
                a1=(cross[k][0]+cross[k][1])/.38
                uv.append([(ring*length/2.5,a0),(ring*length/2.5,a1),
                           ((ring+1)*length/2.5,a1),((ring+1)*length/2.5,a0)])
        faces.append(tuple(2*m+j for j in range(m)))
        colors.append(EXPOSED if broken else tint)
        uv.append(None)
        self.solid(verts,faces,colors,uv)

    def prism(self,points,extrude,tint):
        pts=[Vector(v) for v in points]
        shift=Vector(extrude)
        count=len(pts)
        verts=pts+[v+shift for v in pts]
        faces=[tuple(range(count-1,-1,-1)),tuple(range(count,2*count))]
        faces += [(i,(i+1)%count,(i+1)%count+count,i+count) for i in range(count)]
        self.solid(verts,faces,tint)

    def object(self,col):
        if not self.faces:
            return None
        mesh=bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.vertices,[],self.faces)
        mesh.update()
        bm=bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        vertex_color=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='CORNER')
        mesh.color_attributes.active_color=vertex_color
        uv=mesh.uv_layers.new(name='UVMap')
        for poly in mesh.polygons:
            tint=(*rgb(self.colors[poly.index]),1.)
            chart=self.uvs[poly.index]
            lookup=dict(zip(self.faces[poly.index],chart)) if chart else {}
            for loop in poly.loop_indices:
                idx=mesh.loops[loop].vertex_index
                vertex_color.data[loop].color=tint
                co=mesh.vertices[idx].co
                uv.data[loop].uv=lookup.get(idx,(co.x/.78,(co.z+co.y)/.49))
        low=Vector([min(v[i] for v in self.vertices) for i in range(3)])
        high=Vector([max(v[i] for v in self.vertices) for i in range(3)])
        center=(low+high)*.5
        for v in mesh.vertices:
            v.co-=center
        ob=bpy.data.objects.new(self.name,mesh)
        col.objects.link(ob)
        ob.location=center
        ob.data.materials.append(materials[self.role])
        base_name=self.name.split('_')[0]
        ob['woodPart']=PARTS.get(base_name,'rubble')
        ob['woodPartName']=base_name
        ob['hitPivot']=game(center)
        return ob


class Kit:
    def __init__(self,family,grade):
        self.family,self.grade=family,grade
        self.parts={}
        self.rng=random.Random(573+grade*31+len(family)*97)
        self.col=bpy.data.collections.new(f'{family}-{STATES[grade]}')
        bpy.context.scene.collection.children.link(self.col)

    def part(self,name,role='Cedar'):
        if name not in self.parts:
            self.parts[name]=Part(name,role)
        return self.parts[name]

    def plank(self,a,b,w,d,normal,tint,damage=False,grade=None):
        grade=self.grade if grade is None else grade
        part=self.part('WoodPlanks')
        a,b=Vector(a),Vector(b)
        axis=(b-a).normalized()
        if damage and grade>=2:
            split=.54+.055*math.sin(a.x*4+a.y*8+b.z*3)
            gap=(.035,.09,.18)[min(grade-2,2)]
            part.board(a,a.lerp(b,split-gap*.5),w,d,normal,tint,1.22,.009*grade)
            if grade<4:
                drop=Vector((-.012*grade,-.016*grade,0))
                part.board(b+drop,a.lerp(b,split+gap*.5)+drop,w,d,normal,tint,1.15)
        else:
            part.board(a,b,w,d,normal,tint,.70 if damage else 0)

    def brace(self,a,b,w,d,normal,tint,break_at=False,grade=None):
        grade=self.grade if grade is None else grade
        p=self.part('WoodBraces')
        a,b=Vector(a),Vector(b)
        if break_at and grade>=2:
            split=.55 if grade==2 else .39
            p.board(a,a.lerp(b,split),w,d,normal,tint,1.28)
            if grade<4:
                shift=Vector((0,-.029*grade,0))
                p.board(b+shift,a.lerp(b,split+.03*grade)+shift,w,d,normal,tint,1.16)
        else:
            p.board(a,b,w,d,normal,tint,.60 if break_at else 0)

    def splinter(self,start,end,w,normal,tint=EXPOSED):
        p=self.part('WoodSplinters')
        p.board(start,end,w,w*.21,normal,tint,1.20)

    def nail(self,point,normal,radius):
        p=self.part('WoodHardware','Iron')
        center=Vector(point)
        n=Vector(normal).normalized()
        u=n.cross(Vector((0,1,0)))
        if u.length<.1:
            u=n.cross(Vector((1,0,0)))
        u.normalize()
        v=n.cross(u)
        points=[center+radius*(u*math.cos(i*math.tau/7)+v*math.sin(i*math.tau/7)) for i in range(7)]
        p.prism(points,n*min(radius*.42,.009),BRASS)

    def scars(self,x,y,z,w,h,front=True):
        """Dark open split and pale edge fibers, inside the existing board silhouette."""
        n=(0,0,-1 if front else 1)
        sign=n[2]
        p=self.part('WoodSplinters')
        pts=[(x-w*.48,y+h*.17,z),(x-w*.18,y+h*.06,z),(x+w*.02,y-h*.10,z),
             (x+w*.48,y-h*.25,z),(x+w*.07,y-h*.02,z),(x-w*.14,y+h*.15,z)]
        p.prism(pts,(0,0,sign*.0025),CHAR)
        self.splinter((x-w*.27,y+h*.12,z+sign*.003),
                      (x+w*.12,y-h*.02,z+sign*.003),.012,n)


def crate(kit,cx,w,h,d,grade,power=False):
    """Four faces of real cedar boards, corner bands, braces and a split lid."""
    base=.04
    panels=4
    body_h=h*.78
    for sx in (-1,1):
        kit.part('WoodBraces').board((cx+sx*w*.32,.030,-d*.38),
                                     (cx+sx*w*.32,.030,d*.38),w*.098,.060,(0,1,0),TIMBER[0])
    for side in (-1,1):
        z=side*d*.443
        normal=(0,0,side)
        for row in range(panels):
            selected=(row in (1,2)) if side<0 else (row in (0,2))
            if (grade>=3 and row==2 and side<0) or (grade>=4 and row in (1,3)):
                continue
            y=base+.09*h+row*.165*h
            tint=WOOD[(row+(side==1))%5]
            if grade>=3 and selected:
                tint='#7b5336' if side<0 else '#876044'
            kit.plank((cx-.437*w,y,z),(cx+.437*w,y,z),h*.153,min(.040,w*.037),
                      normal,tint,selected and grade>=1,grade)
        for row in range(panels):
            y=base+.09*h+row*.165*h
            if grade>=3 and side>0 and row in (1,3):
                continue
            x=cx+side*.453*w
            kit.plank((x,y,-d*.417),(x,y,d*.417),h*.153,.038,(side,0,0),
                      WOOD[(row+1)%len(WOOD)],grade>=2 and side>0 and row==2,grade)
        for y in (.088*h,.795*h):
            kit.brace((cx-.47*w,y,side*.462*d),(cx+.47*w,y,side*.462*d),
                      .083*h,.046,normal,TIMBER[1],grade>=2 and y>body_h and side<0,grade)
            kit.brace((cx+side*w*.463,y,d*.44),(cx+side*w*.463,y,-d*.44),
                      .083*h,.042,(side,0,0),TIMBER[1],grade>=3 and y>body_h,grade)
        for sx in (-1,1):
            x=cx+sx*w*.431
            top=.77*h if grade<4 or sx<0 else .42*h
            kit.brace((x,.070*h,side*d*.468),(x,top,side*d*.468),
                      .084*w,.046,normal,WOOD[2],grade>=2 and sx>0 and side<0,grade)
            for y in (.095*h,top-.025*h):
                plate=kit.part('WoodHardware','Iron')
                plate.board((x-.052*w,y,z+side*.039*d),(x+.052*w,y,z+side*.039*d),
                            .091*h,.021,normal,IRON)
                kit.nail((x,y,z+side*.053*d),normal,.012*w)
        kit.brace((cx-.35*w,.18*h,side*d*.471),(cx+.35*w,.705*h,side*d*.471),
                  .099*w,.037,normal,WOOD[1],grade>=1,grade)
        if grade>=1:
            kit.scars(cx-.12*w,.31*h,side*.482*d,.55*w,.12*h,side<0)
    # The gaps reveal the inside; bottom support and the remaining side boards close the view.
    for i in range(4):
        x=cx+(i-1.5)*w*.213
        kit.part('WoodPlanks').board((x,.058*h,-d*.414),(x,.058*h,d*.414),w*.204,.052,
                                    (0,1,0),TIMBER[0])
    for i in range(5):
        if grade>=3 and i in ((1,2) if grade==3 else (1,2,3)):
            continue
        x=cx+(i-2)*w*.182
        lift=.014*h if grade==2 and i==2 else 0.
        drop=.20*h if grade>=4 and i>2 else 0.
        inset=d*.21*(1.0 if i==3 else .50) if grade>=1 and i in (3,4) else 0.
        kit.plank((x,.832*h+lift-drop,-d*.43+inset),(x,.832*h-lift*.4,d*.43),w*.172,.042,
                  (0,1,0),WOOD[(i+1)%5],grade>0 and i in (2,3),grade)
    if grade:
        kit.scars(cx+.32*w,.745*h,-d*.488,.24*w,.16*h)
        kit.part('WoodSplinters').board((cx+.33*w,.749*h,-d*.488),
             (cx+.437*w,.780*h,-d*.488),.037*h,.008,(0,0,-1),EXPOSED,.68)
        for j in range(2+grade):
            x=cx+.13*w+j*.026
            y=.26*h+j*.018
            kit.splinter((x,y,-d*.485),(x+.09,y+.08+j*.012,-d*.488),.013+j*.001,(0,0,-1))
    if power:
        badge=kit.part('PowerEmblem','Pigment')
        for side in (-1,1):
            z=side*d*.478
            y=h*.44
            if grade==4:
                y=h*.23
                z=side*d*.405
                kit.part('WoodBraces').board((cx-.27*w,y-.06*h,z),
                    (cx+.30*w,y+.015*h,z),.18*h,.085,(0,0,side),TIMBER[1],.75)
            pts=[(cx-.22*w,y-.22*h,z),(cx+.22*w,y-.22*h,z),(cx+.22*w,y+.22*h,z),
                 (cx-.22*w,y+.22*h,z)]
            badge.prism(pts,(0,0,side*.018),'#557454' if grade<3 else '#455a40')
            coords=[(.04,.16),(-.12,.00),(-.024,.00),(-.078,-.13),(.13,.063),(.035,.062),(.088,.16)]
            badge.prism([(cx+u*w,y+v*h,z+side*.02) for u,v in coords],(0,0,side*.005),'#e7bd58')


def debris(kit,cx,w,d,cloth=False):
    rng=kit.rng
    count=12 if w<1.5 else 22
    for j in range(4 if w<1.5 else 6):
        z=(j-1.7)*min(d*.115,.17)
        left=cx-w*rng.uniform(.25,.44)
        right=cx+w*rng.uniform(.15,.43)
        kit.part('WoodPlanks').board((left,.023,z-.07),(right,.028,z+.07),
                                     .098,.042,(0,1,0),rng.choice(WOOD+[CHAR]),1.3)
    for i in range(count):
        x=cx+rng.uniform(-w*.27,w*.27)
        z=rng.uniform(-d*.28,d*.28)
        angle=rng.uniform(-1.15,1.15)
        length=rng.uniform(.23,min(.83,w*.55))
        y=.032+.022*(i%4)
        dx,dz=length*math.cos(angle)/2,length*math.sin(angle)/2
        part=kit.part('WoodPlanks' if i%3 else 'WoodBraces')
        part.board((x-dx,y,z-dz),(x+dx,y+.018,z+dz),rng.uniform(.065,.14),.030,
                   (0,1,0),rng.choice(WOOD+[CHAR,TIMBER[0]]),1.28,rng.uniform(-.004,.008))
        if i%3==0:
            kit.splinter((x,y+.022,z),(x+dx*.5,y+.040,z+dz*.4),.016,(0,1,0))
    if cloth:
        cloth_patch(kit,-w*.25,w*.28,-d*.23,d*.25,5)
        kit.part('WoodBraces').board((-w*.448,.07,-d*.36),(w*.17,.11,-d*.35),
                                     .11,.045,(0,1,0),TIMBER[1],1.02)


def cloth_patch(kit,x0,x1,z0,z1,grade):
    cloth=kit.part('StallCloth','Canvas')
    n=12
    strip_z=[z0,z0+(z1-z0)*.28,z0+(z1-z0)*.34,z0+(z1-z0)*.44,z0+(z1-z0)*.70,z1]
    points=[]
    for layer in (0,1):
        for i in range(n+1):
            u=i/n
            for j,z in enumerate(strip_z):
                v=(z-z0)/(z1-z0)
                x=x0+(x1-x0)*u
                oz=z
                if grade==5:
                    y=.123+.045*math.sin(u*math.pi*5+.7*v)**2+.015*math.sin(v*math.pi)
                    x+=.03*math.sin(v*5)
                else:
                    skew=max(0.,(x+.45)/2.10)
                    y=2.32+(z+.90)*.15
                    y-=.03*math.sin(u*math.pi*7)**2
                    sag=[0,.028,.12,.40,.92][grade]
                    y-=sag*skew*(.65+.35*(1-v))*(.86+.14*math.cos(x*4))
                    y-=.030*grade*math.sin(v*math.pi)*math.sin(u*math.pi)
                    if grade and j==0:
                        notch=max(0,1-abs(x-.58)/.31)
                        oz+=notch*(.19+.055*grade)
                        y-=notch*(.09+.043*grade)
                points.append((x,y-layer*.012,oz))
    faces=[]
    colors=[]
    stride=len(strip_z)
    count=(n+1)*stride
    for i in range(n):
        for j in range(stride-1):
            a=i*stride+j
            f=(a,a+stride,a+stride+1,a+1)
            pigment=CREAM if j==2 else [BLUE,'#4b6687','#435b7a','#506889'][(i//2)%4]
            faces.extend([f,tuple(v+count for v in reversed(f))])
            colors.extend([pigment,pigment])
    outline=list(range(stride))+[i*stride+stride-1 for i in range(1,n+1)]
    outline += list(range(n*stride+stride-2,n*stride-1,-1))
    outline += [i*stride for i in range(n-1,0,-1)]
    for i,a in enumerate(outline):
        b=outline[(i+1)%len(outline)]
        faces.append((a,b,b+count,a+count))
        colors.append('#374962')
    cloth.solid(points,faces,colors)
    if grade<5:
        front=[Vector(points[i*stride]) for i in range(n+1)]
        for i in range(n):
            a,b=front[i],front[i+1]
            height=.115+.015*math.sin(i*1.8)
            if grade and (a.x<.68 and b.x>.42):
                height*=.40
            cloth.prism([a,b,b-Vector((0,height,0)),a-Vector((0,height*.90,0))],
                        (0,0,.013),'#405979')


def tea_stall(kit):
    g=kit.grade
    if g==5:
        debris(kit,0,3.05,1.60,True)
        kit.part('WoodPlanks').board((-.80,.060,.21),(-.44,.091,.26),.21,.045,
                                     (0,1,0),WOOD[1],1.10)
        return
    for side in (-1,1):
        n=(0,0,side)
        z=side*.731
        for bay in range(3):
            x=(bay-1)*.91
            for row in range(5):
                hit=bay==1 and row in (1,2,3)
                if g>=3 and bay==2 and row in (2,3):
                    continue
                if g>=4 and hit and row in (2,3):
                    continue
                y=.20+row*.188
                kit.plank((x-.425,y,z),(x+.425,y,z),.176,.038,n,WOOD[(row+bay)%5],
                          (hit or (g>=3 and bay==0 and row==2)) and g>0)
        for x in (-1.39,-.45,.45,1.39):
            top=1.17 if not (g>=4 and x>1) else .64
            kit.brace((x,.055,side*.772),(x,top,side*.772),.080,.054,n,
                      TIMBER[1],g>=2 and x>1)
        for y in (.095,1.10):
            kit.brace((-1.41,y,side*.761),(1.41,y,side*.761),.09,.060,n,TIMBER[1],
                      g>=2 and y>1)
        for row in range(5):
            x=side*1.445
            if g>=3 and side>0 and row in (2,3):
                continue
            kit.plank((x,.205+row*.188,-.70),(x,.205+row*.188,.70),
                      .174,.055,(side,0,0),WOOD[(row+1)%5],g>=2 and row==1)
    for i in range(8):
        x=(i-3.5)*.383
        if g>=3 and i in ((5,) if g==3 else (4,5,6)):
            continue
        kit.plank((x,1.281,-.772),(x,1.281,.772),.369,.101,(0,1,0),
                  WOOD[(i+2)%5],g>=1 and i in (4,5))
    # Till box survives as a recognizable fixed landmark while the canopy fails.
    for i in range(3):
        kit.part('WoodPlanks').board((-1.25,1.382+i*.085,-.56),(-.83,1.382+i*.085,-.56),
                                     .076,.34,(0,0,-1),WOOD[(i+1)%5])
    kit.part('WoodHardware','Iron').board((-1.08,1.51,-.741),(-1.00,1.51,-.741),
                                          .066,.014,(0,0,-1),BRASS)
    for sx in (-1,1):
        for sz in (-1,1):
            x,z=1.44*sx,.65*sz
            y=2.32+(z+.9)*.15
            right=sx>0
            fail=[0,.025,.10,.37,.85][g] if right else 0.
            end=(x-.22*fail,y-fail,z+.16*fail)
            kit.brace((x,.04,z),end,.107,.112,(0,0,sz),TIMBER[1],g>=1 and right and sz<0)
            kit.brace((x,y-.37-fail,z),(x-.26*sx,y-.12-fail,z),
                      .080,.071,(0,0,sz),TIMBER[2],g>=2 and right)
    for side in (-1,1):
        z=side*.67
        y=2.32+(z+.9)*.15-.115
        kit.brace((-1.48,y,z),(1.46,y-[0,.025,.10,.37,.85][g],z),
                  .105,.084,(0,0,side),TIMBER[0],g>=2 and side<0)
    if g<2:
        cloth_patch(kit,-1.63,1.63,-.89,.89,g)
    else:
        cut=.36 if g<4 else -.15
        gap=[0,0,.035,.115,.25][g]
        cloth_patch(kit,-1.63,cut-gap,-.89,.89,g)
        cloth_patch(kit,cut+gap,1.63,-.77+.061*g,.89,g)
    if g:
        kit.scars(.12,.57,-.786,.63,.17)
        for j in range(3+g):
            x=.18+j*.047
            kit.splinter((x,.46,-.788),(x+.13,.54+.011*j,-.792),.018,(0,0,-1))


def build(family,g):
    kit=Kit(family,g)
    if family=='tea-stall':
        tea_stall(kit)
    elif family=='market-freight':
        for i,cx in enumerate((-1.,0.,1.)):
            if g==5:
                debris(kit,cx,.97,1.18)
            else:
                local_grade = g if i==1 else max(0,g-(1 if i==2 else 2))
                if g==4 and i==0:
                    local_grade=3
                height=1.15 if g==4 and i==1 else 1.515
                crate(kit,cx,.99,height,1.24,local_grade)
    else:
        if g==5:
            debris(kit,0,1.22,1.32)
            e=kit.part('PowerEmblem','Pigment')
            e.board((-.156,.078,-.237),(.060,.085,-.21),.105,.02,(0,1,0),'#58734d',.65)
            e.board((-.100,.090,-.219),(-.023,.091,-.202),.030,.009,(0,1,0),'#d7b050')
        else:
            crate(kit,0,1.232,1.245,1.29,g,True)
    objects=[]
    for part in kit.parts.values():
        ob=part.object(kit.col)
        if ob:
            ob.name=f'{part.name}_{family}_{STATES[g]}'
            ob['damageGrade']=STATES[g]
            objects.append(ob)
    bpy.context.view_layer.update()
    sets.append((kit,objects))
    return kit,objects


def transition(ob,g):
    if not g:
        return
    home=ob.location.copy()
    key=ob['woodPart']
    multipliers={'panel':.24,'brace':.44,'splinter':1.,'cloth':.85,'hardware':.31,'emblem':.42}
    gain=multipliers[key]
    amplitude=(.036+.010*g)*gain
    start=Vector((amplitude*.28,amplitude*.52,amplitude*.78))
    if g==5:
        start.z += .25*gain
    for frame,offset,tilt in ((0,start,.13*gain),(4,-start*.27,-.031*gain),
                              (9,start*.09,.012*gain),(15,Vector((0,0,0)),0.)):
        ob.location=home+offset
        ob.rotation_euler=(tilt,tilt*.47,-tilt*.35)
        ob.keyframe_insert(data_path='location',frame=frame)
        ob.keyframe_insert(data_path='rotation_euler',frame=frame)
    action=ob.animation_data.action
    action.name=f'DamageTransition_{ob.name}'


def export(kit,objects):
    source=STATES[kit.grade]
    model_id=kit.family+'-'+source
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objects:
        ob.select_set(True)
        transition(ob,kit.grade)
    scene.frame_set(15)
    bpy.context.view_layer.objects.active=objects[0]
    file=modules/(model_id+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(file),export_format='GLB',use_selection=True,
        export_extras=True,export_yup=True,export_attributes=False,export_apply=False,
        export_vertex_color='NAME',export_vertex_color_name='Color',export_all_vertex_colors=False,
        export_animations=bool(kit.grade),export_animation_mode='ACTIVE_ACTIONS',
        export_force_sampling=False,export_cameras=False,export_lights=False)
    # Blender's group clip name depends on exporter settings. Standardize it at
    # the container boundary without touching the samplers or binary payload.
    import struct
    data=file.read_bytes()
    n=struct.unpack_from('<I',data,12)[0]
    doc=json.loads(data[20:20+n])
    clip=None
    if kit.grade:
        assert len(doc.get('animations',[]))==1,(model_id,len(doc.get('animations',[])))
        clip='damage.transition'
        doc['animations'][0]['name']=clip
        doc['animations'][0]['extras']={'direction':'local -Z','durationSeconds':.50,
                                        'targetGrade':source,'settlesAtFinalPose':True}
        scene.frame_set(15)
        bpy.context.view_layer.update()
        for node in doc['nodes']:
            if 'mesh' in node:
                # Snapshots and reconnects show the settled grade without replaying a hit.
                settled=next(ob for ob in objects if ob.name==node['name'])
                node['translation']=game(settled.location)
                node.pop('rotation',None)
        header=json.dumps(doc,ensure_ascii=False,separators=(',',':')).encode('utf-8')
        header+=b' '*((-len(header))%4)
        bin_chunk=data[20+n:]
        file.write_bytes(struct.pack('<4sII',b'glTF',2,20+len(header)+len(bin_chunk))+
                         struct.pack('<I4s',len(header),b'JSON')+header+bin_chunk)
    scene.frame_set(15)
    bpy.context.view_layer.update()
    bounds=[game(ob.matrix_world@v.co) for ob in objects for v in ob.data.vertices]
    low=[round(min(p[i] for p in bounds),6) for i in range(3)]
    high=[round(max(p[i] for p in bounds),6) for i in range(3)]
    triangles=sum(len(f.vertices)-2 for ob in objects for f in ob.data.polygons)
    return {'id':model_id,'name':{'power-crate':'能量茶箱','market-freight':'码头茶箱货堆',
            'tea-stall':'青布茶摊'}[kit.family]+' · '+NAMES[kit.grade],
            'category':'补给' if kit.family=='power-crate' else '掩体','file':file.name,
            'sceneNodes':[],'localBounds':{'min':low,'max':high},'grade':source,
            'triangles':triangles,'bytes':file.stat().st_size,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),
            'parts':{ob['woodPartName']:ob['woodPart'] for ob in objects},
            'transition':{'clip':clip,'durationSeconds':.50,'restFrame':15} if clip else None}


def look_at(ob,target):
    ob.rotation_euler=(xyz(target)-ob.location).to_track_quat('-Z','Y').to_euler()


bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
make_materials()
scene=bpy.context.scene
scene.render.fps=30
scene.frame_start,scene.frame_end=0,15
scene.render.engine='BLENDER_EEVEE_NEXT'
scene.eevee.taa_render_samples=16
scene.render.resolution_x=720
scene.render.resolution_y=540
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.view_settings.view_transform='AgX'
studio=bpy.data.materials.new('Studio')
studio.diffuse_color=(.115,.143,.139,1.)
bpy.ops.mesh.primitive_plane_add(size=160,location=(0,0,-.008))
floor=bpy.context.object
floor.data.materials.append(studio)
scene.world.use_nodes=True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value=(.63,.66,.71,1.)
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value=.49
bpy.ops.object.light_add(type='AREA',location=(-3,-4,7))
light=bpy.context.object
light.data.energy=750
light.data.shape='DISK'
light.data.size=5
look_at(light,(0,1,0))
bpy.ops.object.light_add(type='SUN',location=(4,-3,8))
sun=bpy.context.object
sun.data.energy=2.2
sun.data.angle=.22
look_at(sun,(0,0,0))
bpy.ops.object.camera_add()
camera=bpy.context.object
camera.data.type='ORTHO'
scene.camera=camera
contents=[]
families=('power-crate','market-freight','tea-stall')
for family in families:
    for g in range(6):
        kit,objects=build(family,g)
        contents.append(export(kit,objects))
        for ob in objects:
            ob.hide_render=True
for kit,objects in sets:
    for ob in objects:
        ob.hide_render=False
    family=kit.family
    target,scale={'power-crate':((0,.55,0),2.26),'market-freight':((0,.63,0),4.25),
                  'tea-stall':((0,1.29,0),4.9)}[family]
    camera.location=xyz((4,3.3,-5))
    look_at(camera,target)
    camera.data.ortho_scale=scale
    if not args.skip_renders:
        scene.frame_set(15)
        scene.render.filepath=str(renders/(f'{family}-{kit.grade}-{STATES[kit.grade]}.png'))
        bpy.ops.render.render(write_still=True)
    for ob in objects:
        ob.hide_render=True
for kit,objects in sets:
    kit.col.hide_viewport=kit.family!='tea-stall' or kit.grade!=3
    kit.col.hide_render=kit.col.hide_viewport
    for ob in objects:
        ob.hide_render=False
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'wood-cover-library.blend'),compress=True)
metadata={'schemaVersion':'1.0','units':'meters','upAxis':'Y','states':STATES,
          'frontAxis':'-Z','fps':30,'palette':{'cedar':WOOD,'braces':TIMBER,'freshEnd':EXPOSED,
            'scorched':CHAR,'bands':IRON,'rivets':BRASS,'cloth':BLUE,'stripe':CREAM},
          'partRoles':PARTS,'assets':contents}
(out/'meshes.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RESULT '+json.dumps({'models':len(contents),'output':str(out)}))
