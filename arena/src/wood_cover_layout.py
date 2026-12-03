"""Author Qingxi wood states over existing layout and module files, then bind detail placements."""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path


STATES=("intact","chipped","cracked","damaged","critical","destroyed")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return (json.dumps(data,ensure_ascii=False,indent=2)+"\n").encode("utf-8")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_write(path, data):
    temp=path.with_suffix(path.suffix+".wood-next")
    temp.write_bytes(data)
    temp.replace(path)


def snapshot_wood_library(directory):
    """Hold the two overlapping power-crate files before the base writers run."""
    directory=Path(directory)
    catalogue=directory/"wood-cover-catalog.json"
    if not catalogue.is_file():
        catalogue=directory.parent/"meshes.json"
    metadata=read(catalogue)
    binaries={}
    for item in metadata["assets"]:
        blob=(directory/item["file"]).read_bytes()
        if digest(blob)!=item["sha256"]:
            raise ValueError("Wood module does not match its catalog: "+item["file"])
        binaries[item["file"]]=blob
    return metadata,binaries


def install_modules(directory, layout, snapshot):
    directory=Path(directory)
    catalog,binaries=snapshot
    module_dir=directory/"modules"
    module_dir.mkdir(parents=True,exist_ok=True)
    authored,manifest=author(layout,read(module_dir/"manifest.json"),catalog)
    for name,blob in binaries.items():
        atomic_write(module_dir/name,blob)
    atomic_write(module_dir/"wood-cover-catalog.json",encode(catalog))
    atomic_write(module_dir/"manifest.json",encode(manifest))
    return authored


def rebind_environment(directory, layout_bytes):
    directory=Path(directory)/"detail-v2"
    for name in ("manifest.json","placements.json"):
        path=directory/name
        if path.is_file():
            data=read(path)
            data["sourceLayoutSha256"]=digest(layout_bytes)
            atomic_write(path,encode(data))


def author(layout, modules, catalog):
    """Keep all physics data and existing drops. Add state bindings authored in Blender."""
    layout=deepcopy(layout)
    modules=deepcopy(modules)
    instances={i["node"]:i for i in layout["moduleInstances"]}
    colliders={i["id"]:i for i in layout["colliders"]}
    current={i["node"]:i for i in layout["replaceables"]}
    entries={i["id"]:i for i in catalog["assets"]}
    assert len(entries)==18 and tuple(catalog["states"])==STATES
    def states(family):
        return {s:{"assetId":family+"-"+s,"collisionEnabled":s!="destroyed"} for s in STATES}
    for node,instance in instances.items():
        if instance["assetId"]=="power-crate-intact":
            item=current[node]
            drops=deepcopy(item["states"]["destroyed"]["drops"])
            item["states"]=states("power-crate")
            item["states"]["destroyed"]["drops"]=drops
        elif instance["assetId"]=="tea-stall":
            roles=[node+"Counter",node+"Canopy"]
            assert all(r in colliders for r in roles)
            current[node]={"node":node,"kind":"wood-cover","position":instance["position"],
                           "yawDegrees":instance["yawDegrees"],"initialState":"intact",
                           "colliderId":roles[0],"colliderIds":roles,"states":states("tea-stall")}
    for team in ("North","South"):
        node=team+"MarketFreight"
        nodes=[node+"Crate"+str(i) for i in range(3)]
        assert all(n in instances for n in nodes)
        collider_id=node+"Collision"
        assert collider_id in colliders
        current[node]={"node":node,"nodes":nodes,"kind":"wood-cover",
                       "position":instances[nodes[1]]["position"],"yawDegrees":0,
                       "initialState":"intact","colliderId":collider_id,"states":states("market-freight")}
    layout["replaceables"]=list(current.values())
    library={asset["id"]:asset for asset in modules["assets"]}
    kept=("id","name","category","file","sceneNodes","localBounds","grade","triangles",
          "bytes","sha256","parts","transition")
    for id,asset in entries.items():
        item={k:deepcopy(asset[k]) for k in kept}
        if id in library:
            item["sceneNodes"]=library[id]["sceneNodes"]
        library[id]=item
    modules["assets"]=list(library.values())
    return layout,modules


def main():
    root=Path(__file__).resolve().parents[2]
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models",type=Path,required=True,help="Blender candidate with meshes.json and modules")
    parser.add_argument("--base",type=Path,default=root/"arena/dist",help="Source arena distribution")
    parser.add_argument("--out",type=Path,required=True,help="Candidate binding output or coordinated distribution")
    args=parser.parse_args()
    models,base,out=args.models.resolve(),args.base.resolve(),args.out.resolve()
    catalog=read(models/"meshes.json")
    layout,modules=author(read(base/"layout.json"),read(base/"modules/manifest.json"),catalog)
    layout_bytes=encode(layout)
    binding=digest(layout_bytes)
    detail_manifest=read(base/"detail-v2/manifest.json")
    placements=read(base/"detail-v2/placements.json")
    detail_manifest["sourceLayoutSha256"]=binding
    placements["sourceLayoutSha256"]=binding
    for folder in (out/"modules",out/"detail-v2"):
        folder.mkdir(parents=True,exist_ok=True)
    for item in catalog["assets"]:
        source=models/"modules"/item["file"]
        blob=source.read_bytes()
        assert digest(blob)==item["sha256"]
        dest=out/"modules"/item["file"]
        if source.resolve()!=dest.resolve():
            atomic_write(dest,blob)
    files={out/"modules/wood-cover-catalog.json":encode(catalog),
           out/"modules/manifest.json":encode(modules),
           out/"detail-v2/manifest.json":encode(detail_manifest),
           out/"detail-v2/placements.json":encode(placements),
           out/"layout.json":layout_bytes}
    for path,data in files.items():
        atomic_write(path,data)
    print(json.dumps({"layoutSha256":binding,"placementSha256":digest(files[out/"detail-v2/placements.json"]),
        "woodStates":len(catalog["assets"]),"replaceables":len(layout["replaceables"]),"modules":len(modules["assets"])}))


if __name__=="__main__":
    main()
