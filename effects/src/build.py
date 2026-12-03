"""Editable, metre-scale meshes for the four Qingxi hero kits. +Z is forward."""
from math import sin, cos, pi
from pathlib import Path
import sys
import numpy as np

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE.parent / 'arena/src'))
from mesh import Mesh, save_glb

TAU = 2*pi
GOLD, LIGHT, INK = 'f6b849', 'fff2ba', '935225'
LEAF, MINT, STEM = '91be63', 'daf1aa', '507d42'
PLUM, PURPLE, LILAC = '583262', '9353b4', 'd8a1de'


def lathe(mesh, profile, color, center=(0,0,0), axis='y', n=16, palette=None):
    rings=[]
    for h,r in profile:
        coords=[]
        for i in range(n):
            a=TAU*i/n
            x,z=r*cos(a),r*sin(a)
            p={'x':(h,x,z),'y':(x,h,z),'z':(x,z,h)}[axis]
            coords.append(np.array(p)+center)
        rings.append(coords)
    mesh.rings(rings,color,palette)


def ellipsoid(mesh, center, scale, color, n=12):
    rings=[]
    for j in range(7):
        lat=-pi*.49+pi*.98*j/6
        rings.append([np.array(center)+np.array(scale)*(cos(lat)*cos(TAU*i/n),sin(lat),cos(lat)*sin(TAU*i/n)) for i in range(n)])
    mesh.rings(rings,color)


def annulus(mesh, radius, width, color, *, y=0, arc=TAU, start=0, plane='floor', rise=0, z=0, steps=32):
    def point(a,r,t):
        x,b=r*cos(a),r*sin(a)
        return (x,y+rise*t,b+z) if plane=='floor' else (x,y+b,z+rise*t)
    for i in range(steps):
        t,u=i/steps,(i+1)/steps
        a,b=start+arc*t,start+arc*u
        pts=[point(a,radius,t),point(b,radius,u),point(b,radius-width,u),point(a,radius-width,t)]
        mesh.face(pts,color,(0,1,0) if plane=='floor' else (0,0,1))


def leaf(mesh, base, tip, width, color=LEAF):
    a,b=np.array(base),np.array(tip)
    d=b-a
    side=np.cross(d,[0,0,1]); side=side/np.linalg.norm(side)*width
    m=(a+b)*.5
    ridge=m+np.array((0,0,width*.45))
    for p,q,c in [(a,m+side,color),(m+side,b,color),(b,m-side,STEM),(m-side,a,STEM)]:
        mesh.face([p,q,ridge],c,(0,0,1))


def flask(m):
    lathe(m,[(-.125,.034),(-.116,.067),(-.07,.09),(.011,.098),(.057,.071),(.075,.045),(.105,.037)],PLUM,palette=[PLUM,'734184',PURPLE,'77468a'])
    lathe(m,[(-.068,.092),(-.048,.096)],'915d3d'); lathe(m,[(.067,.051),(.078,.05)],'edbe77')
    lathe(m,[(.079,.036),(.13,.037),(.133,.045),(.15,.045)],'e1c9aa'); lathe(m,[(.151,.031),(.174,.035)],'96613b')
    ellipsoid(m,(-.055,.005,.064),(.013,.024,.012),'deb2df')


def barrel(m):
    profile=[(-.32,.185),(-.28,.224),(-.13,.252),(0,.262),(.13,.252),(.28,.224),(.32,.185)]
    lathe(m,profile,'94613e',axis='x',palette=['875332','ac7848','95623b','c08a56'])
    for x,r in [(-.265,.235),(-.14,.256),(.14,.256),(.265,.235)]:
        lathe(m,[(x-.013,r),(x+.013,r)],'754c3d' if abs(x)<.2 else 'a26c50',axis='x')
    for x in [-.324,.324]:
        lathe(m,[(x-.002,.16),(x+.002,.16)],'c38e5e',axis='x'); s=1 if x>0 else -1
        for y in [-.07,.015,.095]:
            m.rod((x+s*.004,y,-(.16**2-y**2)**.5),(x+s*.004,y,(.16**2-y**2)**.5),.003,'865836')


