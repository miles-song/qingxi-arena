"""Genos's inset palm projector and its hand poses, in character space."""
from math import atan2, cos, degrees, pi, radians, sin

import numpy as np
from PIL import Image

from anim_sampling import matrices, quaternions
from geometry import Part


def normal(tag):
    n = np.array([.9135247739721547, -.3798658261933707, .14551440282512162]
                 if tag == "R" else [-.9351339662129524, -.32235883324664016, .1470008430679822])
    return n / np.linalg.norm(n)


def build_cannon(c, tag, point):
    """A rigid module built into the existing oval in the turnaround."""
    hand = "Hand." + tag
    origin = point((202.53433216342611, 494.7962521084106, 767.6627089583742) if tag == "R" else (202.80326348378514, 494.0687986263254, 767.6445576666304))
    axis = normal(tag)
    up = np.array([-0.1609598845243454, -0.009029083885252476, 0.9869197010993958] if tag == "R" else [0.10276760905981064, 0.15027575194835663, 0.9832883477210999])
    across = np.cross(up, axis)
    colors = np.array([
        (39, 39, 43), (80, 77, 73), (142, 139, 133), (196, 190, 177),
        (58, 49, 48), (163, 108, 46), (250, 190, 80), (255, 227, 147),
        (65, 169, 191), (170, 240, 239), (246, 255, 246),
    ], dtype=float)
    # Each horizontal strip supplies a separate metal or lamp finish. Its
    # angular highlight stays with the housing as the animated wrist rotates.
    theta = np.linspace(0, 2*pi, 128)
    glint = .87 + .13*np.cos(theta-.75) + .12*np.maximum(0, np.cos(2*theta-1))**8
    texture = np.clip(colors[:, None, :] * glint[None, :, None], 0, 255)
    texture[-1] = colors[-1]
    texture = Image.fromarray(np.repeat(texture, 8, axis=0).astype(np.uint8))
    xyz, uv, faces = [], [], []

    def band(profile, start=0., stop=2*pi, segments=48, capped=False):
        angles = np.linspace(start, stop, segments+1)
        radial = np.cos(angles)[:, None]*across + np.sin(angles)[:, None]*up
        for (r0, d0, color), (r1, d1, _) in zip(profile, profile[1:]):
            # A zero-radius end uses one centre vertex and a triangle fan.
            first = len(xyz)
            ring = origin + c.scale * (r0*radial + d0*axis)
            xyz.extend(ring)
            v = (color+.5)/len(colors)
            uv.extend((angle/(2*pi), v) for angle in angles)
            other = len(xyz)
            if r1 == 0:
                xyz.append(origin + c.scale*d1*axis)
                uv.append((.5, v))
                faces.extend((first+i, first+i+1, other) for i in range(segments))
            else:
                xyz.extend(origin + c.scale * (r1*radial + d1*axis))
                uv.extend((angle/(2*pi), v) for angle in angles)
                for i in range(segments):
                    faces.extend(((first+i, first+i+1, other+i+1),
                                  (first+i, other+i+1, other+i)))
        if capped:
            for a in (start, stop):
                radial_end = cos(a)*across + sin(a)*up
                edge = len(xyz)
                for r, depth, _ in profile:
                    xyz.append(origin + c.scale*(r*radial_end + depth*axis))
                    uv.append((.5, .5/len(colors)))
                for i in range(1,len(profile)-1):
                    faces.append((edge, edge+i+1, edge+i) if a==start else (edge, edge+i, edge+i+1))

    # The shell surrounds a real recessed throat. Its hottest central lens
    # sits behind the lip, on the same optical axis as both exported sockets.
    band([(12.3,-1.6,0), (12.5,2.8,1), (11.8,4.1,0), (8.7,4.1,4),
          (7.6,3.7,1), (7.,6.45,3), (6.45,6.45,5), (5.9,2.7,4),
          (5.3,2.85,6), (4.6,3.35,7), (4.25,3.1,4), (3.75,2.65,8),
          (2.85,3.05,9), (1.65,3.55,10), (0.,3.8,10)])
    # Six independently bevelled rim segments leave visible ventilation slots.
    for i in range(6):
        start, stop = (i+.035)*pi/3, (i+.965)*pi/3
        band([(11.9,3.55,1), (11.7,5.65,2), (10.85,7.1,3),
              (9.3,7.1,2), (8.45,6.15,1), (8.45,4.1,1)],
             start, stop, 8, capped=True)
    joints, weights = c.weights(np.zeros(len(xyz)), [hand])
    c.parts.append(Part("PalmCannon."+tag, np.asarray(xyz), np.asarray(faces),
                        np.asarray(uv), joints, weights, texture))
    muzzle = origin + 7.1*c.scale*axis
    for socket, position in (("palm", muzzle), ("palmAxis", muzzle+.05*axis)):
        c.sockets[socket+"."+tag] = (hand, (position-c.nodes[hand]).tolist())


def _local_rotation(angles):
    return matrices(quaternions(np.asarray([angles],dtype=float)))[0]


def _euler(matrix):
    return tuple(degrees(angle) for angle in (
        atan2(matrix[2,1], matrix[2,2]),
        atan2(-matrix[2,0], np.hypot(matrix[0,0], matrix[1,0])),
        atan2(matrix[1,0], matrix[0,0])))


def _aim(pose, tag, cant):
    """Roll about the forearm's long axis and open the wrist to face +Z."""
    sign = -1 if tag == "R" else 1
    upper = np.eye(3)
    for name in ("Hips", "Spine", "Chest", "UpperArm."+tag):
        upper = upper @ _local_rotation(pose[name])
    # The neutral elbow–wrist direction from the rig is (22, -147, 10)
    # in sheet units. Twisting about this line keeps the wrist centre fixed.
    arm_axis = np.array([22.*sign,-147.,10.])
    arm_axis /= np.linalg.norm(arm_axis)
    x,y,z = arm_axis
    skew = np.array([[0.,-z,y],[z,0.,-x],[-y,x,0.]])
    turn = radians(-64*sign)
    twist = np.eye(3) + sin(turn)*skew + (1-cos(turn))*(skew@skew)
    fore = _local_rotation(pose["Forearm."+tag]) @ twist
    pose["Forearm."+tag] = _euler(fore)
    aim_up = np.array([sin(radians(cant))*sign,cos(radians(cant)),0.])
    aim_axis = np.array([0.,0.,1.])
    source_up = np.array([0.,-1.,0.])
    source_up -= normal(tag) * (source_up @ normal(tag))
    source_up /= np.linalg.norm(source_up)
    source = np.column_stack((np.cross(source_up,normal(tag)), source_up, normal(tag)))
    aimed = np.column_stack((np.cross(aim_up,aim_axis), aim_up, aim_axis))
    pose["Hand."+tag] = _euler((upper@fore).T @ aimed @ source.T)
    for digit, spread in (("Index",-12),("Middle",-4),("Ring",6),("Little",16),("Thumb",-19)):
        pose[f"{digit}.1.{tag}"] = (spread,0.,0.)


def aim_clips(clips):
    for clip in clips:
        for i,(frame,label,original,events) in enumerate(clip.keys):
            if clip.id == "PalmFire":
                tags = ("R","L")
            elif clip.id == "HeatShot" and frame in (10,16,24):
                tags = ("R",)
            elif clip.id == "Incinerate" and 22 <= frame <= 100:
                tags = ("R","L")
            else:
                continue
            pose = original.copy()
            for tag in tags:
                _aim(pose, tag, 19 if clip.id=="PalmFire" else 11)
            clip.keys[i] = (frame,label,pose,events)
    return clips
