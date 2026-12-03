"""Build modular textured game-ready skinned GLBs from the measured turnarounds."""
import json
import hashlib
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

from anim_sampling import sample_clip
from geometry import Character, pack_atlas
from motion import FPS, REST, animations
from patterns import HEROES


ROOT = Path(__file__).resolve().parents[1]
SHEETS = ROOT / "public" / "models" / "reference"
OUTPUT = ROOT / "public" / "models"
PICTURES = ROOT / "art"


def resolve_sheet(spec):
    paths = [PICTURES / spec["sheet"], SHEETS / spec["sheet"]]
    for path in paths:
        if path.is_file():
            return path
    raise FileNotFoundError(f"Cannot find approved turnaround {spec['sheet']}")


class BinaryGLB:
    def __init__(self, doc):
        self.doc = doc
        self.data = bytearray()

    def view(self, raw, target=None, stride=None):
        while len(self.data) % 4:
            self.data.append(0)
        offset = len(self.data)
        self.data.extend(raw)
        desc = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target:
            desc["target"] = target
        if stride:
            desc["byteStride"] = stride
        self.doc.setdefault("bufferViews", []).append(desc)
        return len(self.doc["bufferViews"])-1

    def accessor(self, raw, component, kind, count, *, target=None, amin=None, amax=None, normalized=False):
        view = self.view(raw, target)
        desc = {"bufferView": view, "componentType": component, "type": kind, "count": count}
        if normalized:
            desc["normalized"] = True
        if amin is not None:
            desc["min"], desc["max"] = amin, amax
        self.doc.setdefault("accessors", []).append(desc)
        return len(self.doc["accessors"])-1

    def np_accessor(self, arr, component, kind, *, target=None, bounds=False):
        data = np.ascontiguousarray(arr)
        amin, amax = (data.min(axis=0).tolist(), data.max(axis=0).tolist()) if bounds else (None, None)
        return self.accessor(data.tobytes(), component, kind, len(data), target=target, amin=amin, amax=amax)

    def finish(self, dest):
        while len(self.data) % 4:
            self.data.append(0)
        self.doc["buffers"] = [{"byteLength": len(self.data)}]
        js = json.dumps(self.doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        while len(js) % 4:
            js += b" "
        header = struct.pack("<III", 0x46546C67, 2, 12+8+len(js)+8+len(self.data))
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("wb") as f:
            f.write(header)
            f.write(struct.pack("<II", len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack("<II", len(self.data), 0x004E4942))
            f.write(self.data)


PART_CLASS = {
    "Head": "FaceAndBody", "Neck": "FaceAndBody", "Torso": "FaceAndBody",
    "Arm.R": "FaceAndBody", "Arm.L": "FaceAndBody", "Leg.R": "FaceAndBody", "Leg.L": "FaceAndBody",
}


def quaternion(degrees):
    x,y,z=(math.radians(v)/2 for v in degrees)
    sx,cx=math.sin(x),math.cos(x)
    sy,cy=math.sin(y),math.cos(y)
    sz,cz=math.sin(z),math.cos(z)
    return [sx*cy*cz-cx*sy*sz, cx*sy*cz+sx*cy*sz,
            cx*cy*sz-sx*sy*cz, cx*cy*cz+sx*sy*sz]


def build(hero_id,spec):
    ref_path=resolve_sheet(spec)
    char=Character(spec,Image.open(ref_path))
    char.bake_body()
    from saitama_surface import prepare
    prepare(char)
    classes={}
    for part in char.parts:
        name = part.name.split(".", 1)[0]
        if hero_id == "genos" and (
            part.name in ("Arm.R", "Arm.L")
            or name == "Palm"
            or name.startswith(("Index", "Middle", "Ring", "Little", "Thumb"))
        ):
            classes[part.name] = "Metal"
        elif part.name in PART_CLASS:
            classes[part.name] = PART_CLASS[part.name]
        else:
            gear_tokens=("Cape","Hat","Cask","Belt","Flask","Bean","Bun","Leaf","Bell","Spike","Hair","Heat")
            classes[part.name]=("SignatureEquipment" if any(token in part.name for token in gear_tokens)
                                else "CostumeAndSilhouette")
    atlas_groups=defaultdict(list)
    for part in char.parts:
        atlas_groups[classes[part.name]].append(part)
    atlases={key:pack_atlas(value) for key,value in atlas_groups.items()}
    bone_names=list(char.nodes)
    bone_index={name:i for i,name in enumerate(bone_names)}
    rig_node={"name":"Rig","children":[],"extras":{"characterId":hero_id,"role":spec["role"],
        "sockets":{name:{"bone":parent,"translation":list(offset)} for name,(parent,offset) in char.sockets.items()}}}
    doc={"asset":{"version":"2.0","generator":"OpenAI × Three.js stylized character build","extras":{
            "characterId":hero_id,"role":spec["role"],"unit":"meters","sourceTurnaround":str(ref_path.name),
            "frameRate":FPS,"coordinateConvention":"Y-up, +Z-forward; runtime entity owns movement",
            "rig":"shared HumanoidFull"},
            "copyright":"Generated character concept based on project design turnarounds"},
         "extensionsUsed":["KHR_materials_unlit"],
         "scene":0,"scenes":[{"nodes":[0]}],"nodes":[rig_node],
         "meshes":[],"skins":[],"materials":[],"textures":[],"images":[],"samplers":[
             {"magFilter":9729,"minFilter":9987,"wrapS":10497,"wrapT":33071}],
         "animations":[]}
    binary=BinaryGLB(doc)
    if hero_id == "saitama":
        from saitama_compact_pose import compact_local
        rig_node["extras"]["capeRestPose"] = "compact"
    bone_offset=[char.nodes[n] for n in bone_names]
    for index,name in enumerate(bone_names):
        parent=char.parents[name]
        local=bone_offset[index] if parent is None else bone_offset[index]-char.nodes[parent]
        node={"name":name,"translation":np.asarray(local,dtype=float).tolist(),
              "extras":{"bone":name,"humanBone":humanoid_tag(name)}}
        if hero_id == "saitama":
            compact_local(node)
        if parent is None:
            parent_index=0
            doc["nodes"][parent_index]["children"].append(index+1)
        else:
            parent_index=bone_index[parent]+1
            doc["nodes"][parent_index].setdefault("children",[]).append(index+1)
        doc["nodes"].append(node)
    for socket,(parent,offset) in char.sockets.items():
        child=len(doc["nodes"])
        doc["nodes"][bone_index[parent]+1].setdefault("children",[]).append(child)
        doc["nodes"].append({"name":"Socket_"+socket.replace(".","_"),"translation":list(offset),
                            "extras":{"socket":socket}})
    category_order=["FaceAndBody","CostumeAndSilhouette","SignatureEquipment","Metal"]
    for category in category_order:
        parts=[p for p in char.parts if classes[p.name]==category]
        if not parts:
            continue
        atlas=atlases.get(category)
        if atlas is None:
            atlas=pack_atlas(parts)
        image_path=OUTPUT/hero_id/(category+".png")
        image_path.parent.mkdir(parents=True,exist_ok=True)
        atlas.save(image_path,optimize=True)
        image_index=len(doc["images"])
        sampler=binary.view(image_path.read_bytes())
        doc["images"].append({"bufferView":sampler,"mimeType":"image/png","name":category+"Atlas"})
        texture_index=len(doc["textures"])
        doc["textures"].append({"sampler":0,"source":image_index})
        mat_index=len(doc["materials"])
        if category == "Metal":
            doc["extensionsUsed"].append("KHR_materials_clearcoat")
            doc["materials"].append({"name":"Genos polished titanium",
                "extensions":{"KHR_materials_clearcoat":{
                    "clearcoatFactor":0.78,"clearcoatRoughnessFactor":0.16}},
                "pbrMetallicRoughness":{"baseColorTexture":{"index":texture_index},
                    "metallicFactor":0.72,"roughnessFactor":0.24},
                "doubleSided":True})
        else:
            # The approved illustrations already contain cel shadows and highlights.
            # Export the painted treatment so it survives stock GLTFLoader lighting.
            doc["materials"].append({"name":category,
                "extensions":{"KHR_materials_unlit":{}},
                "pbrMetallicRoughness":{"baseColorTexture":{"index":texture_index},
                                        "metallicFactor":0,"roughnessFactor":1},
                "doubleSided":True})
        positions,normals,uvs,joints,weights,indices=[],[],[],[],[],[]
        offset=0; names=list(char.nodes); joint_lut={v:i for i,v in enumerate(names)}
        for part in parts:
            xyz=np.asarray(part.xyz,dtype=np.float32)
            faces=np.asarray(part.faces,dtype=np.uint32)
            normal=np.zeros_like(xyz)
            ab=xyz[faces]
            fn=np.cross(ab[:,1]-ab[:,0],ab[:,2]-ab[:,0])
            for corner in range(3):
                np.add.at(normal,faces[:,corner],fn)
            # Duplicate vertices at the UV wrap have a shared surface normal.
            _, inverse = np.unique(np.round(xyz, 7), axis=0, return_inverse=True)
            smooth = np.zeros((inverse.max()+1,3), dtype=np.float32)
            np.add.at(smooth, inverse, normal)
            normal = smooth[inverse]
            lens=np.linalg.norm(normal,axis=1)
            invalid=lens<1e-15
            normal[invalid]=[0,1,0]
            lens[invalid]=1
            normal/=lens[:,None]
            # Map the lofter's compact per-part palette indices onto the character skeleton.
            js=np.zeros((len(xyz),4),dtype=np.uint16)
            for col in range(4):
                old=part.joints[:,col].astype(int)
                used=part.weights[:,col]>0
                if used.any():
                    js[used,col]=np.array([joint_lut[bone_names[j]] for j in old[used]],dtype=np.uint16)
            positions.append(xyz);normals.append(normal.astype(np.float32))
            uvs.append(np.asarray(part.uv,dtype=np.float32))
            joints.append(js);weights.append(np.asarray(part.weights,dtype=np.float32))
            indices.append(faces+offset)
            offset+=len(xyz)
        xyz=np.concatenate(positions);idx=np.concatenate(indices).reshape(-1)
        idx_dtype=np.dtype("<u2") if idx.max()<65536 else np.dtype("<u4")
        attrs={"POSITION":binary.np_accessor(xyz,5126,"VEC3",target=34962,bounds=True),
               "NORMAL":binary.np_accessor(np.concatenate(normals),5126,"VEC3",target=34962),
               "TEXCOORD_0":binary.np_accessor(np.concatenate(uvs),5126,"VEC2",target=34962),
               "JOINTS_0":binary.np_accessor(np.concatenate(joints),5123,"VEC4",target=34962),
               "WEIGHTS_0":binary.np_accessor(np.concatenate(weights),5126,"VEC4",target=34962)}
        ix=binary.np_accessor(idx.astype(idx_dtype),5123 if idx_dtype.itemsize==2 else 5125,"SCALAR",target=34963)
        mesh_index=len(doc["meshes"])
        doc["meshes"].append({"name":category,
             "primitives":[{"attributes":attrs,"indices":ix,"material":mat_index,"mode":4}],
             "extras":{"independentModule":category,"partNames":[p.name for p in parts]}})
        node_index=len(doc["nodes"])
        doc["nodes"].append({"name":hero_id+"."+category,"mesh":mesh_index,"skin":0})
        doc["scenes"][0]["nodes"].append(node_index)
    inverse=[]
    for node_i,name in enumerate(bone_names):
        x,y,z=char.nodes[name]
        mat=np.eye(4,dtype=np.float32)
        mat[:3,3]=[-x,-y,-z]
        inverse.extend(mat.flatten(order="F").tolist())
    inverse_arr=np.asarray(inverse,dtype=np.float32).reshape(-1,16)
    ibm=binary.np_accessor(inverse_arr,5126,"MAT4")
    doc["skins"].append({"inverseBindMatrices":ibm,"skeleton":1,
                         "joints":list(range(1,1+len(bone_names))),
                         "name":"HumanoidFull"})
    export_clips(doc,binary,hero_id,char)
    from saitama_surface import apply_materials
    apply_materials(binary,char,classes)
    if hero_id == "genos":
        from fit_genos import apply_arm_materials
        apply_arm_materials(binary,char,classes)
    glb=OUTPUT/hero_id/(hero_id+".glb")
    glb.parent.mkdir(parents=True,exist_ok=True)
    binary.finish(glb)
    return glb,doc,ref_path


def humanoid_tag(name):
    simple={"Root":"root","Hips":"hips","Spine":"spine","Chest":"chest","Neck":"neck","Head":"head",
            "Clavicle.R":"rightShoulder","UpperArm.R":"rightUpperArm","Forearm.R":"rightLowerArm",
            "Hand.R":"rightHand","Thigh.R":"rightUpperLeg","Shin.R":"rightLowerLeg","Foot.R":"rightFoot","Toe.R":"rightToes",
            "Clavicle.L":"leftShoulder","UpperArm.L":"leftUpperArm","Forearm.L":"leftLowerArm",
            "Hand.L":"leftHand","Thigh.L":"leftUpperLeg","Shin.L":"leftLowerLeg","Foot.L":"leftFoot","Toe.L":"leftToes",
            "Cape":"cape","CapeTip":"capeTip"}
    return simple.get(name,name)


def export_clips(doc,binary,hero,char):
    from run_cycle import DIRECTIONS, metadata as gait_metadata
    node_ids = {name: i for i, name in enumerate(char.nodes, start=1)}
    starts = None
    for clip in animations(hero):
        if hero == "saitama":
            from saitama_compact_pose import idle_keys, cape_tracks
            from saitama_primary_pose import attack_cape_tracks
            clip = idle_keys(clip)
        frames, rotations, root_delta = sample_clip(clip, char)
        times = frames.astype(np.float32)[:, None] / FPS
        full_input = binary.np_accessor(times, 5126, "SCALAR", bounds=True)
        cloth = cape_tracks(char,clip,frames,rotations) if hero == "saitama" else []
        if hero == "saitama":
            cloth += attack_cape_tracks(char,clip,frames)
        tracks = [(name, "rotation", "VEC4", values) for name, values in rotations.items()] + cloth
        if np.any(root_delta):
            root = np.asarray(char.nodes["Root"], dtype=np.float32)
            tracks.append(("Root", "translation", "VEC3", root + root_delta))

        track_list, pending = [], []
        for name, path, kind, values in tracks:
            time_input = full_input
            if np.all(values == values[0]):
                if starts is None:
                    starts = binary.np_accessor(times[:1], 5126, "SCALAR", bounds=True)
                time_input = starts
                values = values[:1]
            out = binary.np_accessor(values, 5126, kind)
            pending.append({"sampler":len(track_list), "target":{"node":node_ids[name], "path":path}})
            track_list.append({"input":time_input, "output":out, "interpolation":"LINEAR"})
        studio_events=[]
        for frame,label,pose_data,events in clip.keys:
            for e in events:
                studio_events.append({"frame":frame,"time":frame/FPS,"label":label,**e})
        doc["animations"].append({"name":clip.id,"samplers":track_list,"channels":pending,
             "extras":{"displayName":clip.name,"input":clip.slot,"loop":clip.loop,
                       **({"locomotion":gait_metadata(hero,clip.id)} if clip.id in DIRECTIONS else {}),
                       **({"authorityHeight": True,
                           "jumpPhases": {"preload": 7, "takeoff": 12, "apex": 24,
                                          "fall": 31, "land": 37, "recover": 44}}
                          if clip.id=="Jump" else {}),
                       "floorLock":clip.floor_lock,
                       "rootMotion":"authoritative external movement" if any(e["name"] in ("travel_start","travel_end","jet_start","jet_end") for e in studio_events) else "inPlace",
                       "sourceTurnaround":"saitama-charge.png" if clip.id=="Charge" else "cowboy-toss.png" if clip.id=="BottleLob" else None,
                       "events":studio_events,
                       "keyframes":[{"frame":frame,"time":frame/FPS,"label":label} for frame,label,_,_ in clip.keys]}})
        if hero == "genos" and clip.id in ("PalmFire", "HeatShot", "Incinerate"):
            from genos_palm_attacks import metadata
            doc["animations"][-1]["extras"].update(metadata(clip.id))


def main():
    manifests=[]
    for hero,spec in HEROES.items():
        print(f"building {spec['name']} ({hero})",flush=True)
        path,doc,ref=build(hero,spec)
        clips=[{"id":a["name"],**a["extras"]} for a in doc["animations"]]
        approved = PICTURES / "01-saitama-compact.png" if hero == "saitama" else ref
        entry={"id":hero,"name":spec["name"],"role":spec["role"],
               "scaleHeightM":spec["height"],"skeleton":"HumanoidFull",
               "model":f"models/{hero}/{hero}.glb",
               "assets":[f"models/{hero}/{cat}.png" for cat in ("FaceAndBody","CostumeAndSilhouette","SignatureEquipment","Metal") if (OUTPUT/hero/(cat+".png")).is_file()],
               "referenceTurnaround":f"reference/{approved.name}",
               "referenceTurnaroundTitle":"收拢站姿 · 定稿三视图" if hero == "saitama" else "角色定稿三视图",
               "referenceTurnaroundSource":approved.relative_to(ROOT.parent).as_posix(),
               "referenceTurnaroundSHA256":hashlib.sha256(approved.read_bytes()).hexdigest(),
               "clips":clips}
        manifests.append(entry)
        reference_dir=OUTPUT/"reference"
        reference_dir.mkdir(parents=True,exist_ok=True)
        for sheet in {ref, approved}:
            (reference_dir / sheet.name).write_bytes(sheet.read_bytes())
        print(f"  {path.stat().st_size:,} bytes, {len(doc['nodes'])} nodes, {len(doc['animations'])} animations",flush=True)
    (OUTPUT/"manifest.json").write_text(json.dumps({"version":1,"coordinateSystem":"Y-up, +Z forward",
        "characters":manifests},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"\nWrote {len(manifests)} modular GLBs and preview manifest to {OUTPUT}",flush=True)


if __name__=="__main__":
    main()
