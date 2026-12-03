"""Reusable Qingxi props and a scene-to-module placement catalogue."""
import json
from math import cos, pi, sin

import numpy as np

from mesh import Mesh, save_glb


def tea_coin():
    coin = Mesh('PiercedTeaCoin')
    # Concentric outlines terminate at a square hole, visible from above and below.
    count = 16
    def ring(radius, y, square=False):
        pts = []
        for i in range(count):
            x, z = cos(2*pi*i/count), sin(2*pi*i/count)
            scale = radius / max(abs(x), abs(z)) if square else radius
            pts.append((x*scale, y, z*scale))
        return np.array(pts)
    rings = [ring(.062, 0, True), ring(.196, 0), ring(.208, .014),
             ring(.208, .039), ring(.192, .052), ring(.167, .052),
             ring(.160, .044), ring(.077, .044, True), ring(.070, .052, True),
             ring(.062, .052, True)]
    colors = ['#AB7940','#B9853A','#B58036','#E4BD67','#F6D78A',
              '#B8934D','#DAB05C','#E9C978','#F1D48A','#9C703A']
    for j, a in enumerate(rings):
        b = rings[(j + 1) % len(rings)]
        for i in range(count):
            k = (i + 1) % count
            normal = [a[i][0], 0, a[i][2]]
            if j == 0: normal = [0,-1,0]
            elif j == len(rings)-1: normal = [-a[i][0],0,-a[i][2]]
            elif j >= 4: normal = [0,1,0]
            coin.face([a[i],a[k],b[k],b[i]], colors[j], normal)
    for sign in (-1,1):
        coin.box(sign*.116,.044,0,.018,.009,.10,'#EFD28B')
    return coin


def damaged_vault(base, lid, team, coin):
    """Lift the existing lid at its hinges and reveal the damaged front and coins."""
    result = Mesh('DamagedTeaVault_' + team)
    pivot = np.array([0,1.43,.96])
    angle = pi/9
    # Lift the front (-Z) about the back hinge (+Z).
    rotation = np.array([[1,0,0], [0,cos(angle),-sin(angle)], [0,sin(angle),cos(angle)]])
    result.polygons.extend(base.polygons)
    for points, normal, color in lid.polygons:
        result.polygons.append(((points-pivot) @ rotation.T + pivot, rotation@normal, color))
    for x,z,stack in [(-.99,-.75,2),(-.54,-.78,3),(.05,-.77,2),(.51,-.73,3),(.92,-.77,2)]:
        for i in range(stack):
            result.append(coin,(x,1.49+i*.051,z),i*14)
    # Broken grain and exposed pale splinters on the chest front.
    for x in (-.95,.48):
        line=[(x,1.40,-1.021),(x-.08,1.14,-1.021),(x+.06,1.0,-1.021),(x-.13,.76,-1.021)]
        for a,b in zip(line,line[1:]):
            result.rod(a,b,.019,'#483A2D',5,.010)
    return result


def broken_vault(team_color, coin, name):
    result = Mesh(name)
    result.box(0,0,0,2.68,.22,1.98,'#8B603F',.092,.05)
    for i,(x,z,w,yaw) in enumerate([(-.95,.18,1.14,26),(.64,.05,1.30,-36),
                                    (.02,.59,1.58,7),(-.39,-.47,1.39,-21),
                                    (.87,-.74,.91,22),(-1.25,-.52,.77,40)]):
        plank = Mesh('SplitBoard')
        plank.box(0,0,0,w,.14,.27,'#9C6C43',.055,.027)
        plank.box(0,.137,0,w*.65,.017,.085,team_color if i%3==0 else '#C39760',.012)
        result.append(plank,(x,.22 if abs(x)<1.1 else .01,z),yaw)
    for x,z,size,bottom in [(-1.50,-.92,3,0),(-.83,-1.31,2,0),(-.24,-.79,3,.22),(.25,-1.34,1,0),
                            (.98,-1.31,2,0),(1.51,-.87,1,0),(.66,.13,3,.36),(-.49,-.44,2,.36)]:
        for i in range(size):
            result.append(coin,(x,bottom + i*.052,z),17*i)
    return result


def power_props(crate):
    base = Mesh('PowerCrate')
    base.append(crate,scale=(1.25,1.23,1.25))
    for x in (-.43,.43):
        base.box(x,0,0,.19,.07,1.02,'#815D3E',.025)
    for side in (-1,1):
        z = side*.651
        base.box(0,.26,z,.56,.61,.04,'#587653',.09,.012)
        lightning = [(-.02,.78),(-.177,.53),(-.031,.53),(-.095,.34),(.17,.60),(.037,.60),(.119,.78)]
        # Triangulate the concave lightning emblem into convex pieces.
        for indices in [(0,1,2),(0,2,5),(0,5,6),(2,3,4),(2,4,5)]:
            base.face([(lightning[k][0],lightning[k][1],z+side*.023) for k in indices],
                      '#F3CC6A',(0,0,side))
    broken = Mesh('PowerCrateSplinters')
    broken.box(0,0,0,1.17,.12,1.12,'#78583B',.07)
    for x,z,yaw in [(-.47,-.18,36),(.34,.21,-24),(.36,-.42,48),(-.30,.36,-8)]:
        piece = Mesh('PackingSlat')
        piece.box(0,0,0,.69,.13,.18,'#A8794B',.06,.031)
        piece.box(.11,.127,0,.11,.035,.17,'#B59B62')
        broken.append(piece,(x,.12,z),yaw)
    gem = Mesh('JadePowerCrystal')
    for x,z,h,r in [(0,0,.64,.21),(-.20,.06,.35,.12),(.17,.10,.30,.11)]:
        gem.rings([[(x+rad*cos(2*pi*i/6),y,z+rad*sin(2*pi*i/6)) for i in range(6)]
                   for y,rad in [(0,r*.51),(.15*h,r),(.64*h,r), (h,r*.11)]],
                  '#8FC99A',['#6FAB8C','#9ED3A4','#6EB894','#A9DCAB'])
    gem.rod((0,.06,0),(0,.12,0),.225,'#D8B36B',8)
    return base,broken,gem


