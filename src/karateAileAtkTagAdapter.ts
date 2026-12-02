import type {Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const KARATE_MAN_ID='23289281';
export const KARATE_MAN_KONAMI_CID=4919;
export const LITTLE_SWORDSMAN_OF_AILE_ID='25109950';
export const LITTLE_SWORDSMAN_OF_AILE_KONAMI_CID=4268;
export type KarateAileTeam=0|1;
export type KarateAileSeat=0|1|2|3;
export type KarateAileEffect='karateMan'|'littleSwordsmanOfAile';
export type KarateAileLookup=(id:string)=>{kind:'monster';effect:KarateAileEffect;originalAtk:number}|undefined;
type PhysicalCard={id:string;uid:string;entityKind?:string;[key:string]:unknown};
type Bonus={activationId:string;sourceUid:string;sourceBinding:TargetBinding;effect:KarateAileEffect;amount:number;turn:number;sourceTeam:KarateAileTeam};
export type KarateAilePlan={
 activationId:string;effect:KarateAileEffect;sourceUid:string;sourceTeam:KarateAileTeam;sourceSeat:KarateAileSeat;
 sourceBinding:TargetBinding;turn:number;originalAtk:number;atkDelta:number;
 tributeUid?:string;tributeSeat?:KarateAileSeat;tributeBinding?:TargetBinding;
};
export type KarateAileActivation={
 activationId:string;effect:KarateAileEffect;sourceUid:string;turn:number;atkDelta:number;
 tributeUid?:string;tributeSeat?:KarateAileSeat;replayed:boolean;
};
export type KarateAileResolution={
 activationId:string;effect:KarateAileEffect;sourceUid:string;atkDelta:number;
 status:'boosted'|'activation-negated'|'effect-negated'|'source-left-field'|'cost-unpaid';
 applied:boolean;replayed:boolean;currentControllerTeam?:KarateAileTeam;
};
export type KarateAileDestroyDecision={
 activationId:string;sourceUid:string;ownerSeat:KarateAileSeat;
 status:'destroy'|'source-left-field';currentControllerTeam?:KarateAileTeam;
};
export type KarateAileEndPhaseReceipt={
 eventId:string;completedTurn:number;completedTeam:KarateAileTeam;
 destroy:KarateAileDestroyDecision[];expiredUids:string[];replayed:boolean;
};
export type KarateAileSession={
 duel:TagDuel;inventory:Record<string,string>;
 pending:Record<string,KarateAilePlan>;activations:Record<string,KarateAileActivation>;
 resolved:Record<string,KarateAileResolution>;usedTurn:Record<string,number>;
 bonuses:Record<string,Bonus[]>;selfDestruct:Record<string,KarateAilePlan>;
 endPhaseReceipts:Record<string,KarateAileEndPhaseReceipt>;
};

const isTeam=(v:unknown):v is KarateAileTeam=>v===0||v===1;
const isSeat=(v:unknown):v is KarateAileSeat=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=3;
function assertId(v:unknown,label:string,max=128):asserts v is string{
 if(typeof v!=='string'||!v.trim()||v.length>max||!/^[a-zA-Z0-9:_-]+$/.test(v))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):KarateAileSeat{
 const match=/^m([0-3]):/.exec(uid);if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as KarateAileSeat;
}
function teamForSeat(seat:KarateAileSeat):KarateAileTeam{return (seat%2) as KarateAileTeam;}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id);return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
function inventorySnapshot(duel:TagDuel):Record<string,string>{
 const result:Record<string,string>={};
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);if(!isSeat(seat)||Object.hasOwn(result,card.uid))throw new Error('Identidade física duplicada ou inválida: '+card.uid);
  result[card.uid]=card.id;
 }
 return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
