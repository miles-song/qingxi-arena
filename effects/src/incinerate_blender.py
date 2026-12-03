"""Build the editable Genos fire sculpt and export the same evaluated shell for Three.js."""
import argparse
import base64
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--out", type=Path, default=ROOT / "build/incinerate")
parser.add_argument("--renders", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
exports = ROOT / "effects/models"
exports.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.use_preferences_save = False
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1
scene.render.fps = 60
scene.frame_start, scene.frame_end = 1, 79
scene.render.resolution_x, scene.render.resolution_y = 1280, 720
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new("Fire review world")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.20, .23, .26, 1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = .7
scene.view_settings.view_transform = "Standard"


def position(x, y, z):
    # Author in glTF metres, then map +Z firing to Blender -Y.
    return (x, -z, y)


def material(name):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    result.node_tree.nodes.clear()
    return result, result.node_tree.nodes, result.node_tree.links


fire, nodes, links = material("FX_Incinerate_Emission")
uv = nodes.new("ShaderNodeTexCoord")
noise = nodes.new("ShaderNodeTexNoise")
noise.inputs["Scale"].default_value = 6.5
noise.inputs["Detail"].default_value = 4
noise.inputs["Roughness"].default_value = .72
links.new(uv.outputs["UV"], noise.inputs["Vector"])
wave = nodes.new("ShaderNodeTexWave")
wave.wave_type = "BANDS"
wave.bands_direction = "DIAGONAL"
wave.inputs["Scale"].default_value = 3.8
wave.inputs["Distortion"].default_value = 7
wave.inputs["Detail"].default_value = 4
links.new(uv.outputs["UV"], wave.inputs["Vector"])
mix = nodes.new("ShaderNodeMath")
mix.operation = "MULTIPLY"
links.new(noise.outputs["Fac"], mix.inputs[0])
links.new(wave.outputs["Fac"], mix.inputs[1])
ramp = nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements.remove(ramp.color_ramp.elements[1])
for index, (at, color) in enumerate([
    (0, (.02, .004, .001, 1)),
    (.20, (.48, .045, .001, 1)),
    (.42, (1, .42, .015, 1)),
    (.65, (1, .96, .60, 1)),
]):
    element = ramp.color_ramp.elements[0] if index == 0 else ramp.color_ramp.elements.new(at)
    element.position = at
    element.color = color
links.new(mix.outputs[0], ramp.inputs[0])
emission = nodes.new("ShaderNodeEmission")
emission.inputs["Strength"].default_value = 1.8
links.new(ramp.outputs[0], emission.inputs[0])
output = nodes.new("ShaderNodeOutputMaterial")
links.new(emission.outputs[0], output.inputs["Surface"])

# Original keyframe sheet shows roughly metre-spaced curls. The unseen arc and
# 6 mm surface thickness are inferred. All surfaces stay inside radius 0.62 m.
vertices, faces, uvs, starts = [], [], [], []
for row in range(18):
    start = row * .82
    for lane in range(4):
        base = len(vertices)
        phase = lane * math.tau / 4 + row * .71
        for j in range(25):
            t = j / 24
            angle = phase + t * 2.35 + .17 * math.sin(t * math.tau)
            z = start + t * 1.15 - .13 * math.sin(t * math.pi)
            radius = .24 + .26 * math.sin(t * math.pi) ** .7
            width = .13 * math.sin(t * math.pi) ** .8 + .001
            for k in range(5):
                v = k / 4
                across = (v * 2 - 1) * width
                a = angle + across / max(radius, .1)
                r = radius + .04 * math.sin(v * math.pi) * math.sin(t * math.tau + lane)
                vertices.append(position(math.cos(a) * r, math.sin(a) * r,
                                         max(0, min(15, z + across * .52))))
                uvs.append((t, v))
                starts.append(start / 15)
        for j in range(24):
            for k in range(4):
                a = base + j * 5 + k
                faces.append((a, a+1, a+6, a+5))
mesh = bpy.data.meshes.new("FX_Incinerate_CurledSurfaces")
mesh.from_pydata(vertices, [], faces)
mesh.update()
uv_layer = mesh.uv_layers.new(name="UVMap")
for loop in mesh.loops:
    uv_layer.data[loop.index].uv = uvs[loop.vertex_index]
attribute = mesh.attributes.new(name="curlStart", type="FLOAT", domain="POINT")
for item, value in zip(attribute.data, starts):
    item.value = value
shell = bpy.data.objects.new("FX_Incinerate_Curls", mesh)
scene.collection.objects.link(shell)
shell.data.materials.append(fire)
for polygon in mesh.polygons:
    polygon.use_smooth = True
thickness = shell.modifiers.new("Physical flame sheet thickness", "SOLIDIFY")
thickness.thickness = .006
thickness.offset = 0
shell["reference"] = "game/prototypes/16-genos-incinerate-keyframes.png"
shell["worldRadiusLimitM"] = .62
shell["inferred"] = "hidden curvature, curl pitch and 6 mm sheet thickness"

# Bake the authored emission field to a portable image before replacing nodes
# on the export copy.
image = bpy.data.images.new("Incinerate_BakedFire", width=128, height=128, alpha=True)
target = nodes.new("ShaderNodeTexImage")
target.image = image
nodes.active = target
bpy.context.view_layer.objects.active = shell
shell.select_set(True)
scene.render.engine = "CYCLES"
scene.cycles.samples = 32
scene.render.bake.use_clear = True
bpy.ops.object.bake(type="EMIT")
texture_file = exports / "incinerate-fire.png"
image.filepath_raw = str(texture_file)
image.file_format = "PNG"
image.save()
image.pack()
pixels = list(image.pixels[:])
raw = bytes(max(0, min(255, round(value * 255))) for value in pixels)

# Keep the editable sculpt translucent using the same baked field as the game.
transparent = nodes.new("ShaderNodeBsdfTransparent")
surface_mix = nodes.new("ShaderNodeMixShader")
surface_mix.inputs[0].default_value = .22
links.new(transparent.outputs[0], surface_mix.inputs[1])
links.new(emission.outputs[0], surface_mix.inputs[2])
links.new(surface_mix.outputs[0], output.inputs["Surface"])

evaluated = shell.evaluated_get(bpy.context.evaluated_depsgraph_get())
evaluated_mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True,
                                               depsgraph=bpy.context.evaluated_depsgraph_get())
