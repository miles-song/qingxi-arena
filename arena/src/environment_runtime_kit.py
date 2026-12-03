"""Pack placed GLB templates into one glTF, sharing identical embedded payloads."""
import hashlib
import json
from pathlib import Path
import struct


def write_runtime_kit(directory, manifest, placements):
    directory = Path(directory)
    used = {p["assetId"] for p in placements["instances"]}
    pools = {key: [] for key in ("bufferViews", "accessors", "images", "samplers",
                                 "textures", "materials", "meshes", "nodes")}
    indexes = {key: {} for key in pools}
    root_nodes = []
    binary = bytearray()
    image_hashes = set()

    def intern(kind, entry):
        key = json.dumps(entry, sort_keys=True, separators=(",", ":"))
        if key not in indexes[kind]:
            indexes[kind][key] = len(pools[kind])
            pools[kind].append(entry)
        return indexes[kind][key]

    def remap_texture_info(material, textures):
        for node in (material, material.get("pbrMetallicRoughness", {})):
            for key in ("normalTexture","occlusionTexture","emissiveTexture",
                        "baseColorTexture","metallicRoughnessTexture"):
                if key in node:
                    node[key]["index"] = textures[node[key]["index"]]

    data = {}
    for asset in manifest["assets"]:
        if asset["id"] not in used:
            continue
        raw = (directory/asset["file"]).read_bytes()
        length = struct.unpack_from("<I", raw, 12)[0]
        source = json.loads(raw[20:20+length])
        chunk = raw[28+length:]
        if source.get("extensionsUsed") or source.get("animations") or source.get("skins"):
            raise ValueError("A new glTF feature requires explicit runtime-kit remapping")
        views, accessors, images, samplers, textures, materials, meshes = [], [], [], [], [], [], []
        for view in source["bufferViews"]:
            start = view.get("byteOffset",0)
            blob = chunk[start:start+view["byteLength"]]
            digest = hashlib.sha256(blob).hexdigest()
            if digest not in data:
                binary.extend(b"\0" * ((-len(binary))%4))
                data[digest] = len(binary)
                binary.extend(blob)
            views.append(intern("bufferViews",dict(view,buffer=0,byteOffset=data[digest])))
        for acc in source["accessors"]:
            assert "sparse" not in acc
            accessors.append(intern("accessors",dict(acc,bufferView=views[acc["bufferView"]])))
        for picture in source.get("images",[]):
            view = source["bufferViews"][picture["bufferView"]]
            start = view.get("byteOffset",0)
            image_hashes.add(hashlib.sha256(chunk[start:start+view["byteLength"]]).hexdigest())
            images.append(intern("images",dict(picture,bufferView=views[picture["bufferView"]])))
        for sampler in source.get("samplers",[]):
            samplers.append(intern("samplers",sampler))
        for texture in source.get("textures",[]):
            texture["source"] = images[texture["source"]]
            if "sampler" in texture:
                texture["sampler"] = samplers[texture["sampler"]]
            textures.append(intern("textures",texture))
        for material in source.get("materials",[]):
            remap_texture_info(material,textures)
            materials.append(intern("materials",material))
        for mesh in source["meshes"]:
            for primitive in mesh["primitives"]:
                primitive["attributes"] = {k:accessors[v] for k,v in primitive["attributes"].items()}
                if "indices" in primitive:
                    primitive["indices"] = accessors[primitive["indices"]]
                if "material" in primitive:
                    primitive["material"] = materials[primitive["material"]]
            meshes.append(intern("meshes",mesh))
        base_node = len(pools["nodes"])
        for node in source["nodes"]:
            if "mesh" in node:
                node["mesh"] = meshes[node["mesh"]]
            if "children" in node:
                node["children"] = [base_node+i for i in node["children"]]
            pools["nodes"].append(node)
        root_nodes.append(len(pools["nodes"]))
        roots = source["scenes"][source.get("scene",0)]["nodes"]
        pools["nodes"].append({"name":asset["id"],"children":[base_node+i for i in roots],
                               "extras":{"assetId":asset["id"],"visualOnly":True}})
    if len(root_nodes) != len(used):
        raise ValueError("Placement references an unavailable template")
    binary.extend(b"\0" * ((-len(binary))%4))
    doc = {"asset":{"version":"2.0","generator":"Qingxi runtime packer"},
           "scene":0,"scenes":[{"name":"QingxiEnvironmentTemplates","nodes":root_nodes}],
           "buffers":[{"byteLength":len(binary)}], **{k:v for k,v in pools.items() if v}}
    encoded = json.dumps(doc,ensure_ascii=False,separators=(",",":")).encode("utf-8")
    encoded += b" " * ((-len(encoded))%4)
    payload = struct.pack("<4sII",b"glTF",2,28+len(encoded)+len(binary))
    payload += struct.pack("<I4s",len(encoded),b"JSON")+encoded
    payload += struct.pack("<I4s",len(binary),b"BIN\0")+binary
    path = directory/"detail-kit.glb"
    path.write_bytes(payload)
    return {"file":path.name,"bytes":len(payload),"sha256":hashlib.sha256(payload).hexdigest(),
            "templates":len(root_nodes),"uniqueEmbeddedImages":len(image_hashes)}