function assertSameInventory(before:Record<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('O adapter alterou a quantidade ou identidade das cartas físicas.');
}
/** The shared Field Zone is separate; each physical owner retains a 20–30 card Main Deck and up to five Fusion cards. */
export function assertKarateAileTagRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones.');
  if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido.');
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(cardIsFusion(card.id))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Hand size is intentionally not checked here: the owner checks six only in the active participant's End Phase.
}
function findMonster(duel:TagDuel,uid:string):{team:KarateAileTeam;monster:Monster}|undefined{
 for(const team of [0,1] as const){const monster=duel.core.players[team].monsters.find(m=>m.uid===uid);if(monster)return {team,monster};}
 return undefined;
}
function sourceBinding(duel:TagDuel,uid:string):TargetBinding{
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='monsters')throw new Error('Binding físico da fonte ausente.');
 return binding;
}
function sourceStillMonster(duel:TagDuel,uid:string,binding:TargetBinding):{team:KarateAileTeam;monster:Monster}|undefined{
 if(binding.zone!=='monsters'||!targetBindingValid(duel.core,binding))return;
 return findMonster(duel,uid);
}
function assertActivationWindow(duel:TagDuel,team:KarateAileTeam,seat:KarateAileSeat):void{
 const core=duel.core;
 if(duel.cursor!==seat||duel.active[team]!==seat||core.current!==team||core.priority!==team||
  core.phase!=='main'||core.resume!=='main'||core.pending.kind!=='none'||core.chain.length!==0){
  throw new Error('O efeito só pode ser ativado na Main Phase aberta do assento ativo.');
 }
}
function assertSession(session:KarateAileSession):void{
 if(!session||!session.duel||!session.inventory||!session.pending||!session.activations||
  !session.resolved||!session.usedTurn||!session.bonuses||!session.selfDestruct||!session.endPhaseReceipts){
  throw new Error('Sessão Karate/Aile inválida.');
 }
 assertKarateAileTagRules(session.duel);assertSameInventory(session.inventory,session.duel);
}
function sameActivation(a:KarateAileActivation,b:{effect:KarateAileEffect;sourceUid:string;tributeUid?:string}):boolean{
 return a.effect===b.effect&&a.sourceUid===b.sourceUid&&a.tributeUid===b.tributeUid;
}
function sourceRule(lookup:KarateAileLookup,duel:TagDuel,sourceUid:string,effect:KarateAileEffect):{
 team:KarateAileTeam;monster:Monster;seat:KarateAileSeat;binding:TargetBinding;originalAtk:number
}{
 const found=findMonster(duel,sourceUid);
 if(!found||!found.monster.faceUp)throw new Error('A fonte deve estar face-up em uma Monster Zone.');
 const rule=lookup(found.monster.id);
 if(rule?.kind!=='monster'||rule.effect!==effect||!Number.isSafeInteger(rule.originalAtk)||rule.originalAtk<0){
  throw new Error('A identidade da fonte não corresponde ao efeito esperado.');
 }
 return {team:found.team,monster:found.monster,seat:physicalSeat(sourceUid),binding:sourceBinding(duel,sourceUid),originalAtk:rule.originalAtk};
}
function clone<T>(value:T):T{return structuredClone(value);}
export const defaultKarateAileLookup:KarateAileLookup=(id)=>{
 if(id===KARATE_MAN_ID)return {kind:'monster',effect:'karateMan',originalAtk:1000};
 if(id===LITTLE_SWORDSMAN_OF_AILE_ID)return {kind:'monster',effect:'littleSwordsmanOfAile',originalAtk:800};
 return undefined;
};

