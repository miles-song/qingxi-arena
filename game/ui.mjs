import {FPS, HEROES, RULES} from './rules.mjs';
import {SLOT_KEYS} from './bindings.mjs';
import {artURL, iconURL} from './ui-art.mjs';
import {assetURL} from './asset-version.mjs';

const KITS = {
  saitama: {name:'埼玉', role:'战士', skills:['连续普通拳','特卖冲刺','站我后面','认真一拳'], icons:['hand-fist','footprints','shield','biceps-flexed']},
  genos: {name:'杰诺斯', role:'射手', skills:['掌心连炮','短喷','排热弹','焚烧炮'], icons:['hand','wind','flame','zap']},
  cowboy: {name:'醉牛仔', role:'法师', skills:['毒酒抛瓶','踉跄醉步','响指催酿','滚桶谢客'], icons:['bottle-wine','footprints','sparkles','barrel']},
  sijidou: {name:'四季豆', role:'辅助', skills:['弹豆','问路铃','回春豆','搭豆架'], icons:['bean','bell-ring','hand-heart','sprout']},
};
const SLOTS = ['primary','shift','e','q'];
const DISPLAY_SLOTS = ['primary','e','shift','q'];
const CAST_PHASES = {windup:'前摇',active:'施放中',recovery:'收招'};
const ABILITY_TEXT = {
  PunchFlurry:'朝身前连出快拳，贴住对手打满连击。',
  Charge:'蓄力后锁定方向，沿直线冲撞。收招后可再次移动。',
  Guard:'双臂交叉时可照常移动和转向，减轻来自正面的伤害。',
  SeriousPunch:'蓄力重击身前的敌人，使其短暂眩晕。',
  PalmFire:'双掌交替打出五发激光，每发16伤害，每轮间隔1.2秒。移动中持续瞄准。',
  JetBack:'反向喷射拉开距离，配合横移键可向侧方闪避。',
  HeatShot:'射出高温弹，对直线上的首个目标造成伤害。',
  Incinerate:'双掌释放持续光束，灼烧射线上的目标。',
  BottleLob:'抛出酒瓶，落地留下毒酒滩。',
  DrunkenStep:'踉跄向前躲闪，洒出的酒液使追兵减速。',
  CellarSnap:'打响指催动身边已洒下的酒液，伤害并减速圈内敌人。',
  RollingCask:'踢出酒桶，沿路洒酒。撞击时炸裂，震晕附近敌人。',
  SeedFlick:'移动中弹出一粒硬豆，远距离消耗敌人。',
  ScoutBell:'摇铃探查四周，草丛中的对手也会短暂显形。',
  GreenRemedy:'向准星附近的受伤队友抛出回春豆，命中后治疗。',
  VineGarden:'在身前搭起豆架，持续治疗附近队友并减速、伤害敌人。',
};
const TEAMS = {south:'南埠队',north:'北埠队'};
const opposite = team => team === 'north' ? 'south' : 'north';
const text = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const icon = name => `<svg class="ico" aria-hidden="true"><use href="${iconURL(name)}"></use></svg>`;
const face = hero => `<img class="face" alt="" src="${artURL(`${KITS[hero] ? hero : 'saitama'}-face.webp`)}">`;
const btn = (cmd,label,primary=false,extra='') => `<button type="button" class="seal${primary?' vermilion':''}" data-cmd="${cmd}" ${extra}><span>${label}</span></button>`;
const iconBtn = (cmd,label,id) => `<button type="button" class="icon-button" data-cmd="${cmd}" aria-label="${label}" title="${label}">${icon(id)}</button>`;
const hpPct = p => Math.max(0,Math.min(100,100*p.hp/(p.maxHp || 1)));
function portraits(selected) {
  return `<div class="portraits" role="group" aria-label="选择英雄">${Object.entries(KITS).map(([id,k]) =>
    `<button class="portrait" type="button" data-hero="${id}" aria-label="${k.name}" aria-pressed="${id===selected}" title="${k.name}">${face(id)}</button>`).join('')}</div>`;
}
function skills(hero, combat=false) {
  const k=KITS[hero];
  return `<div class="skills ${combat?'combat-skills':''}" aria-label="英雄技能">${DISPLAY_SLOTS.map(slot=>{
    const i=SLOTS.indexOf(slot), name=k.skills[i], binding=SLOT_KEYS[slot];
    const art=`<img alt="" src="${artURL(`${hero}-skill-${i}.webp`)}">`;
    if(combat) return `<span class="skill" data-slot="${SLOTS[i]}" aria-label="${name}，${binding}"><span class="skill-art">${art}<b class="cooldown"></b></span><kbd>${binding}</kbd></span>`;
    return `<button type="button" class="skill ability-button" data-slot="${SLOTS[i]}" aria-label="${name}，${binding}" aria-controls="ability-detail" aria-expanded="false"><span class="skill-art">${art}</span></button>`;
  }).join('')}</div>`;
}
function abilityDetail(hero,slot) {
  const ability=HEROES[hero][slot], index=SLOTS.indexOf(slot);
  const duration=ability.pool?.lifeFrames;
  const facts=[];
  if(duration) {
    facts.push(`持续 <b>${duration/FPS}</b> 秒`);
    facts.push(`每 <b>${ability.pool.periodFrames/FPS}</b> 秒生效`);
  } else if(ability.range) {
    const isMove=['Charge','JetBack','DrunkenStep'].includes(ability.clip);
    facts.push(`${isMove?'位移':(ability.projectile||ability.mobile)?'射程':'范围'} <b>${ability.range}</b> 米`);
  }
  if(slot==='primary'&&ability.mobile&&!ability.pool) {
    const shots=ability.markers.filter(m=>m.name==='fire'||m.name==='seed_fire').length;
    facts.push(`每轮 <b>${shots}</b> 发`,`攻击间隔 <b>${ability.cooldown}</b> 秒`);
  } else facts.push(`冷却 <b>${ability.cooldown}</b> 秒`);
  return `<header><h3>${KITS[hero].skills[index]}</h3><kbd>${SLOT_KEYS[slot]}</kbd></header><p>${ABILITY_TEXT[ability.clip]}</p><div class="ability-facts">${facts.map(f=>`<span>${f}</span>`).join('')}</div>`;
}
function selection(hero) {
  return `<div class="screen selection"><div class="scene-back"></div>
    <div class="brand"><h1 class="paper-swipe">青溪茶埠</h1><div class="mode">金库争夺 · 3V3</div></div>
    <img class="champion ${hero}" alt="${KITS[hero].name}" src="${artURL(`${hero}-select.webp`)}">
    <div class="hero-info"><section id="ability-detail" class="ability-detail" aria-label="技能说明" hidden></section>
    <h2>${KITS[hero].name}</h2><div class="hero-role">${icon(KITS[hero].icons[0])}${KITS[hero].role}</div>${skills(hero)}</div>
    <div class="select-roster">${portraits(hero)}</div>
    <nav class="select-actions" aria-label="开始对战">${btn('practice','开始人机对战',true)}
      <div class="room-options">${btn('create','创建房间')}${btn('join','加入房间')}</div></nav></div>`;
}
function roster(team, room, playerId) {
  const players=room.players.filter(p=>p.team===team);
  return `<section class="team ${team}"><h2>${TEAMS[team]}</h2><ol>${Array.from({length:3},(_,i)=>{
    const p=players[i];
    return p?`<li>${face(p.hero)}<span class="seat-name" title="${text(p.name)}">${text(p.name)}<small>${KITS[p.hero]?.name??''}</small></span><span class="seat-tags">${p.id===room.host?icon('crown'):''}${p.bot?'<em>机器人</em>':p.id===playerId?'<em>我</em>':''}</span></li>`:`<li class="empty-seat"><span>${icon('user-round')}</span>空席</li>`;
  }).join('')}</ol></section>`;
}
function lobby(room,id) {
  const host=room.host===id;
  return `<div class="screen room"><div class="scene-back"></div><header class="room-head"><h1 class="paper-swipe">对战房间</h1>
    <button type="button" class="room-code" data-cmd="copy" title="复制房间码" aria-label="复制房间码 ${text(room.code)}">${text(room.code)} ${icon('copy')}</button>${iconBtn('leave','退出房间','log-out')}</header>
    <div class="rosters">${roster('south',room,id)}<figure class="room-map"><img src="${artURL('map.webp')}" alt="青溪茶埠俯瞰图，上方为北库，下方为南库"><span class="vault-n">${icon('castle')}</span><span class="vault-s">${icon('castle')}</span></figure>${roster('north',room,id)}</div>
    <nav class="room-actions">${btn('seat','更换英雄')}${btn('start',host?'开始对战':'等待房主开战',true,host?'':'disabled')}</nav></div>`;
}
function vaultBar(team) {
  return `<div class="vault-bar ${team}" data-base="${team}">${icon('castle')}<div class="vault-body"><span>${TEAMS[team]}金库</span><div class="meter"><i></i></div></div><b></b></div>`;
}
function hud(me) {
  return `<div class="screen battle"><div class="battle-top">${vaultBar('south')}<div class="radar"><canvas width="200" height="200" aria-label="前向小地图"></canvas><time></time><small hidden data-overtime role="status">双库每秒 −${RULES.overtimeVaultLossPerSecond} 耐久</small></div>${vaultBar('north')}</div>
    <output class="fps-display" aria-live="off" aria-label="实际渲染帧率" title="最近一秒的实际渲染帧率">— FPS</output>
    <svg class="reticle" viewBox="0 0 32 32" aria-hidden="true" data-contact="">
      <circle cx="16" cy="16" r="2"/>
      <path class="hero-hit" d="M5 5l5 5m12 12 5 5M27 5l-5 5M10 22l-5 5"/>
      <path class="headshot-hit" d="M16 3 29 16 16 29 3 16ZM16 3v5m13 8h-5m-8 13v-5M3 16h5"/>
      <path class="vault-hit" d="M5 11V5h6m10 0h6v6m0 10v6h-6m-10 0H5v-6"/>
      <path class="restored" d="M16 5v5m0 12v5M5 16h5m12 0h5"/>
    </svg><output class="headshot-confirm" role="status" hidden></output>
    <div class="damage-edge" aria-hidden="true" hidden></div>
    <output class="knockdown-confirm" role="status" hidden></output>
    <ol class="kill-feed" aria-label="最近击倒" aria-live="polite" aria-relevant="additions"></ol>
    <div class="look-hint" id="look-instructions"><span>点击战场，移动鼠标瞄准</span><small><kbd>WASD</kbd> 移动 · <kbd>空格</kbd> 跳跃 · <kbd>Esc</kbd> 释放鼠标</small><small>键盘可按 <kbd>Enter</kbd> 进入瞄准</small></div>
    <div class="vitals">${face(me.hero)}<div class="vital-data"><output class="health-change" aria-live="off" hidden></output><div class="rank"></div><div class="life-meter"><i></i><b></b></div><div class="wallet">${icon('coins')}<b></b></div></div></div>
    <div class="cast-readout" hidden><div><kbd></kbd><strong></strong><span class="cast-phase"></span></div><small></small><i aria-hidden="true"></i></div>
    ${skills(me.hero,true)}<div class="respawn" role="status" hidden><strong></strong><span></span></div></div>`;
}
function resultBoard(match,team,caption) {
  const entries=match.players.filter(p=>p.team===team);
  return `<table class="score ${team}" aria-label="${caption}战绩"><thead><tr><th scope="col"><span class="score-heading"><b>${caption}</b><span>英雄</span></span></th><th scope="col">击败</th><th scope="col">助攻</th><th scope="col" title="对金库造成的伤害">推库</th></tr></thead><tbody>${entries.map(p=>
    `<tr><th scope="row"><span class="score-player">${face(p.hero)}<span>${text(p.name)}<small>${KITS[p.hero]?.name??''}</small></span></span></th><td>${p.kills??0}</td><td>${p.assists??0}</td><td>${Math.round(p.baseDamage??0)}</td></tr>`).join('')}</tbody></table>`;
}
function results(room,match,me) {
  const won=match.winner===me.team, draw=!match.winner;
  const reason=(match.overtime?'加时 · ':'')+(draw?'双方金库同时被毁':won?'敌方金库已击破':'我方金库已失守');
  return `<div class="screen results"><div class="scene-back"></div><div class="result-plate"></div><div class="verdict"><h1>${draw?'平局':won?'胜利':'惜败'}</h1><p>${reason}</p></div>
    <section class="score-paper" aria-label="对战战绩">${resultBoard(match,me.team,'我队')}${resultBoard(match,opposite(me.team),'敌队')}
    <nav>${btn('rematch',room.host===me.id?'再来一局':'等待房主再战',true,room.host===me.id?'':'disabled')}${btn('leave','退出房间')}</nav></section></div>`;
}
function drawMap(canvas,match,me,terrain,viewYaw) {
  const ctx=canvas.getContext('2d'), yaw=viewYaw??me.yaw??0, sin=Math.sin(yaw),cos=Math.cos(yaw);
  ctx.clearRect(0,0,200,200); ctx.save(); ctx.translate(100,100); ctx.scale(2.85,2.85);
  function point(x,z) {return [-cos*x+sin*z,-sin*x-cos*z];}
  function patch(x,z,w,h,color) {
    const corners=[[x-w/2,z-h/2],[x+w/2,z-h/2],[x+w/2,z+h/2],[x-w/2,z+h/2]];
    ctx.beginPath();corners.forEach(([a,b],i)=>ctx[i?'lineTo':'moveTo'](...point(a,b)));ctx.closePath();ctx.fillStyle=color;ctx.fill();
  }
  ctx.save();
  ctx.transform(-cos,-sin,sin,-cos,0,0);
  if(terrain)ctx.drawImage(terrain,-30,-30,60,60);
  ctx.restore();
  for(const b of match.bases) patch(b.x,b.z,4,3,b.team==='south'?'#80ddc4':'#fa8570');
  for(const p of match.players) {
    if(!p.alive||p.id===me.id) continue;
    const [x,y]=point(p.x,p.z);
    ctx.fillStyle=p.team===me.team?'#9fe5ce':'#fb8a75';ctx.beginPath();
    if(p.team===me.team) ctx.arc(x,y,1.35,0,2*Math.PI); else {ctx.moveTo(x,y-1.8);ctx.lineTo(x+1.6,y);ctx.lineTo(x,y+1.8);ctx.lineTo(x-1.6,y);}
    ctx.fill();
  }
  const [x,y]=point(me.x,me.z);ctx.translate(x,y);ctx.fillStyle='rgba(255,242,188,.25)';
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-4.7,-8.7);ctx.lineTo(4.7,-8.7);ctx.fill();
  ctx.fillStyle='#fff3c9';ctx.beginPath();ctx.moveTo(0,-2.5);ctx.lineTo(1.9,1.9);ctx.lineTo(0,1.2);ctx.lineTo(-1.9,1.9);ctx.fill();ctx.restore();
}