evaluated_mesh.name = "FX_Incinerate_DeliveryMesh"
for vertex in evaluated_mesh.vertices:
    vertex.co.y = max(-15, min(0, vertex.co.y))
evaluated_mesh.calc_loop_triangles()
points, texcoords, origins, indices, unique = [], [], [], [], {}
for triangle in evaluated_mesh.loop_triangles:
    for loop_index in triangle.loops:
        vertex_index = evaluated_mesh.loops[loop_index].vertex_index
        uv_value = tuple(round(v, 7) for v in evaluated_mesh.uv_layers[0].data[loop_index].uv)
        key = (vertex_index, uv_value)
        if key not in unique:
            unique[key] = len(points)//3
            co = evaluated_mesh.vertices[vertex_index].co
            points.extend((round(co.x/.62, 7), round(co.z/.62, 7), round(-co.y/15, 7)))
            texcoords.extend(uv_value)
            origins.append(round(evaluated_mesh.attributes["curlStart"].data[vertex_index].value, 7))
        indices.append(unique[key])
data = {
    "positions": points, "uv": texcoords, "curlStart": origins, "indices": indices,
    "textureRGBA": base64.b64encode(raw).decode(), "textureSize": 128,
}
module_file = ROOT / "effects/incinerate-sculpt.mjs"
module_file.write_text(
    "// Generated from the evaluated Blender sculpt by effects/src/incinerate_blender.py.\n"
    "export const fireSculpt = " + json.dumps(data, separators=(",", ":")) + ";\n",
    encoding="utf8",
)

