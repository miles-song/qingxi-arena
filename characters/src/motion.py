"""Hand-posed animation keys at 60 fps; +Z is forward, R is the actor's right."""
from dataclasses import dataclass


FPS = 60


def pose(*, body=(0,0,0), hips=(0,0,0), spine=(0,0,0), chest=(0,0,0), head=(0,0,0),
         ra=(0,0,0), la=(0,0,0), re=0, le=0, rw=(0,0,0), lw=(0,0,0),
         rt=(0,0,0), lt=(0,0,0), rk=0, lk=0, rf=0, lf=0, cape=0):
    """Angles are local Euler degrees. Offsets are meters in the rest axes."""
    return {
        "offset":body, "Hips":hips, "Spine":spine, "Chest":chest, "Head":head,
        "UpperArm.R":ra, "UpperArm.L":la, "Forearm.R":(re,0,0), "Forearm.L":(le,0,0),
        "Hand.R":rw, "Hand.L":lw, "Thigh.R":rt, "Thigh.L":lt,
        "Shin.R":(rk,0,0), "Shin.L":(lk,0,0), "Foot.R":(rf,0,0), "Foot.L":(lf,0,0),
        "Cape":(cape,0,0), "CapeTip":(cape*.45,0,0),
    }


def with_pose(base, **changes):
    return {**base, **changes}


def reflect(p):
    result={}
    for name,(x,y,z) in p.items():
        if name.endswith(".L"): name=name[:-1]+"R"
        elif name.endswith(".R"): name=name[:-1]+"L"
        result[name]=(-x,y,z) if name=="offset" else (x,-y,-z)
    return result


@dataclass
class Clip:
    id: str
    name: str
    slot: str
    keys: list
    loop: bool = False
    floor_lock: bool = True


def key(frame, label, p, *events):
    return (frame,label,p,list(events))


def ev(kind, socket=None):
    return {"name":kind, **({"socket":socket} if socket else {})}


REST = {
    "saitama":pose(re=-12,le=-13,ra=(-5,0,7),la=(-5,0,-7),rt=(-3,0,4),lt=(-3,0,-4)),
    "genos":pose(spine=(5,0,0),ra=(-16,0,4),la=(-12,0,-6),re=-23,le=-25,head=(-5,0,0)),
    "cowboy":pose(hips=(0,4,-4),chest=(5,-7,6),head=(2,5,-7),ra=(3,0,-5),la=(-4,0,3),re=-19,le=-14),
    "sijidou":pose(chest=(2,5,0),head=(-3,-5,3),ra=(-7,0,-4),la=(-10,0,-2),re=-25,le=-18),
}


