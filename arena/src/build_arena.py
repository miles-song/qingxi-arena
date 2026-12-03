"""Build Qingxi Tea Wharf meshes, machine-readable play layout and exact raster plan."""
import argparse, json, math
from pathlib import Path
from random import Random
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from mesh import Mesh, save_glb
from paving import PAVING_BEDDING, lay_courses
from wind_grass import grass_clump
from modules import CATALOGUE, tea_coin, damaged_vault, broken_vault, power_props, grass_mesh, write_modules
from wood_cover_layout import snapshot_wood_library, install_modules, rebind_environment, atomic_write, encode

ROOT=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--out',type=Path,default=ROOT/'dist')
parser.add_argument('--wood-modules',type=Path,default=ROOT/'dist/modules',
                    help='Published wood-cover-catalog.json and GLBs, or artist output modules beside meshes.json.')
args=parser.parse_args()
DIST=args.out.resolve(); DIST.mkdir(parents=True,exist_ok=True)
wood_library=snapshot_wood_library(args.wood_modules.resolve())
P={'grass':'#89964D','grassLight':'#A4AA68','sand':'#D8BC82','stone':'#D9CFB0','stoneDark':'#9E9275','stoneEdge':'#AA916A','wood':'#925E38','woodLight':'#B77E45','iron':'#4B4840','brass':'#B5964E','leaf':'#536D42','leaf2':'#718653','leafLight':'#8DA06A','bamboo':'#9AA86A','blue':'#455D78','blueLight':'#7588A2','red':'#B96345','redLight':'#D78962','water':'#769C92','cream':'#E7D9AF'}
placements=[]; layout={'schemaVersion':'1.0','scene':{'name':'QingxiTeaWharf','units':'meters','upAxis':'Y','origin':[0,0,0],'originDescription':'Ground plane at the center of the arena','forwardAxis':'+Z south','xAxis':'+X east','effectiveBounds':{'min':[-30,0,-30],'max':[30,2.4,30]}},'teams':{'north':{'color':'terracotta','scoreEnd':'north'},'south':{'color':'indigo','scoreEnd':'south'}},'spawns':[],'objectives':[],'surfaces':[],'colliders':[],'concealment':[],'resources':[],'routes':[]}

def place(name,m,xyz=(0,0,0),angle=0,scale=(1,1,1),kind='prop'):
    placements.append((name,m,list(map(float,xyz)),angle,list(map(float,scale)),kind))

def add_surface(id,cx,cz,w,d,level,color,kind,collider=True,*,visual_color=None):
    m=Mesh(id+'Mesh'); m.plate(0,0,level,w,d,visual_color or color); place(id,m,(cx,0,cz),kind='surface')
    layout['surfaces'].append({'id':id,'shape':'rectangle','center':[cx,level,cz],'size':[w,d],'walkable':True,'walkableTopY':level,'kind':kind,'material':color})
    if collider: layout['colliders'].append({'id':id+'-ground','shape':'box','center':[cx,level-.09,cz],'size':[w,.18,d],'role':'walkableGround','surfaceId':id})

def platform_mesh(name):
    m=Mesh(name); m.box(0,0,0,9,2.4,12,P['stoneEdge'],.12,0)
    lay_courses(m,Random(202),-4.5,4.5,-6,6,2.4,edging=.58)
    for x in (-4.35,4.35):
      for z in (-5.8,5.8): m.box(x,2.42,z,.22,.18,.22,P['wood'],.03)
    return m

def ramp_mesh(name):
    m=Mesh(name); z0=-4.5; z1=4.5
    m.face([(-4.5,0,z0),(4.5,0,z0),(4.5,2.4,z1),(-4.5,2.4,z1)],PAVING_BEDDING,(0,1,-.25))
    for x in (-4.5,4.5):
      m.face([(x,-.45,z0),(x,0,z0),(x,2.4,z1),(x,-.45,z1)],P['stoneEdge'],(1 if x>0 else -1,0,0))
    lay_courses(m,Random(110),-4.5,4.5,z0,z1,1.2,edging=.58,slope=2.4/9)
    return m

