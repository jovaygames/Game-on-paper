/* PaperBot - Dedicated AI & Adaptive Learning Engine for Paper Game Notebook */
const AI_MEM_KEY='pgn_paper_ai_memory';

function defaultAiMemory(){
  return {
    wins:0,
    losses:0,
    lastWinner:null,
    recentResults:[],
    byDifficulty:{
      Easy:{wins:0,losses:0},
      Medium:{wins:0,losses:0},
      Hard:{wins:0,losses:0},
      Pro:{wins:0,losses:0},
      Test:{wins:0,losses:0}
    },
    weights:{lowHp:1.2,highAtk:1.0,healer:1.3,aoe:1.1,status:1.0},
    threatByUnit:{}
  };
}

function loadAiMemory(){
  const base=defaultAiMemory();
  try{
    const raw=JSON.parse(localStorage.getItem(AI_MEM_KEY)||'{}');
    if(!raw||typeof raw!=='object')return base;
    return {
      wins:Number(raw.wins||0),
      losses:Number(raw.losses||0),
      lastWinner:raw.lastWinner||null,
      recentResults:Array.isArray(raw.recentResults)?raw.recentResults.slice(-12):[],
      byDifficulty:{...base.byDifficulty,...(raw.byDifficulty||{})},
      weights:{...base.weights,...(raw.weights||{})},
      threatByUnit:(raw.threatByUnit&&typeof raw.threatByUnit==='object')?{...raw.threatByUnit}:{}
    };
  }catch(e){return base;}
}

function saveAiMemory(mem){
  try{localStorage.setItem(AI_MEM_KEY,JSON.stringify(mem));}catch(e){}
}

function clampWeight(v){return Math.max(0.5,Math.min(2.5,Math.round(v*100)/100));}

function notePaperBotChoice(kind,target){
  if(!match||match.online)return;
  if(!match._paperbotTrace)match._paperbotTrace={choices:{},targets:{}};
  match._paperbotTrace.choices[kind]=(match._paperbotTrace.choices[kind]||0)+1;
  if(target&&target.id)match._paperbotTrace.targets[target.id]=(match._paperbotTrace.targets[target.id]||0)+1;
}

function recordPaperAiOutcome(playerWon){
  const mem=loadAiMemory();
  const diff=(match&&match.difficulty)||aiDifficulty||'Medium';
  if(!mem.byDifficulty[diff])mem.byDifficulty[diff]={wins:0,losses:0};
  if(playerWon){mem.losses+=1;mem.byDifficulty[diff].losses+=1;}
  else{mem.wins+=1;mem.byDifficulty[diff].wins+=1;}
  mem.lastWinner=playerWon?'player':'ai';
  mem.recentResults=[...(mem.recentResults||[]),playerWon?'P':'A'].slice(-12);

  // Learn from match outcomes: reward tactics when bot wins, nudge & track player threats when bot loses
  const delta=playerWon?-0.08:0.1;
  const trace=match&&match._paperbotTrace;
  if(trace&&trace.choices){
    Object.keys(trace.choices).forEach(k=>{
      if(typeof mem.weights[k]==='number')mem.weights[k]=clampWeight(mem.weights[k]+delta);
    });
  }
  if(match&&Array.isArray(match.player)){
    match.player.forEach(p=>{
      if(!p||!p.id||p.isSummon)return;
      const prev=Number(mem.threatByUnit[p.id]||0);
      const dmgScore=(Number(p.dealtTotal||0)/150);
      const winBonus=(playerWon&&p.hp>0)?0.25:(playerWon?0.1:-0.05);
      mem.threatByUnit[p.id]=Math.max(0,Math.min(3,Math.round((prev+winBonus+dmgScore*0.15)*100)/100));
    });
  }
  saveAiMemory(mem);
}

function wouldHitTriggerAntiTarget(u,sideList,sideKey){
  if(!match||!u||!hasAntiTargetProtection(u,sideList))return false;
  const kh=getUnitHitCount(u.uid,sideKey)+1;
  const maxOther=getMaxOtherHitsOnSide(u.uid,sideKey);
  return kh>=4&&kh>maxOther;
}