export_material, export_nodes, export_links = material("FX_Incinerate_BakedEmission")
principled = export_nodes.new("ShaderNodeBsdfPrincipled")
texture = export_nodes.new("ShaderNodeTexImage")
texture.image = image
export_links.new(texture.outputs["Color"], principled.inputs["Base Color"])
export_links.new(texture.outputs["Color"], principled.inputs["Emission Color"])
principled.inputs["Emission Strength"].default_value = 1.8
principled.inputs["Roughness"].default_value = .8
principled.inputs["Alpha"].default_value = .22
export_material.surface_render_method = "DITHERED"
export_output = export_nodes.new("ShaderNodeOutputMaterial")
export_links.new(principled.outputs[0], export_output.inputs["Surface"])
export_copy = bpy.data.objects.new("FX_Incinerate_ReusableCurls", evaluated_mesh)
scene.collection.objects.link(export_copy)
export_copy.data.materials.clear()
export_copy.data.materials.append(export_material)
shell.select_set(False)
export_copy.select_set(True)
bpy.context.view_layer.objects.active = export_copy
glb_file = exports / "incinerate-curls.glb"
bpy.ops.export_scene.gltf(filepath=str(glb_file), export_format="GLB", use_selection=True,
                          export_animations=False, export_yup=True)
export_copy.hide_render = True
export_copy.hide_set(True)
export_copy.select_set(False)

throats = []
for side in [-1, 1]:
    throat_vertices, throat_faces = [], []
    for station in range(13):
        t = station / 12
        x = side * .04 * (1-t)
        r = .012 + .067 * math.sin(t * math.pi) ** .8
        for ring in range(16):
            a = math.tau * ring / 16
            throat_vertices.append(position(x + math.cos(a)*r, math.sin(a)*r, t*.38))
    for station in range(12):
        for ring in range(16):
            a, b = station*16+ring, station*16+(ring+1)%16
            throat_faces.append((a, b, b+16, a+16))
    throat_mesh = bpy.data.meshes.new("FX_PalmThroat_" + ("R" if side < 0 else "L"))
    throat_mesh.from_pydata(throat_vertices, [], throat_faces)
    throat_mesh.update()
    throat_uv = throat_mesh.uv_layers.new(name="UVMap")
    for loop in throat_mesh.loops:
        throat_uv.data[loop.index].uv = (loop.vertex_index//16/12, loop.vertex_index%16/16)
    throat = bpy.data.objects.new(throat_mesh.name, throat_mesh)
    scene.collection.objects.link(throat)
    throat.data.materials.append(export_material)
    for polygon in throat_mesh.polygons:
        polygon.use_smooth = True
    throat.select_set(True)
    throats.append(throat)
throat_file = exports / "incinerate-throats.glb"
bpy.ops.export_scene.gltf(filepath=str(throat_file), export_format="GLB", use_selection=True,
                          export_animations=False, export_yup=True)
for throat in throats:
    throat.select_set(False)

# Editable volumetric core and time-driven curls remain in the master.
volume, vnodes, vlinks = material("FX_Incinerate_EditableVolume")
coords = vnodes.new("ShaderNodeTexCoord")
mapping = vnodes.new("ShaderNodeVectorMath")
mapping.operation = "ADD"
vlinks.new(coords.outputs["Generated"], mapping.inputs[0])
noise4d = vnodes.new("ShaderNodeTexNoise")
noise4d.noise_dimensions = "4D"
noise4d.inputs["Scale"].default_value = 9
noise4d.inputs["Detail"].default_value = 3
vlinks.new(mapping.outputs[0], noise4d.inputs["Vector"])
for frame, value in [(1, 0), (34, 5.5), (67, 11), (79, 13)]:
    noise4d.inputs["W"].default_value = value
    noise4d.inputs["W"].keyframe_insert("default_value", frame=frame)
density = vnodes.new("ShaderNodeMath")
density.operation = "MULTIPLY"
density.inputs[1].default_value = 3
vlinks.new(noise4d.outputs["Fac"], density.inputs[0])
principled_volume = vnodes.new("ShaderNodeVolumePrincipled")
vlinks.new(density.outputs[0], principled_volume.inputs["Density"])
principled_volume.inputs["Color"].default_value = (1, .35, .015, 1)
principled_volume.inputs["Emission Color"].default_value = (1, .77, .18, 1)
principled_volume.inputs["Emission Strength"].default_value = 2.5
volume_output = vnodes.new("ShaderNodeOutputMaterial")
vlinks.new(principled_volume.outputs[0], volume_output.inputs["Volume"])
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, location=position(0, 0, 7.5))
core = bpy.context.object
core.name = "FX_Incinerate_EditableCore"
core.scale = (.38, 7.5, .38)
core.data.materials.append(volume)
shell.shape_key_add(name="Basis")
for frame in range(1, 80):
    time = (frame-1)/60
    reach = max(.001, min(15, time*60))
    fade = max(0, min(1, 1-max(0, time-67/60)/.18))
    key = shell.shape_key_add(name=f"Flow_{frame:03}")
    for index, coordinate in enumerate(vertices):
        x, minus_z, y = coordinate
        start = starts[index]*15
        z = (start+time*3.9) % 16.5-.75-minus_z-start
        angle = time*3.7+.12*math.sin(z*3.2-time*15)
        t = max(0, min(1, z/1.05))
        throat = .14+.86*t*t*(3-2*t)
        if 0 <= z <= reach:
            key.data[index].co = position(
                (math.cos(angle)*x-math.sin(angle)*y)*throat,
                (math.sin(angle)*x+math.cos(angle)*y)*throat, z)
        else:
            key.data[index].co = position(0, 0, max(0, min(reach, z)))
    for at, value in [(frame-1, 0), (frame, 1), (frame+1, 0)]:
        key.value = value
        key.keyframe_insert("value", frame=at)
    core.scale = (.38, reach/2, .38)
    core.location = position(0, 0, reach/2)
    core.keyframe_insert("scale", frame=frame)
    core.keyframe_insert("location", frame=frame)
    surface_mix.inputs[0].default_value = .22*fade
    surface_mix.inputs[0].keyframe_insert("default_value", frame=frame)
    density.inputs[1].default_value = 3*fade
    density.inputs[1].keyframe_insert("default_value", frame=frame)
    principled_volume.inputs["Emission Strength"].default_value = 2.5*fade
    principled_volume.inputs["Emission Strength"].keyframe_insert("default_value", frame=frame)