def vault_mesh(team):
    m=Mesh('TeaVault_'+team.title())
    lid=Mesh('TeaVaultLid_'+team.title())
    for x in (-1.06,1.06):
      for z in (-.77,.77): m.box(x,0,z,.38,.24,.33,P['wood'],.045)
    m.box(0,.16,0,2.70,.18,2.02,P['woodLight'],.09,.045)
    m.box(0,.31,0,2.56,1.18,1.93,P['wood'],.07)
    for j in range(6): m.box(-1.041+j*.416,.36,-.975,.399,1.06,.05,['#A66C43','#A16B42'][j%2])
    for x in (-.74,.74):
      m.box(x,.29,0,.16,1.23,1.999,P['iron'],.025)
      for y in (.49,1.30): m.rod((x,y,-1.014),(x,y,-1.045),.048,P['brass'],8)
    lid.box(0,1.43,0,2.76,.15,2.12,'#795136',.12,.045)
    lid.box(0,1.55,0,2.73,.34,2.08,P['woodLight'],.13,.15)
    lid.box(0,1.887,0,2.30,.036,1.69,P['cream'],.10,.012)
    lid.box(0,1.921,0,.61,.01,1.62,P['blue' if team=='south' else 'red'],.015)
    for x in (-1.16,1.16):
      for z in (-.84,.84):
        m.box(x,.23,z,.39,.28,.38,P['brass'],.045,.025)
        lid.box(x,1.54,z,.38,.18,.38,'#C7A365',.045,.035)
    m.rod((0,1.01,-.988),(0,1.01,-1.06),.30,P['brass'],16)
    m.rod((0,1.01,-1.06),(0,1.01,-1.075),.23,'#C3A15C',16)
    for x in (-.12,.12): m.rod((x*.2,.93,-1.085),(x*1.4,1.12,-1.085),.048,'#887549',5,.009)
    return m,lid

def crate_mesh(name):
    m=Mesh(name)
    # Fit the prototype's cedar slats, diagonal bracing and riveted corner
    # plates inside the existing 1.00 x .86 x 1.028 m visual envelope.
    m.box(0,.04,0,.91,.790,.89,'#71492e',.034,.022)
    boards=['#9c6a42','#ad7646','#976540','#a36d40']
    for side in (-1,1):
        for row,color in enumerate(boards):
            y=.114+row*.153
            m.box(0,y,side*.453,.89,.145,.028,color,.008,.005)
            m.box(side*.466,y,0,.027,.145,.89,boards[(row+1)%4],.008,.005)
        for y in (.062,.742):
            m.box(0,y,side*.477,.99,.073,.069,'#b07b4d',.014,.009)
            m.box(side*.468,y,0,.062,.073,.96,'#ab7546',.014,.009)
        # A thin rectangular timber brace, cut flush to the rails.
        z=side*.479
        m.face([(-.37,.139,z),(-.27,.139,z),(.37,.742,z),(.27,.742,z)],
               '#b88050',(0,0,side))
        for x in (-.435,.435):
            m.box(x,.115,side*.477,.077,.636,.034,'#ac784a',.012,.008)
            for y in (.066,.715):
                m.box(x,y,side*.498,.126,.124,.030,'#484a45',.016,.010)
                m.rod((x,y+.059,side*.507),(x,y+.059,side*.514),.012,'#989384',8)
    for i in range(5):
        m.box((i-2)*.185,.825,0,.177,.035,.904,boards[i%4],.010,.007)
    return m