def gait(name, rest, stride, frames):
    contact=pose(spine=(9,3,1),chest=(3,-11,0),head=(-9,5,0),hips=(0,8,-2),
        ra=(24,0,-5),la=(-32,0,5),re=-48,le=-62,rt=(-stride,0,3),lt=(stride*.68,0,-3),
        rk=10,lk=26,rf=stride*.53,lf=-16,cape=16)
    passing=pose(spine=(9,0,0),head=(-8,0,0),ra=(0,0,-5),la=(-8,0,5),re=-42,le=-61,
        rt=(-5,0,3),lt=(-12,0,-3),rk=9,lk=stride*1.43,rf=-4,lf=-22,cape=12)
    up=pose(spine=(9,0,0),head=(-9,0,0),ra=(-18,0,-6),la=(18,0,6),re=-45,le=-43,
        rt=(17,0,3),lt=(-stride*.69,0,-3),rk=17,lk=stride,rf=-18,lf=-11,cape=19)
    return Clip(name, "奔跑" if name=="Run" else "行走","move",[
        key(0,"右跟着地",contact),key(round(frames*.16),"左脚经过",passing),
        key(round(frames*.33),"左腿前送",up),key(frames//2,"左跟着地",reflect(contact)),
        key(round(frames*.66),"右脚经过",reflect(passing)),key(round(frames*.83),"右腿前送",reflect(up)),
        key(frames,"右跟着地",contact)],True)


def generic(hero):
    from run_cycle import run_clip
    r=REST[hero]
    breathe=with_pose(r,Chest=(r["Chest"][0]-2,r["Chest"][1],r["Chest"][2]),
                      Head=(r["Head"][0]+1,r["Head"][1]+2,r["Head"][2]),offset=(0,.009,0))
    side=pose(hips=(1,0,4),spine=(7,0,-9),head=(-7,0,5),rt=(-14,0,15),lt=(-12,0,-21),
              rk=19,lk=25,re=-43,le=-44,ra=(-12,0,-9),la=(-16,0,16),cape=7)
    passleg=pose(spine=(6,0,-3),rt=(-8,0,-8),lt=(-17,0,-4),rk=14,lk=28,re=-44,le=-43)
    sidekeys=[key(0,"外脚探步",side),key(9,"重心跟进",passleg),
              key(18,"内脚收近",with_pose(passleg,**{"Shin.R":(32,0,0),"Shin.L":(13,0,0)})),
              key(30,"外脚探步",side)]
    back=pose(spine=(3,0,1),rt=(23,0,0),lt=(-18,0,0),rk=9,lk=32,ra=(-11,0,0),la=(12,0,0),le=-22,re=-31)
    hit=pose(hips=(-3,-8,3),chest=(-17,16,-7),head=(-12,-9,0),ra=(12,0,-27),la=(-14,0,25),
             re=-51,le=-39,rt=(-20,0,9),lt=(9,0,-4),rk=27,lk=10,cape=9)
    kneel=pose(hips=(5,0,0),chest=(20,0,5),head=(16,6,0),rt=(-58,0,7),lt=(10,0,-5),rk=99,lk=99,
               ra=(5,0,-12),la=(-17,0,7),re=-12,le=-20,cape=10)
    down=pose(hips=(65,0,8),spine=(8,0,0),head=(4,12,0),rt=(-35,0,9),lt=(-38,0,-13),
              rk=97,lk=115,ra=(-66,0,-24),la=(-71,0,18),re=-29,le=-20)
    preload=pose(body=(0,-.097,0),spine=(10,0,0),head=(-8,0,0),
                 ra=(21,0,-6),la=(15,0,5),re=-33,le=-38,cape=5)
    launch=pose(spine=(4,0,0),chest=(0,6,0),head=(-4,-6,0),ra=(21,0,-7),la=(-44,0,9),
                re=-28,le=-76,cape=16)
    airborne=pose(spine=(5,0,0),chest=(0,8,0),head=(-5,-8,0),ra=(27,0,-9),la=(-50,0,10),
                  re=-34,le=-81,cape=32)
    falling=pose(spine=(5,0,0),chest=(0,4,0),head=(-4,-4,0),ra=(-8,0,-15),la=(-25,0,15),
                 re=-48,le=-56,cape=24)
    landing=pose(body=(0,-.02,0),spine=(8,0,0),head=(-6,0,0),
                 ra=(-11,0,-13),la=(-8,0,13),re=-38,le=-42,cape=18)
    absorb=pose(body=(0,-.087,0),spine=(12,0,0),head=(-9,0,0),
                ra=(7,0,-8),la=(-5,0,12),re=-43,le=-46,cape=9)
    return [
        Clip("Idle","待机","move",[key(0,"呼气",r),key(48,"吸气",breathe),key(96,"呼气",r)],True),
        gait("Walk",r,23,60),run_clip(hero),
        Clip("StrafeL","向左横移","move",sidekeys,True),
        Clip("StrafeR","向右横移","move",[(f,t,reflect(p),e) for f,t,p,e in sidekeys],True),
        Clip("Backpedal","后撤步","move",[key(0,"右脚后探",back),key(11,"并步",passleg),
             key(22,"左脚后探",reflect(back)),key(33,"并步",reflect(passleg)),key(44,"右脚后探",back)],True),
        Clip("Jump","起跳与落地","move",[key(0,"站姿",r),key(7,"蹬地预备",preload),
             key(12,"脚尖蹬离",launch,ev("takeoff")),key(24,"收腿腾空",airborne,ev("apex")),
             key(31,"下落展腿",falling,ev("fall")),key(37,"脚掌接触",landing,ev("land")),
             key(40,"屈膝缓冲",absorb),key(44,"迅速恢复",r,ev("recover"))]),
        Clip("Hit","受击","move",[key(0,"受力",r),key(5,"后仰",hit),key(12,"稳住",with_pose(hit,Chest=(-5,5,0))),key(20,"复位",r)]),
        Clip("Down","倒地","move",[key(0,"失衡",r),key(10,"折膝",hit),key(27,"跪地",kneel),key(48,"伏地",down)])
    ]


def tank():
    from cape_motion import charge_angles
    from saitama_heavy_punch import serious_punch
    from saitama_primary_pose import punch_flurry
    r=REST["saitama"]
    prep=pose(hips=(3,8,0),spine=(18,6,1),chest=(3,-13,0),head=(-20,-2,0),
        ra=(14,0,-13),la=(-30,0,12),re=-36,le=-53,rt=(8,0,6),lt=(-55,0,-4),
        rk=82,lk=75,rf=-51,lf=-11,cape=-6)
    drive=pose(hips=(8,9,0),spine=(23,0,0),chest=(2,-15,0),head=(-24,5,0),
        ra=(39,0,-14),la=(-45,0,12),re=-45,le=-73,rt=(-61,0,4),lt=(27,0,-4),
        rk=76,lk=26,rf=-12,lf=-18,cape=49)
    stop=pose(hips=(-9,-9,0),spine=(-3,0,0),chest=(1,8,0),head=(4,0,0),
        ra=(-12,0,-14),la=(6,0,10),re=-19,le=-18,rt=(-39,0,1),lt=(20,0,-3),
        rk=10,lk=25,rf=30,lf=-11,cape=29)
    guard=pose(spine=(5,0,0),head=(-4,0,0),ra=(-58,-12,-9),la=(-49,17,11),
               re=-53,le=-94,rt=(-14,0,6),lt=(-20,0,-6),rk=20,lk=26,rf=-10,lf=-11,cape=1)
    clips = [
        punch_flurry(),
        Clip("Charge","特卖冲刺","Shift",[key(0,"站姿",r),key(18,"压步",prep),
             key(30,"锁向起跑",drive,ev("travel_start","feet")),key(41,"左跨步",reflect(drive)),
             key(52,"右跨步",drive),key(63,"左跨步",reflect(drive)),key(74,"右跨步",drive),
             key(84,"落跟制动",stop,ev("travel_end","feet")),key(99,"收势",with_pose(stop,Chest=(2,0,0),Cape=(12,0,0))),
             key(114,"可行动",r,ev("recover"))]),
        Clip("Guard","站我后面","E",[key(0,"抬臂",r),key(10,"交臂",guard,ev("block_on")),
             key(54,"抵住正面",with_pose(guard,Chest=(6,0,0))),key(100,"撤防",guard,ev("block_off")),key(115,"复位",r)]),
        serious_punch()]
    charge = next(clip for clip in clips if clip.id == "Charge")
    charge.keys = [(f, label, with_pose(p, **charge_angles(f)), events)
                   for f, label, p, events in charge.keys]
    return clips


def marksman():
    from genos_palm_attacks import metadata
    from genos_jet_motion import clips as jet_clips
    r=REST["genos"]
    attacks = []
    for clip_id, name, slot in (("PalmFire","掌心五连炮","LMB"),
                               ("HeatShot","排热弹","E"), ("Incinerate","焚烧炮","Q")):
        data = metadata(clip_id)
        keys = []
        for marker in data["keyframes"]:
            events = [{k: v for k, v in event.items() if k not in ("frame","time","label")}
                      for event in data["events"] if event["frame"] == marker["frame"]]
            keys.append(key(marker["frame"], marker["label"], r, *events))
        attacks.append(Clip(clip_id, name, slot, keys))
    return [attacks[0], *jet_clips(), *attacks[1:]]


def thrower():
    r=REST["cowboy"]
    draw=pose(hips=(3,-9,3),spine=(10,0,-4),chest=(0,-14,-4),head=(1,12,4),
              ra=(5,0,10),re=-35,la=(-8,0,12),le=-30,rt=(-15,0,3),lt=(-7,0,-3),rk=23,lk=14)
    wind=pose(hips=(1,-16,0),chest=(-4,-22,-6),head=(2,24,3),ra=(26,-12,-38),re=-97,
              la=(-30,0,16),le=-34,rt=(14,0,4),lt=(-26,0,-4),rk=25,lk=34,rf=-19,lf=-7)
    release=pose(hips=(3,13,0),spine=(5,4,0),chest=(2,12,4),head=(-7,-20,0),
              ra=(-109,-4,-9),re=-13,rw=(12,0,7),la=(-20,0,16),le=-48,
              rt=(22,0,4),lt=(-33,0,-4),rk=31,lk=29,rf=-22,lf=5)
    follow=with_pose(release,**{"UpperArm.R":(-79,12,15),"Forearm.R":(-24,0,0),
                     "UpperArm.L":(-28,0,20),"Forearm.L":(-69,0,0),"Chest":(7,19,6)})
    bottle_draw=with_pose(draw,**{"UpperArm.R":(-16,19,-31),"Forearm.R":(-43,52,23),"Hand.R":(8,0,0)})
    bottle_wind=with_pose(wind,**{"UpperArm.R":(-20,-21,-43.75),"Forearm.R":(-129.25,-30,23.75),"Hand.R":(-4.25,1.75,1.5)})
    bottle_release=with_pose(release,**{
        "UpperArm.R":(-140,-4,-10),"Forearm.R":(-8,-1,2),"Hand.R":(16,-3,-5),
        "Index.1.R":(-6,0,-5),"Index.2.R":(-24.76,-14.64,-31.61),
        "Middle.1.R":(-8,0,0),"Middle.2.R":(-20.27,-7.77,-54.45),
        "Ring.1.R":(-6,0,4),"Ring.2.R":(-18.43,-8.53,-47.43),
        "Little.1.R":(-4,0,8),"Little.2.R":(-25.97,-10.53,-35.16),
        "Thumb.1.R":(0,-12,-8),"Thumb.2.R":(-18.34,-.35,9.27)})
    bottle_follow=with_pose(follow,**{
        "Spine":(12,1,-2),"Chest":(9,10,0),"Head":(-10,-14,-9),
        "UpperArm.R":(-65,12,15),"Forearm.R":(-20,0,0),
        "UpperArm.L":(-100.75,43.5,46.75),"Forearm.L":(-50.75,-17,-25.5),
        "Hand.L":(-20,-4.25,13.5),"Hand.R":(28,-3,-5),"Index.2.L":(5,0,0),
        "Thigh.R":(-18,0,4),"Shin.R":(35,0,0),"Foot.R":(-8,0,0),
        "Thigh.L":(8,0,-4),"Shin.L":(10,0,0),"Foot.L":(-7,0,0),
        "Middle.2.L":(7,0,0),"Ring.2.L":(8,0,0),"Little.2.L":(9,0,0)})
    slip=pose(hips=(-5,3,10),spine=(-5,0,-7),head=(6,0,-6),ra=(-20,0,-39),la=(-32,0,41),
              re=-28,le=-68,rt=(-10,0,19),lt=(-40,0,-17),rk=31,lk=63)
    tap=pose(spine=(3,10,2),ra=(-42,-5,-18),re=-96,rw=(0,0,16),la=(8,0,10),le=-37,
             head=(-2,-11,7),rt=(-15,0,4),lt=(6,0,-7),rk=25,lk=18)
    kick=pose(spine=(-7,0,3),head=(7,0,-4),ra=(-32,0,-19),la=(-18,0,29),re=-35,le=-49,
              rt=(-46,0,4),rk=24,rf=-11,lt=(-10,0,-4),lk=14)
    lift=pose(spine=(20,-12,4),head=(-17,5,0),ra=(-73,0,-25),la=(-67,0,27),re=-91,le=-103,
              rt=(-26,0,5),lt=(-21,0,-5),rk=55,lk=42)
    return [
        Clip("BottleLob","毒酒抛瓶","LMB",[key(0,"待投",r),key(10,"从腰取瓶",bottle_draw,ev("draw_bottle","grip.R")),
             key(31,"举瓶后引",bottle_wind),key(43,"松手出瓶",bottle_release,ev("release_bottle","grip.R")),
             key(55,"压帽随挥",bottle_follow),key(78,"复位",r)]),
        Clip("DrunkenStep","踉跄醉步","Shift",[key(0,"绊步",r),key(7,"歪身",slip),
             key(13,"洒出慢酒",with_pose(slip,Chest=(-5,0,-14)),ev("slow_spill","feet")),key(26,"稳住帽子",follow),key(40,"起身",r)]),
        Clip("CellarSnap","响指催酿","E",[key(0,"抬腕",r),key(13,"扣指",tap),
             key(18,"响指",with_pose(tap,**{"Hand.R":(-18,0,-17)}),ev("pool_pulse","grip.R")),key(32,"垂腕",r)]),
        Clip("RollingCask","滚桶谢客","Q",[key(0,"扶桶",r),key(16,"卸下背桶",lift,ev("unstrap","back")),
             key(30,"酒桶着地",draw,ev("place_cask","feet")),key(41,"靴跟踢桶",kick,ev("kick_cask","feet")),
             key(54,"收腿",with_pose(kick,**{"Thigh.R":(-23,0,5),"Shin.R":(42,0,0)})),key(77,"复位",r)])]


def healer():
    from sijidou_skill_poses import (
        SEED_READY, SEED_RELEASE, BELL_READY, BELL_RING, REMEDY_READY, REMEDY_RELEASE,
        GARDEN_READY, GARDEN_LOWER, GARDEN_PLANT, GARDEN_WITHDRAW, GARDEN_UNCOVER, GARDEN_RISE, GARDEN_BLOOM,
    )
    r=REST["sijidou"]
    pinch=with_pose(SEED_READY, **{"Index.2.R":(0,0,25), "Thumb.1.R":(-8,0,-9)})
    ring=with_pose(BELL_RING, **{"Index.2.R":(0,0,32), "Middle.2.R":(0,0,30),
                               "Ring.2.R":(0,0,26), "Thumb.1.R":(-13,0,-9)})
    remedy_follow=with_pose(REMEDY_RELEASE, Chest=(8,6,1), **{
        "UpperArm.R":(-44,33,-21), "Forearm.R":(-35,0,-4), "Hand.R":(-32,-26,7),
        "UpperArm.L":(-59,-14,18), "Forearm.L":(-29,-4,-7), "Hand.L":(-45,23,-28),
    })
    return [
        Clip("SeedFlick","弹豆","LMB",[key(0,"取豆",r),key(10,"指尖蓄力",pinch),
             key(17,"弹出",SEED_RELEASE,ev("seed_fire","grip.R")),key(34,"复位",r)]),
        Clip("ScoutBell","问路铃","Shift",[key(0,"摘铃",r),key(13,"抬铃",BELL_READY),
             key(18,"摇铃",ring,ev("reveal_ping","grip.R")),key(30,"铃声消散",BELL_READY),key(42,"复位",r)]),
        Clip("GreenRemedy","回春豆","E",[key(0,"取荚",r),key(13,"双手捧豆",REMEDY_READY,ev("draw_seed","grip.L")),
             key(24,"送出治疗豆",REMEDY_RELEASE,ev("heal_seed","grip.L")),
             key(37,"随手",remedy_follow),key(49,"复位",r)]),
        Clip("VineGarden","搭豆架","Q",[key(0,"护苗",r),key(14,"俯身",GARDEN_READY),key(22,"落膝送苗",GARDEN_LOWER),
             key(30,"入土",GARDEN_PLANT,ev("plant","feet")),key(33,"按实",GARDEN_PLANT),
             key(36,"移开手指",GARDEN_WITHDRAW),key(39,"揭手",GARDEN_UNCOVER),key(45,"抬枝",GARDEN_RISE),
             key(59,"开花",GARDEN_BLOOM,ev("garden_on","feet")),key(64,"展臂",GARDEN_BLOOM),key(82,"收势",r)])]


def animations(hero):
    return generic(hero)+{"saitama":tank,"genos":marksman,"cowboy":thrower,"sijidou":healer}[hero]()
