"""Bind character-authored markers to fully seekable effect instances at 60 fps."""
import json
from build import ASSETS, BASE, sys
sys.path.insert(0, str(BASE.parent / 'characters/src'))
from motion import animations, FPS

SEED_GRIP = [0, .0325, 0]
REMEDY_GRIP = [0, -.018600000000000002, .012]
BELL_SCALE = .376590011855836
BELL_GRIP = [.003, -.044, 0]


def bind(clip):
    markers=[]; cues=[]
    for f,label,_,events in clip.keys:
        for event in events: markers.append(dict(frame=f,label=label,**event,cues=[]))
    for mark in markers:
        frame=mark['frame']; name=mark['name']; socket=mark.get('socket','feet')
        def cue(asset,duration,*,delay=0,where=None,attached=False,anchor=None,kind='hold',**params):
            start=frame+delay; key=f'{name}-{frame}-{len(mark["cues"])}'
            mark['cues'].append(key)
            cues.append(dict(id=key,asset=asset,start=start,end=start+duration,space='attached' if attached else 'world',
                             socket=where or socket,anchor=frame if anchor is None else anchor,motion=kind,**params))
        def until(name):
            return next(m['frame'] for m in markers if m['name']==name)-frame
        if name in ('takeoff','land','travel_end','jet_end'):
            cue('dust',17,kind='burst',scale=.75 if name in ('jet_end','takeoff') else 1,ground=True)
        elif name in ('hit','heavy_hit'):
            cue('serious-shock' if name=='heavy_hit' else 'fist-hit',25 if name=='heavy_hit' else 13,kind='burst',offset=[0,0,.10])
        elif name in ('block_on','block_off'):
            mark['state']='guarding' if name=='block_on' else 'guard-ended'
        elif name=='travel_start':
            span=until('travel_end'); cue('charge-streak',span,attached=True,kind='glow');
            for j in range(0,span,9): cue('dust',18,delay=j,anchor=frame+j,ground=True,kind='burst',scale=.65)
        elif name=='apex': mark['state']='airborne-apex'
        elif name=='fall': mark['state']='falling'
        elif name=='recover': mark['state']='action-ready'
        elif name=='fire':
            cue('palm-bolt',3,attached=True,kind='hold',scale=1.85)
            cue('muzzle',6,attached=True,kind='burst',scale=.48)
        elif name in ('heat_shot','seed_fire','heal_seed'):
            shot={'fire':'palm-bolt','heat_shot':'heat-bolt','seed_fire':'seed','heal_seed':'remedy'}[name]
            flight={'fire':16,'heat_shot':27,'seed_fire':20,'heal_seed':31}[name]
            distance={'fire':2.25,'heat_shot':3.1,'seed_fire':2.15,'heal_seed':1.65}[name]
            grip = SEED_GRIP if shot=='seed' else REMEDY_GRIP if shot=='remedy' else None
            fit = dict(scale=.3 if shot=='seed' else .55,offset=grip) if grip is not None else {}
            cue(shot,flight,kind='flight',travel=[0,0,distance],height=.19 if shot=='remedy' else .025,**fit)
            if name in ('fire','heat_shot'): cue('muzzle',7,kind='burst',scale=.46,attached=True)
            impact = [grip[0],grip[1],grip[2]+distance] if grip is not None else [0,0,distance]
            cue('heal' if name in ('heal_seed','seed_fire') else 'muzzle',16,delay=flight,offset=impact,kind='burst',scale=.55 if name=='seed_fire' else .87)
        elif name=='jet_start':
            yaw={'JetLeft':90,'JetRight':-90,'JetBack':180}[clip.id]
            # The jet mesh extends toward -Z. Turn that exhaust against displacement.
            for side in ('L','R'):
                cue('jet',until('jet_end'),attached=True,where='Foot.'+side,yaw=yaw,kind='glow',offset=[0,-.01,0])
        elif name=='beam_on':
            cue('beam',until('beam_off'),attached=True,second='palm.L',kind='flame')
            cue('muzzle',13,attached=True,second='palm.L',kind='burst',scale=.56)
        elif name=='beam_off': cue('muzzle',12,attached=True,second='palm.L',kind='shrink',scale=.58)
        elif name=='draw_bottle': cue('bottle',until('release_bottle'),attached=True,kind='hold')
        elif name=='release_bottle':
            flight=42; pool_life=180; tick_period=30; dist=2.6
            cue('bottle',flight,kind='arcGround',travel=[0,0,dist],height=1.0,spin=-5.8)
            landing=dict(ground=True,offset=[0,.02,dist]); cue('spill',23,delay=flight,kind='burst',**landing)
            cue('pool',pool_life,delay=flight,kind='pool',**landing)
            for tick in range(1,pool_life//tick_period+1):
                cue('pool-tick',12,delay=flight+tick*tick_period,kind='wave',tick=tick,**landing)
        elif name=='slow_spill':
            cue('spill',21,kind='burst',ground=True); cue('pool',74,scale=.59,ground=True,kind='pool')
        elif name=='pool_pulse':
            cue('pool-tick',34,where='feet',ground=True,offset=[0,.03,1.35],kind='wave'); cue('spill',12,scale=.31,kind='burst')
        elif name=='unstrap':
            cue('cask',until('place_cask'),kind='transfer',targetSocket='feet',targetFrame=frame+until('place_cask'),targetOffset=[0,.27,.5])
        elif name=='place_cask': cue('cask',until('kick_cask'),ground=True,offset=[0,.27,.5])
        elif name=='kick_cask':
            span=72; dist=3.5; start=.5
            cue('cask',span,ground=True,offset=[0,.27,start],kind='roll',travel=[0,0,dist],radius=.26)
            for j in range(0,span,9):
                cue('pool',60,delay=j,scale=.34,kind='pool',ground=True,offset=[0,.004*(j/9),start+dist*j/span])
            for asset,duration,kind in [('cask-break',29,'burst'),('pool',100,'pool')]:
                cue(asset,duration,delay=span,ground=True,offset=[0,.02,start+dist],kind=kind)
        elif name=='reveal_ping':
            mark['socket']='bell.L'
            cue('bell',18,where='bell.L',kind='flight',scale=BELL_SCALE,offset=[.003,-.083,.0835],
                travel=[.15,0,.75],height=.13,pitchStart=-8,pitchEnd=-86,pitchFrames=7,
                flightOrigin=[.33087031,1.09505171,.55158278])
            for j in [0,12,24]: cue('reveal',45,delay=j,kind='wave',where='feet',ground=True,scale=1.55)
        elif name=='draw_seed': cue('remedy',until('heal_seed'),attached=True,scale=.55,offset=REMEDY_GRIP)
        elif name=='plant': cue('sprout',until('garden_on'),ground=True,offset=[0,0,.49],kind='grow')
        elif name=='garden_on':
            plant=next(m['frame'] for m in markers if m['name']=='plant'); loc=dict(ground=True,offset=[0,0,.49],anchor=plant)
            cue('garden',180,kind='grow',**loc)
            for j in [0,45,90,135]: cue('heal',26,delay=j,kind='burst',scale=.37,**loc)
        else: raise ValueError(f'Unbound authored marker {clip.id}/{name}')
    # Preparatory prop poses are visible before the authority's release marker.
    if clip.id=='SeedFlick':
        cues.append(dict(id='prepare_seed-10-0',beforeMarker='seed_fire',asset='seed',start=10,end=17,space='attached',
                         socket='grip.R',anchor=10,motion='hold',scale=.3,offset=SEED_GRIP))
    elif clip.id=='ScoutBell':
        cues.append(dict(id='prepare_bell-10-0',beforeMarker='reveal_ping',asset='bell',start=10,end=16,space='attached',
                         socket='bell.L',anchor=10,motion='hold',scale=BELL_SCALE,offset=BELL_GRIP))
        cues.append(dict(id='release_bell-16-0',beforeMarker='reveal_ping',asset='bell',start=16,end=18,space='world',
                         socket='bell.L',anchor=16,motion='flight',scale=BELL_SCALE,offset=BELL_GRIP,
                         height=-.016,travel=[.006283626877537976,-.07186441005064916,.12573687682943024],
                         pitchStart=0,pitchEnd=-8,pitchFrames=2,
                         flightOrigin=[.32458668,1.16691613,.42584590]))
    timing = dict(name=clip.name,authoredEnd=clip.keys[-1][0],durationFrames=max([clip.keys[-1][0]]+[c['end'] for c in cues]),markers=markers,cues=cues)
    if clip.id == 'PalmFire':
        last_shot = max(m['frame'] for m in markers if m['name']=='fire')
        timing['recoveryFrame'] = next(frame for frame, *_ in clip.keys if frame>last_shot)
    if clip.id == 'Incinerate':
        from genos_palm_attacks import metadata
        ignition = next(m['frame'] for m in markers if m['name']=='beam_on')
        origins = {s['socket']: s['origin'] for s in metadata(clip.id)['firingSockets'] if s['frame']==ignition}
        timing['muzzleCenter'] = [(right+left)/2 for right, left in
                                 zip(origins['palm.R'], origins['palm.L'], strict=True)]
    return timing


def build_manifest():
    data={'version':1,'fps':FPS,'units':'metre','forward':'+Z','up':'+Y','assets':{
        key:dict(name=n,kind=k,url='models/'+key+'.glb') for key,(n,k,_) in ASSETS.items()},'heroes':{}}
    for hero in ['saitama','genos','cowboy','sijidou']:
        data['heroes'][hero]={clip.id:bind(clip) for clip in animations(hero)}
    (BASE/'manifest.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

