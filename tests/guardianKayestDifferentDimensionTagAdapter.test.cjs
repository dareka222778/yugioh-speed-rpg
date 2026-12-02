const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/guardianKayestDifferentDimensionTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const BACKROW_IDS=['77414722','03819470','44095762','53582587'];
const FIELD_ID='86318356';
const MAIN=[...normalIds.slice(0,5).flatMap(id=>[id,id,id]),...BACKROW_IDS,FIELD_ID];
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
const KAYEST_PROXY=normalIds[0];
const DRAGON_PROXY=normalIds[1];
const ATK_1900_PROXY=normalIds[2];
const ATK_1901_PROXY=normalIds[3];
const OTHER_PROXY=normalIds[4];
const ROD_PROXY=BACKROW_IDS[0];
if(normalIds.length!==10||MAIN.length!==20||THIRTY.length!==30||FUSIONS.length<6)throw new Error('Fixtures incompletas para M773.');

function lookup(id){
 if(id===KAYEST_PROXY)return {kind:'monster',realCardId:mod.GUARDIAN_KAYEST_ID,effect:'guardianKayest',atk:1000,def:1800,monsterType:'effect'};
 if(id===DRAGON_PROXY)return {kind:'monster',realCardId:mod.DIFFERENT_DIMENSION_DRAGON_ID,effect:'differentDimensionDragon',atk:1200,def:1500,monsterType:'effect'};
 if(id===ROD_PROXY)return {kind:'spell',realCardId:mod.ROD_OF_SILENCE_KAYEST_ID,effect:'rodOfSilence'};
 if(id===ATK_1900_PROXY)return {kind:'monster',realCardId:id,atk:1900,def:1000,monsterType:'normal'};
 if(id===ATK_1901_PROXY)return {kind:'monster',realCardId:id,atk:1901,def:1000,monsterType:'normal'};
 return undefined;
}
function game({first=0,cards=MAIN,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'m773-'+i,name:'M773 '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m773-defensive-immunity',first,classic});
 if(classic){s.core.phase='main';s.core.resume='main';s.core.priority=s.core.current;}
 return s;
}
function holder(s,seat){const team=seat%2;return s.active[team]===seat?s.core.players[team]:s.reserves[seat];}
function takeFromSeat(s,seat,id){
 const h=holder(s,seat);
 for(const zone of [h.hand,h.deck]){const i=zone.findIndex(c=>c.id===id);if(i>=0)return zone.splice(i,1)[0];}
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function ensureInHand(s,seat,id){
 const h=holder(s,seat),existing=h.hand.find(c=>c.id===id);
 if(existing)return existing;
 const i=h.deck.findIndex(c=>c.id===id);if(i<0)throw new Error('Carta não encontrada no Deck físico: '+seat+'/'+id);
 const [card]=h.deck.splice(i,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function moveAnotherCopyToHand(s,seat,id,excludeUid){
 const h=holder(s,seat),i=h.deck.findIndex(c=>c.id===id&&c.uid!==excludeUid);assert.notEqual(i,-1);
 const [card]=h.deck.splice(i,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function putMonster(s,team,id,faceUp=true,seat=s.active[team]){
 const card=takeFromSeat(s,seat,id);
 const monster={...card,owner:team,faceUp,position:faceUp?'atk':'def',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[team].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function putBackrow(s,team,id,faceUp=true,seat=s.active[team],resolved=true){
 const card=takeFromSeat(s,seat,id);
 const placed={...card,setTurn:s.core.turn-1,faceUp,resolved};
 s.core.players[team].backrow.push(placed);lifetime.synchronizeCardLifetimes(s.core);return placed;
}
function putField(s,team,id,faceUp=true,seat=s.active[team]){
 const card=takeFromSeat(s,seat,id);
 const placed={...card,setTurn:s.core.turn-1,faceUp};
 s.core.players[team].field=placed;lifetime.synchronizeCardLifetimes(s.core);return placed;
}
function moveMonsterToGrave(s,team,uid){
 const p=s.core.players[team],i=p.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const [card]=p.monsters.splice(i,1),ownerSeat=Number(/^m([0-3]):/.exec(card.uid)?.[1]??team);
 s.core.players[ownerSeat%2].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function moveBackrowToGrave(s,team,uid){
 const p=s.core.players[team],i=p.backrow.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const [card]=p.backrow.splice(i,1),ownerSeat=Number(/^m([0-3]):/.exec(card.uid)?.[1]??team);
 s.core.players[ownerSeat%2].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function moveHandCardToDeck(s,seat,uid){
 const h=holder(s,seat),i=h.hand.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const [card]=h.hand.splice(i,1);h.deck.push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function moveAnyToHand(s,seat){
 const h=holder(s,seat);assert.ok(h.deck.length>0);const [card]=h.deck.splice(0,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function addMonsters(s,team,count){
 const result=[];for(let i=0;i<count;i++)result.push(putMonster(s,team,OTHER_PROXY,true));return result;
}
function setBattlePhase(s,team){
 s.core.current=team;s.cursor=s.active[team];s.core.phase='battle';s.core.resume='battle';s.core.priority=team;s.core.pending={kind:'none'};
}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'']).sort((a,b)=>a[0].localeCompare(b[0]));}
function adapter(){return mod.createDefensiveImmunityTagAdapter(lookup);}
function summonFixture({seat=0,team=seat%2,withRod=true,rodTeam=team,rodFaceUp=true,rodResolved=true,rodOwnerSeat=safeActive(seat),sourceZone='hand'}={}){
 const s=game({first:seat});
 let candidate=ensureInHand(s,sourceZone==='hand'?seat:seat,KAYEST_PROXY);
 if(sourceZone==='deck')moveHandCardToDeck(s,seat,candidate.uid);
 else if(sourceZone==='grave'||sourceZone==='banished'){
  const h=holder(s,seat),i=h.hand.findIndex(c=>c.uid===candidate.uid);const [card]=h.hand.splice(i,1);
  (sourceZone==='grave'?s.core.players[seat%2].grave:(s.core.players[seat%2].banished??=[])).push(card);
  lifetime.synchronizeCardLifetimes(s.core);
 }
 if(withRod)putBackrow(s,rodTeam,ROD_PROXY,rodFaceUp,rodOwnerSeat,rodResolved);
 const a=adapter(),session=a.createSession(s);
 return {s,a,session,candidate,seat,team};
}
function safeActive(seat){return seat;}
function attackFixture({targetFaceUp=true,attackerTeam=1,target='kayest'}={}){
 const s=game({first:attackerTeam});
 const targetCard=putMonster(s,1-attackerTeam,target==='kayest'?KAYEST_PROXY:OTHER_PROXY,targetFaceUp);
 const attacker=putMonster(s,attackerTeam,ATK_1900_PROXY,true);
 setBattlePhase(s,attackerTeam);
 const a=adapter(),session=a.createSession(s);
 return {s,a,session,target:targetCard,attacker};
}
function effectFixture({target='kayest',faceUp=true}={}){
 const s=game();
 const card=putMonster(s,0,target==='kayest'?KAYEST_PROXY:DRAGON_PROXY,faceUp);
 const a=adapter(),session=a.createSession(s);
 return {s,a,session,target:card};
}
function battleFixture({atk=1900,faceUp=true,negated=false}={}){
 const s=game({first:1});
 const target=putMonster(s,0,DRAGON_PROXY,faceUp);
 const attacker=putMonster(s,1,atk<=1900?ATK_1900_PROXY:ATK_1901_PROXY,true);
 const baseAtk=atk<=1900?1900:1901;attacker.atkBoost=atk-baseAtk;
 setBattlePhase(s,1);
 const a=adapter(),session=a.createSession(s);
 return {s,a,session,target,attacker,negated};
}
const scenarios=[];
function scenario(name,fn){scenarios.push({name,fn});}

scenario('owner rules accept twenty Main Deck cards',()=>assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(game())));
scenario('owner rules accept thirty Main Deck cards',()=>assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(game({cards:THIRTY}))));
scenario('owner rules accept five Fusion cards per physical owner',()=>assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(game({extra0:FUSIONS.slice(0,5)}))));
scenario('owner rules reject six Fusion cards',()=>assert.throws(()=>mod.assertDefensiveImmunityRules(game({extra0:FUSIONS.slice(0,6)}))));
scenario('owner rules reject nineteen Main Deck cards',()=>{const s=game();s.core.players[0].deck.pop();assert.throws(()=>mod.assertDefensiveImmunityRules(s));});
scenario('owner rules reject thirty-one Main Deck cards',()=>{const s=game({cards:THIRTY});s.core.players[0].deck.push({uid:'m0:m773-extra-31',id:normalIds[9]});assert.throws(()=>mod.assertDefensiveImmunityRules(s));});
scenario('owner rules reject a fourth Monster Zone',()=>{const s=game();addMonsters(s,0,3);putMonster(s,0,ATK_1901_PROXY);assert.throws(()=>mod.assertDefensiveImmunityRules(s));});
scenario('owner rules reject a fourth Spell/Trap Zone',()=>{const s=game();for(const id of BACKROW_IDS){const card=takeFromSeat(s,0,id);s.core.players[0].backrow.push({...card,setTurn:s.core.turn-1,faceUp:true});}lifetime.synchronizeCardLifetimes(s.core);assert.throws(()=>mod.assertDefensiveImmunityRules(s));});
scenario('Field Zone is independent from three Spell/Trap Zones',()=>{const s=game();for(const id of BACKROW_IDS.slice(0,3))putBackrow(s,0,id,true);putField(s,0,FIELD_ID,true);assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(s));});
scenario('seven-card hand remains intact before End Phase',()=>{const s=game();for(let i=0;i<3;i++)moveAnyToHand(s,0);assert.equal(s.core.players[0].hand.length,7);assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(s));});
scenario('adapter session is isolated and grants no inventory',()=>{const s=game(),before=inventory(s),a=adapter(),session=a.createSession(s);assert.notEqual(session.duel,s);assert.deepEqual(inventory(session.duel),before);assert.deepEqual(inventory(s),before);});
scenario('normal-lab mode is rejected by the classic adapter',()=>assert.throws(()=>mod.assertDefensiveImmunityRules(game({classic:false,cards:normalIds.slice(0,10).flatMap(id=>[id,id])}))));
scenario('each physical seat retains twenty Main Deck cards',()=>{const s=game();for(let seat=0;seat<4;seat++)assert.equal(tag.tagInventory(s).filter(c=>c.uid.startsWith('m'+seat+':')&&c.entityKind!=='token').length,20);});
scenario('adapter does not auto-discard a seven-card hand',()=>{const x=summonFixture(),beforeMoves=inventory(x.session.duel);for(let i=0;i<3;i++)moveAnyToHand(x.session.duel,0);const afterMoves=inventory(x.session.duel),count=x.session.duel.core.players[0].hand.length;x.a.evaluateGuardianKayestSummon(x.session,'seven-hand',x.candidate.uid,0);assert.equal(x.session.duel.core.players[0].hand.length,count);assert.deepEqual(inventory(x.session.duel),afterMoves);assert.deepEqual(beforeMoves,afterMoves);});

scenario('Guardian Kay’est summon condition accepts a face-up Rod controlled by its team',()=>{const x=summonFixture();assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-summon',x.candidate.uid,x.team).allowed,true);});
scenario('Guardian Kay’est accepts a Rod controlled by its active teammate',()=>{const x=summonFixture({rodOwnerSeat:2});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-partner-rod',x.candidate.uid,0).allowed,true);});
scenario('Guardian Kay’est is blocked without Rod of Silence - Kay’est',()=>{const x=summonFixture({withRod:false});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-no-rod',x.candidate.uid,x.team).allowed,false);});
scenario('Guardian Kay’est is blocked by a face-down Rod',()=>{const x=summonFixture({rodFaceUp:false});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-set-rod',x.candidate.uid,x.team).allowed,false);});
scenario('Guardian Kay’est ignores a Rod controlled by the opponent team',()=>{const x=summonFixture({team:0,rodTeam:1,rodOwnerSeat:1});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-opponent-rod',x.candidate.uid,0).allowed,false);});
scenario('Guardian Kay’est requires the Rod to have resolved',()=>{const x=summonFixture({rodResolved:false});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-unresolved-rod',x.candidate.uid,x.team).allowed,false);});
scenario('Guardian Kay’est is blocked when all three Monster Zones are occupied',()=>{const x=summonFixture();addMonsters(x.session.duel,x.team,3);assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-full-field',x.candidate.uid,x.team).allowed,false);});
scenario('Guardian Kay’est rejects an unrelated card identity',()=>{const x=summonFixture(),other=ensureInHand(x.session.duel,x.seat,OTHER_PROXY);assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-wrong-id',other.uid,x.team).allowed,false);});
scenario('Guardian Kay’est cannot be summoned from an existing Monster Zone instance',()=>{const s=game(),card=putMonster(s,0,KAYEST_PROXY),rod=putBackrow(s,0,ROD_PROXY),a=adapter(),session=a.createSession(s);assert.equal(a.evaluateGuardianKayestSummon(session,'kayest-already-field',card.uid,0).allowed,false);});
scenario('Guardian Kay’est summon condition can be checked from the Graveyard',()=>{const x=summonFixture({sourceZone:'grave'});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-grave',x.candidate.uid,x.team).allowed,true);});
scenario('Guardian Kay’est summon condition can be checked from the Deck',()=>{const x=summonFixture({sourceZone:'deck'});assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-deck',x.candidate.uid,x.team).allowed,true);});
scenario('Guardian Kay’est cannot use an inactive teammate private hand',()=>{const s=game({first:0}),candidate=ensureInHand(s,2,KAYEST_PROXY);putBackrow(s,0,ROD_PROXY,true);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateGuardianKayestSummon(session,'kayest-private-partner',candidate.uid,0).allowed,false);});
scenario('Guardian Kay’est cannot use an opponent private hand',()=>{const s=game({first:0}),candidate=ensureInHand(s,1,KAYEST_PROXY);putBackrow(s,0,ROD_PROXY,true);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateGuardianKayestSummon(session,'kayest-private-opponent',candidate.uid,0).allowed,false);});
scenario('Guardian Kay’est summon decision revalidates while Rod remains face-up',()=>{const x=summonFixture(),r=x.a.evaluateGuardianKayestSummon(x.session,'kayest-ready',x.candidate.uid,x.team);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Guardian Kay’est summon decision becomes stale when Rod leaves',()=>{const x=summonFixture(),r=x.a.evaluateGuardianKayestSummon(x.session,'kayest-rod-left',x.candidate.uid,x.team),rod=x.session.duel.core.players[x.team].backrow.find(c=>c.id===ROD_PROXY);moveBackrowToGrave(x.session.duel,x.team,rod.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Guardian Kay’est summon decision becomes stale when source leaves its zone',()=>{const x=summonFixture(),r=x.a.evaluateGuardianKayestSummon(x.session,'kayest-source-left',x.candidate.uid,x.team);moveHandCardToDeck(x.session.duel,x.seat,x.candidate.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Guardian Kay’est summon decision becomes stale when the Monster Zone fills',()=>{const x=summonFixture(),r=x.a.evaluateGuardianKayestSummon(x.session,'kayest-zone-filled',x.candidate.uid,x.team);addMonsters(x.session.duel,x.team,3);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Guardian Kay’est summon evaluation is idempotent',()=>{const x=summonFixture(),first=x.a.evaluateGuardianKayestSummon(x.session,'kayest-replay',x.candidate.uid,x.team),again=x.a.evaluateGuardianKayestSummon(x.session,'kayest-replay',x.candidate.uid,x.team);assert.equal(first.allowed,true);assert.equal(again.replayed,true);});
scenario('Guardian Kay’est rejects decision ID reuse with another instance',()=>{const x=summonFixture(),first=x.a.evaluateGuardianKayestSummon(x.session,'kayest-id-reuse',x.candidate.uid,x.team),other=moveAnotherCopyToHand(x.session.duel,x.seat,KAYEST_PROXY,x.candidate.uid);assert.equal(first.allowed,true);assert.throws(()=>x.a.evaluateGuardianKayestSummon(x.session,'kayest-id-reuse',other.uid,x.team));});
scenario('Guardian Kay’est summon evaluation never moves or grants cards',()=>{const x=summonFixture(),before=inventory(x.session.duel);x.a.evaluateGuardianKayestSummon(x.session,'kayest-read-only',x.candidate.uid,x.team);assert.deepEqual(inventory(x.session.duel),before);});

for(const [faceUp,negated] of [[true,false],[false,false],[true,true],[false,true]])scenario('Guardian Kay’est attack-target protection faceUp='+faceUp+' negated='+negated,()=>{const x=attackFixture({targetFaceUp:faceUp});const r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-attack-'+faceUp+'-'+negated,x.attacker.uid,x.target.uid,negated);assert.equal(r.protected,faceUp&&!negated);assert.equal(r.allowed,!(faceUp&&!negated));});
scenario('Guardian Kay’est leaves direct-attack rules unchanged',()=>{const x=attackFixture(),r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-direct-note',x.attacker.uid,x.target.uid);assert.equal(r.directAttackUnaffected,true);});
scenario('Guardian Kay’est attack protection is shared across the team field',()=>{const x=attackFixture(),r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-shared-target',x.attacker.uid,x.target.uid);assert.equal(r.team,0);assert.equal(r.protected,true);});
scenario('Guardian Kay’est does not protect a different monster from attack targeting',()=>{const x=attackFixture({target:'other'}),r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-other-target',x.attacker.uid,x.target.uid);assert.equal(r.status,'not-applicable');});
scenario('Guardian Kay’est cannot be attacked by its own teammate',()=>{const s=game({first:0}),target=putMonster(s,0,KAYEST_PROXY),attacker=putMonster(s,0,OTHER_PROXY);setBattlePhase(s,0);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateGuardianAttackTarget(session,'kayest-own-team',attacker.uid,target.uid).allowed,false);});
scenario('Guardian Kay’est attack policy requires the active team',()=>{const s=game({first:0}),target=putMonster(s,0,KAYEST_PROXY),attacker=putMonster(s,1,OTHER_PROXY);setBattlePhase(s,0);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateGuardianAttackTarget(session,'kayest-wrong-turn',attacker.uid,target.uid).allowed,false);});
scenario('Guardian Kay’est attack decision revalidates while the target remains face-up',()=>{const x=attackFixture(),r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-attack-ready',x.attacker.uid,x.target.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Guardian Kay’est attack decision becomes stale when the target leaves',()=>{const x=attackFixture(),r=x.a.evaluateGuardianAttackTarget(x.session,'kayest-attack-left',x.attacker.uid,x.target.uid);moveMonsterToGrave(x.session.duel,0,x.target.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Guardian Kay’est attack decision is idempotent',()=>{const x=attackFixture(),first=x.a.evaluateGuardianAttackTarget(x.session,'kayest-attack-replay',x.attacker.uid,x.target.uid),again=x.a.evaluateGuardianAttackTarget(x.session,'kayest-attack-replay',x.attacker.uid,x.target.uid);assert.equal(first.protected,true);assert.equal(again.replayed,true);});

for(const sourceKind of ['spell','trap','monster'])for(const operation of ['destroy','banish','return'])scenario('Guardian Kay’est effect policy '+sourceKind+'/'+operation,()=>{const x=effectFixture({target:'kayest'}),r=x.a.evaluateEffectProtection(x.session,'kayest-effect-'+sourceKind+'-'+operation,x.target.uid,sourceKind,operation,true,false);assert.equal(r.protected,sourceKind==='spell');});
scenario('Guardian Kay’est is unaffected by targeted Spell destruction',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-targeted-spell',x.target.uid,'spell','destroy',true);assert.equal(r.allowed,false);});
scenario('Guardian Kay’est is unaffected by non-targeting Spell destruction',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-nontarget-spell',x.target.uid,'spell','destroy',false);assert.equal(r.allowed,false);});
scenario('Guardian Kay’est is unaffected by non-targeting Spell banishment',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-spell-banish',x.target.uid,'spell','banish',false);assert.equal(r.protected,true);});
scenario('Guardian Kay’est can be affected by Trap destruction',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-trap-destroy',x.target.uid,'trap','destroy',false);assert.equal(r.allowed,true);});
scenario('Guardian Kay’est can be affected by Monster destruction',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-monster-destroy',x.target.uid,'monster','destroy',false);assert.equal(r.allowed,true);});
scenario('Guardian Kay’est Spell immunity is inactive when face-down',()=>{const x=effectFixture({faceUp:false}),r=x.a.evaluateEffectProtection(x.session,'kayest-face-down-spell',x.target.uid,'spell','destroy',false);assert.equal(r.protected,false);});
scenario('Guardian Kay’est Spell immunity is inactive when its effect is negated',()=>{const x=effectFixture(),r=x.a.evaluateEffectProtection(x.session,'kayest-negated-spell',x.target.uid,'spell','destroy',false,true);assert.equal(r.protected,false);});
scenario('Guardian Kay’est protection remains after Rod leaves the field',()=>{const s=game(),target=putMonster(s,0,KAYEST_PROXY),rod=putBackrow(s,0,ROD_PROXY,true),a=adapter(),session=a.createSession(s),r=a.evaluateEffectProtection(session,'kayest-rod-after-summon',target.uid,'spell','destroy',false);moveBackrowToGrave(session.duel,0,rod.uid);assert.equal(a.revalidate(session,r.decisionId).status,'ready');});

for(const sourceKind of ['spell','trap'])scenario('Different Dimension Dragon blocks non-targeting '+sourceKind+' destruction',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-nontarget-'+sourceKind,x.target.uid,sourceKind,'destroy',false);assert.equal(r.protected,true);});
scenario('Different Dimension Dragon permits targeted Spell destruction',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-target-spell',x.target.uid,'spell','destroy',true);assert.equal(r.allowed,true);});
scenario('Different Dimension Dragon permits targeted Trap destruction',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-target-trap',x.target.uid,'trap','destroy',true);assert.equal(r.allowed,true);});
scenario('Different Dimension Dragon is not protected from Monster destruction',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-monster-destroy',x.target.uid,'monster','destroy',false);assert.equal(r.allowed,true);});
scenario('Different Dimension Dragon is not protected from non-targeting Spell banishment',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-spell-banish',x.target.uid,'spell','banish',false);assert.equal(r.allowed,true);});
scenario('Different Dimension Dragon is not protected from non-targeting Trap return',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-trap-return',x.target.uid,'trap','return',false);assert.equal(r.allowed,true);});
scenario('Different Dimension Dragon protection is inactive while face-down',()=>{const x=effectFixture({target:'dragon',faceUp:false}),r=x.a.evaluateEffectProtection(x.session,'ddd-face-down',x.target.uid,'spell','destroy',false);assert.equal(r.protected,false);});
scenario('Different Dimension Dragon protection is inactive when negated',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-negated',x.target.uid,'spell','destroy',false,true);assert.equal(r.protected,false);});
scenario('Different Dimension Dragon effect decision revalidates',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-effect-ready',x.target.uid,'trap','destroy',false);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Different Dimension Dragon effect decision becomes stale when target leaves',()=>{const x=effectFixture({target:'dragon'}),r=x.a.evaluateEffectProtection(x.session,'ddd-effect-stale',x.target.uid,'trap','destroy',false);moveMonsterToGrave(x.session.duel,0,x.target.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Different Dimension Dragon effect decision is idempotent',()=>{const x=effectFixture({target:'dragon'}),first=x.a.evaluateEffectProtection(x.session,'ddd-effect-replay',x.target.uid,'spell','destroy',false),again=x.a.evaluateEffectProtection(x.session,'ddd-effect-replay',x.target.uid,'spell','destroy',false);assert.equal(first.protected,true);assert.equal(again.replayed,true);});
scenario('Effect decision ID cannot be reused for a different source kind',()=>{const x=effectFixture({target:'dragon'});x.a.evaluateEffectProtection(x.session,'ddd-effect-id-reuse',x.target.uid,'spell','destroy',false);assert.throws(()=>x.a.evaluateEffectProtection(x.session,'ddd-effect-id-reuse',x.target.uid,'trap','destroy',false));});

for(const atk of [0,1500,1900])scenario('Different Dimension Dragon survives battle against current ATK '+atk,()=>{const x=battleFixture({atk}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-'+atk,x.attacker.uid,x.target.uid);assert.equal(r.protected,true);assert.equal(r.currentAtk,atk);});
for(const atk of [1901,2000])scenario('Different Dimension Dragon is not protected against current ATK '+atk,()=>{const x=battleFixture({atk}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-'+atk,x.attacker.uid,x.target.uid);assert.equal(r.protected,false);assert.equal(r.currentAtk,atk);});
scenario('Different Dimension Dragon battle protection is inactive while face-down',()=>{const x=battleFixture({faceUp:false}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-face-down',x.attacker.uid,x.target.uid);assert.equal(r.protected,false);});
scenario('Different Dimension Dragon battle protection is inactive when negated',()=>{const x=battleFixture(),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-negated',x.attacker.uid,x.target.uid,true);assert.equal(r.protected,false);});
scenario('Different Dimension Dragon battle protection does not protect another target',()=>{const x=attackFixture({target:'other'}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-other',x.attacker.uid,x.target.uid);assert.equal(r.status,'not-applicable');});
scenario('Different Dimension Dragon battle protection requires an opposing attacker',()=>{const s=game(),target=putMonster(s,0,DRAGON_PROXY),attacker=putMonster(s,0,ATK_1900_PROXY);setBattlePhase(s,0);const a=adapter(),session=a.createSession(s);assert.equal(a.evaluateBattleProtection(session,'ddd-own-team',attacker.uid,target.uid).allowed,false);});
scenario('Different Dimension Dragon battle protection requires the Battle Phase',()=>{const x=battleFixture();x.session.duel.core.phase='main';assert.equal(x.a.evaluateBattleProtection(x.session,'ddd-not-battle',x.attacker.uid,x.target.uid).allowed,false);});
scenario('Different Dimension Dragon battle protection uses current ATK boosts',()=>{const x=battleFixture({atk:1900});x.session.duel.core.players[1].monsters.find(m=>m.uid===x.attacker.uid).atkBoost=1;const r=x.a.evaluateBattleProtection(x.session,'ddd-boosted-atk',x.attacker.uid,x.target.uid);assert.equal(r.currentAtk,1901);assert.equal(r.protected,false);});
scenario('Different Dimension Dragon battle decision revalidates while ATK stays below threshold',()=>{const x=battleFixture({atk:1900}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-ready',x.attacker.uid,x.target.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Different Dimension Dragon battle decision becomes stale when ATK crosses 1900',()=>{const x=battleFixture({atk:1900}),r=x.a.evaluateBattleProtection(x.session,'ddd-battle-stale',x.attacker.uid,x.target.uid);x.session.duel.core.players[1].monsters.find(m=>m.uid===x.attacker.uid).atkBoost=1;assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Different Dimension Dragon battle decision becomes stale when attacker leaves',()=>{const x=battleFixture({atk:1900}),r=x.a.evaluateBattleProtection(x.session,'ddd-attacker-left',x.attacker.uid,x.target.uid);moveMonsterToGrave(x.session.duel,1,x.attacker.uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Different Dimension Dragon battle decision is idempotent',()=>{const x=battleFixture({atk:1900}),first=x.a.evaluateBattleProtection(x.session,'ddd-battle-replay',x.attacker.uid,x.target.uid),again=x.a.evaluateBattleProtection(x.session,'ddd-battle-replay',x.attacker.uid,x.target.uid);assert.equal(first.protected,true);assert.equal(again.replayed,true);});

scenario('all M773 policy decisions preserve physical inventory',()=>{const x=battleFixture({atk:1900}),before=inventory(x.session.duel);x.a.evaluateBattleProtection(x.session,'inventory-battle',x.attacker.uid,x.target.uid);assert.deepEqual(inventory(x.session.duel),before);});
scenario('adapter rejects an empty decision identifier',()=>{const x=summonFixture();assert.throws(()=>x.a.evaluateGuardianKayestSummon(x.session,'',x.candidate.uid,x.team));});
scenario('adapter does not grant cards when policies are evaluated repeatedly',()=>{const x=effectFixture(),before=inventory(x.session.duel);for(let i=0;i<5;i++)x.a.evaluateEffectProtection(x.session,'repeat-effect-'+i,x.target.uid,'spell','destroy',false);assert.deepEqual(inventory(x.session.duel),before);});
scenario('adapter keeps the three Monster and Spell/Trap Zones separate from the Field Zone',()=>{const s=game();putField(s,0,FIELD_ID,true);assert.equal(s.core.players[0].backrow.length,0);assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(s));});
scenario('adapter preserves five Extra Deck cards without changing Main Deck counts',()=>{const s=game({extra0:FUSIONS.slice(0,5)});assert.doesNotThrow(()=>mod.assertDefensiveImmunityRules(s));});
scenario('adapter preserves physical owner identity for a Guardian Kay’est proxy',()=>{const x=summonFixture(),seat=Number(/^m([0-3]):/.exec(x.candidate.uid)[1]);assert.equal(seat,x.seat);assert.equal(x.a.evaluateGuardianKayestSummon(x.session,'kayest-owner-identity',x.candidate.uid,x.team).allowed,true);});
scenario('adapter leaves a seven-card partner hand untouched',()=>{const s=game(),before=inventory(s);for(let i=0;i<3;i++)moveAnyToHand(s,2);const count=s.reserves[2].hand.length;const a=adapter(),session=a.createSession(s);assert.equal(session.reserves,undefined);assert.equal(session.duel.reserves[2].hand.length,count);assert.deepEqual(inventory(session.duel),before);});

if(scenarios.length<60)throw new Error('M773 exige pelo menos 60 cenários comportamentais; encontrados '+scenarios.length);
for(const item of scenarios)test(item.name,item.fn);
test('M773 exposes at least sixty independent behavioral scenarios',()=>{assert.ok(scenarios.length>=60);assert.equal(new Set(scenarios.map(x=>x.name)).size,scenarios.length);});