def grass_mesh():
    patch = Mesh('QuaysideSedge')
    rng = np.random.default_rng(109)
    for i in range(95):
        x,z = rng.uniform(-1,1,2)*[1.15,.70]
        h,w = rng.uniform(.16,.49),rng.uniform(.025,.055)
        a = rng.uniform(-pi,pi)
        dx,dz = cos(a)*w,sin(a)*w
        patch.face([(x-dx,0,z-dz),(x+dx,0,z+dz),(x-dz*3,h,z+dx*3)],
                   ['#869457','#849754','#A6AD66','#97A45F'][i%4],(-dz,0,dx))
    return patch


# Each named mesh is also the mesh used by the assembled arena at its listed nodes.
CATALOGUE = {
    'TeaVault_North': ('vault-north-intact','北队金库 · 完好','目标'),
    'TeaVault_South': ('vault-south-intact','南队金库 · 完好','目标'),
    'CamelliaAndBamboo': ('tea-thicket','茶竹藏身丛','植被'),
    'QuaysideSedge': ('grass','河岸草簇','植被'),
    'LimestoneQuay': ('platform','河埠石台','地形'),
    'LimestoneIncline': ('ramp','河埠坡道','地形'),
    'TeaStall_South': ('tea-stall','靛蓝布篷茶摊','掩体'),
    'SpawnScreenMesh': ('spawn-wall','出生区掩墙','掩体'),
    'QuayParapetMesh': ('parapet','石台矮墙','掩体'),
    'TeaChest': ('freight-crate','货运茶箱','掩体'),
    'PowerCrate': ('power-crate-intact','能量箱 · 完好','补给'),
    'StampedBronzeTeaSeal': ('resource-pad','茶印基座','补给'),
    'northPennants': ('pennant-north','北队赤陶旗','地标'),
    'southPennants': ('pennant-south','南队靛蓝旗','地标'),
    'JiangnanTeaWarehouse': ('storehouse','沿河茶仓','布景'),
    'TeaFerry': ('sampan','运茶帆船','布景'),
    'Riverbank': ('riverbank','沿河岸基','布景'),
    'TeaHillsideTree': ('bank-tree','沿河乔木','布景'),
    'IslandAndMasonry': ('dock-foundation','码头护岸','布景'),
    'ArticulatedCreek': ('creek','外围溪面','布景')
}


def write_modules(dist, placements, layout, variants):
    destination = dist/'modules'
    destination.mkdir(exist_ok=True)
    instances = []
    assets = {}
    mesh_by_id = {}
    def register(asset_id, name, category, mesh):
        if asset_id not in assets:
            assets[asset_id] = dict(id=asset_id,name=name,category=category,
                                    file=asset_id+'.glb',sceneNodes=[])
            mesh_by_id[asset_id] = mesh
        return assets[asset_id]
    for node, mesh, pos, angle, scale, kind in placements:
        if mesh.name not in CATALOGUE:
            continue
        asset_id, name, category = CATALOGUE[mesh.name]
        register(asset_id,name,category,mesh)['sceneNodes'].append(node)
        instances.append(dict(node=node,assetId=asset_id,position=pos,yawDegrees=angle,scale=scale))
    for asset_id,name,category,mesh in variants:
        register(asset_id,name,category,mesh)
    for asset_id, asset in assets.items():
        mesh = mesh_by_id[asset_id]
        points = np.concatenate([p for p,n,c in mesh.polygons])
        asset['localBounds'] = dict(min=points.min(axis=0).round(5).tolist(),
                                    max=points.max(axis=0).round(5).tolist())
        save_glb(destination/asset['file'],[(mesh.name,mesh,[0,0,0],0,[1,1,1],'module')],asset_id)
    manifest=dict(schemaVersion='1.0',name='青溪茶埠模块库',units='meters',upAxis='Y',
                  origin='沿用场景节点的局部原点。坡道沿局部 +Z 升高，金库面朝局部 −Z；帆船和岸基以码头地面线为高程基准。',
                  layout='../layout.json',assets=list(assets.values()))
    (destination/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    layout['moduleManifest'] = 'modules/manifest.json'
    layout['moduleInstances'] = instances