def stall_mesh(team):
    m=Mesh('TeaStall_'+team.title())
    for x in (-1.45,1.45):
      for z in (-.67,.67): m.box(x,.03,z,.13,2.34,.13,P['wood'],.03)
    m.box(0,.06,0,2.95,1.16,1.49,P['woodLight'],.08,.06)
    for x in (-.99,0,.99):
      m.box(x,.17,-.756,.90,.91,.055,P['wood'],.03)
      for zz in (.38,.66,.94): m.box(x,zz,-.788,.81,.028,.024,'#AA7950')
    m.box(0,1.22,0,3.13,.13,1.62,P['wood'],.045,.04)
    m.box(-1.03,1.35,-.53,.48,.32,.37,P['woodLight'],.025,.02)
    canvas=P['blue' if team=='south' else 'red']
    def roof(z): return 2.32+(z+.9)*.15
    def panel(a,b,col,offset=0):
      m.face([(-1.65,roof(a)+offset,a),(1.65,roof(a)+offset,a),(1.65,roof(b)+offset,b),(-1.65,roof(b)+offset,b)],col,(0,1,0))
    panel(-.9,.9,canvas); panel(-.33,-.15,'#CCBA8D',.006)
    for z in (-.9,.9): m.box(0,roof(z)-.11,z,3.28,.12,.035,canvas,.015)
    return m


# World surfaces are coplanar in gameplay. The mm offsets prevent decal z-fighting.
layout['units']='meters'; layout['bounds']={'minX':-30,'maxX':30,'minZ':-30,'maxZ':30}
add_surface('ArenaGround',0,0,60,60,0,'#CEAF79','earth')
add_surface('CentralFlagstone',0,0,12,56,.004,'#AD9A7E','center-lane',False,visual_color=PAVING_BEDDING)

def collider(id,center,size,role='cover'):
    layout['colliders'].append(dict(id=id,shape='box',center=center,size=size,role=role))

def grass_band(id,x,z,count=3,axis='z',depth='deep'):
    targetHeight=1.72
    height=max(float(point[1]) for points,_,_ in grove.polygons for point in points)
    scale=(1.2,targetHeight/height,1.2)
    spacing=2.45
    nodes=[]
    for j in range(count):
        offset=(j-(count-1)/2)*spacing
        node=id+'Clump'+str(j)
        place(node,grove,(x+(offset if axis=='x' else 0),0,z+(offset if axis=='z' else 0)),90 if axis=='x' else 0,scale,'soft-cover')
        nodes.append(node)
    length=2.38*scale[2]+spacing*(count-1)
    width=2.75*scale[0]
    footprint=[length,width] if axis=='x' else [width,length]
    layout['concealment'].append(dict(id=id,nodes=nodes,center=[x,0,z],footprint=footprint,visualHeight=targetHeight,depth=depth,passThrough=True,shape='rectangle',collision='trigger'))

# Continuous walking slabs at the gates, market and flanking ramp approaches.
rng=np.random.default_rng(1129)
paving_rng=Random(1129)
paving=Mesh('CutLimestonePaving')
for za,zb in [(-28,-6.5),(6.5,28)]:
    lay_courses(paving,paving_rng,-6,6,za,zb,.004,slab=(1.82,1.13),edging=.61)
add_surface('MarketSquare',0,0,19,13,.011,'#AC997D','central-plaza',False,visual_color=PAVING_BEDDING)
lay_courses(paving,paving_rng,-9.5,9.5,-6.5,6.5,.011,edging=.58)
bedding=Mesh('LimestoneApproachBedding')
for xa,xb,toe in [(-24.5,-6,-20),(6,24.5,20)]:
    for za,zb in [(-21.9,-18.1),(18.1,21.9)]:
      bedding.plate((xa+xb)/2,(za+zb)/2,.005,xb-xa,zb-za,PAVING_BEDDING)
      lay_courses(paving,paving_rng,xa,xb,za,zb,.005,slab=(1.86,1.10))
    for za,zb in [(-18.1,-15),(15,18.1)]:
      bedding.plate(toe,(za+zb)/2,.005,9,zb-za,PAVING_BEDDING)
      lay_courses(paving,paving_rng,toe-4.5,toe+4.5,za,zb,.005,edging=.58)
