const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const lifetime=require('../dist/cardLifetime');
const registry=require('../dist/effectRegistry');
const mod=require('../dist/handFieldSummonConditionTagAdapter');

const normalIds=tag.tagNormalCardIds.filter(id=>(registry.getPlayableCard(id)?.level??0)<=4).slice(0,10);
const BACKROW_IDS=['77414722','03819470','44095762','53582587'];
const FIELD_ID='86318356';
const MAIN=[...normalIds.slice(0,5).flatMap(id=>[id,id,id]),...BACKROW_IDS,FIELD_ID];
const THIRTY=tag.tagNormalCardIds.slice(0,30);
const FUSIONS=registry.engineCatalog.filter(c=>c.kind==='monster'&&c.monsterType==='fusion'&&Array.isArray(c.fusion)&&c.fusion.length>0&&registry.getPlayableCard(c.id)).map(c=>c.id);
const FIEND_PROXY=normalIds[0];
const GAIA_PROXY=normalIds[1];
if(normalIds.length!==10||MAIN.length!==20||THIRTY.length!==30||FUSIONS.length<6)throw new Error('Fixtures incompletas para M771.');

function game({first=0,cards=MAIN,extra0=[],extra2=[],classic=true}={}){
 const players=[0,1,2,3].map(i=>({id:'m771-'+i,name:'M771 '+i,cards:[...cards],extra:i===0?[...extra0]:i===2?[...extra2]:[]}));
 const s=tag.createTagDuel(players,{seed:'m771-hand-field-summon',first,classic});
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
 const h=holder(s,seat);
 const existing=h.hand.find(c=>c.id===id);
 if(existing)return existing;
 const i=h.deck.findIndex(c=>c.id===id);if(i<0)throw new Error('Carta não encontrada no Deck físico: '+seat+'/'+id);
 const [card]=h.deck.splice(i,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function normalizeHandTo(s,seat,uid){
 const h=holder(s,seat),card=h.hand.find(c=>c.uid===uid);assert.ok(card,'candidata deve estar na mão');
 const others=h.hand.filter(c=>c.uid!==uid);h.hand.splice(0,h.hand.length,card);h.deck.push(...others);
 lifetime.synchronizeCardLifetimes(s.core);return card;
}
function moveAdditionalToHand(s,seat,id){
 const h=holder(s,seat),i=h.deck.findIndex(c=>c.id===id);assert.notEqual(i,-1);
 const [card]=h.deck.splice(i,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function moveAnyToHand(s,seat){
 const h=holder(s,seat);assert.ok(h.deck.length>0);const [card]=h.deck.splice(0,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function moveAnotherCopyToHand(s,seat,id,excludeUid){
 const h=holder(s,seat),i=h.deck.findIndex(c=>c.id===id&&c.uid!==excludeUid);assert.notEqual(i,-1);
 const [card]=h.deck.splice(i,1);h.hand.push(card);lifetime.synchronizeCardLifetimes(s.core);return card;
}
function putMonster(s,team,id,faceUp=true){
 const seat=s.active[team],card=takeFromSeat(s,seat,id);
 const monster={...card,owner:team,faceUp,position:faceUp?'atk':'def',entered:s.core.turn,changed:s.core.turn,attacked:0,atkBoost:0,defBoost:0};
 s.core.players[team].monsters.push(monster);lifetime.synchronizeCardLifetimes(s.core);return monster;
}
function addMonsters(s,team,count,faceUp=true){
 const result=[];for(let i=0;i<count;i++)result.push(putMonster(s,team,normalIds[2+(i%3)],faceUp));return result;
}
function moveMonsterToGrave(s,team,uid){
 const p=s.core.players[team],i=p.monsters.findIndex(c=>c.uid===uid);assert.notEqual(i,-1);
 const [card]=p.monsters.splice(i,1);s.core.players[team].grave.push(card);lifetime.synchronizeCardLifetimes(s.core);
}
function handFor(s,seat){return holder(s,seat).hand;}
function inventory(s){return tag.tagInventory(s).map(c=>[c.uid,c.id,c.entityKind??'']).sort((a,b)=>a[0].localeCompare(b[0]));}
function lookup(id){return id===FIEND_PROXY?'fiendMegacyber':id===GAIA_PROXY?'swiftGaia':undefined;}
function adapter(){return mod.createHandFieldSummonAdapter(lookup);}
function fiendFixture({seat=0,own=0,opponent=2,faceDown=false}={}){
 const s=game({first:seat}),candidate=ensureInHand(s,seat,FIEND_PROXY);
 addMonsters(s,seat%2,own,faceDown);addMonsters(s,1-seat%2,opponent,faceDown);
 const a=adapter(),session=a.createSession(s);return {s,a,session,candidate,seat};
}
function gaiaFixture({seat=0,extraInHand=false,partnerInHand=false,opponentInHand=false,normalSummoned=false}={}){
 const s=game({first:seat}),candidate=ensureInHand(s,seat,GAIA_PROXY);
 normalizeHandTo(s,seat,candidate.uid);
 if(extraInHand)moveAnyToHand(s,seat);
 if(partnerInHand)moveAnyToHand(s,(seat+2)%4);
 if(opponentInHand)moveAnyToHand(s,(seat+1)%4);
 if(normalSummoned)s.core.players[seat%2].summoned=true;
 const a=adapter(),session=a.createSession(s);return {s,a,session,candidate,seat};
}
function scenariosForFiend(){
 const scenarios=[];
 for(const seat of [0,1,2,3])scenarios.push({name:'Fiend Megacyber condition is evaluated for active physical seat '+seat,fn:()=>{
  const x=fiendFixture({seat,own:0,opponent:2}),before=inventory(x.session.duel);
  const r=x.a.evaluateFiendMegacyber(x.session,'fiend-seat-'+seat,x.candidate.uid,seat);
  assert.equal(r.allowed,true);assert.equal(r.tributeCount,0);assert.equal(r.team,seat%2);assert.deepEqual(inventory(x.session.duel),before);
 }});
 for(const [own,opponent] of [[0,0],[0,1],[1,2],[2,3],[3,3],[3,1],[2,0],[1,3],[0,2],[2,1]])scenarios.push({name:'Fiend Megacyber compares shared team monster counts '+own+' vs '+opponent,fn:()=>{
  const x=fiendFixture({own,opponent}),r=x.a.evaluateFiendMegacyber(x.session,'fiend-count-'+own+'-'+opponent,x.candidate.uid,x.seat);
  assert.equal(r.allowed,opponent-own>=2);
 }});
 return scenarios;
}
const scenarios=[];
function scenario(name,fn){scenarios.push({name,fn});}

scenario('owner rules accept twenty Main Deck cards',()=>assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(game())));
scenario('owner rules accept thirty Main Deck cards',()=>assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(game({cards:THIRTY}))));
scenario('owner rules accept five Fusion cards per physical owner',()=>assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(game({extra0:FUSIONS.slice(0,5)}))));
scenario('owner rules reject six Fusion cards',()=>assert.throws(()=>mod.assertHandFieldSummonRules(game({extra0:FUSIONS.slice(0,6)}))));
scenario('owner rules reject nineteen Main Deck cards',()=>{const s=game();s.core.players[0].deck.pop();assert.throws(()=>mod.assertHandFieldSummonRules(s));});
scenario('owner rules reject thirty-one Main Deck cards',()=>{const s=game({cards:THIRTY});s.core.players[0].deck.push({uid:'m0:m771-extra-31',id:normalIds[9]});assert.throws(()=>mod.assertHandFieldSummonRules(s));});
scenario('owner rules reject a fourth Monster Zone',()=>{const s=game();addMonsters(s,0,3);putMonster(s,0,normalIds[2]);assert.throws(()=>mod.assertHandFieldSummonRules(s));});
scenario('owner rules reject a fourth Spell/Trap Zone',()=>{const s=game();for(const id of BACKROW_IDS){const card=takeFromSeat(s,0,id);s.core.players[0].backrow.push({...card,setTurn:s.core.turn-1,faceUp:true});}lifetime.synchronizeCardLifetimes(s.core);assert.throws(()=>mod.assertHandFieldSummonRules(s));});
scenario('Field Zone is independent from three Spell/Trap Zones',()=>{const s=game();for(const id of BACKROW_IDS.slice(0,3)){const card=takeFromSeat(s,0,id);s.core.players[0].backrow.push({...card,setTurn:s.core.turn-1,faceUp:true});}const field=takeFromSeat(s,0,FIELD_ID);s.core.players[0].field={...field,setTurn:s.core.turn-1,faceUp:true};lifetime.synchronizeCardLifetimes(s.core);assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(s));});
scenario('seven-card hand remains intact before End Phase',()=>{const s=game();for(let i=0;i<3;i++)moveAnyToHand(s,0);assert.equal(s.core.players[0].hand.length,7);assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(s));});
scenario('adapter session is isolated and grants no inventory',()=>{const s=game(),before=inventory(s),a=adapter(),session=a.createSession(s);assert.notEqual(session.duel,s);assert.deepEqual(inventory(session.duel),before);assert.deepEqual(inventory(s),before);});
scenario('normal-lab mode is rejected by the classic adapter',()=>assert.throws(()=>mod.assertHandFieldSummonRules(game({classic:false,cards:normalIds.slice(0,10).flatMap(id=>[id,id])}))));

for(const item of scenariosForFiend())scenario(item.name,item.fn);
scenario('Fiend Megacyber counts face-down monsters controlled by the opponent team',()=>{const x=fiendFixture({opponent:2,faceDown:true});const r=x.a.evaluateFiendMegacyber(x.session,'fiend-face-down',x.candidate.uid,x.seat);assert.equal(r.allowed,true);});
scenario('Fiend Megacyber uses the shared team field, not the active seat only',()=>{const x=fiendFixture({seat:0,opponent:2});assert.equal(x.session.duel.core.players[1].monsters.length,2);assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-shared-field',x.candidate.uid,0).allowed,true);});
scenario('Fiend Megacyber ignores cards in the opponent hand',()=>{const x=fiendFixture({opponent:0});moveAnyToHand(x.session.duel,x.session.duel.active[1]);assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-opponent-hand',x.candidate.uid,x.seat).allowed,false);});
scenario('Fiend Megacyber requires its instance in the active physical hand',()=>{const x=fiendFixture();const partner=(x.seat+2)%4,other=ensureInHand(x.session.duel,partner,FIEND_PROXY);const r=x.a.evaluateFiendMegacyber(x.session,'fiend-private-hand',other.uid,partner);assert.equal(r.allowed,false);});
scenario('Fiend Megacyber rejects an unknown card identity',()=>{const x=fiendFixture();const other=ensureInHand(x.session.duel,x.seat,normalIds[4]);assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-wrong-id',other.uid,x.seat).allowed,false);});
scenario('Fiend Megacyber rejects an inactive teammate seat',()=>{const x=fiendFixture();assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-inactive',x.candidate.uid,(x.seat+2)%4).allowed,false);});
scenario('Fiend Megacyber rejects a non-Main Phase window',()=>{const x=fiendFixture();x.session.duel.core.phase='battle';assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-battle',x.candidate.uid,x.seat).allowed,false);});
scenario('Fiend Megacyber decision revalidates while the condition remains true',()=>{const x=fiendFixture();const r=x.a.evaluateFiendMegacyber(x.session,'fiend-ready',x.candidate.uid,x.seat);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Fiend Megacyber decision becomes stale when its card leaves the hand',()=>{const x=fiendFixture();const r=x.a.evaluateFiendMegacyber(x.session,'fiend-card-left',x.candidate.uid,x.seat);const h=handFor(x.session.duel,x.seat),i=h.findIndex(c=>c.uid===x.candidate.uid);const [card]=h.splice(i,1);holder(x.session.duel,x.seat).deck.push(card);lifetime.synchronizeCardLifetimes(x.session.duel.core);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Fiend Megacyber decision becomes stale when the monster difference closes',()=>{const x=fiendFixture();const r=x.a.evaluateFiendMegacyber(x.session,'fiend-count-changed',x.candidate.uid,x.seat);moveMonsterToGrave(x.session.duel,1-x.seat%2,x.session.duel.core.players[1-x.seat%2].monsters[0].uid);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Fiend Megacyber evaluation is idempotent for the same decision',()=>{const x=fiendFixture(),first=x.a.evaluateFiendMegacyber(x.session,'fiend-replay',x.candidate.uid,x.seat),again=x.a.evaluateFiendMegacyber(x.session,'fiend-replay',x.candidate.uid,x.seat);assert.equal(first.allowed,true);assert.equal(again.replayed,true);});
scenario('Fiend Megacyber rejects decision ID reuse with a different instance',()=>{const x=fiendFixture(),first=x.a.evaluateFiendMegacyber(x.session,'fiend-id-reuse',x.candidate.uid,x.seat);const second=moveAnotherCopyToHand(x.session.duel,x.seat,FIEND_PROXY,x.candidate.uid);assert.notEqual(first.cardUid,second.uid);assert.throws(()=>x.a.evaluateFiendMegacyber(x.session,'fiend-id-reuse',second.uid,x.seat));});
scenario('Fiend Megacyber does not require an unused Normal Summon',()=>{const x=fiendFixture();x.session.duel.core.players[x.seat%2].summoned=true;assert.equal(x.a.evaluateFiendMegacyber(x.session,'fiend-normal-used',x.candidate.uid,x.seat).allowed,true);});
scenario('Fiend Megacyber returns zero Tributes and does not move cards',()=>{const x=fiendFixture(),before=inventory(x.session.duel),r=x.a.evaluateFiendMegacyber(x.session,'fiend-read-only',x.candidate.uid,x.seat);assert.equal(r.tributeCount,0);assert.deepEqual(inventory(x.session.duel),before);});
scenario('Fiend Megacyber decision is stale after the turn changes',()=>{const x=fiendFixture(),r=x.a.evaluateFiendMegacyber(x.session,'fiend-turn-change',x.candidate.uid,x.seat);x.session.duel.core.turn++;assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Fiend Megacyber does not grant or duplicate inventory',()=>{const x=fiendFixture(),before=inventory(x.session.duel);x.a.evaluateFiendMegacyber(x.session,'fiend-inventory',x.candidate.uid,x.seat);assert.deepEqual(inventory(x.session.duel),before);});

for(const seat of [0,1,2,3])scenario('Swift Gaia condition uses the private hand of physical seat '+seat,()=>{const x=gaiaFixture({seat});const r=x.a.evaluateSwiftGaia(x.session,'gaia-seat-'+seat,x.candidate.uid,seat);assert.equal(r.allowed,true);assert.equal(r.handCount,1);assert.equal(r.tributeCount,0);});
scenario('Swift Gaia is allowed when its instance is the only card in the active hand',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-only-card',x.candidate.uid,x.seat);assert.equal(r.allowed,true);assert.equal(r.normalSummonAvailable,true);});
scenario('Swift Gaia is blocked when another card remains in the active private hand',()=>{const x=gaiaFixture({extraInHand:true});assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-extra-card',x.candidate.uid,x.seat).allowed,false);});
scenario('Swift Gaia ignores the inactive teammate private hand',()=>{const x=gaiaFixture({partnerInHand:true});assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-partner-hand',x.candidate.uid,x.seat).allowed,true);});
scenario('Swift Gaia ignores the opponent private hand',()=>{const x=gaiaFixture({opponentInHand:true});assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-opponent-hand',x.candidate.uid,x.seat).allowed,true);});
scenario('Swift Gaia is blocked after the team used its Normal Summon',()=>{const x=gaiaFixture({normalSummoned:true});assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-normal-used',x.candidate.uid,x.seat).allowed,false);});
scenario('Swift Gaia rejects a non-candidate card in hand',()=>{const x=gaiaFixture(),other=ensureInHand(x.session.duel,x.seat,normalIds[2]);assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-wrong-card',other.uid,x.seat).allowed,false);});
scenario('Swift Gaia rejects an inactive teammate seat',()=>{const x=gaiaFixture();assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-inactive',x.candidate.uid,(x.seat+2)%4).allowed,false);});
scenario('Swift Gaia rejects a non-Main Phase window',()=>{const x=gaiaFixture();x.session.duel.core.phase='battle';assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-battle',x.candidate.uid,x.seat).allowed,false);});
scenario('Swift Gaia decision revalidates while hand and summon quota remain unchanged',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-ready',x.candidate.uid,x.seat);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'ready');});
scenario('Swift Gaia decision becomes stale when the candidate leaves the hand',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-card-left',x.candidate.uid,x.seat),h=handFor(x.session.duel,x.seat),i=h.findIndex(c=>c.uid===x.candidate.uid),[card]=h.splice(i,1);holder(x.session.duel,x.seat).deck.push(card);lifetime.synchronizeCardLifetimes(x.session.duel.core);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Swift Gaia decision becomes stale when another card enters the hand',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-hand-changed',x.candidate.uid,x.seat);moveAdditionalToHand(x.session.duel,x.seat,normalIds[2]);assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Swift Gaia decision becomes stale when Normal Summon quota is consumed',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-quota-changed',x.candidate.uid,x.seat);x.session.duel.core.players[x.seat%2].summoned=true;assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('Swift Gaia evaluation is idempotent for the same decision',()=>{const x=gaiaFixture(),first=x.a.evaluateSwiftGaia(x.session,'gaia-replay',x.candidate.uid,x.seat),again=x.a.evaluateSwiftGaia(x.session,'gaia-replay',x.candidate.uid,x.seat);assert.equal(first.allowed,true);assert.equal(again.replayed,true);});
scenario('Swift Gaia reports the no-Tribute summon procedure explicitly',()=>{const x=gaiaFixture(),r=x.a.evaluateSwiftGaia(x.session,'gaia-no-tribute',x.candidate.uid,x.seat);assert.equal(r.tributeCount,0);assert.equal(r.kind,'swiftGaia');});
scenario('Swift Gaia does not discard cards or mutate inventory',()=>{const x=gaiaFixture(),before=inventory(x.session.duel);x.a.evaluateSwiftGaia(x.session,'gaia-read-only',x.candidate.uid,x.seat);assert.deepEqual(inventory(x.session.duel),before);});
scenario('Swift Gaia hand condition is not satisfied by the partner being empty',()=>{const x=gaiaFixture({extraInHand:true});assert.equal(x.session.duel.reserves[(x.seat+2)%4].hand.length>=0,true);assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-own-hand-only',x.candidate.uid,x.seat).allowed,false);});
scenario('Swift Gaia allows a seven-card teammate hand while its own hand has one card',()=>{const x=gaiaFixture({partnerInHand:true});for(let i=0;i<2;i++)moveAnyToHand(x.session.duel,(x.seat+2)%4);assert.equal(handFor(x.session.duel,x.seat).length,1);assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-partner-overflow',x.candidate.uid,x.seat).allowed,true);});
scenario('Swift Gaia does not auto-discard a seven-card active hand',()=>{const x=gaiaFixture({extraInHand:true});for(let i=0;i<5;i++)moveAnyToHand(x.session.duel,x.seat);const before=handFor(x.session.duel,x.seat).length;assert.equal(before,7);assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-seven-cards',x.candidate.uid,x.seat).allowed,false);assert.equal(handFor(x.session.duel,x.seat).length,7);});
scenario('Swift Gaia is blocked when the active team already summoned',()=>{const x=gaiaFixture();x.session.duel.core.players[x.seat%2].summoned=true;const r=x.a.evaluateSwiftGaia(x.session,'gaia-team-quota',x.candidate.uid,x.seat);assert.equal(r.allowed,false);assert.equal(r.normalSummonAvailable,false);});
scenario('Swift Gaia candidate remains owned by its physical seat',()=>{const x=gaiaFixture(),uid=x.candidate.uid;assert.ok(uid.startsWith('m'+x.seat+':'));assert.equal(x.a.evaluateSwiftGaia(x.session,'gaia-owner',uid,x.seat).allowed,true);});
scenario('Swift Gaia does not grant or duplicate inventory',()=>{const x=gaiaFixture(),before=inventory(x.session.duel);x.a.evaluateSwiftGaia(x.session,'gaia-inventory',x.candidate.uid,x.seat);assert.deepEqual(inventory(x.session.duel),before);});

scenario('Fiend Megacyber and Swift Gaia share no mutable decision records',()=>{const f=fiendFixture(),g=gaiaFixture();const rf=f.a.evaluateFiendMegacyber(f.session,'cross-fiend',f.candidate.uid,f.seat),rg=g.a.evaluateSwiftGaia(g.session,'cross-gaia',g.candidate.uid,g.seat);assert.equal(rf.allowed,true);assert.equal(rg.allowed,true);assert.equal(Object.keys(f.session.decisions).length,1);assert.equal(Object.keys(g.session.decisions).length,1);});
scenario('a blocked condition does not create a pending decision',()=>{const x=fiendFixture({opponent:1}),r=x.a.evaluateFiendMegacyber(x.session,'blocked-no-plan',x.candidate.uid,x.seat);assert.equal(r.allowed,false);assert.equal(Object.keys(x.session.decisions).length,0);});
scenario('revalidation rejects an unknown decision ID',()=>{const x=fiendFixture();assert.throws(()=>x.a.revalidate(x.session,'missing-decision'));});
scenario('a pending summon condition cannot resolve after its phase closes',()=>{const x=fiendFixture(),r=x.a.evaluateFiendMegacyber(x.session,'phase-close',x.candidate.uid,x.seat);x.session.duel.core.phase='battle';assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('a pending summon condition cannot resolve after the active seat leaves Main Phase',()=>{const x=fiendFixture(),r=x.a.evaluateFiendMegacyber(x.session,'seat-change',x.candidate.uid,x.seat);x.session.duel.core.phase='battle';assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('a pending summon condition cannot resolve after its candidate identity changes',()=>{const x=fiendFixture(),r=x.a.evaluateFiendMegacyber(x.session,'identity-change',x.candidate.uid,x.seat);const h=handFor(x.session.duel,x.seat).find(c=>c.uid===x.candidate.uid);h.id=normalIds[9];assert.equal(x.a.revalidate(x.session,r.decisionId).status,'stale');});
scenario('hand-field adapter preserves the three Monster and Spell/Trap Zones',()=>{const s=game();assert.equal(s.core.players[0].monsters.length,0);assert.equal(s.core.players[0].backrow.length,0);assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(s));});
scenario('hand-field adapter leaves the Field Zone separate',()=>{const s=game(),card=takeFromSeat(s,0,FIELD_ID);s.core.players[0].field={...card,setTurn:s.core.turn-1,faceUp:true};lifetime.synchronizeCardLifetimes(s.core);assert.equal(s.core.players[0].backrow.length,0);assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(s));});
scenario('hand-field adapter preserves the five-card Extra Deck cap',()=>{const s=game({extra0:FUSIONS.slice(0,5)});assert.doesNotThrow(()=>mod.assertHandFieldSummonRules(s));});
scenario('hand-field adapter preserves 20-card minimum for every physical seat',()=>{const s=game();for(let seat=0;seat<4;seat++){const owned=tag.tagInventory(s).filter(c=>c.uid.startsWith('m'+seat+':')&&c.entityKind!=='token');assert.equal(owned.length,20);}});
scenario('hand-field adapter preserves inventory through repeated evaluations',()=>{const x=fiendFixture(),before=inventory(x.session.duel);for(let i=0;i<3;i++)x.a.evaluateFiendMegacyber(x.session,'repeat-'+i,x.candidate.uid,x.seat);assert.deepEqual(inventory(x.session.duel),before);});

if(scenarios.length<60)throw new Error('M771 exige pelo menos 60 cenários comportamentais; encontrados '+scenarios.length);
for(const item of scenarios)test(item.name,item.fn);
test('M771 exposes at least sixty independent behavioral scenarios',()=>{assert.ok(scenarios.length>=60);assert.equal(new Set(scenarios.map(x=>x.name)).size,scenarios.length);});
