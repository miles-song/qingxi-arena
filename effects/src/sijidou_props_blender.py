"""Build the Sijidou skill-sheet bean, seedling and bamboo trellis in Blender."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from math import cos, exp, pi, sin
from pathlib import Path
import random
import sys

import bmesh
import bpy
from mathutils import Vector


parser = ArgumentParser(description=__doc__)
parser.add_argument("--out", type=Path, required=True, help="Export directory for the five GLBs, Blender master and dimensions.")
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.context.preferences.use_preferences_save = False
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.read_factory_settings(use_empty=True)


def linear(srgb):
    return tuple((x/255/12.92 if x <= 10 else ((x/255+.055)/1.055)**2.4) for x in srgb)


class Sculpture:
    """One vertex-colored mesh per exported entity with editable part groups."""
    def __init__(self, name, roughness, metallic=0):
        self.name, self.roughness = name, roughness
        self.metallic = metallic
        self.points, self.faces, self.colors, self.groups = [], [], [], []

    def ring_surface(self, label, rings, colors, loop=False):
        first = len(self.points)
        sectors = len(rings[0])
        indices = []
        for i, ring in enumerate(rings):
            row = []
            for j, position in enumerate(ring):
                p = Vector(position)
                row.append(len(self.points))
                self.points.append((p.x, -p.z, p.y))
                color = colors(i, j) if callable(colors) else colors
                self.colors.append((*linear(color), 1))
            indices.append(row)
        for a, b in zip(indices, indices[1:]):
            self.faces.extend((a[j],a[(j+1)%sectors],b[(j+1)%sectors],b[j]) for j in range(sectors))
        if loop:
            a,b = indices[-1],indices[0]
            self.faces.extend((a[j],a[(j+1)%sectors],b[(j+1)%sectors],b[j]) for j in range(sectors))
        else:
            self.faces.extend((tuple(reversed(indices[0])), tuple(indices[-1])))
        self.groups.append((label, first, len(self.points)))

    def tube(self, label, line, sizes, color, sectors=8):
        line = [Vector(p) for p in line]
        axis = Vector((1, 0, 0))
        rings = []
        for i, p in enumerate(line):
            along = (line[min(i+1,len(line)-1)]-line[max(0,i-1)]).normalized()
            if abs(axis.dot(along)) > .95:
                axis = Vector((0, 0, 1))
            axis = (axis-along*axis.dot(along)).normalized()
            cross = along.cross(axis).normalized()
            rings.append([p+sizes[i]*(axis*cos(2*pi*j/sectors)+cross*sin(2*pi*j/sectors))
                          for j in range(sectors)])
        self.ring_surface(label, rings, color)

    def leaf(self, label, base, tip, half_width, rgb):
        base, tip = Vector(base), Vector(tip)
        d = tip-base
        # The lamina has a shallow central fold and a gently recurved point.
        width = Vector((0,1,0)).cross(d).normalized()
        if width.length < .02:
            width = Vector((1,0,0))
        normal = d.cross(width).normalized()
        if normal.y < 0:
            normal.negate()
        rings = []
        for t in (0,.12,.30,.51,.70,.87,.985,1):
            w = half_width*max(.012,sin(pi*t)**.80)*(1.13-.22*t)
            center = base+d*t+Vector((0, half_width*.37*sin(pi*t), 0))
            rings.append([center+normal*w*.21, center+width*w*.54+normal*w*.09,
                          center+width*w, center+width*w*.53-normal*w*.11,
                          center-normal*(w*.09+.0003), center-width*w*.53-normal*w*.11,
                          center-width*w, center-width*w*.54+normal*w*.09])
        def color(i,j):
            brightness = (1.19 if j==0 else .91 if 2<j<6 else 1.0)*(1+.04*cos(i*.73))
            return [min(255,v*brightness) for v in rgb]
        self.ring_surface(label, rings, color)

    def finish(self):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.points, [], self.faces)
        data.update()
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(data)
        bm.free()
        attr = data.color_attributes.new(name="Surface color", type="FLOAT_COLOR", domain="POINT")
        for element, color in zip(attr.data, self.colors):
            element.color = color
        data.color_attributes.active_color = attr
        for face in data.polygons:
            face.use_smooth = True
        mat = bpy.data.materials.new(f"{self.name} painted surface")
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        shader = nodes.get("Principled BSDF")
        shader.inputs["Roughness"].default_value = self.roughness
        shader.inputs["Metallic"].default_value = self.metallic
        colors = nodes.new("ShaderNodeVertexColor")
        colors.layer_name = "Surface color"
        mat.node_tree.links.new(colors.outputs["Color"], shader.inputs["Base Color"])
        data.materials.append(mat)
        obj = bpy.data.objects.new(self.name, data)
        bpy.context.scene.collection.objects.link(obj)
        for name, a, b in self.groups:
            obj.vertex_groups.new(name=name).add(list(range(a,b)), 1, "REPLACE")
        return obj


def kidney(name, length, vertical, depth, offset):
    entity = Sculpture(name,.43)
    rings, sectors, levels = [], 20, 28
    for i in range(levels+1):
        phi = pi*(.002+.996*i/levels)
        s = -cos(phi)
        radial = sin(phi)
        waist = 1-.23*exp(-((s+.10)/.26)**2)
        center_y = offset+.011*s+.003*s*s
        tilt = .012*sin(.78*pi*s)
        ring = []
        for j in range(sectors):
            a = j*2*pi/sectors
            y = center_y+vertical*radial*waist*cos(a)
            z = tilt+depth*radial*(.96+.04*s)*sin(a)
            # The inner crease is visible on the upper face of the two lobes.
            y -= .008*exp(-((s+.09)/.28)**2)*max(0,cos(a))**3
            ring.append((length*.5*s,y,z))
        rings.append(ring)
    def colors(i,j):
        s = -cos(pi*i/levels)
        a = 2*pi*j/sectors
        light = .89+.12*cos(a)+.035*s-.085*exp(-((s+.09)/.24)**2)*max(0,cos(a))**2
        return [c*light for c in (157,174,77)]
    entity.ring_surface("Two-lobed bean with ventral crease", rings, colors)
    return entity


def soil(sculpt, radius, depth, height):
    rings, sectors = [], 22
    for fraction, y in ((.11,0),(.90,0),(1,.004),(.78,height*.63),(.38,height*.94),(.035,height)):
        row = []
        for j in range(sectors):
            angle = 2*pi*j/sectors
            noise = 1+.045*sin(3*angle+.6)+.027*cos(7*angle-.4)
            row.append((radius*fraction*noise*cos(angle),y,depth*fraction*noise*sin(angle)))
        rings.append(row)
    def color(i,j):
        return [c*(.90+.09*sin(j*1.9+i*.7)+.035*i) for c in (128,94,59)]
    sculpt.ring_surface("Raised loam bed",rings,color)


def seedling():
    sculpt = Sculpture("Planting shoot",.82)
    soil(sculpt,.104,.092,.020)
    stem = [(0,.016,0),(-.010,.062,.004),(-.005,.099,.009),(.003,.138,.007)]
    sculpt.tube("Young shoot",stem,[.005,.004,.003,.0015],(117,139,60))
    sculpt.leaf("Left cotyledon",stem[2],(-.062,.122,.018),.021,(133,156,72))
    sculpt.leaf("Right cotyledon",stem[2],(.049,.138,-.023),.021,(144,165,76))
    return sculpt


def bell():
    sculpt = Sculpture("Scout brass handbell",.34,.54)
    meridian = [(-.066,.0830),(-.063,.0840),(-.058,.0837),(-.055,.0785),
                (-.047,.0731),(-.033,.0650),(-.014,.0561),(.007,.0472),(.027,.0395),
                (.043,.0359),(.051,.0305),(.056,.0203),(.057,.006),
                (.052,.006),(.050,.018),(.046,.0268),(.035,.0324),(.017,.0377),
                (-.006,.0485),(-.028,.0575),(-.049,.0691),(-.062,.0770),(-.066,.078)]
    rings=[[(radius*cos(2*pi*j/32),y,radius*sin(2*pi*j/32)) for j in range(32)] for y,radius in meridian]
    def color(i,j):
        rgb=(207,157,75) if i<13 else (140,96,43)
        gain=(1.12 if i<3 or i in (9,10) else 1.0)*(1+.023*cos(j*pi/5))
        return [c*gain for c in rgb]
    sculpt.ring_surface("Flared cast brass shell and lip",rings,color,loop=True)
    sculpt.tube("Handle",[(0,y,0) for y in (.052,.061,.073,.094,.113,.123,.136,.140)],
                [.017,.0175,.0095,.0100,.010,.011,.008,.003],(183,124,50),20)
    sculpt.tube("Bell clapper",[(0,y,0) for y in (.046,.001,-.045,-.055,-.071,-.085,-.095,-.0989867)],
                [.0045,.004,.005,.012,.018,.017,.008,.002],(155,107,57),16)
    sculpt.tube("Cord hitch",[(.004,.107,.003),(.013,.111,.002),(.024,.105,.001),
                              (.033,.10,.002)], [.0023,.003,.0025,.0014],(116,131,54),8)
    return sculpt


def garden():
    sculpt = Sculpture("Climbing bean trellis",.80)
    soil(sculpt,.364,.282,.047)
    rng = random.Random(41)
    for side_x in (-1,1):
        for side_z in (-1,1):
            base = Vector((side_x*.258,.021,side_z*.185))
            tip = Vector((side_x*.070,1.426+side_z*.009,-side_z*.075))
            heights = [0,.15,.31,.47,.63,.79,.93,1]
            bamboo = [base.lerp(tip,h) for h in heights]
            sculpt.tube("Split bamboo pole",bamboo,[.0127-.002*h for h in heights],
                        (184+side_z*7,134+side_z*5,72),12)
            for h in (.17,.44,.68,.88):
                section = [base.lerp(tip,t) for t in (h-.0028,h,h+.0025)]
                sculpt.tube("Bamboo node",section,[.0127,.0135,.0128],(155,111,58),12)
            vine = []
            for index in range(34):
                t = index/33
                p = base.lerp(tip,.02+.89*t)
                angle = (2.1*t+.20*side_z)*2*pi*side_x
                vine.append(p+Vector((.017*cos(angle),0,.017*sin(angle))))
            sculpt.tube("Climbing stem",vine,[.0041*(1-.66*j/33) for j in range(34)],(112,135,58))
            for j in range(3,32,3):
                p = vine[j]
                facing = Vector((side_x*(1 if j%2 else -.52),0,side_z*(.57 if j%2 else 1))).normalized()
                size = .101*(1-.26*j/33)*rng.uniform(.84,1.09)
                root = p+facing*.034+Vector((0,.018,0))
                sculpt.tube("Trifoliate petiole",[p,root],[.0023,.0013],(126,149,60),6)
                tangent = Vector((facing.z,0,-facing.x))
                color = (111+rng.randrange(17),143+rng.randrange(19),52+rng.randrange(13))
                for wing in (-1,0,1):
                    direction = ((facing+tangent*(.88*wing)).normalized() if wing else facing)
                    length = size*(.70 if wing else 1)
                    end = root+direction*length+Vector((0,-length*(.35 if wing else .47),0))
                    sculpt.leaf("Bean leaflet",root,end,length*.275,color)
                if j in (9,21) and side_z>0:
                    tips = [p,p+facing*.024+Vector((0,-.018,0)),
                            p+facing*.037+Vector((0,-.082,0)),p+facing*.036+Vector((0,-.131,0))]
                    sculpt.tube("Hanging green pod",tips,[.0015,.006,.0065,.001],(127,150,64),8)
    sculpt.tube("Upper crossbar",[(-.174,1.270,0),(.174,1.270,0)],[.012,.012],(161,126,62),12)
    for side in (-1,1):
        for turn in range(3):
            knots = []
            for j in range(13):
                angle = j*2*pi/12
                knots.append((side*(.092+.003*turn)+.019*cos(angle),
                              1.268+.018*sin(angle),.003*turn))
            sculpt.tube("Jute lashing",knots,[.0023]*len(knots),(111,100,48),6)
    return sculpt


entities = {"seed":kidney("Flick seed",.154,.045,.043,0),
            "remedy":kidney("Healing kidney bean",.171,.049,.045,-.001),
            "bell":bell(), "sprout":seedling(), "garden":garden()}
objects = {key:value.finish() for key,value in entities.items()}
bpy.ops.wm.save_as_mainfile(filepath=str(out/"skill-props.blend"))
report = {}
for name,obj in objects.items():
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    glb = out/f"{name}.glb"
    bpy.ops.export_scene.gltf(filepath=str(glb),export_format="GLB",use_selection=True,
        export_animations=False,export_extras=True,export_cameras=False,export_lights=False)
    report[name] = {"sha256":sha256(glb.read_bytes()).hexdigest(), "vertices":len(obj.data.vertices),
                    "artistGroups":len(obj.vertex_groups),"dimensionsBlenderM":list(obj.dimensions)}
(out/"build.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
print("DELIVERED",json.dumps(report),flush=True)