place('PavedApproachBedding',bedding,kind='surface-detail')
place('LaidFlagstones',paving,kind='surface-detail')
# Preserve the scuff and scenery seeds from the original 492 pigment draws.
rng.integers(0,6,492)
# Single ground mesh for weathered paver chips and straw; all decorative decals are under 2 cm tall.
scuffs=Mesh('EarthMotes')
for i in range(920):
    x,z=rng.uniform(-29.8,29.8,2)
    if abs(x)<6.1 or (abs(x)<10 and abs(z)<7) or (abs(abs(z)-20)<2 and 6<abs(x)<24): continue
    w,h=rng.uniform(.06,.29),rng.uniform(.03,.12)
    scuffs.face([(x-w,.014,z),(x-w*.18,.014,z-h),(x+w,.014,z-.02),(x+w*.55,.014,z+h)],rng.choice(['#DCC18F','#C5A675','#C8AA7A','#D7B781']),(0,1,0))
place('EarthScuffs',scuffs,kind='surface-detail')
grove=grass_clump('CamelliaAndBamboo'); crate=crate_mesh('TeaChest'); terrace=platform_mesh('LimestoneQuay'); ramp=ramp_mesh('LimestoneIncline')
grass=grass_mesh()
coin=tea_coin()
power_crate,splinters,gem=power_props(crate)
variants=[('coin','方孔茶钱','掉落物',coin),
          ('power-crate-destroyed','能量箱 · 碎木','补给',splinters),
          ('power-crystal','可拾取的能量晶','掉落物',gem)]
layout['replaceables']=[]
# Layered stonework on the faces below the paving.
for side in (-1,1):
    x=side*4.507
    for j in range(3):
      for k in range(6):
        z=-5+k*2; y=.03+j*.78
        terrace.face([(x,y,z-.965),(x,y,z+.965),(x,y+.72,z+.965),(x,y+.72,z-.965)],['#B59B72','#BEA57C','#C4AC83'][(j+k)%3],(side,0,0))
# Retain the same creek and bank placement after moving ramp pigment to paving.py.
rng.integers(0,4,48)
# Both flanks use the same climb, grass breaks and cover. The play geometry
# is mirrored across X and Z; team colours are confined to the vault/apron.
def stone_wall(model,w,h,d):
    wall=Mesh(model+'Mesh');wall.box(0,0,0,w,h,d,'#ad9070',.12,.08);wall.box(0,h-.17,0,w+.04,.17,d+.04,'#ddc9a2',.12,.05)
    nx,nz=max(1,round(w/1.2)),max(1,round(d/1.2));rows=max(2,round(h/.53))
    for row in range(rows):
        for side in (-1,1):
            for i in range(nx):wall.box((i+.5)*w/nx-w/2,.045+row*(h-.22)/rows,side*(d/2-.007),w/nx-.045,(h-.22)/rows-.036,.022,['#c2ad87','#b6a180','#c9b58f'][(i+row)%3],.018,.018)
            for i in range(nz):wall.box(side*(w/2-.007),.045+row*(h-.22)/rows,(i+.5)*d/nz-d/2,.022,(h-.22)/rows-.036,d/nz-.045,['#b29e7d','#bda883','#c2ae89'][(i+row)%3],.014,.014)
    return wall

wall_specs=[('SpawnScreen',3,1.9,1.25),('QuayParapet',1.15,1.1,3.4),('LaneSpine',1.35,2.1,7.4),('LaneWing',4.9,2.1,1.3),('InnerSpine',1.35,1.86,9.6)]
walls={name:stone_wall(name,w,h,d) for name,w,h,d in wall_specs}
for name in ('LaneSpine','LaneWing','InnerSpine'):
    CATALOGUE[name+'Mesh']=(name.lower()+'-wall','石砌分路墙 · '+name,'掩体')
