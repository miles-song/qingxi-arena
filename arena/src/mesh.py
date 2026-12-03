"""Small deterministic flat-shaded mesh builder and glTF 2.0 binary writer."""
from functools import lru_cache
from math import cos, pi, sin
import json
import struct
import numpy as np


@lru_cache(None)
def linear_rgba(color):
    rgb = np.array(list(bytes.fromhex(color.lstrip('#')))) / 255
    return np.r_[np.rint(np.where(rgb < .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4) * 255), 255].astype('u1')


class Mesh:
    def __init__(self, name):
        self.name = name
        self.polygons = []

    def face(self, pts, color, outward):
        pts = np.array(pts, dtype=float)
        n = np.cross(pts[1]-pts[0], pts[2]-pts[0]); length = np.linalg.norm(n)
        if length < 1e-8:
            return
        n /= length
        if np.dot(n, outward) < 0:
            pts = pts[::-1]; n = -n
        self.polygons.append((pts, n, color))

    def rings(self, rings, color, sidecolors=None):
        rings = np.asarray(rings, dtype=float)
        middle = rings.reshape(-1, 3).mean(axis=0)
        for ring in (rings[0], rings[-1]):
            self.face(ring, color, ring.mean(axis=0)-middle)
        for j, (a,b) in enumerate(zip(rings, rings[1:])):
            for i in range(len(a)):
                k = (i+1)%len(a); p = [a[i], b[i], b[k], a[k]]
                c = sidecolors[i%len(sidecolors)] if sidecolors else color
                self.face(p, c, np.mean(p,axis=0)-middle)

    def box(self, x, y, z, w, h, d, color, bevel=0, trim=0):
        """Base y, centered x/z. Optional clipped corners and bevelled upper rim."""
        def ring(y, shrink=0):
            a,b = w/2-shrink,d/2-shrink
            k = min(bevel, a*.8, b*.8)
            pts = [(-a,-b),(a,-b),(a,b),(-a,b)] if k<=0 else [(-a+k,-b),(a-k,-b),(a,-b+k),(a,b-k),(a-k,b),(-a+k,b),(-a,b-k),(-a,-b+k)]
            return [[x+dx,y,z+dz] for dx,dz in pts]
        rings=[ring(y),ring(y+h-min(trim,h*.5))]
        if trim: rings.append(ring(y+h,min(trim,w*.22,d*.22)))
        self.rings(rings,color)

    def rod(self, a,b,r,color, n=7, r2=None):
        a,b = np.array(a), np.array(b); direction = b-a; direction=direction/np.linalg.norm(direction)
        v=np.cross(direction,[0,0,1] if abs(direction[2])<.85 else [1,0,0]); v/=np.linalg.norm(v)
        u=np.cross(direction,v); circle=np.array([cos(i*2*pi/n)*v+sin(i*2*pi/n)*u for i in range(n)])
        self.rings([a+r*circle,b+(r if r2 is None else r2)*circle],color)

    def plate(self, x,z,y,w,d,color):
        self.face([(x-w/2,y,z-d/2),(x+w/2,y,z-d/2),(x+w/2,y,z+d/2),(x-w/2,y,z+d/2)],color,(0,1,0))

    def append(self, mesh, xyz=(0,0,0), angle=0, scale=(1,1,1)):
        mat = transform(angle,scale)
        for pts,n,c in mesh.polygons:
            normal=n @ np.linalg.inv(mat); normal/=np.linalg.norm(normal)
            self.polygons.append((pts@mat.T+xyz,normal,c))


def transform(angle,scale=(1,1,1)):
    a=angle*pi/180
    return np.array([[cos(a),0,sin(a)],[0,1,0],[-sin(a),0,cos(a)]]) @ np.diag(scale)


def save_glb(path, placements, root_name, node_extras=None):
    binary=bytearray(); views=[]; accessors=[]; meshes=[]; nodes=[{'name':root_name,'children':[]}]; cache={}
    def accessor(ar, kind, component, target, bounds=False, normalized=False):
        while len(binary)%4: binary.append(0)
        pos=len(binary); binary.extend(ar.tobytes()); views.append(dict(buffer=0,byteOffset=pos,byteLength=ar.nbytes,target=target))
        item=dict(bufferView=len(views)-1,componentType=component,count=len(ar),type=kind)
        if bounds: item.update(min=ar.min(axis=0).tolist(),max=ar.max(axis=0).tolist())
        if normalized: item['normalized']=True
        accessors.append(item); return len(accessors)-1
    for name,mesh,origin,angle,scale,tag in placements:
        if mesh.name not in cache:
            vertices=[]; normals=[]; colors=[]; indices=[]
            for pts,n,c in mesh.polygons:
                base=len(vertices); vertices.extend(pts); normals.extend([n]*len(pts)); colors.extend([linear_rgba(c)]*len(pts))
                for k in range(1,len(pts)-1): indices.extend([base,base+k,base+k+1])
            at=dict(POSITION=accessor(np.asarray(vertices,'<f4'),'VEC3',5126,34962,True),NORMAL=accessor(np.asarray(normals,'<f4'),'VEC3',5126,34962),COLOR_0=accessor(np.asarray(colors,'u1'),'VEC4',5121,34962,normalized=True))
            if hasattr(mesh,'grass_vertices'):
                blades=[mesh.grass_vertices[tuple(point)] for point in vertices]
                wind=np.asarray([(t,phase) for t,phase,_ in blades])
                at['_GRASS']=accessor(np.rint(wind*65535).astype('<u2'),'VEC2',5123,34962,normalized=True)
                # Reuse the palette buffer allocated above, replacing the
                # face colors with a continuous root-to-tip gradient.
                color_view=views[accessors[at['COLOR_0']]['bufferView']]
                begin=color_view['byteOffset']
                binary[begin:begin+color_view['byteLength']]=np.asarray([linear_rgba(c) for _,_,c in blades],'u1').tobytes()
            idx32=len(vertices)>65535
            ind=accessor(np.array(indices,'<u4' if idx32 else '<u2'),'SCALAR',5125 if idx32 else 5123,34963)
            cache[mesh.name]=len(meshes); meshes.append(dict(name=mesh.name,primitives=[dict(attributes=at,indices=ind,material=0)]))
        node=dict(name=name,mesh=cache[mesh.name],extras={'kind':tag})
        if node_extras and name in node_extras:
            node['extras'].update(node_extras[name])
        if list(origin)!=[0,0,0]: node['translation']=list(origin)
        if angle%360: node['rotation']=[0,sin(angle*pi/360),0,cos(angle*pi/360)]
        if list(scale)!=[1,1,1]: node['scale']=list(scale)
        nodes[0]['children'].append(len(nodes)); nodes.append(node)
    while len(binary)%4: binary.append(0)
    doc=dict(asset={'version':'2.0','generator':'Qingxi arena builder'},scene=0,scenes=[{'name':root_name,'nodes':[0]}],nodes=nodes,meshes=meshes,buffers=[{'byteLength':len(binary)}],bufferViews=views,accessors=accessors,materials=[{'name':'GouacheVertexPalette','doubleSided':True,'pbrMetallicRoughness':{'metallicFactor':0,'roughnessFactor':.87}}])
    header=json.dumps(doc,separators=(',',':')).encode(); header+=b' '*(-len(header)%4)
    path.write_bytes(struct.pack('<4sII',b'glTF',2,28+len(header)+len(binary))+struct.pack('<I4s',len(header),b'JSON')+header+struct.pack('<I4s',len(binary),b'BIN\x00')+binary)