shell["flow"] = "60 Hz editable shape keys, 3.9 m/s curls, front 60 m/s, radius <= 0.62 m"

reference = bpy.data.images.load(str(ROOT / "game/prototypes/16-genos-incinerate-keyframes.png"))
reference.pack()
ref = bpy.data.objects.new("REF_Approved_Incinerate_Keyframes", None)
scene.collection.objects.link(ref)
ref.empty_display_type = "IMAGE"
ref.data = reference
ref.empty_display_size = 8
ref.location = (8, 0, 4)
ref.hide_render = True

bpy.ops.object.camera_add(location=position(-1.55, 2.32-1.4, -2.05-.46))
camera = bpy.context.object
camera.name = "ReferenceMatchedCamera"
target_point = Vector(position(0, 1.15-1.4, 5.4-.46))
camera.rotation_euler = (target_point-camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.lens = 34.58
camera.data.sensor_fit = "VERTICAL"
camera.data.sensor_height = 36
scene.camera = camera
bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, -1.4))
ground = bpy.context.object
ground.name = "ReviewGround"
ground_material = bpy.data.materials.new("ReviewGroundMaterial")
ground_material.diffuse_color = (.34, .29, .21, 1)
ground.data.materials.append(ground_material)
bpy.ops.object.light_add(type="AREA", location=(-3, 2, 6))
bpy.context.object.data.energy = 900
bpy.context.object.data.shape = "DISK"
bpy.context.object.data.size = 7
scene.render.engine = "CYCLES"
scene.cycles.samples = 16
scene.frame_set(25)
blend_file = out / "Incinerate_master.blend"
bpy.ops.wm.save_as_mainfile(filepath=str(blend_file), compress=True)
if args.renders:
    for frame in [3, 7, 12, 25, 43, 67, 76]:
        scene.frame_set(frame)
        scene.render.filepath = str(out / f"blender-{frame:03}.png")
        bpy.ops.render.render(write_still=True)
report = {
    "blender": bpy.app.version_string,
    "source": str(Path(__file__).resolve()),
    "triangles": len(indices)//3, "widthLimitM": 1.24, "prototypeLengthM": 15,
    "texturePixels": [128, 128], "vertexSource": "evaluated bpy mesh with Solidify",
    "files": {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
              for path in [blend_file, glb_file, throat_file, texture_file, module_file]},
    "inferred": ["hidden swirl curvature", "curl pitch", "6 mm sheet thickness"],
}
(out / "build.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")
print(json.dumps(report, ensure_ascii=False))