stall=stall_mesh('south')
for side,suffix in [(-1,'West'),(1,'East')]:
    x=side*20
    add_surface(suffix+'GrassLane',side*27.25,0,4.5,49,.003,'#a7aa6b','grass-flank',False)
    place(suffix+'Terrace',terrace,(x,0,0),kind='high-ground')
    layout['surfaces'].append(dict(id=suffix+'Terrace',shape='rectangle',center=[x,2.4,0],size=[9,12],kind='raised-side-lane',walkable=True,walkableTopY=2.4))
    collider(suffix+'RetainingWall',[x,1.2,0],[9,2.4,12],'walkablePlatform')
    for j,z in enumerate((-11.4,0,11.4)):
        grass_band(suffix+'OuterGrass'+str(j),side*27.25,z)
    place(suffix+'InnerSpine',walls['InnerSpine'],(side*10.5,0,0),kind='cover')
    collider(suffix+'InnerSpineCollision',[side*10.5,.93,0],[1.35,1.86,9.6])
    for sign,direction in [(-1,'North'),(1,'South')]:
        node=suffix+direction+'Ramp'; place(node,ramp,(x,0,sign*10.5),0 if sign<0 else 180,kind='walkable-ramp')
        corners=[[x-4.5,0,sign*15],[x+4.5,0,sign*15],[x+4.5,2.4,sign*6],[x-4.5,2.4,sign*6]]
        layout['surfaces'].append(dict(id=node,shape='incline',topVertices=corners,kind='ramp',width=9,run=9,rise=2.4,walkable=True))
        layout['colliders'].append(dict(id=node+'Collision',shape='rampPrism',topVertices=corners,role='walkableRamp',width=9,horizontalRun=9,rise=2.4,maxGradeDegrees=14.93))
        grass_band(suffix+direction+'ApproachGrass',side*18,sign*20.25,axis='x')
        for cx,cz,y,model in [(side*2.85,sign*19.3,0,'SpawnScreen'),(side*23.65,sign*2.8,2.4,'QuayParapet'),(side*10.5,sign*12.4,0,'LaneSpine'),(side*12.65,sign*15.45,0,'LaneWing')]:
            _,w,h,d=next(spec for spec in wall_specs if spec[0]==model)
            node=suffix+direction+model
            place(node,walls[model],(cx,y,cz),kind='cover')
            collider(node+'Collision',[cx,y+h/2,cz],[w,h,d])
        node=suffix+direction+'TeaStall';sx=side*3;sz=sign*10.5
        place(node,stall,(sx,0,sz),0 if sign>0 else 180,kind='cover')
        collider(node+'Counter',[sx,.675,sz],[3.13,1.35,1.62]);collider(node+'Canopy',[sx,2.45,sz],[3.3,.16,1.8],'overhead')
        node=suffix+direction+'PowerCrate';pos=[side*13.2,0,sign*11.2]
        place(node,power_crate,pos,kind='breakable');collider(node+'Collision',[pos[0],.6765,pos[2]],[1.25,1.353,1.348],'breakable')
        layout['replaceables'].append(dict(node=node,position=pos,yawDegrees=0,initialState='intact',colliderId=node+'Collision',states={'intact':dict(assetId='power-crate-intact',collisionEnabled=True),'destroyed':dict(assetId='power-crate-destroyed',collisionEnabled=False,drops=[dict(assetId='power-crystal',localPosition=[0,.29,0],interactionRadius=.95)])}))
    pad=Mesh('StampedBronzeTeaSeal');pad.rod((0,.012,0),(0,.09,0),1.05,'#A68A52',12);pad.rod((0,.09,0),(0,.13,0),.82,'#D2B579',12)
    for sign in (-1,1):pad.face([(0,.14,.35),(sign*.42,.14,.07),(sign*.49,.14,-.38),(sign*.18,.14,-.24)],'#637A58',(0,1,0))
    place(suffix+'ResourcePad',pad,(x,2.4,0),kind='resource')
    layout['resources'].append(dict(id=suffix+'SideTeaToken',position=[x,2.53,0],type='tea-token',interactionRadius=1.3,route=suffix.lower()+'-side'))
for sign,direction in [(-1,'North'),(1,'South')]:
    name=direction+'MarketFreight';w=3;h=1.32;d=1.24
    for k in range(3):place(name+'Crate'+str(k),crate,((k-1)*w/3,0,sign*4),0,(w/3/.95,h/.86,d/.9),'cover')
    collider(name+'Collision',[0,h/2,sign*4],[w,h,d])

