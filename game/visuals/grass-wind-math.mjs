export function grassOffsetAt(x,z,growth,phase,time,bladeY) {
  const band=x*.78+z*.42-time*2.65;
  const gust=.5+.5*Math.sin(band);
  const ripple=Math.sin(2.1*band+phase*1.35);
  const flutter=Math.sin(time*5.8+x*1.87-z*1.12+Math.PI*2*phase);
  const lever=growth*growth*Math.max(.16,Math.min(1.8,bladeY));
  const downwind=(.025+.17*gust+.056*ripple+.038*flutter)*lever;
  return [.91*downwind-.022*flutter*lever,-.14*Math.abs(downwind),
    .42*downwind+.052*flutter*lever];
}

export function grassFadeAt(ndcX,ndcY,viewDistance,viewerDistance=null,inGrass=true) {
  if(!inGrass)return 1;
  let edge=Math.max(0,Math.min(1,(1-Math.max(Math.abs(ndcX)/.78,Math.abs(ndcY)/1.05))/.35));
  const screen=edge*edge*(3-2*edge);
  const reach=viewerDistance===null?2.50:viewerDistance+2.25;
  edge=Math.max(0,Math.min(1,(viewDistance-reach+.85)/.85));
  const near=edge*edge*(3-2*edge);
  return 1-.965*screen*(1-near);
}