async function loadTerrain() {
  const response=await fetch(assetURL('/arena/layout.json'));
  if(!response.ok)return null;
  const layout=await response.json();
  const canvas=document.createElement('canvas');canvas.width=canvas.height=240;
  const c=canvas.getContext('2d');c.scale(4,4);c.translate(30,30);
  const rect=(center,size)=>c.fillRect(center[0]-size[0]/2,center[2]-size[1]/2,size[0],size[1]);
  const colors={'earth':'#514f3f','center-lane':'#696553','central-plaza':'#7c765f','raised-side-lane':'#777760','grass-flank':'#465b46','ramp':'#696d58'};
  for(const s of layout.surfaces){
    c.fillStyle=colors[s.kind]??'#62624f';
    if(s.shape==='rectangle')rect(s.center,s.size);
    else if(s.topVertices){c.beginPath();s.topVertices.forEach(([x,,z],i)=>c[i?'lineTo':'moveTo'](x,z));c.closePath();c.fill();}
  }
  c.fillStyle='#34563f';for(const g of layout.concealment)rect(g.center,g.footprint);
  c.fillStyle='#342f26';for(const wall of layout.colliders)if(wall.role==='cover'&&wall.size&&wall.center)rect(wall.center,[wall.size[0],wall.size[2]]);
  return canvas;
}

