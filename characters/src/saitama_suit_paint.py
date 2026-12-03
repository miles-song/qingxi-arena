"""Bake the inferred, cape-covered side of the yellow suit from its rest surface."""
import numpy as np

from geometry import ease


def rear_cloth(character, points, faces, x0, y0, width, height):
    # In the calibrated sheet coordinates, Y grows down and Z grows towards
    # the back. Bake the upper-left light already painted on the visible suit.
    light = np.array([-0.43, -0.54, 0.72])
    light /= np.linalg.norm(light)
    tri = points[faces]
    face_normals = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    vertex_normals = np.zeros_like(points)
    for corner in range(3):
        np.add.at(vertex_normals, faces[:, corner], face_normals)
    vertex_normals /= np.maximum(np.linalg.norm(vertex_normals, axis=1, keepdims=True), 1e-8)
    intensity = vertex_normals @ light

    depth = np.full((height, width), -np.inf)
    illumination = np.full((height, width), 0.53)
    uv = points[:, :2] - [x0, y0]
    for face in faces[face_normals[:, 2] > 1e-8]:
        a, b, c = uv[face]
        lo = np.maximum(np.ceil(np.minimum(np.minimum(a, b), c)).astype(int), [0, 0])
        hi = np.minimum(np.floor(np.maximum(np.maximum(a, b), c)).astype(int), [width-1, height-1])
        if np.any(hi < lo):
            continue
        x = np.arange(lo[0], hi[0]+1)[None, :] - a[0]
        y = np.arange(lo[1], hi[1]+1)[:, None] - a[1]
        ab, ac = b-a, c-a
        det = ab[0]*ac[1] - ab[1]*ac[0]
        b_weight = (x*ac[1] - y*ac[0]) / det
        c_weight = (y*ab[0] - x*ab[1]) / det
        a_weight = 1-b_weight-c_weight
        z = points[face, 2]
        surface_depth = a_weight*z[0] + b_weight*z[1] + c_weight*z[2]
        region = np.s_[lo[1]:hi[1]+1, lo[0]:hi[0]+1]
        exposed = (a_weight >= -1e-6) & (b_weight >= -1e-6) & (c_weight >= -1e-6)
        exposed &= surface_depth > depth[region]
        depth[region][exposed] = surface_depth[exposed]
        shade = intensity[face]
        value = a_weight*shade[0] + b_weight*shade[1] + c_weight*shade[2]
        illumination[region][exposed] = value[exposed]

    # The flank in the approved side drawing contains both the yellow fabric
    # and its ochre cel shadow. Reuse those swatches for newly visible cloth.
    flank = character.image[202:395, 750:806].astype(float)
    r, g, b = flank.transpose(2, 0, 1)
    gold = flank[(r-b > 63) & (g-b > 30) & (r > 135)]
    shade, base = np.percentile(gold, [5, 65], axis=0)
    weight = 0.74*ease((illumination-0.05)/0.32) + 0.26*ease((illumination+0.40)/1.10)
    rgb = shade + (base-shade)*weight[:, :, None]

    # The fold behind each flexing knee tapers out before the side chart.
    # These creases are inferred where the printed rear view shows the cape.
    x = np.abs(np.arange(width)[None, :] + x0)
    y = np.arange(height)[:, None] + y0
    crease_y = 694 - 0.15*(x-66) + 0.008*(x-66)**2
    fold = np.exp(-((y-crease_y)/2.7)**2 - ((x-66)/15)**4)
    return np.clip(rgb - (base-shade)*0.44*fold[:, :, None], 0, 255)