# Two identical hand-built cedar strongboxes, opposite spawn/safe-zone colors.
for sign,team in [(-1,'north'),(1,'south')]:
    tc=P['red'] if sign<0 else P['blue']; a=180 if sign<0 else 0; z=sign*27
    base,lid=vault_mesh(team)
    m=Mesh(base.name); m.polygons.extend(base.polygons); m.polygons.extend(lid.polygons)
    place(team.title()+'Vault',m,(0,.02,z),a,kind='objective')
    stem='vault-'+team+'-'
    label='北队金库' if team=='north' else '南队金库'
    variants.extend([(stem+'damaged',label+' · 受损','目标',damaged_vault(base,lid,team,coin)),
                     (stem+'destroyed',label+' · 破碎','目标',broken_vault(tc,coin,'BrokenVault_'+team))])
    layout['replaceables'].append(dict(node=team.title()+'Vault',position=[0,.02,z],yawDegrees=a,
        initialState='intact',colliderId=team+'VaultCollision',states={
            'intact':dict(assetId=stem+'intact',collisionEnabled=True),
            'damaged':dict(assetId=stem+'damaged',collisionEnabled=True),
            'destroyed':dict(assetId=stem+'destroyed',collisionEnabled=False,
                drops=[dict(assetId='coin',localPosition=[dx,0,-1.6],interactionRadius=.65) for dx in (-.65,0,.65)])}))
    collider(team+'VaultCollision',[0,.985,z],[2.75,1.93,2.12],'objective')
    layout['objectives'].append(dict(id=team+'Vault',team=team,position=[0,.02,z],facing='toward-center',footprint=[2.75,2.12],height=1.93,interactionRadius=2.1,kind='cashbox-vault'))
    # Cedar posts pushed well behind the three spawn coordinates.
    flag=Mesh(team+'Pennants'); flag.box(0,0,0,.15,3.75,.15,'#845E43',.025); flag.rod((0,3.59,0),(.92,3.59,0),.05,'#A38657',7)
    flag.face([(.18,3.51,0),(.88,3.51,0),(.85,2.12,.10),(.52,2.37,.08),(.18,2.12,.05)],tc,(0,0,1))
    for xx in (-4.5,4.5): place(team+'Banner'+str(xx),flag,(xx,0,sign*28.7),a,kind='landmark')
    for i,x in enumerate((-3.0,0,3.0),1):
      layout['spawns'].append(dict(id=team+'Spawn'+str(i),team=team,position=[x,0,sign*23.0],facingYaw=0 if sign<0 else 180,forward=[0,0,-sign]))
    layout.setdefault('spawnZones',[]).append(dict(id=team+'ProtectedApron',team=team,center=[0,0,sign*23.2],size=[11,4.4],type='spawnProtectionTrigger',protectionEndsOnExit=True))

layout['routes']=[
 dict(id='central',label='茶市争夺线',width=9,centerline=[[0,0,-23],[0,0,-12],[0,0,-6.5],[3,0,-4],[3,0,4],[0,0,6.5],[0,0,12],[0,0,23]],surfaces=['CentralFlagstone','MarketSquare']),
 dict(id='west-side',label='西埠高台线',width=9,centerline=[[-20,0,-24],[-20,0,-15],[-20,2.4,-6],[-20,2.4,6],[-20,0,15],[-20,0,24]],surfaces=['WestNorthRamp','WestTerrace','WestSouthRamp'],grassBypass=[[-27.25,0,-23],[-27.25,0,23]]),
 dict(id='east-side',label='河埠高台线',width=9,centerline=[[20,0,-24],[20,0,-15],[20,2.4,-6],[20,2.4,6],[20,0,15],[20,0,24]],surfaces=['EastNorthRamp','EastTerrace','EastSouthRamp'],grassBypass=[[27.25,0,-23],[27.25,0,23]])]