def puddle(m):
    n=56
    for j,(sz,y,col) in enumerate([(1,.008,PLUM),(.92,.012,PURPLE),(.74,.016,'aa75bf')]):
        for i in range(n):
            points=[(0,y,0)]
            for k in [i,i+1]:
                a=TAU*k/n
                r=sz*(.9+.085*cos(3*a)+.055*sin(5*a)+.03*cos(9*a))
                points.append((r*cos(a),y,r*.86*sin(a)))
            m.face(points,col,(0,1,0))
    for i in range(9):
        a=i*2.4; r=.21+(i%4)*.12; b=.025+.009*(i%3)
        ellipsoid(m,(r*cos(a),.025,r*.8*sin(a)),(b,b*.7,b),LILAC)


def splash(m, colors, size=1):
    for i in range(10):
        a=i*2.4; s=size*(.17+.045*(i%4)); h=size*(.13+.1*((i+1)%3))
        p=(s*cos(a),.018,s*sin(a)); q=((s+.12*size)*cos(a),h,(s+.12*size)*sin(a))
        m.rod(p,q,.065*size,colors[i%len(colors)],6,.012*size)
        ellipsoid(m,(q[0]*1.08,h+.048*size,q[2]*1.08),(.027*size,.036*size,.027*size),colors[(i+1)%len(colors)])


def shock(m, heavy=False):
    base=.46 if heavy else .24
    for k in range(3):
        annulus(m,base*(1-.19*k),base*.09,[LIGHT,GOLD,'f28744'][k],plane='face',z=.08+k*.08,
                arc=(1.79-.1*k)*pi,start=.6+1.7*k)
    for i in range(9):
        a=TAU*i/9; s=base*(1+.25*(i%3))
        m.rod((base*.58*cos(a),base*.58*sin(a),.03),(s*cos(a),s*sin(a),.28),.023,LIGHT if i%2 else GOLD,4,.002)


def guard(m):
    # A shallow, open hex lattice bows forward across crossed forearms.
    for column, rows in [(-1,2),(0,3),(1,2)]:
        for row in range(rows):
            x=column*.246; y=(row-(rows-1)/2)*.282; z=.12-.62*x*x
            corners=[(x+.159*cos(TAU*i/6),y+.159*sin(TAU*i/6),z) for i in range(6)]
            for i in range(6): m.rod(corners[i],corners[(i+1)%6],.009,GOLD if row%2 else LIGHT,5)


def speed(m):
    for i in range(7):
        x=(-1)**i*(.12+.09*(i%3)); y=.08+.065*(i%4)
        m.rod((x,y,-.08),(x*1.28,y+.02,-.58-.15*(i%3)),.027,LIGHT if i%2 else GOLD,4,.002)


def bolt(m, hot=False):
    width=.113 if hot else .064
    lathe(m,[(-.38,.002),(-.12,width*.8),(.035,width),(.14,.012)],'ffab3b',axis='z',palette=['ffb43b','fff4a3','fc7834','ffe978'])
    annulus(m,width*1.45,.014,'ffcd63',plane='face',z=-.08)
    if hot: annulus(m,width*1.85,.02,'fa7e4b',plane='face',z=-.2)


def ribbon_helix(m, length, radius, turns, width, color, phase=0, steps=180):
    """A narrow open ribbon that winds around an axial energy core."""
    previous = None
    for i in range(steps + 1):
        t = i / steps
        angle = phase + TAU * turns * t
        radial = np.array((cos(angle), sin(angle), 0))
        tangent = np.array((-sin(angle), cos(angle), 0))
        center = radial * radius + np.array((0, 0, length * t))
        left = center - tangent * width * .5
        right = center + tangent * width * .5
        if previous is not None:
            p, q = previous
            outward = radial
            m.face([p, left, right, q], color, outward)
        previous = (left, right)


