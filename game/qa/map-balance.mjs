import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createWorld} from '../world.mjs';
import {HEROES,RULES} from '../rules.mjs';

export async function writeBalanceReport(matches,layoutHash) {
  const path=new URL('../../arena/dist/layout.json',import.meta.url), bytes=await readFile(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),layoutHash,'Layout changed during games. Rerun.');
  const layout=JSON.parse(bytes), w=createWorld(layout), out=new URL('results/play/map-balance.json',import.meta.url);
  const width=layout.bounds.maxX-layout.bounds.minX;
  const round=n=>Number(n.toFixed(3));
  const point=([x,,z])=>({x,z});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  function navigate(start,checkpoints) {
    let from=start, meters=0; const waypoints=[from];
    for(const goal of checkpoints) {
      for(const to of w.path(from.x,from.z,goal.x,goal.z)) {
        const result=w.move(from.x,from.z,to.x-from.x,to.z-from.z);
        assert.ok(distance(result,to)<1e-6,`Unreachable path ${JSON.stringify(to)}`);
        meters+=distance(from,to); from=to;waypoints.push(to);
      }
      assert.ok(distance(from,goal)<1e-6,`Unreachable endpoint ${JSON.stringify(goal)}`);
    }
    const travelSeconds=Object.fromEntries(Object.entries(HEROES).map(([hero,s])=>[hero,round(meters/s.speed)]));
    return {meters:round(meters),travelSeconds,waypoints};
  }
  const routes=[];
  for (const route of layout.routes) {
    const encounter=layout.encounters.reduce((a,b)=>Math.abs(a.center[0]-route.centerline[0][0])<Math.abs(b.center[0]-route.centerline[0][0])?a:b);
    for(const team of ['north','south']) {
      const spawn=layout.spawns.filter(s=>s.team===team).sort((a,b)=>Math.abs(a.position[0])-Math.abs(b.position[0]))[0];
      const sign=Math.sign(spawn.position[2]);
      const anchors=route.centerline.filter(v=>Math.sign(v[2])===sign).sort((a,b)=>Math.abs(b[2])-Math.abs(a[2]));
      routes.push({team,spawn:spawn.id,lane:route.id,encounter:encounter.id,...navigate(point(spawn.position),[...anchors.map(point),point(encounter.center)])});
    }
  }
  const crosscuts=layout.crosscuts.map(c=>{
    const encounterFor=id=>layout.encounters.find(e=>e.id===({'west-side':'west-ambush','east-side':'east-overlook','central':'market'})[id]);
    const start=point(encounterFor(c.fromLane).center),end=point(encounterFor(c.toLane).center);
    return {...c,...navigate(start,[point(c.center),end])};
  });
  const vaultDistance=distance(...layout.objectives.map(o=>point(o.position)));
  const ranges=Object.fromEntries([['genosPalm',HEROES.genos.primary],['genosHeat',HEROES.genos.e],['genosBeam',HEROES.genos.q],['cowboyBottle',HEROES.cowboy.primary]].map(([k,s])=>[k,{metres:s.range,fractionOfMapWidth:round(s.range/width),fractionOfVaultSeparation:round(s.range/vaultDistance)}]));
  const summary={generatedAt:new Date().toISOString(),layoutSha256:layoutHash,source:'arena/dist/layout.json',mapMeters:{width,depth:layout.bounds.maxZ-layout.bounds.minZ,vaultSeparation:vaultDistance},
    rulesSource:'game/rules.mjs, game/world.mjs',vision:{unobstructedMetres:RULES.sightRange,deepGrassContactMetres:RULES.deepGrassDetection,shallowGrassContactMetres:RULES.shallowGrassDetection,samePatchOrTemporaryReveal:true},
    vegetation:layout.concealment.map(({id,center,footprint,depth})=>({id,center,footprint,depth})),attackRange:ranges,routes,crosscuts,
    travelMethod:'各队中央出生点沿该路官方布局折线控制点，逐段 world.path 寻路，world.move 复验。水平路长除以英雄基础速度，按无交战、无加减速估计。转线为经指定口连接两交火点的同类测量。',
    references:[{title:'Supercell Support · Game Modes',url:'https://sc-brawlstars.zendesk.com/hc/en-us/articles/49526599632923-Game-Modes',checked:'2026-11-29',heist:'两支三人队伍争先摧毁对手保险箱。',showdown:'单人或组队竞技，以最后存活为目标。'}],
    interpretation:'模式目标参考官方说明。米制几何、射程、探草、移动和加时数据均来自青溪茶埠当前实现。六局固定 Bot、三组种子互换阵容，仅描述这组样本。',
    northDefault:['saitama','genos','sijidou'],southDefault:['cowboy','genos','saitama'],matches};
  await writeFile(out,JSON.stringify(summary,null,2)+'\n');
}