function wouldAoeTriggerAntiTarget(sideList,sideKey){
  if(!match||!Array.isArray(sideList))return false;
  const living=sideList.filter(u=>u&&u.hp>0&&!u.invuln);
  if(!living.length)return false;
  const simCounts={...((match.hitCountsBySide&&match.hitCountsBySide[sideKey])||{})};
  living.forEach(u=>{simCounts[u.uid]=Number(simCounts[u.uid]||0)+1;});
  return living.some(u=>{
    if(!hasAntiTargetProtection(u,sideList))return false;
    const c=Number(simCounts[u.uid]||0);
    if(c<4)return false;
    for(const [k,v] of Object.entries(simCounts)){
      if(k===u.uid)continue;
      if(Number(v||0)>=c)return false;
    }
    return true;
  });
}

function getAiSafeTargets(at){
  if(!Array.isArray(at)||!at.length)return [];
  const safe=at.filter(u=>!wouldHitTriggerAntiTarget(u,match.player,'player'));
  return safe.length>0?safe:at;
}

function scoreAiTarget(u,mem,hot){
  let s=0;
  const hpRatio=(u.maxHp>0)?(u.hp/u.maxHp):1;
  if(u.hp<=45)s+=3.2*mem.weights.lowHp;
  s+=(1-hpRatio)*2.0*mem.weights.lowHp;
  s+=((u.atk||0)/25)*mem.weights.highAtk*(hot?1.35:1.0);
  if(u.id==='eraser_monk'||u.id==='builderman'||u.id==='farmer'||u.id==='medic'||u.id==='super_medic')s+=1.6*mem.weights.healer;
  if(u.id==='spellbook_guy'||u.id==='graphite_knight'||u.id==='cyclops')s+=0.8;
  s+=Number((mem.threatByUnit&&mem.threatByUnit[u.id])||0)*1.15;
  if(hasAntiTargetProtection(u,match.player)){
    const c=getUnitHitCount(u.uid,'player'),mo=getMaxOtherHitsOnSide(u.uid,'player');
    if(c>=2&&c>mo)s-=2.5;
  }
  return s;
}

function pickAiTarget(at){
  const safe=getAiSafeTargets(at);
  const noKingLead=safe.filter(u=>{
    if(!hasAntiTargetProtection(u,match.player))return true;
    const c=getUnitHitCount(u.uid,'player'),mo=getMaxOtherHitsOnSide(u.uid,'player');
    return !(c>=2&&c>mo);
  });
  const pool=(noKingLead.length>0)?noKingLead:safe;
  if(match.difficulty==='Easy'||match.difficulty==='Test')return pool[Math.floor(Math.random()*pool.length)];
  if(match.difficulty==='Medium'){
    const lm=[...pool].sort((a,b)=>a.hp-b.hp)[0];
    return Math.random()<0.65&&lm?lm:pool[Math.floor(Math.random()*pool.length)];
  }
  const mem=loadAiMemory();
  const hot=Array.isArray(mem.recentResults)&&mem.recentResults.slice(-3).filter(r=>r==='P').length>=2;
  const ranked=[...pool].sort((a,b)=>scoreAiTarget(b,mem,hot)-scoreAiTarget(a,mem,hot));
  if(match.difficulty==='Pro'){
    const pick=ranked[0]||pool[0]||at[0];
    if(pick.hp<=45)notePaperBotChoice('lowHp',pick);
    else if(pick.id==='eraser_monk'||pick.id==='builderman'||pick.id==='medic'||pick.id==='super_medic')notePaperBotChoice('healer',pick);
    else if((pick.atk||0)>=30)notePaperBotChoice('highAtk',pick);
    return pick;
  }
  if(match.difficulty==='Hard'){
    const pick=Math.random()<0.82?ranked[0]:[...pool].sort((a,b)=>a.hp-b.hp)[0];
    notePaperBotChoice('lowHp',pick);
    return pick||pool[0]||at[0];
  }
  return pool[0]||at[0];
}