def palm_pulse(m):
    """A short cyan-white palm laser segment, authored along local +Z."""
    lathe(m,[(0,.004),(.035,.021),(.13,.020),(.82,.014),(.97,.006),(1.0,.002)],
          'f4ffff',axis='z',palette=['ffffff','e7ffff','a8faff','eefeff'])
    ribbon_helix(m, .98, .033, 2.4, .012, '65dcff', phase=0)
    ribbon_helix(m, .98, .033, 2.4, .010, 'b0f7ff', phase=pi)
    annulus(m,.061,.009,'b5f8ff',plane='face',z=.035,steps=16)


def jet(m):
    for i in range(5):
        a=TAU*i/5; x=.067*cos(a); y=.061*sin(a)
        m.rod((x,y,0),(x*1.5,y*1.8,-.33-.10*(i%3)),.05,'70cbd1' if i%2 else 'f3b057',6,.002)
    lathe(m,[(-.55,.002),(-.14,.063),(0,.037)],'fff4bb',axis='z')


def beam_core(m):
    length=15
    rings, segments=52,20
    previous=[]
    for row in range(rings+1):
        t=row/rings
        envelope=.20+.80*min(1,t/.075)
        envelope*=.77+.23*(.5+.5*sin(t*TAU*2.2+.4))
        center=np.array((.055*sin(t*TAU*1.7),.045*sin(t*TAU*2.9+.7),length*t))
        radius=.23*envelope*(1+.13*sin(t*TAU*6)+.07*sin(t*TAU*15+.3))
        ring=[]
        for i in range(segments):
            angle=TAU*i/segments
            wobble=1+.12*sin(angle*3+t*TAU*4)+.07*cos(angle*5-t*TAU*7)
            ring.append(center+np.array((cos(angle),sin(angle),0))*radius*wobble)
        if previous:
            for i in range(segments):
                j=(i+1)%segments
                palette=['fff4bd','fffef1','ffe59a','ffb344']
                color=palette[(i+row//4)%len(palette)]
                pts=[previous[i],ring[i],ring[j],previous[j]]
                m.face(pts,color,np.mean(pts,axis=0)-center)
        previous=ring

def beam_tongues(m):
    length=15
    # Separate broad, uneven sheets tumble around the hot core. Their unequal
    # pitch and width leave visible daylight gaps instead of a regular cage.
    tongues=[
        (0.0,1.85,.15,'ff9d2f'), (1.7,-1.25,.22,'ffcc55'),
        (3.0,1.42,.18,'f36c22'), (4.45,-2.08,.13,'ffb13e'),
        (5.25,.94,.24,'ffd96a'), (2.15,-1.63,.12,'e95a20'),
    ]
    for phase,turns,width,color in tongues:
        last=None
        steps=86
        for i in range(steps+1):
            t=i/steps
            growth=.12+.88*min(1,t/.11)
            angle=phase+TAU*turns*t+.58*sin(TAU*(3.1*t)+phase)+.24*sin(TAU*8.7*t+phase*.7)
            radial=np.array((cos(angle),sin(angle),0))
            tangent=np.array((-sin(angle),cos(angle),0))
            edge=1+.16*sin(TAU*5.2*t+phase)+.08*cos(TAU*12*t-phase)
            radius=.34+.10*sin(TAU*2.4*t+phase)+.11*sin(TAU*7*t+phase*.4)
            center=radial*radius*growth+np.array((.06*sin(TAU*2*t+phase),.05*cos(TAU*3*t-phase),length*t))
            half=width*(.42+.58*(.5+.5*sin(TAU*4*t+phase)))*edge*growth
            left=center-tangent*half
            right=center+tangent*half
            if last is not None:
                p,q=last
                m.face([p,left,right,q],color,radial)
            last=(left,right)

def beam_tips(m):
    # Uneven hot tongues break the silhouette at the leading front.
    for i in range(9):
        angle=TAU*i/9+.17*sin(i*5.3)
        radial=(cos(angle),sin(angle),0)
        tangent=(-sin(angle),cos(angle),0)
        start=np.array(radial)*(.24+.04*(i%3))+np.array((0,0,14.47-.07*(i%4)))
        end=np.array(radial)*(.48+.13*(i%4))+np.array((.025*tangent[0],.02*tangent[1],15.0-.045*(i%5)))
        m.rod(start,end,.038 if i%3 else .055,['ffaf37','ff7425','ffd05b'][i%3],6,.002)


def beam(m):
    beam_core(m); beam_tongues(m); beam_tips(m)


def beam_wall_flare(m):
    ellipsoid(m,(0,0,.02),(.34,.34,.21),'fff1b1',n=16)
    colors=('ffe28a','ffae39','ff7226','ffd45a')
    for i in range(24):
        angle=TAU*i/24+.12*sin(i*4.7)
        radius=.21+.07*(i%4)
        z=-.06+.035*(i%5)
        start=(radius*cos(angle),radius*sin(angle),z)
        reach=.43+.13*(i%5)
        end=(reach*cos(angle),reach*sin(angle),z+.12*sin(i*2.1))
        m.rod(start,end,.043 if i%3 else .059,colors[i%len(colors)],6,.002)
        if i%4==0:
            ellipsoid(m,end,(.035,.045,.05),colors[(i+1)%len(colors)],n=8)


def bell(m):
    lathe(m,[(-.068,.082),(-.045,.075),(.014,.054),(.047,.036),(.057,.018)],'c89849',palette=['b98240','e6b858','f6d58a'])
    lathe(m,[(-.067,.084),(-.055,.084)],'f1cf80'); ellipsoid(m,(0,-.072,0),(.023,.027,.023),'6b5537')
    m.rod((0,.055,0),(0,.125,0),.012,'735337'); leaf(m,(0,.106,0),(.062,.14,.006),.016)


def bean(m,heal=False):
    ellipsoid(m,(0,0,0),(.077,.047,.046),'b2d75c' if heal else '90b359')
    m.rod((-.033,.039,0),(.036,.039,.004),.005,'f7eda5')
    if heal:
        leaf(m,(-.038,.02,0),(-.094,.105,0),.023); leaf(m,(-.039,.02,0),(.002,.097,0),.022,'b0d579')


def garden(m,small=False):
    for j in range(1 if small else 6):
        a=j*TAU/6; x=0 if small else .65*cos(a); z=0 if small else .5*sin(a); h=.28 if small else .54+.13*(j%3)
        prev=np.array([x,.016,z]); ellipsoid(m,(x,.02,z),(.14,.045,.12),'7e7550')
        for i in range(1,7):
            t=i/6; p=np.array([x+.075*sin(t*pi*2+a)*t,h*t,z+.04*sin(t*pi+a)])
            m.rod(prev,p,.024*(1-t*.55),STEM,7); prev=p
            if i in (2,3,5,6):
                s=(-1)**(i+j); tip=p+np.array([s*(.115+.02*(i%2)),.11,.022]); leaf(m,p,tip,.043,MINT if i==6 else LEAF)
            if not small and i in (3,5):
                ellipsoid(m,p+np.array([.027,-.075,.01]),(.031,.088,.029),'b7cc72')
        if not small:
            for k in range(5):
                b=k*TAU/5; ellipsoid(m,prev+(.04*cos(b),.017,.04*sin(b)),(.032,.022,.032),'f3deb0')
            ellipsoid(m,prev+(0,.031,0),(.028,.024,.028),'efb35b')
    if not small:
        for x in [-.52,.52]: m.rod((x,.016,-.04),(x*.95,1.02,-.01),.023,'a17e54')
        for y in [.45,.85]: m.rod((-.63,y,-.012),(.63,y+.025,-.012),.025,'ab8759')


def wave(m,color):
    annulus(m,.83,.035,color, y=.026); annulus(m,.75,.012,color,y=.028,arc=1.57*pi,start=.6)
    for i in range(8):
        a=TAU*i/8; m.rod((.85*cos(a),.033,.85*sin(a)),(.92*cos(a),.034,.92*sin(a)),.012,color,5,.003)


def broken(m):
    splash(m,(PLUM,PURPLE,LILAC),1.22)
    for i in range(8):
        a=i*TAU/8; r=.19+.035*(i%3)
        m.rod((r*cos(a),.034,r*sin(a)),((r+.16)*cos(a),.21+.08*(i%3),(r+.16)*sin(a)),.066,'a37550' if i%2 else '744832',4,.028)


ASSETS={
 'fist-hit':('拳风','impact',shock), 'serious-shock':('认真拳冲击环','impact',lambda m:shock(m,True)),
 'charge-streak':('冲刺气流','ongoing',speed),
 'dust':('踏地尘屑','impact',lambda m:splash(m,('b3a588','dbccac','eee0c4'),.64)),
 'palm-bolt':('掌炮短脉冲','projectile',palm_pulse),'heat-bolt':('排热弹','projectile',lambda m:bolt(m,True)),
 'jet':('短喷焰','ongoing',jet),'beam':('焚烧光束','ongoing',beam),'muzzle':('掌炮火花','impact',lambda m:shock(m)),
 'bottle':('紫酒瓶','projectile',flask),'pool':('紫酒滩','ongoing',puddle),'spill':('酒液飞溅','impact',lambda m:splash(m,(PLUM,PURPLE,LILAC))),
 'pool-tick':('酒滩脉冲','impact',lambda m:wave(m,'dbc0ed')),'cask':('橡木酒桶','projectile',barrel),'cask-break':('酒桶裂片','impact',broken),
 'seed':('弹豆','projectile',bean),'remedy':('回春芽豆','projectile',lambda m:bean(m,True)),
 'bell':('问路铜铃','equipment',bell),'reveal':('侦察声环','ongoing',lambda m:wave(m,'e8ba64')),
 'heal':('回春叶光','impact',lambda m:splash(m,(LEAF,MINT,'f4d98b'),.79)),
 'sprout':('新苗','ongoing',lambda m:garden(m,True)),'garden':('开花豆架','ongoing',garden),
}


SIJIDOU_SCULPTS = ('seed','remedy','bell','sprout','garden')


def generate_sijidou_props(dest, blender=None):
    """Retain the published Blender bakes, or evaluate the authoring source on request."""
    from shutil import copyfile, which
    from tempfile import TemporaryDirectory
    import subprocess

    if not blender and all((dest/(name+'.glb')).is_file() for name in SIJIDOU_SCULPTS):
        return
    executable=blender or which('blender')
    if not executable:
        raise RuntimeError('Building the five Sijidou props requires Blender. Pass --blender with its executable path.')
    with TemporaryDirectory(prefix='qingxi-sijidou-props-') as temporary:
        subprocess.run([executable,'--background','--factory-startup','--python-exit-code','3',
                        '--python',str(BASE/'src/sijidou_props_blender.py'),'--','--out',temporary],check=True)
        for name in SIJIDOU_SCULPTS:
            file=name+'.glb'
            copyfile(Path(temporary)/file,dest/file)


def generate(blender=None):
    dest=BASE/'models'; dest.mkdir(exist_ok=True)
    generate_sijidou_props(dest,blender)
    for name,(_,kind,build) in ASSETS.items():
        if name in SIJIDOU_SCULPTS: continue
        if name=='beam':
            core=Mesh('beam-core'); beam_core(core)
            tongues=Mesh('beam-tongues'); beam_tongues(tongues)
            tips=Mesh('beam-tips'); beam_tips(tips)
            flare=Mesh('beam-wall-flare'); beam_wall_flare(flare)
            placements=[
                ('beam-core',core,(0,0,0),0,(1,1,1),kind),
                ('beam-tongues',tongues,(0,0,0),0,(1,1,1),kind),
                ('beam-tips',tips,(0,0,0),0,(1,1,1),kind),
                ('beam-wall-flare',flare,(0,0,14.72),0,(1,1,1),'impact'),
            ]
        else:
            mesh=Mesh(name); build(mesh)
            placements=[(name,mesh,(0,0,0),0,(1,1,1),kind)]
        save_glb(dest/(name+'.glb'),placements,name+'-root')


if __name__=='__main__':
    from argparse import ArgumentParser
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--blender',help='Executable for rebaking the five sculpted Sijidou props.')
    generate(parser.parse_args().blender)
    from timeline import build_manifest
    build_manifest()