layout['encounters']=[dict(id='west-ambush',label='西台交火口',center=[-20,2.4,0],width=6),dict(id='market',label='茶市争夺口',center=[0,0,0],width=9),dict(id='east-overlook',label='东台交火口',center=[20,2.4,0],width=6)]
layout['crosscuts']=[dict(id=name+end,label=label,center=[x,0,sign*6.75],width=3.9,fromLane=name,toLane='central') for name,x,label in [('west-side',-10.5,'西埠转中'),('east-side',10.5,'东埠转中')] for sign,end in [(-1,'North'),(1,'South')]]
layout['navigation']={'agentRadius':.35,'agentHeight':1.8,'maxWalkableSlopeDegrees':20,'stepHeight':.35,'coordinateOrder':'[x,y,z]','rotation':'180-degree around Y','spawnYawConvention':'degrees from +Z around +Y','boundaryMode':'clamp capsule center inside horizontal bounds','roles':{'cover':'solid','objective':'solid','overhead':'ceiling','walkableGround':'floor','walkablePlatform':'solid with walkable top','walkableRamp':'triangulate the four ordered topVertices; solid below the slope'}}
# Water, layered stone embankments, riverside buildings and moored tea ferries.
water=Mesh('ArticulatedCreek'); water.plate(0,0,-1.45,100,100,'#729E94')
for i in range(700):
    x,z=rng.uniform(-48.8,48.8,2)
    if max(abs(x),abs(z))<30: continue
    w=rng.uniform(.3,2.1); h=rng.uniform(.025,.13)
    water.face([(x-w,-1.43,z),(x-w*.4,-1.43,z-h),(x+w,-1.43,z),(x+w*.27,-1.43,z+h)],rng.choice(['#83ACA1','#91B3A4','#719C91']),(0,1,0))
place('OuterCreek',water,kind='scenery')
quay=Mesh('IslandAndMasonry'); quay.box(0,-1.5,0,60,1.497,60,'#B09774',.18)
for sign in (-1,1):
    for j in range(30):
      t=-29+j*2
      for y,k in [(-.44,0),(-1.01,1)]:
        c=['#AE9572','#AB9071','#B9A07B','#B59C75'][(j+k)%4]
        quay.box(sign*30.03,y,t,.11,.52,1.94,c,.02); quay.box(t,y,sign*30.03,1.94,.52,.11,c,.02)
      if j%2==0:
        for x,z in [(sign*30.14,t),(t,sign*30.14)]:
          quay.rod((x,-1.45,z),(x,.30,z),.19,'#896346',8); quay.rod((x,.07,z),(x,.17,z),.197,'#5F584B',8)
place('DockFoundations',quay,kind='scenery')
# Stylised waterside storehouses, with pitched roofs, roof tiles, windows and braced shutters.
house=Mesh('JiangnanTeaWarehouse'); house.box(0,-.62,0,7,.65,4.6,'#968970',.22); house.box(0,0,0,6.4,3.7,4.0,'#D8C8A6',.12)
for z in (-2.025,2.025):
    for x in (-2.65,-1.32,0,1.32,2.65): house.box(x,.12,z,.105,3.5,.12,'#886C52')
    for x in (-2.05,0,2.05):
      house.box(x,1.37,z,1.05,1.20,.16,'#635F52',.05)
      for xx in (-.24,.24): house.box(x+xx,1.39,z*1.02,.045,1.14,.10,'#AD9470')
for sign in (-1,1):
    roof=[(-3.72,3.55,sign*2.62),(3.72,3.55,sign*2.62),(3.53,5.12,0),(-3.53,5.12,0)]
    house.face(roof,'#495B5B',(0,1,sign)); house.rod(roof[0],roof[1],.11,'#485456',6)
    for x in np.arange(-3.48,3.5,.38): house.rod((x,3.61,sign*2.60),(x,5.16,0),.045,'#657372',5)
