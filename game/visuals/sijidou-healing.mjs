import {Color, MathUtils, Vector3} from 'three';

const turn = Math.PI * 2;
const jade = new Color(0x349f54), grass = new Color(0xa2da53), chartreuse = new Color(0xaafa76);
const emerald = new Color(0x53de72), honey = new Color(0xffdb70), pearl = new Color(0xfffaaf);
const bamboo = new Color(0xab844c), cane = new Color(0xd4b37a);
const vine = new Color(0x668740), pod = new Color(0x8eb54d);
const p = new Vector3();

// Clip botanical geometry against the same 48 boundary segments as the painted floor.
// This also bounds petals and pollen when the seed is planted directly against cover.
function constrained(shape,x,y,z) {
  const dx=x-shape.x, dz=z-shape.z, distance=Math.hypot(dx,dz);
  if (distance < .00001) return p.set(x,y,z);
  const index=Math.min(shape.segments-1,Math.floor((Math.atan2(dx,dz)/turn+.5)*shape.segments));
  const a=shape.boundary[index], b=shape.boundary[index+1], ex=b.x-a.x, ez=b.z-a.z;
  const denominator=dx*ez-dz*ex;
  const scale=Math.abs(denominator)>.0000001
    ? MathUtils.clamp(((a.x-shape.x)*ez-(a.z-shape.z)*ex)/denominator,0,1) : 0;
  return p.set(shape.x+dx*scale,y,shape.z+dz*scale);
}

function rod(batch,shape,a,b,radius,base,edge,fade) {
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z, len=Math.hypot(dx,dy,dz);
  if (len<.0001) return;
  const planar=Math.hypot(dx,dy), ux=planar ? dy/planar : 1, uy=planar ? -dx/planar : 0;
  const vx=-dz*uy/len, vy=dz*ux/len, vz=(dx*uy-dy*ux)/len;
  batch.strip(6,2,(row,col)=>{
    const phi=row/5*turn, c=radius*Math.cos(phi), s=radius*Math.sin(phi), q=col?b:a;
    batch.point(constrained(shape,q.x+ux*c+vx*s,q.y+uy*c+vy*s,q.z+vz*s),row<3?base:edge,fade);
  });
}

function blade(batch,shape,start,angle,length,width,fall,color,edge,fade) {
  const dx=Math.sin(angle), dz=Math.cos(angle);
  batch.strip(5,3,(row,col)=>{
    const t=row/4, bulge=Math.sin(t*Math.PI), w=(col-1)*width*bulge;
    const y=start.y+fall*t+bulge*(col===1?.25:.10)*length;
    batch.point(constrained(shape,start.x+dx*length*t+dz*w,y,start.z+dz*length*t-dx*w),
      col===1 ? color : edge,fade);
  });
}

function pollen(batch,shape,center,radius,fade,tint) {
  const {x,y,z}=center;
  // A small axially crossed glow is readable from the forward as well as the side camera.
  for (let axis=0;axis<2;axis++) batch.strip(3,3,(row,col)=>{
    const w=(col-1)*radius, h=(row-1)*radius;
    batch.point(constrained(shape,x+(axis?w:0),y+h,z+(axis?0:w)),tint,row===1&&col===1?fade:0);
  });
}

export function drawBeanTrellis(surface,shape,zone,growth,fade) {
  // Four splayed stakes, transverse rails, wrapping stems and alternating bean leaves.
  const bases=[], tops=[];
  for (let i=0;i<4;i++) {
    const x=i%2?1:-1,z=i<2?-1:1;
    bases.push(new Vector3(zone.x+x*.47*growth,zone.y+.027,zone.z+z*.20*growth));
    tops.push(new Vector3(zone.x+x*.32*growth,zone.y+(1.46+.05*x)*growth,zone.z-z*.06*growth));
    rod(surface,shape,bases[i],tops[i],.021*growth,cane,bamboo,fade);
  }
  for (const t of [.24,.83]) {
    const a=bases[2].clone().lerp(tops[2],t), b=bases[3].clone().lerp(tops[3],t+.012);
    a.x-=.12*growth; b.x+=.13*growth;
    rod(surface,shape,a,b,.022*growth,cane,bamboo,fade);
  }
  for (let i=0;i<4;i++) {
    let previous=bases[i], x=i%2?1:-1,z=i<2?-1:1;
    for (let j=1;j<=10;j++) {
      const t=j/10, spin=t*turn*1.31+x*.63;
      const at=bases[i].clone().lerp(tops[i],t*.92);
      at.x+=.055*growth*Math.cos(spin);
      at.z+=.052*growth*Math.sin(spin);
      rod(surface,shape,previous,at,.009*growth,vine,grass,fade);
      if (j>1 && j%2===0) {
        const direction=Math.atan2(x,z)+.54*Math.sin(spin);
        for (const wing of [-1,0,1])
          blade(surface,shape,at,direction+.80*wing,(wing?.17:.22)*growth,.050*growth,
            (wing?-.066:-.095)*growth,grass,vine,fade);
        if (j===6 || j===8) blade(surface,shape,at,direction+.4,.075*growth,.022*growth,
          -.22*growth,pod,vine,fade);
      }
      if (j===9) for (let k=0;k<5;k++)
        blade(surface,shape,at,k/5*turn,.065*growth,.023*growth,.053*growth,pearl,honey,fade);
      previous=at;
    }
  }
}