export function createUI(callbacks={}) {
  const root=document.getElementById('game-ui'), dialog=document.getElementById('game-dialog');
  const arena=document.getElementById('arena-canvas');
  const status=document.getElementById('ui-status'), error=document.getElementById('ui-error');
  const startup=document.getElementById('startup-screen');
  let startupReady=!startup;
  let state={room:null,match:null,playerId:null}, selected='saitama', page='', signature='', busy=false, modal='', stageHero='',stageTeam='';
  let terrain=null, radar=null, radarPlayer=null, lastRadarYaw, fpsDisplay=null, lastFps=null;
  let lastAimTime=null, lastAimEvent=0, contactUntil=0, contactTimer;
  let lastCombatTime=null, lastCombatEvent=0, combatTimer, recentKills=[];
  let knockdownUntil=0, damageUntil=0, damageEdgeUntil=0, damageStarted=0, damageTotal=0;
  let lastDamagePulse=-Infinity, lastIndirectHit=-Infinity, localDefeatedBy=null;
  let previewSlot=null;
  loadTerrain().then(map=>{terrain=map;updateRadar(true);}).catch(()=>{});
  let lastName='';
  try {lastName=localStorage.getItem('qingxi.nickname')||'';} catch {}
  const showMessage=(node,msg)=>{node.textContent=msg||'';node.hidden=!msg;};
  const setError=msg=>{
    showMessage(error,dialog.open?'':msg);
    const inline=dialog.querySelector('.form-error');
    if(inline) inline.textContent=dialog.open?(msg||''):'';
  };
  const setStatus=(msg,reconnect=false)=>{
    if(status.dataset.reconnecting==='true' && reconnect && status.firstChild?.textContent===msg)return;
    const focused=document.activeElement;
    const wasStatus=status.contains(focused);
    const focusRecovery=wasStatus||arena===focused||root.contains(focused)||dialog.contains(focused);
    if(reconnect) {
      closeDialog();
      setError('');
      if(document.pointerLockElement===arena) document.exitPointerLock();
    }
    status.dataset.reconnecting=String(reconnect);
    showMessage(status,msg);
    syncInteraction();
    if(!reconnect) {
      if(wasStatus) focusPage();
      return;
    }
    for(const [label,callback] of [['立即重连',callbacks.onReconnect],['返回选人',callbacks.onDisconnect]]) {
      const button=document.createElement('button');
      button.type='button';button.textContent=label;
      button.addEventListener('click',()=>callback?.());
      status.append(button);
    }
    if(focusRecovery) status.querySelector('button').focus({preventScroll:true});
  };
  function syncInteraction() {
    const reconnecting=status.dataset.reconnecting==='true';
    root.inert=!startupReady||reconnecting;
    arena.tabIndex=page==='battle'&&!root.inert?0:-1;
    if(arena.tabIndex===0) arena.setAttribute('aria-describedby','look-instructions');
    else arena.removeAttribute('aria-describedby');
  }
  function focusPage() {
    if(root.inert)return;
    const target=page==='battle'?arena:root.querySelector('h1');
    if(target) {
      if(target!==arena) target.tabIndex=-1;
      target.focus({preventScroll:true});
    }
  }
  function setStartup({phase,progress,message,error:failure}) {
    if(!startup)return;
    startupReady=phase==='ready';
    document.body.dataset.startup=phase;
    startup.hidden=startupReady;
    startup.setAttribute('aria-busy',String(phase==='loading'||phase==='warmup'));
    root.hidden=!startupReady;
    syncInteraction();
    if(!startupReady)document.body.dataset.page='startup';
    const percent=Math.floor(Math.min(1,Math.max(0,progress))*100);
    startup.querySelector('#startup-message').textContent=message;
    startup.querySelector('#startup-percent').textContent=`${percent}%`;
    const track=startup.querySelector('#startup-progress');
    track.setAttribute('aria-valuenow',percent);
    track.style.setProperty('--progress',progress);
    for(const step of startup.querySelectorAll('[data-stage]')) {
      const current=step.dataset.stage===(startupReady?'ready':phase==='warmup'?'warmup':'assets');
      if(current)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
      step.classList.toggle('complete',startupReady||(phase==='warmup'&&step.dataset.stage==='assets'));
    }
    showMessage(startup.querySelector('#startup-error'),failure);
    startup.querySelector('#startup-retry').hidden=phase!=='error';
    if(startupReady)render();
  }
  startup?.querySelector('#startup-retry').addEventListener('click',()=>callbacks.onRetryStartup?.());
  const mySeat=()=>state.room?.players.find(p=>p.id===state.playerId);
  function updateRadar(stats) {
    if(fpsDisplay && Number.isFinite(stats?.fps)) {
      const fps=stats.fps>0?Math.round(stats.fps):'—';
      if(fps!==lastFps) {lastFps=fps;fpsDisplay.textContent=`${fps} FPS`;}
    }
    if (!radar?.isConnected || !radarPlayer) return;
    const yaw=callbacks.getViewYaw?.() ?? radarPlayer.yaw ?? 0;
    if (stats!==true && Math.abs(yaw-lastRadarYaw)<0.006) return;
    drawMap(radar,state.match,radarPlayer,terrain,yaw);
    lastRadarYaw=yaw;
  }
  let dialogOpener=null;
  const closeDialog=()=>{
    if(dialog.open) dialog.close();
    if(dialogOpener?.isConnected) dialogOpener.focus({preventScroll:true});
    dialogOpener=null;
    modal='';
  };
  let pinnedAbility='';
  function showAbility(button) {
    const detail=root.querySelector('#ability-detail');
    if(!detail) return;
    const previous=root.querySelector('.ability-button[aria-expanded="true"]');
    if(previous===button && button) return;
    if(previous) {
      previous.setAttribute('aria-expanded','false');
      previous.removeAttribute('aria-describedby');
    }
    detail.hidden=!button;
    if(!button) return;
    detail.innerHTML=abilityDetail(selected,button.dataset.slot);
    detail.style.setProperty('--notch-x',`${button.offsetLeft+button.offsetWidth/2}px`);
    button.setAttribute('aria-expanded','true');
    button.setAttribute('aria-describedby','ability-detail');
  }
  function dismissAbility() {
    pinnedAbility='';
    showAbility(null);
  }
  root.addEventListener('pointerover',ev=>{
    const button=ev.target.closest('.ability-button');
    if(button && !pinnedAbility && ev.pointerType==='mouse') showAbility(button);
  });
  root.addEventListener('pointerout',ev=>{
    if(!pinnedAbility && ev.target.closest('.hero-info') && !ev.relatedTarget?.closest?.('.hero-info')) showAbility(null);
  });
  root.addEventListener('focusin',ev=>{
    if(ev.target.matches('.ability-button') && !pinnedAbility) showAbility(ev.target);
  });
  root.addEventListener('focusout',ev=>{
    if(!pinnedAbility && ev.target.matches('.ability-button') && !ev.relatedTarget?.matches('.ability-button')) showAbility(null);
  });
  document.addEventListener('pointerdown',ev=>{
    if(page==='selection' && !ev.target.closest('.ability-button,#ability-detail')) dismissAbility();
  });
  document.addEventListener('keydown',ev=>{
    if(ev.key==='Escape' && page==='selection') dismissAbility();
  });
  function showDialog(type,opener) {
    const me=mySeat();modal=type;stageHero=type==='seat'?me.hero:selected;stageTeam=me?.team;
    dialogOpener=opener;
    dialog.classList.toggle('entry-slip',type==='join'||type==='create');
    dialog.setAttribute('aria-labelledby','dialog-title');
    setError('');
    dialog.innerHTML=`<form novalidate><header><h2 id="dialog-title">${{join:'加入房间',create:'创建房间',seat:'更换英雄',leave:'退出房间'}[type]}</h2>${iconBtn('cancel','关闭','x')}</header>
      ${type==='leave'?'<p>确定离开当前房间？</p>':type==='seat'?`${portraits(stageHero)}<fieldset><legend>选择阵营</legend>${Object.entries(TEAMS).map(([key,label])=>
        `<label class="team-choice"><input type="radio" name="team" value="${key}" ${key===stageTeam?'checked':''}>${label}</label>`).join('')}</fieldset>`:
        `<div class="entry-field"><label for="entry-name">玩家昵称</label><input id="entry-name" name="name" autocomplete="nickname" maxlength="18" placeholder="输入昵称" value="${text(lastName)}" aria-describedby="entry-name-error" required><p id="entry-name-error" class="field-error" aria-live="polite"></p></div>${type==='join'?'<div class="entry-field"><label for="entry-code">房间码</label><input id="entry-code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="6 位字母或数字" aria-describedby="entry-code-error" required><p id="entry-code-error" class="field-error" aria-live="polite"></p></div>':''}`}
      <div class="form-error" role="alert"></div><button type="submit" class="seal vermilion"><span>${{join:'加入房间',create:'创建房间',seat:'确认选择',leave:'退出房间'}[type]}</span></button></form>`;
    dialog.showModal();(dialog.querySelector('input:not([type=radio])') || dialog.querySelector('[aria-pressed=true]') || dialog.querySelector('button')).focus();
  }
  function fieldError(input,message) {
    const note=dialog.querySelector(`#entry-${input.name}-error`);
    if(note.textContent!==message) note.textContent=message;
    input.setAttribute('aria-invalid',String(Boolean(message)));
  }
  function validateField(input) {
    const value=input.value.trim();
    const message=input.name==='code'
      ? (/^[A-Z0-9]{6}$/.test(value)?'':'请输入 6 位字母或数字房间码')
      : (value?'':'请输入玩家昵称');
    fieldError(input,message);
    return !message;
  }
  function entryChanged(input) {
    if(input.name==='code') {
      const uppercase=input.value.replace(/[a-z]/g,c=>c.toUpperCase());
      if(input.value!==uppercase) {
        const {selectionStart,selectionEnd,selectionDirection}=input;
        input.value=uppercase;
        input.setSelectionRange(selectionStart,selectionEnd,selectionDirection);
      }
    }
    if(input.hasAttribute('aria-invalid') || (input.name==='code' && /[^A-Z0-9]|.{7}/.test(input.value))) validateField(input);
    setError('');
  }
  dialog.addEventListener('input',ev=>{
    if(!ev.isComposing && ev.target.matches('.entry-field input')) entryChanged(ev.target);
  });
  dialog.addEventListener('compositionend',ev=>{
    if(ev.target.matches('.entry-field input')) entryChanged(ev.target);
  });
  dialog.addEventListener('focusout',ev=>{
    if(dialog.open && ev.target.matches('.entry-field input') && ev.relatedTarget?.closest('form') &&
        !ev.relatedTarget.closest('[data-cmd="cancel"]') && ev.target.getAttribute('aria-invalid')!=='true') validateField(ev.target);
  });
  dialog.addEventListener('paste',ev=>{
    if(!ev.target.matches('#entry-code') || !ev.clipboardData) return;
    const pasted=ev.clipboardData.getData('text');
    if(pasted===pasted.trim()) return;
    ev.preventDefault();
    const input=ev.target;
    input.setRangeText(pasted.trim(),input.selectionStart,input.selectionEnd,'end');
    entryChanged(input);
  });
  async function act(name,arg) {
    if(busy)return false;
    setError('');busy=true;
    const source=dialog.open?dialog:root;const locked=[...source.querySelectorAll('button:not(:disabled)')];
    const focused=document.activeElement;
    locked.forEach(b=>b.disabled=true);
    try {await callbacks[name]?.(arg);return !error.textContent && !(dialog.open&&dialog.querySelector('.form-error')?.textContent);}
    catch(e){
      if(source===dialog&&!dialog.open)return false;
      if(name==='onJoin' && e?.status===404) {
        const input=dialog.querySelector('#entry-code');
        if(input && input.value.trim()===arg.code) {
          fieldError(input,'找不到这个房间，请核对房间码');
          input.focus();
        }
      } else {
        const network=e instanceof TypeError && /fetch|network|load failed/i.test(e.message);
        setError(network?'连接失败，请检查网络后重试':(e?.message||'操作失败，请重试'));
      }
      return false;
    }
    finally {
      busy=false;locked.forEach(b=>b.disabled=false);
      if(document.activeElement===document.body && locked.includes(focused) && focused.isConnected) focused.focus({preventScroll:true});
    }
  }
  function clearAimContact() {
    clearTimeout(contactTimer);
    const reticle=root.querySelector('.reticle');
    if(reticle) reticle.dataset.contact='';
    const label=root.querySelector('.headshot-confirm');
    if(label)label.hidden=true;
  }
  function resetAimFeedback() {
    setSkillPreview(null);
    clearAimContact();
    lastAimTime=null;
    lastAimEvent=0;
    contactUntil=0;
    clearTimeout(combatTimer);
    lastCombatTime=null;
    lastCombatEvent=0;
    recentKills=[];
    knockdownUntil=damageUntil=damageEdgeUntil=damageStarted=damageTotal=0;
    lastDamagePulse=lastIndirectHit=-Infinity;
    localDefeatedBy=null;
    expireCombatFeedback();
  }
  function updateAimFeedback(match,me) {
    const reticle=root.querySelector('.reticle');
    if(lastAimTime!==null && match.time<lastAimTime) resetAimFeedback();
    reticle.classList.toggle('inactive',!me.alive);
    if(!me.alive) {
      clearAimContact();
      lastAimTime=null;
      lastAimEvent=0;
      return;
    }
    if(match.time>=contactUntil && reticle.dataset.contact) clearAimContact();
    const previousTime=lastAimTime;
    lastAimTime=match.time;
    let latest;
    for(const event of match.events??[]) {
      if(event.id<=lastAimEvent) continue;
      lastAimEvent=event.id;
      if(previousTime===null || event.time<=previousTime || event.time>match.time ||
          match.time-event.time>=.24 || event.source!==me.id || event.direct!==true || !(event.value>0)) continue;
      if(['hit','base_hit','heal'].includes(event.kind)) latest=event;
    }
    if(!latest) return;
    clearTimeout(contactTimer);
    const headshot=latest.kind==='hit'&&latest.headshot===true;
    reticle.dataset.contact=headshot?'headshot':latest.kind;
    const label=root.querySelector('.headshot-confirm');
    label.hidden=!headshot;
    if(headshot)label.textContent=`爆头${Number.isFinite(latest.multiplier)?` ×${latest.multiplier}`:''}`;
    contactUntil=latest.time+(headshot ? .65 : .24);
    contactTimer=setTimeout(clearAimContact,(contactUntil-match.time)*1000);
  }
  function expireCombatFeedback() {
    clearTimeout(combatTimer);
    const now=performance.now();
    recentKills=recentKills.filter(entry=>entry.until>now);
    const feed=root.querySelector('.kill-feed');
    if(feed) {
      const key=recentKills.map(entry=>entry.key).join(',');
      if(feed.dataset.key!==key) {
        feed.dataset.key=key;
        feed.innerHTML=recentKills.map(entry=>entry.html).join('');
      }
    }
    for(const [selector,until] of [['.knockdown-confirm',knockdownUntil],['.health-change',damageUntil],['.damage-edge',damageEdgeUntil]]) {
      const node=root.querySelector(selector);
      if(node) node.hidden=until<=now;
    }
    const expirations=[knockdownUntil,damageUntil,damageEdgeUntil,...recentKills.map(entry=>entry.until)].filter(until=>until>now);
    if(expirations.length) combatTimer=setTimeout(expireCombatFeedback,Math.max(1,Math.min(...expirations)-now));
  }
  function combatant(event,side,match) {
    const id=event[side];
    const player=match.players.find(p=>p.id===id)??state.room?.players.find(p=>p.id===id);
    return {id,name:event[`${side}Name`]??player?.name,hero:event[`${side}Hero`]??player?.hero,
      team:event[`${side}Team`]??player?.team};
  }
  function combatantLabel(player) {
    const hero=KITS[player.hero]?.name;
    return player.name ? `${player.name}${hero?`（${hero}）`:''}` : hero??'未知对手';
  }
  function updateCombatFeedback(match,me) {
    if(lastCombatTime!==null && match.time<lastCombatTime) resetAimFeedback();
    const previousTime=lastCombatTime;
    lastCombatTime=match.time;
    let damage=0, pulse=false;
    for(const event of match.events??[]) {
      if(!Number.isFinite(event.id) || event.id<=lastCombatEvent) continue;
      lastCombatEvent=event.id;
      if(previousTime===null || !Number.isFinite(event.time) || event.time<=previousTime || event.time>match.time || match.time-event.time>.75) continue;
      if(event.kind==='kill') {
        const from=combatant(event,'source',match), to=combatant(event,'target',match);
        const relation=from.id===me.id?'你':from.team===me.team?'队友':'敌方';
        const fromLabel=combatantLabel(from), toLabel=combatantLabel(to);
        const until=performance.now()+4500-(match.time-event.time)*1000;
        recentKills.unshift({key:event.id,until,html:`<li data-relation="${from.team===me.team?'ally':'enemy'}"><span class="feed-relation">${relation}</span>${KITS[from.hero]?face(from.hero):''}<span class="feed-name" title="${text(fromLabel)}">${text(from.name??KITS[from.hero]?.name??'未知对手')}</span><span class="feed-verb">击倒</span><span class="feed-name" title="${text(toLabel)}">${text(to.id===me.id?'你':to.name??KITS[to.hero]?.name??'未知对手')}</span>${KITS[to.hero]?face(to.hero):''}</li>`});
        recentKills=recentKills.slice(0,3);
        if(from.id===me.id) {
          const notice=root.querySelector('.knockdown-confirm');
          notice.innerHTML=`${icon('swords')}<span>击倒 <strong>${text(toLabel)}</strong></span>`;
          knockdownUntil=performance.now()+2200-(match.time-event.time)*1000;
        }
        if(to.id===me.id) localDefeatedBy=from;
      }
      if(event.kind==='hit' && event.target===me.id && Number.isFinite(event.value) && event.value>0) {
        damage+=event.value;
        const indirect=event.direct!==true;
        if(event.time-lastDamagePulse>=.8 && (!indirect || event.time-lastIndirectHit>.8)) {
          pulse=true;
          lastDamagePulse=event.time;
        }
        if(indirect) lastIndirectHit=event.time;
      }
    }
    if(damage>0) {
      if(match.time-damageStarted>.8) damageTotal=0;
      if(!damageTotal) damageStarted=match.time;
      damageTotal+=damage;
      root.querySelector('.health-change').textContent=`−${Math.ceil(damageTotal)} 生命`;
      damageUntil=performance.now()+1100;
      if(pulse) damageEdgeUntil=performance.now()+180;
    }
    if(me.alive) localDefeatedBy=null;
    const defeatedBy=me.defeatedBy??localDefeatedBy;
    const death=root.querySelector('.respawn');
    death.hidden=me.alive;
    if(!me.alive) {
      const source=defeatedBy?combatantLabel(defeatedBy):'';
      const title=source?`被 ${source} 击倒`:'你已被击倒';
      if(death.querySelector('strong').textContent!==title) death.querySelector('strong').textContent=title;
      const remaining=`复活倒计时 ${Math.max(0,Math.ceil(me.respawnIn??0))} 秒`;
      if(death.querySelector('span').textContent!==remaining) death.querySelector('span').textContent=remaining;
    }
    expireCombatFeedback();
  }
  function setSkillPreview(slot) {
    const me=state.match?.players.find(p=>p.id===state.playerId);
    const next=slot && (slot!=='primary'||me?.hero==='cowboy') && SLOTS.includes(slot) && page==='battle' && me?.alive &&
      me.availableSkills?.[slot]!==false ? slot : null;
    if(previewSlot===next)return;
    previewSlot=next;
    if(page==='battle'&&me) updateCastReadout(state.match,me);
  }
  function updateCastReadout(match,me) {
    const panel=root.querySelector('.cast-readout');
    const cast=me.castState;
    if(!me.alive || (previewSlot && me.availableSkills?.[previewSlot]===false)) previewSlot=null;
    const phase=previewSlot?'aim':cast?.phase;
    const slot=previewSlot??cast?.slot;
    const show=me.alive && SLOTS.includes(slot) && (phase==='aim'||Boolean(CAST_PHASES[phase]));
    panel.hidden=!show;
    for(const icon of root.querySelectorAll('.combat-skills .skill')) {
      icon.classList.toggle('chosen',Boolean(show&&icon.dataset.slot===slot));
    }
    if(!show) return;
    const key=SLOT_KEYS[slot];
    if(panel.dataset.phase!==phase || panel.dataset.slot!==slot || panel.dataset.hero!==me.hero) {
      panel.querySelector('kbd').textContent=key;
      panel.querySelector('strong').textContent=KITS[me.hero].skills[SLOTS.indexOf(slot)];
      panel.querySelector('.cast-phase').textContent=CAST_PHASES[phase]??'';
      panel.querySelector('small').textContent=phase==='aim'?(slot==='primary'?'松开左键抛瓶 · 右键取消':`松开 ${key} 释放 · 右键取消`):'';
    }
    panel.dataset.phase=phase;
    panel.dataset.slot=slot;
    panel.dataset.hero=me.hero;
    if(phase!=='aim') {
      const [start,end]=phase==='windup'?[cast.issuedAt,cast.activeAt]:phase==='active'?[cast.activeAt,cast.recoveryAt]:[cast.recoveryAt,cast.readyAt];
      const progress=end>start?Math.min(1,Math.max(0,(match.time-start)/(end-start))):1;
      panel.style.setProperty('--cast-progress',progress);
    }
  }
  function updateHud(match,me) {
    const q=s=>root.querySelector(s);
    for(const b of match.bases) {
      const bar=q(`[data-base="${b.team}"]`);if(!bar)continue;
      const n=hpPct(b);bar.querySelector('i').style.width=n+'%';bar.querySelector('b').textContent=Math.ceil(n)+'%';
    }
    const t=match.overtime?Math.floor(Math.max(0,match.time-RULES.lifetime)):Math.ceil(Math.max(0,match.timeRemaining??(RULES.lifetime-match.time)));
    q('time').textContent=`${match.overtime?'加时 +':''}${Math.floor(t/60).toString().padStart(2,'0')}:${(t%60).toString().padStart(2,'0')}`;
    q('[data-overtime]').hidden=!match.overtime;
    q('.rank').textContent=`${KITS[me.hero].name} · Lv.${me.level}`;
    q('.life-meter i').style.width=hpPct(me)+'%';q('.life-meter b').textContent=`${Math.ceil(me.hp)} / ${me.maxHp}`;
    q('.wallet b').textContent=me.coins;
    for(const slot of SLOTS) {
      const el=q(`.combat-skills [data-slot="${slot}"]`), remaining=Math.max(0,me.cooldowns?.[slot]||0);
      const unavailable=me.availableSkills?.[slot]===false;
      const locked=unavailable && remaining<=.04;
      el.classList.toggle('waiting',remaining>.04);
      el.classList.toggle('cast-locked',locked);
      el.querySelector('b').textContent=remaining>.04?(remaining<1?remaining.toFixed(1):Math.ceil(remaining)):locked?'−':'';
      el.style.setProperty('--cool',Math.min(100,remaining/HEROES[me.hero][slot].cooldown*100)+'%');
    }
    updateAimFeedback(match,me);
    updateCombatFeedback(match,me);
    updateCastReadout(match,me);
    radar=q('.radar canvas');
    radarPlayer=me;
    updateRadar(true);
  }
  function render(force=false) {
    if(!startupReady)return;
    const {room,match,playerId}=state;
    const me=match?.players.find(p=>p.id===playerId)||mySeat();
    const next=!room?'selection':!match||!me?'lobby':match.phase==='ended'?'results':'battle';
    const key=next==='selection'?selected:next==='lobby'?JSON.stringify([room,playerId]):next==='battle'?JSON.stringify([room.code,playerId,me.hero]):JSON.stringify([room.code,room.host,playerId,match.players,match.winner,match.reason,match.overtime]);
    if(force||page!==next||signature!==key) {
      const focused=document.activeElement;
      const changingPage=page!==next;
      const focusInPage=focused===arena||root.contains(focused)||dialog.contains(focused);
      const command=root.contains(focused)?focused.dataset.cmd:null;
      pinnedAbility='';
      if(page==='battle'||next==='battle') resetAimFeedback();
      if(page==='battle' && next!=='battle') setSkillPreview(null);
      if(page!==next){closeDialog();setError('');}
      page=next;signature=key;document.body.dataset.page=next;
      root.innerHTML=next==='selection'?selection(selected):next==='lobby'?lobby(room,playerId):next==='battle'?hud(me):results(room,match,me);
      syncInteraction();
      if(changingPage&&focusInPage) focusPage();
      else if(command&&!root.inert) root.querySelector(`[data-cmd="${command}"]:not(:disabled)`)?.focus({preventScroll:true});
      fpsDisplay=root.querySelector('.fps-display');lastFps=null;
    }
    if(next==='battle')updateHud(match,me);
  }
  function selectHero(id,inModal) {
    if(!KITS[id])return;
    if(inModal){stageHero=id;dialog.querySelectorAll('[data-hero]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.hero===id)));}
    else {selected=id;render();root.querySelector(`[data-hero="${id}"]`).focus({preventScroll:true});}
  }
  async function handleClick(e) {
    const target=e.target.closest('button');if(!target||target.disabled||busy)return;
    if(target.matches('.ability-button')) {
      if(pinnedAbility===target.dataset.slot) dismissAbility();
      else {
        pinnedAbility=target.dataset.slot;
        showAbility(target);
      }
      return;
    }
    const cmd=target.dataset.cmd;
    if(target.dataset.hero){selectHero(target.dataset.hero,dialog.contains(target));return;}
    if(cmd==='practice') {
      target.querySelector('span').textContent='正在进入战场…';
      if(!await act('onPractice',{hero:selected,name:lastName||'茶客'})) {
        if(target.isConnected)target.querySelector('span').textContent='开始人机对战';
      }
      return;
    }
    if(['join','create','seat','leave'].includes(cmd)){showDialog(cmd,target);return;}
    if(cmd==='cancel'){closeDialog();setError('');return;}
    if(cmd==='copy'){
      const code=state.room.code;
      let copied=false;
      try {await navigator.clipboard.writeText(code);copied=true;} catch {}
      if(state.room?.code!==code||root.inert)return;
      setStatus(copied?'房间码已复制':`房间码 ${code}`);
      if(copied) setTimeout(()=>{if(status.textContent==='房间码已复制')setStatus('');},1800);
      return;
    }
    if(cmd==='start'||cmd==='rematch')await act(cmd==='start'?'onStart':'onRematch');
  }
  for(const node of [root,dialog]){
    node.addEventListener('click',handleClick);
    node.addEventListener('keydown',e=>{
      if(!e.target.dataset.hero||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();const ids=Object.keys(KITS),idx=ids.indexOf(e.target.dataset.hero);
      const id=ids[(idx+(e.key==='ArrowRight'?1:3))%4];selectHero(id,node===dialog);node.querySelector(`[data-hero="${id}"]`).focus();
    });
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog();setError('');});
  dialog.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;const form=e.target,values=new FormData(form),type=modal;
    let fn,arg;
    if(type==='seat'){fn='onSeat';arg={hero:stageHero,team:values.get('team')||stageTeam};}
    else if(type==='leave')fn='onLeave';
    else {
      const name=String(values.get('name')||'').trim(),code=String(values.get('code')||'').trim().toUpperCase();
      const invalid=[...form.querySelectorAll('.entry-field input')].filter(input=>!validateField(input));
      if(invalid.length){invalid[0].focus();return;}
      lastName=name;try{localStorage.setItem('qingxi.nickname',name);}catch{}
      fn=type==='join'?'onJoin':'onCreate';arg={hero:selected,name,...(type==='join'?{code}:{})};
    }
    if(await act(fn,arg)&&modal===type)closeDialog();
  });
  const focusArena=()=>{if(page==='battle'&&!root.inert) callbacks.onFocus?.();};
  arena.addEventListener('click',focusArena);
  arena.addEventListener('keydown',event=>{
    if(event.code!=='Enter'||event.repeat||document.pointerLockElement===arena)return;
    event.preventDefault();
    focusArena();
  });
  document.addEventListener('pointerlockchange',()=>{
    if(page==='battle'&&document.pointerLockElement===arena) setError('');
  });
  const setState=next=>{state={...state,...next};render();};
  render();return {setState,setError,setStatus,setStartup,updateRadar,resetAimFeedback,setSkillPreview};
}