function runEnemyStep(){
  if(!match||match.over||match.turnSide!=='enemy')return;
  try{
    if(!match.enemy.filter(f=>f.hp>0).length){checkOutcomeOrAdvance();return;}
    let a=getActiveFighter();
    if(!a||a.hp<=0){
      const idx=match.enemy.findIndex(f=>f.hp>0);
      if(idx!==-1){match.turnIndex=idx;match.enemyTurnIndex=idx;a=match.enemy[idx];}
    }
    const ats=match.player.filter(f=>f.hp>0&&!f.invuln);
    if(a&&a.hp>0&&ats.length){
      a.statuses=a.statuses||{burn:0,freeze:0,poison:0,confused:false};
      const mem=loadAiMemory();
      if(a.statuses.freeze>0){
        a.statuses.freeze-=1;
        log(`Enemy ${a.name} is Frozen and deals 0 DMG.`);
      }else if(match.difficulty!=='Easy'&&match.difficulty!=='Test'){
        const t=pickAiTarget(ats),ti=match.player.findIndex(p=>p.uid===t.uid);
        const preferAoe=mem.weights.aoe>=1.05;
        if(a.id==='cyclops'&&ats.length>=2&&!wouldAoeTriggerAntiTarget(match.player,'player')&&(match.difficulty==='Hard'||match.difficulty==='Pro'||(preferAoe&&Math.random()<0.6))){
          notePaperBotChoice('aoe',t);
          playPaperSfx('boom');
          log(`Enemy ${a.name} swung his hammer at your whole team for 35.5 DMG each!`);
          ats.forEach(p=>{applyDamage(p,35.5,{sideList:match.player,attacker:a,mode:'hammer_swing',deferAntiTarget:true});});
          checkTeamAntiTargetAfterAoe(match.player,'enemy');
        }else if(a.id==='graphite_knight'){
          const tp=getTotalPlantedPens();
          if(tp>=2&&!wouldAoeTriggerAntiTarget(match.player,'player')){
            notePaperBotChoice('aoe',t);
            playPaperSfx('boom');
            const dmg=GLITTERBOMB_BASE_DMG+tp*GLITTERBOMB_PER_PEN_DMG;
            log(`Enemy Graphite Knight threw Glitterbomb for ${dmg} DMG (${tp} planted ink bombs)!`);
            match.player.forEach(p=>{if(p.hp>0)applyDamage(p,dmg,{sideList:match.player,attacker:a,mode:'glitterbomb',deferAntiTarget:true});});
            checkTeamAntiTargetAfterAoe(match.player,'enemy');
            [...match.player,...match.enemy].forEach(u=>{u.plantedPens=0;});
          }else if(match.difficulty==='Pro'&&(a.plantedPensTotal||0)<2){
            a.plantedPensTotal=(a.plantedPensTotal||0)+1;
            t.plantedPens=(t.plantedPens||0)+1;
            log(`Enemy Graphite Knight placed a rough Ink Bomb sticker onto ${t.name} (+5 Glitterbomb DMG)!`);
          }else if(ti!==-1&&(match.difficulty==='Hard'||match.difficulty==='Pro')&&![ti-1,ti+1].some(adj=>adj>=0&&adj<match.player.length&&wouldHitTriggerAntiTarget(match.player[adj],match.player,'player'))){
            notePaperBotChoice('aoe',t);
            const mh=applyDamage(t,GRAPHITE_STRIKE_DMG,{sideList:match.player,attacker:a,mode:'graphite_strike'});
            [ti-1,ti+1].forEach(adj=>{if(adj>=0&&adj<match.player.length&&match.player[adj].hp>0){applyDamage(match.player[adj],GRAPHITE_SPLASH_DMG,{sideList:match.player,attacker:a,mode:'graphite_strike'});if(hasAntiTargetProtection(match.player[adj],match.player))registerKingHitAndCheckPenalty(match.player[adj],'enemy');}});
            log(`Enemy Graphite Knight used Graphite Strike on ${t.name} (${Math.round(mh.dealt)} DMG + ${GRAPHITE_SPLASH_DMG} splash)!`);
            if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
          }else{
            const {dealt}=applyDamage(t,a.atk||25,{sideList:match.player,attacker:a,mode:'atk'});
            log(`Enemy Graphite Knight used Pencil Slash on ${t.name} for ${Math.round(dealt)} DMG.`);
            if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
          }
        }else if(a.id==='gus_arsenal'&&(a.gunLevel||0)<4&&(a.hp<=a.maxHp*0.65||match.difficulty==='Pro'||Math.random()<0.45)){const nl=Math.min(4,(a.gunLevel||0)+1),tier=GUS_TIERS[nl];a.gunLevel=nl;a.atk=tier.atk;a.maxHp=tier.maxHp;const bh=a.hp;a.hp=Math.min(a.maxHp,a.hp+tier.heal);if(typeof queueCardFx==='function')queueCardFx(a.uid,`LVL ${nl}! +${+(a.hp-bh).toFixed(1)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy ${a.name} upgraded his gun to Lvl ${nl}! (${tier.atk} DMG • ${+a.hp.toFixed(1)}/${a.maxHp} HP)`);}else if(a.id==='knight'&&(a.shield||0)<=15){
          const ms=a.maxShield||50;a.shield=Math.min(ms,(a.shield||0)+25);
          log(`Enemy Knight reinforced Shield (${Math.round(a.shield)}/${ms} Shield)!`);
        }else if(a.id==='farmer'){
          const lv=match.enemy.filter(u=>u.hp>0&&u.id!=='chestburster');
          const w=[...lv].sort((x,y)=>x.hp-y.hp)[0];
          const hasVamp=match.player.some(p=>p.id==='vampire_lord'&&p.hp>0);
          if(w){
            if(hasVamp&&!w.badBlood){
              const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+20);w.badBlood=true;
              if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${+(w.hp-bh).toFixed(1)} +BB`,'heal','fx-heal');playPaperSfx('heal');
              log(`Enemy Farmer grew Garlic for ${w.name} (+${+(w.hp-bh).toFixed(1)} HP + Bad Blood)!`);
            }else{
              const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+25.5);
              if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${+(w.hp-bh).toFixed(1)} HP`,'heal','fx-heal');playPaperSfx('heal');
              log(`Enemy Farmer grew Wheat for ${w.name} (+${+(w.hp-bh).toFixed(1)} HP)!`);
            }
          }
        }else if(a.id==='medic'){
          const lv=match.enemy.filter(u=>u.hp>0&&u.uid!==a.uid&&u.id!=='chestburster');
          const w=[...lv].sort((x,y)=>(x.hp/x.maxHp)-(y.hp/y.maxHp))[0];
          if(w){const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+50);if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${Math.round(w.hp-bh)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy Medic healed ${w.name} for +${Math.round(w.hp-bh)} HP!`);}
          else log('Enemy Medic has no living teammate to heal!');
        }else if(a.id==='super_medic'){
          const lv=match.enemy.filter(u=>u.hp>0&&u.id!=='chestburster');
          const w=[...lv].sort((x,y)=>(x.hp/x.maxHp)-(y.hp/y.maxHp))[0];
          if(w){const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+40);if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${Math.round(w.hp-bh)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy Super Medic healed ${w.name}${w.uid===a.uid?' (self)':''} for +${Math.round(w.hp-bh)} HP!`);}
        }else if(a.id==='summoner'&&!match.enemy.some(u=>u.id==='hellhound'&&u.hp>0)){
          summonHellhoundForSide(match.enemy,'Enemy');
        }else if(a.id==='necromancer'&&canAddSummonToSide(match.enemy)){
          a.raisedEnemyIds=a.raisedEnemyIds||[];
          const fa=match.player.find(p=>p.hp<=0&&!a.raisedEnemyIds.includes(p.uid));
          if(fa){
            makeRoomForSummon(match.enemy);a.raisedEnemyIds.push(fa.uid);
            const ca=getCopiedAbilitySummary(fa.id),zom=makeFighter('sword_guy','e',match.enemy.length,{name:`${fa.name} Zombie`,role:'Undead Minion',hp:NECRO_ZOMBIE_HP,maxHp:NECRO_ZOMBIE_HP,shield:0,maxShield:0,atk:NECRO_ZOMBIE_ATK,copiedAbility:ca,isSummon:true});
            match.enemy.push(zom);
            log(`Enemy Necromancer raised ${zom.name} (${NECRO_ZOMBIE_HP} HP | ${NECRO_ZOMBIE_ATK} ATK) with ${ca.name}!`);
          }else{
            const dmg=a.atk||20;applyDamage(t,dmg,{sideList:match.player,attacker:a,mode:'atk'});
            log(`Enemy ${a.name} (${match.difficulty}) hit ${t.name} for ${dmg} DMG.`);
            if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
          }
        }else if(a.id==='tankman'&&(a.kills||0)>=TANKMAN_BACKUP_KILLS&&!a.backupUsed&&canAddSummonToSide(match.enemy)){
          makeRoomForSummon(match.enemy);a.backupUsed=true;
          match.enemy.push(makeFighter('cyber_mech','e',match.enemy.length,{name:'Enemy Tank',role:'Robot',hp:80,maxHp:80,atk:25,isSummon:true}));
          log('Enemy Tankman called Backup! Enemy Tank (80 HP | 25 DMG) spawned!');
        }else if(a.id==='tankman'&&match.difficulty==='Pro'&&ti!==-1&&![ti-1,ti+1].some(adj=>adj>=0&&adj<match.player.length&&wouldHitTriggerAntiTarget(match.player[adj],match.player,'player'))){
          notePaperBotChoice('aoe',t);playPaperSfx('boom');
          applyDamage(t,20,{explosive:true,sideList:match.player,attacker:a,mode:'grenade'});
          [ti-1,ti+1].forEach(adj=>{if(adj>=0&&adj<match.player.length&&match.player[adj].hp>0)applyDamage(match.player[adj],5,{explosive:true,sideList:match.player,attacker:a,mode:'grenade'});});
          log(`Enemy Tankman threw a Grenade at ${t.name} (20 DMG + 5 splash)!`);
          if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
        }else if(a.id==='spellbook_guy'){
          const ob=a.oblation||0,mo=a.maxOblation||OBLATION_MAX,ts=t.statuses||{burn:0,freeze:0,poison:0,confused:false};
          if(ob>=OBLATION_CONFUSION_COST&&!ts.confused){
            notePaperBotChoice('status',t);spendOblation(a,OBLATION_CONFUSION_COST);t.statuses={...ts,confused:true};
            log(`Enemy Spellbook Guy cast Confusion on ${t.name} (-${OBLATION_CONFUSION_COST} Oblation -> ${a.oblation}/${mo})!`);
          }else if(ob>=OBLATION_FREEZE_COST&&!(ts.freeze>0)){
            notePaperBotChoice('status',t);spendOblation(a,OBLATION_FREEZE_COST);t.statuses={...ts,freeze:4};
            log(`Enemy Spellbook Guy cast Freeze on ${t.name} (4 turns, 0 DMG, -${OBLATION_FREEZE_COST} Oblation -> ${a.oblation}/${mo})!`);
            }else if(ob>=OBLATION_BURN_COST&&!(ts.burn>0)){
            notePaperBotChoice('status',t);spendOblation(a,OBLATION_BURN_COST);t.statuses={...ts,burn:4};
            log(`Enemy Spellbook Guy cast Fire/Burn on ${t.name} (4 turns, 5 DMG/turn, -${OBLATION_BURN_COST} Oblation -> ${a.oblation}/${mo})!`);
            detonatePlantedStickersOnTarget(t,match.player,a,'burn',{fire:true});
          }else if(match.difficulty==='Pro'&&!wouldAoeTriggerAntiTarget(match.player,'player')&&a.hp>OBLATION_CHARGE_SELF_COST+10&&ob<=mo-OBLATION_CHARGE_GAIN){
            notePaperBotChoice('aoe',t);a.hp=Math.max(1,a.hp-OBLATION_CHARGE_SELF_COST);
            const g=gainOblation(a,OBLATION_CHARGE_GAIN);
            log(`Enemy Spellbook Guy used Charge-Oblation (-${OBLATION_CHARGE_SELF_COST} HP, +${g} Oblation -> ${a.oblation}/${mo}) for ${OBLATION_CHARGE_DMG} AoE DMG!`);
            match.player.forEach(p=>{if(p.hp>0)applyDamage(p,OBLATION_CHARGE_DMG,{sideList:match.player,attacker:a,mode:'charge_oblation',deferAntiTarget:true});});
            checkTeamAntiTargetAfterAoe(match.player,'enemy');
          }else{
            const dmg=a.atk||35,{dealt}=applyDamage(t,dmg,{sideList:match.player,attacker:a,mode:'atk'}),g=gainOblation(a,OBLATION_M1_GAIN);
            log(`Enemy Spellbook Guy (${match.difficulty}) hit ${t.name} for ${Math.round(dealt)} DMG (+${g} Oblation -> ${a.oblation}/${mo}).`);
            if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
          }
        }else if(a.id==='builderman'){
          const es=match.enemy.filter(u=>u.id==='builderman_sentry_e'&&u.hp>0),lat=es[es.length-1];
          if(!lat||lat.sentryLevel>=4){
            const t0=SENTRY_TIERS[0],num=es.length+1;
            match.enemy.push({uid:`e_sentry_${Date.now().toString(36)}_${num}`,id:'builderman_sentry_e',name:`Enemy Sentry #${num} (Lvl 0)`,role:'Robot',hp:t0.hp,maxHp:t0.hp,shield:0,maxShield:0,atk:t0.atk,sentryLevel:0,sentryNum:num,invuln:true,isSummon:true,statuses:{burn:0,freeze:0,poison:0,confused:false}});
            log(`Enemy Builderman deployed Sentry #${num} Level 0 (Invuln, 20 DMG)!`);
          }else{
            lat.sentryLevel+=1;const tier=SENTRY_TIERS[lat.sentryLevel];
            lat.name=`Enemy Sentry #${lat.sentryNum||1} (Lvl ${tier.lvl})`;lat.hp=tier.hp;lat.maxHp=tier.hp;lat.atk=tier.atk;lat.invuln=tier.invuln;
            log(`Enemy Builderman upgraded ${lat.name} (${tier.hp} HP | ${tier.atk} DMG)!`);
          }
        }else if(a.noM1&&a.atk<=0){
          if(a.id==='missile_launcher'&&!a.lockTargetUid){
            a.lockTargetUid=t.uid;a.lockRounds=1;
            log(`Enemy Missile Launcher locked onto ${t.name} (30 + 20 splash next round)!`);
          }else log(`Enemy ${a.name} repositioned and prepared support systems.`);
        }else{
          const dmg=a.atk||20,ie=a.id==='bomber'||a.id==='suicide_bomber',inf=(a.inflictsBurnTurns||0)>0;
          const {dealt}=applyDamage(t,dmg,{explosive:ie,fire:inf,sideList:match.player,attacker:a,mode:'atk'});
          log(`Enemy ${a.name} (${match.difficulty}) hit ${t.name} for ${Math.round(dealt)} DMG.`);
          if((a.inflictsBurnTurns||0)>0&&t.hp>0){t.statuses=t.statuses||{burn:0,freeze:0,poison:0,confused:false};t.statuses.burn=Math.max(t.statuses.burn||0,a.inflictsBurnTurns);log(`Enemy ${a.name} inflicted Fire (Burn) on ${t.name} for ${a.inflictsBurnTurns} turns!`);}
          if(a.id==='vampire_lord'&&dealt>0){a.hp=Math.min(a.maxHp,a.hp+10);if(t.id==='alien'){applyDamage(a,15,{sideList:match.enemy,skipStickerDetonation:true});log('Alien passive! Enemy Vampire Lord took 15 Poison DMG!');}if(t.badBlood){a.statuses=a.statuses||{burn:0,freeze:0,poison:0,confused:false};a.statuses.poison=Math.max(a.statuses.poison||0,3);log(`Bad Blood! Enemy Vampire Lord got Poisoned (5 DMG for 3 rounds) from biting ${t.name}!`);}}
          if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
        }
      }else if(a.id==='farmer'){
        const lv=match.enemy.filter(u=>u.hp>0&&u.id!=='chestburster'),w=[...lv].sort((x,y)=>x.hp-y.hp)[0];
        if(w){const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+25.5);if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${+(w.hp-bh).toFixed(1)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy Farmer grew Wheat for ${w.name} (+${+(w.hp-bh).toFixed(1)} HP)!`);}
      }else if(a.id==='medic'){
        const lv=match.enemy.filter(u=>u.hp>0&&u.uid!==a.uid&&u.id!=='chestburster'),w=[...lv].sort((x,y)=>x.hp-y.hp)[0];
        if(w){const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+50);if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${Math.round(w.hp-bh)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy Medic healed ${w.name} for +${Math.round(w.hp-bh)} HP!`);}
        else log('Enemy Medic has no living teammate to heal!');
      }else if(a.id==='super_medic'){
        const lv=match.enemy.filter(u=>u.hp>0&&u.id!=='chestburster'),w=[...lv].sort((x,y)=>x.hp-y.hp)[0];
        if(w){const bh=w.hp;w.hp=Math.min(w.maxHp,w.hp+40);if(typeof queueCardFx==='function')queueCardFx(w.uid,`+${Math.round(w.hp-bh)} HP`,'heal','fx-heal');playPaperSfx('heal');log(`Enemy Super Medic healed ${w.name}${w.uid===a.uid?' (self)':''} for +${Math.round(w.hp-bh)} HP!`);}
      }else if(a.noM1&&a.atk<=0){
        log(`Enemy ${a.name} repositioned and waited.`);
      }else{
        const t=pickAiTarget(ats),dmg=a.atk||20,ie=a.id==='bomber'||a.id==='suicide_bomber',inf=(a.inflictsBurnTurns||0)>0;
        const {dealt}=applyDamage(t,dmg,{explosive:ie,fire:inf,sideList:match.player,attacker:a,mode:'atk'});
        let og='';if(a.id==='spellbook_guy'){const g=gainOblation(a,OBLATION_M1_GAIN);if(g>0)og=` (+${g} Oblation -> ${a.oblation}/${a.maxOblation||OBLATION_MAX})`;}
        log(`Enemy ${a.name} (${match.difficulty}) hit ${t.name} for ${Math.round(dealt)} DMG${og}.`);
        if((a.inflictsBurnTurns||0)>0&&t.hp>0){t.statuses=t.statuses||{burn:0,freeze:0,poison:0,confused:false};t.statuses.burn=Math.max(t.statuses.burn||0,a.inflictsBurnTurns);log(`Enemy ${a.name} inflicted Fire (Burn) on ${t.name} for ${a.inflictsBurnTurns} turns!`);}
        if(a.id==='vampire_lord'&&dealt>0){a.hp=Math.min(a.maxHp,a.hp+10);if(t.id==='alien'){applyDamage(a,15,{sideList:match.enemy,skipStickerDetonation:true});log('Alien passive! Enemy Vampire Lord took 15 Poison DMG!');}if(t.badBlood){a.statuses=a.statuses||{burn:0,freeze:0,poison:0,confused:false};a.statuses.poison=Math.max(a.statuses.poison||0,3);log(`Bad Blood! Enemy Vampire Lord got Poisoned (5 DMG for 3 rounds) from biting ${t.name}!`);}}
        if(hasAntiTargetProtection(t,match.player))registerKingHitAndCheckPenalty(t,'enemy');
      }
    }
  }catch(err){
    console.error('AI turn error:',err);
    log('AI encountered an error—passing turn back to you.');
    match.turnSide='player';
    const fa=match.player.findIndex(f=>f.hp>0&&f.id!=='chestburster');
    match.turnIndex=fa===-1?0:fa;match.playerTurnIndex=match.turnIndex;
    renderBattle();return;
  }
  checkOutcomeOrAdvance();
}
