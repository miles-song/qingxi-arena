"""Create an unapproved compact turnaround solely from the original 2-D drawing."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT/"characters/public/models/reference/01-saitama.png"
TARGET = ROOT/"characters/art/saitama-compact-production-candidate.png"


def smooth(t):
    t=np.clip(t,0,1)
    return t*t*(3-2*t)


def sample(array,x,y):
    y,x=np.broadcast_arrays(y,x)
    x=np.clip(x,0,array.shape[1]-1.001)
    y=np.clip(y,0,array.shape[0]-1.001)
    j,i=x.astype(int),y.astype(int)
    u,v=(x-j)[...,None],(y-i)[...,None]
    return (array[i,j]*(1-u)+array[i,j+1]*u)*(1-v)+(array[i+1,j]*(1-u)+array[i+1,j+1]*u)*v


def generate():
    original=np.asarray(Image.open(SOURCE).convert("RGB")).astype(float)
    image=original[:,:635]
    y,x=np.indices(image.shape[:2],dtype=float)
    axis=330.5
    dist=abs(x-axis)
    side=np.sign(x-axis)

    # Paper, ink and coloured fabric from the same front drawing.
    paper=np.median(original[:10].reshape(-1,3),axis=0)
    ink=np.max(abs(image-paper),axis=2)>19
    r,g,b=image.transpose(2,0,1)
    gold=((r-b)>48)&((g-b)>22)
    leather=((r-g)>26)&(g<149)
    inner=gold|leather
    inner |= (y>383)&(y<424)&(dist<72)
    inner |= (y>924)&(dist>45)&(dist<162)&(np.max(image,axis=2)<121)
    expanded=np.asarray(Image.fromarray(inner).filter(ImageFilter.MaxFilter(5)))
    opaque=expanded&ink
    # Ignore stray colour from the off-white folds of the hem.
    opaque &= (y<572)|(dist<116)|(y>922)
    foreground=np.asarray(Image.fromarray(np.uint8(opaque)*255).filter(ImageFilter.GaussianBlur(.42)))/255

    # Measurements of the original outer cape at the same y on the two
    # drawings. The arms cross it around the waist. Preserve their form by
    # translating each connected limb independently from the hanging cloth.
    levels=[185,250,345,450,550,650,750,793,830,1000]
    wide=np.interp(y,levels,[100,128,151,169,189,211,231,236,236,236])
    narrow=np.interp(y,levels,[103,122,126,136,148,168,187,192,192,192])
    source_x=axis+(x-axis)*wide/narrow
    base=sample(image,source_x,y)

    # Extrapolate only hidden fabric behind the two moving legs. Its nearest
    # visible neighbours define both pigment and the existing inked folds.
    cloth=image.copy()
    for row in range(250,817):
        hidden=opaque[row]
        known=np.flatnonzero(~hidden)
        for channel in range(3):
            cloth[row,hidden,channel]=np.interp(np.flatnonzero(hidden),known,image[row,known,channel])
    # Folds run from the shoulder to the hem; remove the horizontal bands
    # that a row-wise extension of hidden cloth would otherwise introduce.
    obscured=np.asarray(Image.fromarray(np.uint8(opaque)*255).filter(ImageFilter.MaxFilter(11)).filter(ImageFilter.GaussianBlur(2)))/255
    soft=np.asarray(Image.fromarray(cloth.clip(0,255).astype('uint8')).filter(ImageFilter.GaussianBlur(7)))
    fold=np.clip(soft,[139,138,137],[221,219,218])
    cloth=cloth*(1-obscured[...,None])+fold*obscured[...,None]

    # The front hem bends up between the tip and the centre. The rear
    # perimeter slopes continuously down towards the centre. These measured
    # positions correspond to the same points across the material.
    lateral=np.clip(dist/192,0,1)
    landmarks=[0,.17,.37,.56,.64,.72,.75,.82,.92,1]
    old_hem=np.interp(lateral,landmarks,[788,785,783,783,777,775,809,805,801,793])
    new_hem=np.interp(lateral,landmarks,[829,828,825,818,813,812,811,809,803,794])
    source_y=y-(new_hem-old_hem)*smooth((y-601)/(new_hem-601))
    source_x=axis+(x-axis)*np.interp(source_y,levels,[100,128,151,169,189,211,231,236,236,236])/narrow
    # Start the cape's interior at the original hem pigment where it turns
    # under. Fill the few hidden-by-boot pixels from cloth immediately above.
    inner_y=np.minimum(source_y,old_hem-11)
    fabric=sample(cloth,source_x,inner_y)
    empty=np.max(abs(fabric-paper),axis=2)<29
    fill=sample(cloth,source_x,np.minimum(source_y,old_hem-24))
    fabric=np.where((empty&(y>740))[...,None],fill,fabric)
    softness=np.clip(new_hem+.5-y,0,1)
    hem_line=.74*np.exp(-((new_hem-y-.65)/.8)**2)
    outer_line=.8*np.exp(-((narrow-dist-.65)/.8)**2)
    ink_weight=np.maximum(hem_line,outer_line)[...,None]
    fabric=fabric*(1-ink_weight)+np.array([56,49,46])*ink_weight
    cape=np.clip(narrow+.5-dist,0,1)*softness
    # High cape and collar are original front linework. The transition to the
    # independent fabric layer lies behind the shoulders.
    scene=sample(image,np.where(x<axis,32+x*.038,579+x*.041),y)
    scene=scene*(1-cape[...,None])+fabric*cape[...,None]
    mix=smooth((y-258)/56)[...,None]
    bg=base*(1-mix)+scene*mix

    # Drop the feet directly beneath the compact rear drawing's knees. The
    # hip-to-knee curve starts at the upper thigh, and the boots turn inward.
    shift=15*smooth((y-513)/310)
    bootturn=1-.20*smooth((y-914)/74)
    leg_src=axis+side*(88+(dist+shift-88)/bootturn)
    # At upper-arm and glove height the rear pose puts both hands farther
    # out. Central torso, zipper and waistband retain their source pixels.
    reach=np.interp(y,[180,222,300,355,410,510,559,575],[0,3,10,14,15,15,14,0])
    reach*=smooth((dist-87)/35)
    body_x=leg_src-side*reach
    body=sample(image,body_x,y)
    alpha=sample(foreground[...,None],body_x,y)
    output=bg*(1-alpha)+body*alpha
    # Above the sleeves the front original remains pixel-identical. Smooth
    # transition at the shoulder places the body, buckles and collar together.
    blend=smooth((y-219)/48)[...,None]
    final=original.copy()
    final[:,:635]=image*(1-blend)+output*blend
    Image.fromarray(np.uint8(np.clip(np.rint(final),0,255))).save(TARGET)


if __name__=="__main__":
    generate()