export function drawHealingField({surface,light,ground,radial},shape,zone,age,period,seconds) {
  const phase=age-Math.floor((age+1e-8)/period)*period;
  const pulse=1-MathUtils.smoothstep(phase,.09,.55), wave=MathUtils.smoothstep(phase,0,.48);
  const fade=1-MathUtils.smoothstep(age,seconds-.38,seconds);
  const growth=.42+.58*MathUtils.smoothstep(age,0,.61);
  ground(shape,jade,grass,(r,u,col)=>fade*([.47,.44,.37,.32,.36,.67,.18][col]
    +.30*Math.max(0,1-Math.abs(r-wave)*5)*pulse));
  // Two feathered fronts travel across the clipped surface without extending its reach.
  for (let i=0;i<2;i++) {
    const front=MathUtils.clamp(.07+.89*wave-i*.073,0,1);
    light.strip(shape.segments+1,3,(row,col)=>{
      const r=front+(col-1)*(i?.022:.054);
      light.point(radial(shape,row/shape.segments,r,.053+i*.004),i?honey:chartreuse,
        col===1?fade*pulse*(i?.86:.68):0);
    });
  }
  light.strip(shape.segments+1,3,(row,col)=>{
    light.point(radial(shape,row/shape.segments,.965+.024*col-.024,.054),chartreuse,
      col===1?fade*(.24+.28*pulse):0);
  });
  drawBeanTrellis(surface,shape,zone,growth,fade);
  for (let i=0;i<24;i++) {
    const drift=(age*(.43+.035*(i%6))+i*.382) % 1;
    const bearing=(i*.618034+age*.042)%1, r=.19+.64*((i*.433)%1);
    const center=radial(shape,bearing,r,.16+drift*(.51+.16*(i%5)));
    pollen(light,shape,center,.042+.025*(i%3),fade*Math.sin(Math.PI*drift)*(.54+.40*pulse),
      i%3?honey:chartreuse);
    if (i%4===0) {
      const tip=radial(shape,bearing,r,.24+drift*(.65+.14*(i%5))).clone();
      blade(surface,shape,tip,bearing*turn+drift*2.2,.105,.032,.07*Math.cos(drift*Math.PI),
        chartreuse,grass,fade*Math.sin(Math.PI*drift)*.88);
    }
  }
  for (let i=0;i<5;i++) {
    const span=(.32+.074*(i%3))*growth, angle=i/5+.04;
    let last=radial(shape,angle,0,.06).clone();
    for (let j=1;j<=8;j++) {
      const t=j/8, bearing=angle+.083*Math.sin(t*Math.PI*1.7+i);
      const next=radial(shape,bearing,t*span,.064+.15*Math.sin(t*Math.PI)).clone();
      rod(surface,shape,last,next,.013*growth,vine,grass,fade*.91);
      if (j===4||j===7) blade(surface,shape,next,bearing*turn+(j%2?.9:-.8),.24*growth,.067*growth,
        .08*growth,grass,jade,fade*.93);
      last=next;
    }
  }
}

// A confirmed HP event lights the recipient. A missed throw never enters this path.
export function drawRecipientGlow({surface,light,ground},shape,event,age,life,strength) {
  const t=age/life, fade=(1-t)**1.55, opening=MathUtils.smoothstep(age,0,.09);
  ground(shape,jade,chartreuse,(r,u,col)=>fade*strength*[.46,.53,.49,.37,.43,.57,0][col]);
  for (let i=0;i<3;i++) surface.strip(13,3,(row,col)=>{
    const u=row/12, a=turn*(i/3+.24*u+.16*t);
    const r=(.36+.07*Math.sin(u*Math.PI))*strength;
    surface.point(constrained(shape,event.x+Math.sin(a)*r,
      event.y+(.12+.98*u+.31*t+(col-1)*.09)*strength,event.z+Math.cos(a)*r),
      col===1?emerald:jade,fade*strength*(col===1?.66:.06)*Math.sin(Math.PI*u));
  });
  for (let band=0;band<2;band++) light.strip(33,3,(row,col)=>{
    const a=row/32*turn, r=(.42+.14*opening-.055*band)*strength;
    const shimmer=.028*Math.cos(a*3+4*t);
    const y=event.y+.06+(band*.40+(.2+.58*band)*t+shimmer)*strength;
    light.point(p.set(event.x+Math.sin(a)*r,y+(col-1)*(.12-.055*band)*strength,event.z+Math.cos(a)*r),
      band?honey:emerald,col===1?fade*strength*(band?.65:.84):0);
  });
}