/** Read-only host adapter: costs, stat deltas and destruction are returned as decisions; no card is moved or granted. */
export function createKarateAileAtkAdapter(lookup:KarateAileLookup=defaultKarateAileLookup){
 if(typeof lookup!=='function')throw new Error('Consulta Karate/Aile inválida.');
 function createSession(duel:TagDuel):KarateAileSession{
  assertKarateAileTagRules(duel);
  const next=clone(duel);synchronizeCardLifetimes(next.core);
  return {duel:next,inventory:inventorySnapshot(next),pending:{},activations:{},resolved:{},usedTurn:{},bonuses:{},selfDestruct:{},endPhaseReceipts:{}};
 }
 function activateKarateMan(session:KarateAileSession,activationId:string,sourceUid:string,activeSeat:KarateAileSeat):KarateAileActivation{
  assertSession(session);assertId(activationId,'ID de ativação');assertId(sourceUid,'UID da fonte');
  const previous=session.activations[activationId];
  if(previous){
   if(!sameActivation(previous,{effect:'karateMan',sourceUid}))throw new Error('ID de ativação reutilizado com fatos diferentes.');
   return {...previous,replayed:true};
  }
  const source=sourceRule(lookup,session.duel,sourceUid,'karateMan');assertActivationWindow(session.duel,source.team,activeSeat);
  const key=sourceUid+'@'+source.binding.epoch;
  if(session.usedTurn[key]===session.duel.core.turn)throw new Error('Karate Man já usou o efeito nesta instância e turno.');
  const plan:KarateAilePlan={activationId,effect:'karateMan',sourceUid,sourceTeam:source.team,sourceSeat:source.seat,
   sourceBinding:source.binding,turn:session.duel.core.turn,originalAtk:source.originalAtk,atkDelta:source.originalAtk};
  const receipt:KarateAileActivation={activationId,effect:'karateMan',sourceUid,turn:plan.turn,atkDelta:plan.atkDelta,replayed:false};
  session.usedTurn[key]=plan.turn;session.pending[activationId]=plan;session.activations[activationId]=receipt;
  assertSession(session);return {...receipt};
 }
 function activateLittleSwordsman(session:KarateAileSession,activationId:string,sourceUid:string,
  activeSeat:KarateAileSeat,tributeUid:string):KarateAileActivation{
  assertSession(session);assertId(activationId,'ID de ativação');assertId(sourceUid,'UID da fonte');assertId(tributeUid,'UID do Tributo');
  const previous=session.activations[activationId];
  if(previous){
   if(!sameActivation(previous,{effect:'littleSwordsmanOfAile',sourceUid,tributeUid}))throw new Error('ID de ativação reutilizado com fatos diferentes.');
   return {...previous,replayed:true};
  }
  const source=sourceRule(lookup,session.duel,sourceUid,'littleSwordsmanOfAile');assertActivationWindow(session.duel,source.team,activeSeat);
  const tribute=findMonster(session.duel,tributeUid);
  if(!tribute||tribute.team!==source.team||tributeUid===sourceUid||tribute.monster.entityKind==='token'){
   throw new Error('O Tributo deve ser outro monstro físico da equipe controladora.');
  }
  const tributeSeat=physicalSeat(tributeUid),binding=bindTarget(session.duel.core,tributeUid);
  if(!binding||binding.zone!=='monsters')throw new Error('Binding do Tributo ausente.');
  const plan:KarateAilePlan={activationId,effect:'littleSwordsmanOfAile',sourceUid,sourceTeam:source.team,
   sourceSeat:source.seat,sourceBinding:source.binding,turn:session.duel.core.turn,originalAtk:source.originalAtk,
   atkDelta:700,tributeUid,tributeSeat,tributeBinding:binding};
  const receipt:KarateAileActivation={activationId,effect:'littleSwordsmanOfAile',sourceUid,turn:plan.turn,
   atkDelta:700,tributeUid,tributeSeat,replayed:false};
  session.pending[activationId]=plan;session.activations[activationId]=receipt;
  assertSession(session);return {...receipt};
 }
 function resolve(session:KarateAileSession,activationId:string,options:{
  negatedActivation?:boolean;negatedEffect?:boolean;costPaid?:boolean
 }={}):KarateAileResolution{
  assertSession(session);assertId(activationId,'ID de ativação');
  const previous=session.resolved[activationId];if(previous)return {...previous,replayed:true};
  const plan=session.pending[activationId];if(!plan)throw new Error('Ativação Karate/Aile não encontrada.');
  let status:KarateAileResolution['status'],currentControllerTeam:KarateAileTeam|undefined;
  if(plan.effect==='littleSwordsmanOfAile'&&options.costPaid!==true)status='cost-unpaid';
  else if(options.negatedActivation)status='activation-negated';
  else if(options.negatedEffect)status='effect-negated';
  else{
   const source=sourceStillMonster(session.duel,plan.sourceUid,plan.sourceBinding);
   if(!source||!source.monster.faceUp)status='source-left-field';
   else{
    status='boosted';currentControllerTeam=source.team;
    const list=session.bonuses[plan.sourceUid]??[];
    list.push({activationId,sourceUid:plan.sourceUid,sourceBinding:plan.sourceBinding,effect:plan.effect,
     amount:plan.atkDelta,turn:plan.turn,sourceTeam:plan.sourceTeam});
    session.bonuses[plan.sourceUid]=list;
    if(plan.effect==='karateMan')session.selfDestruct[activationId]=plan;
   }
  }
  const result:KarateAileResolution={activationId,effect:plan.effect,sourceUid:plan.sourceUid,atkDelta:plan.atkDelta,
   status,applied:status==='boosted',replayed:false,
   ...(currentControllerTeam!==undefined?{currentControllerTeam}:{})};
  delete session.pending[activationId];session.resolved[activationId]=result;assertSession(session);return {...result};
 }
 function effectiveAtk(session:KarateAileSession,uid:string):number|undefined{
  assertSession(session);const found=findMonster(session.duel,uid);if(!found||!found.monster.faceUp)return;
  const rule=lookup(found.monster.id),base=rule?.originalAtk??engineCard(found.monster.id)?.atk;
  if(typeof base!=='number'||!Number.isSafeInteger(base))return;
  const bonus=(session.bonuses[uid]??[]).filter(b=>b.turn===session.duel.core.turn&&targetBindingValid(session.duel.core,b.sourceBinding))
   .reduce((sum,b)=>sum+b.amount,0);
  return Math.max(0,base+found.monster.atkBoost+bonus);
 }
 function endPhase(session:KarateAileSession,eventId:string,completedTurn:number,completedTeam:KarateAileTeam):KarateAileEndPhaseReceipt{
  assertSession(session);assertId(eventId,'ID do evento');
  if(!Number.isSafeInteger(completedTurn)||completedTurn<1||!isTeam(completedTeam))throw new Error('Janela de End Phase inválida.');
  const previous=session.endPhaseReceipts[eventId];
  if(previous){
   if(previous.completedTurn!==completedTurn||previous.completedTeam!==completedTeam)throw new Error('ID de End Phase reutilizado com fatos diferentes.');
   return {...clone(previous),replayed:true};
  }
  const destroy:KarateAileDestroyDecision[]=[],expired=new Set<string>();
  for(const [id,plan] of Object.entries(session.selfDestruct)){
   if(plan.turn!==completedTurn||plan.sourceTeam!==completedTeam)continue;
   const source=sourceStillMonster(session.duel,plan.sourceUid,plan.sourceBinding);
   if(source)destroy.push({activationId:id,sourceUid:plan.sourceUid,ownerSeat:plan.sourceSeat,
    status:'destroy',currentControllerTeam:source.team});
   else destroy.push({activationId:id,sourceUid:plan.sourceUid,ownerSeat:plan.sourceSeat,status:'source-left-field'});
   delete session.selfDestruct[id];expired.add(plan.sourceUid);
  }
  for(const [uid,list] of Object.entries(session.bonuses)){
   const remaining=list.filter(b=>{
    const expires=b.turn===completedTurn&&b.sourceTeam===completedTeam;
    if(expires)expired.add(uid);
    return !expires;
   });
   if(remaining.length)session.bonuses[uid]=remaining;else delete session.bonuses[uid];
  }
  const receipt:KarateAileEndPhaseReceipt={eventId,completedTurn,completedTeam,destroy,expiredUids:[...expired].sort(),replayed:false};
  session.endPhaseReceipts[eventId]=clone(receipt);assertSession(session);return clone(receipt);
 }
 return {createSession,activateKarateMan,activateLittleSwordsman,resolve,effectiveAtk,endPhase};
}
