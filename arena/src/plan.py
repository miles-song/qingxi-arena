"""Orthographic plan raster from the GLB authoring geometry and play triggers."""
from functools import lru_cache
from PIL import Image, ImageDraw, ImageFont
from mesh import transform
import numpy as np
from pathlib import Path


def render_plan(scene,layout,path):
    k=2; w,h=1180,948; im=Image.new('RGB',(w*k,h*k),'#F2ECE0'); dr=ImageDraw.Draw(im)
    @lru_cache(None)
    def font(size,bold=False):
        name='msyhbd.ttc' if bold else 'msyh.ttc'
        files=[Path('C:/Windows/Fonts')/name,Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'),Path('DejaVuSans.ttf')]
        for f in files:
            try: return ImageFont.truetype(str(f),size*k)
            except OSError: pass
        return ImageFont.load_default()
    def label(x,y,s,size=15,color='#343C32',bold=False): dr.text((round(x*k),round(y*k)),s,fill=color,font=font(size,bold))
    def line(points,fill,width=1): dr.line([(round(x*k),round(y*k)) for x,y in points],fill=fill,width=round(width*k))
    def rect(x,y,x1,y1,fill): dr.rectangle((round(x*k),round(y*k),round(x1*k),round(y1*k)),fill=fill)
    def circle(x,y,r,fill,outline=None): dr.ellipse(((x-r)*k,(y-r)*k,(x+r)*k,(y+r)*k),fill,outline,width=2*k)
    map_width=layout['bounds']['maxX']-layout['bounds']['minX']
    ox,oy,ppu=464,522,750/map_width
    def xy(x,z): return ox+x*ppu,oy+z*ppu
    label(42,21,'青溪茶埠',40,bold=True); label(47,81,'QINGXI TEA WHARF   /   3V3',15); label(925,52,'关卡平面   /   01',18,bold=True)
    line([(43,112),(1135,112)],'#ACAD96')
    # Clip to a fixed square covering the playable island and its shoreline.
    mapimg=Image.new('RGB',(w*k,h*k),'#81A69A'); mp=ImageDraw.Draw(mapimg)
    faces=[]; light=np.array([-.34,.88,-.30]); baked={}
    for name,mesh,origin,angle,scale,tag in scene:
        if tag=='scenery' and name!='DockFoundations' and name!='OuterCreek': continue
        matrix=transform(angle,scale); inv=np.linalg.inv(matrix)
        for pts,n,hexcolor in mesh.polygons:
            if n[1]<.02: continue
            q=pts@matrix.T+origin; shade=.88+.16*max(0,np.dot(n@inv/np.linalg.norm(n@inv),light)); key=(hexcolor,round(shade,2))
            if key not in baked: baked[key]=tuple(np.clip(np.array(list(bytes.fromhex(hexcolor[1:])))*key[1],0,255).astype(int))
            coords=[tuple(v*k for v in xy(x,z)) for x,y,z in q]; height=float(q[:,1].mean())
            if tag=='walkable-ramp' and len(pts)==4 and np.ptp(pts[:,2])>8.9: height=.0001
            faces.append((height,coords,baked[key]))
    for _,coords,color in sorted(faces,key=lambda x:x[0]): mp.polygon(coords,fill=color)
    clip=(int(67*k),int(125*k),int(861*k),int(919*k)); im.paste(mapimg.crop(clip),clip[:2]); dr=ImageDraw.Draw(im)
    for p in layout['spawns']:
        x,y=xy(p['position'][0],p['position'][2]); circle(x,y,5.1,'#B96345' if p['team']=='north' else '#455D78','#FCF2CF')
    for o in layout['objectives']:
        x,y=xy(o['position'][0],o['position'][2]); line([(x-25,y-10),(x-25,y-18),(x-14,y-18)],'#342F29',2);line([(x+25,y+10),(x+25,y+18),(x+14,y+18)],'#342F29',2)
    for route,color in zip(layout['routes'],['#aa563a','#467148','#347c89']):
        pts=[xy(x,z) for x,_,z in route['centerline']]
        for (x,y),(nx,ny) in zip(pts,pts[1:]):
            length=np.hypot(nx-x,ny-y)
            for t in np.arange(0,length,11):
                f=t/length;end=min((t+5)/length,1)
                line([(x+(nx-x)*f,y+(ny-y)*f),(x+(nx-x)*end,y+(ny-y)*end)],color,2)
    for e in layout['encounters']:
        x,y=xy(e['center'][0],e['center'][2])
        text=e['label'];half=(len(text)*15+14)/2
        dr.rounded_rectangle(((x-half)*k,(y-12)*k,(x+half)*k,(y+12)*k),radius=5*k,fill='#344c43')
        label(x-half+7,y-10,text,15,'#fff7de',True)
    for g in layout['crosscuts']:
        x,y=xy(g['center'][0],g['center'][2])
        line([(x-14,y),(x+14,y)],'#fff2be',5)
        line([(x-14,y),(x+14,y)],'#a36425',2)
        for s in [-1,1]:line([(x+9*s,y-4),(x+14*s,y),(x+9*s,y+4)],'#a36425',2)
    label(904,150,'图例',24,bold=True); label(904,201,'北 ↑',20,bold=True)
    for i,(c,s) in enumerate([('#B96345','北队出生'),('#455D78','南队出生'),('#8E6848','双方金库'),('#8D9C62','草路'),('#5B7850','可穿行茶丛'),('#D9CAA5','石台与坡道'),('#B89A58','侧路资源')]):
        y=269+i*42; circle(915,y+11,7,c); label(938,y,s,16)
    line([(905,598),(1134,598)],'#BEBEAB'); label(905,621,f'{map_width} × {map_width} m',26,bold=True);label(905,675,'平台标高   +2.40 m',16);label(905,712,'坡道坡角   14.93°',16)
    line([(905,763),(925,763)],'#a36425',2)
    for tip,tail in [(905,910),(925,920)]:
        line([(tail,759),(tip,763),(tail,767)],'#a36425',2)
    label(936,751,'转线口  3.9 m',15,bold=True)
    line([(906,831),(906+10*ppu,831)],'#454D40',3)
    for x in (906,906+5*ppu,906+10*ppu):line([(x,827),(x,836)],'#454D40',2)
    label(905,849,'0',13);label(901+5*ppu,849,'5',13);label(893+10*ppu,849,'10 m',13)
    im.resize((w,h),Image.Resampling.LANCZOS).save(path,optimize=True)