for x in (-3.18,3.18): house.face([(x,3.69,-2),(x,5.02,0),(x,3.69,2)],'#E4D6B6',(x,0,0))
house.rod((-3.8,5.15,0),(3.8,5.15,0),.145,'#566464',8)
for i,(x,z,a) in enumerate([(-25,-37,0),(-15,-38,0),(6,-37,0),(18,-37,0),(37,-19,90),(-38,2,90),(-38,13,90),(-16,38,180),(8,38,180),(21,38,180),(37,19,90)]):
    place('RiversideStorehouse'+str(i),house,(x,0,z),a,kind='scenery')
boat=Mesh('TeaFerry'); boat.rings([[(x,-1.31,z) for x,z in [(-.53,-2.1),(.53,-2.1),(.71,1.25),(0,2.6),(-.71,1.25)]],[(x,-.70,z) for x,z in [(-.72,-2.55),(.72,-2.55),(.98,1.4),(0,3.1),(-.98,1.4)]]],'#855F42'); boat.box(0,-.70,0,1.4,.09,4.1,'#BA945F',.21); boat.rod((0,-.65,0),(0,3.68,0),.07,'#7C5B42',8)
for j in range(4):
    z=.08; lo=-.12+j*.89; hi=lo+.87; w=1.7-.18*j
    boat.face([(.08,lo,z),(w+.19,lo+.11,z+.18),(w,hi,z+.24),(.08,hi+.08,z)],'#DCCCA0',(0,0,1))
    boat.rod((.04,lo,z),(w+.22,lo+.11,z+.18),.037,'#A58760',6)
for i,(x,z,a) in enumerate([(-33,-14,11),(31.8,9,170),(17,-32.4,92)]): place('CargoSampan'+str(i),boat,(x,0,z),a,kind='scenery')
# Ground under peripheral houses and the wooded skyline frames a third-person camera.
bank=Mesh('Riverbank'); bank.box(0,-1.3,0,65,.78,20,'#94A277',1.2,.2)
for i,(x,z,a) in enumerate([(0,-46,0),(0,46,180),(46,0,90),(-46,0,90)]): place('FarBank'+str(i),bank,(x,0,z),a,kind='scenery')
tree=Mesh('TeaHillsideTree'); tree.rod((0,-.57,0),(0,3.6,0),.21,'#846E4D',7,.13)
for x,y,z,r in [(-.9,2.4,0,1.75),(.8,3.2,-.2,1.86),(-.2,4.3,.2,1.58)]:
    tree.rings([[(x+r*f*math.cos(2*math.pi*k/8),y+dy,z+r*f*math.sin(2*math.pi*k/8)) for k in range(8)] for dy,f in [(-.8,.58),(0,1),(.8,.78),(1.45,.26)]],['#788D68','#81936B','#94A475'][int(y)-2])
for i in range(72):
    side=i%4; x=float(rng.uniform(-42,42)); z=float(rng.uniform(39.6,47)); x,z=[(x,z),(x,-z),(z,x),(-z,x)][side]; size=float(rng.uniform(.75,1.32)); place('BankWillow'+str(i),tree,(x,0,z),float(rng.uniform(0,360)),(size,size,size),'scenery')

layout['navigation']['roles']['breakable']='solid while the current state enables collision'
write_modules(DIST,placements,layout,variants)
layout=install_modules(DIST,layout,wood_library)
node_extras={instance['node']:{'assetId':instance['assetId']} for instance in layout['moduleInstances']}
for item in layout['replaceables']:
    for node in item.get('nodes',[item['node']]):
        node_extras[node].update(initialState=item['initialState'],colliderId=item['colliderId'],
                                 stateAssets={k:v['assetId'] for k,v in item['states'].items()})
        if node!=item['node']:
            node_extras[node]['replaceableId']=item['node']
save_glb(DIST/'arena.glb',placements,'QingxiTeaWharf',node_extras)
layout['glb']={'file':'arena.glb','rootNode':'QingxiTeaWharf','rootTransform':'identity','coordinateUnits':'meters'}
layout_bytes=encode(layout)
rebind_environment(DIST,layout_bytes)
atomic_write(DIST/'layout.json',layout_bytes)
from plan import render_plan
render_plan(placements,layout,DIST/'topdown.png')

