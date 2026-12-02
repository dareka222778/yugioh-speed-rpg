import type {CardRef,Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const ELEMENT_DRAGON_ID='30314994';
export const ELEMENT_DRAGON_KONAMI_CID=6115;
export const ELEMENT_SAURUS_ID='92755808';
export const ELEMENT_SAURUS_KONAMI_CID=6183;

export type ElementAttributeTeam=0|1;
export type ElementAttributeSeat=0|1|2|3;
export type ElementAttributeKind='elementDragon'|'elementSaurus';
export type ElementAttributeCardInfo={
 kind:ElementAttributeKind|'otherMonster';
 attribute?:string|null;
 monsterType?:string|null;
 baseAtk?:number|null;
};
export type ElementAttributeLookup=(id:string)=>ElementAttributeCardInfo|undefined;

export type ElementAttributeBattleEvent={
 eventId:string;
 battleId:string;
 turn:number;
 sourceUid:string;
 sourceTeam:ElementAttributeTeam;
 opponentUid:string;
 opponentTeam:ElementAttributeTeam;
 attackerUid:string;
 destroyedByBattle:boolean;
};
export type ElementAttributeAtkEvaluation=
 |{status:'inactive';sourceUid:string;reason:string;firePresent:false;atkDelta:0}
 |{status:'active';sourceUid:string;kind:ElementAttributeKind;team:ElementAttributeTeam;seat:ElementAttributeSeat;
   turn:number;baseAtk:number;existingAtkBoost:number;firePresent:boolean;atkDelta:0|500;previewAtk:number};
export type ElementDragonAttackDecision={
 eventId:string;battleId:string;sourceUid:string;sourceSeat:ElementAttributeSeat;sourceTeam:ElementAttributeTeam;
 targetUid:string;targetSeat:ElementAttributeSeat;targetTeam:ElementAttributeTeam;turn:number;
 status:'granted'|'wrong-turn'|'source-not-face-up'|'source-team-changed'|'not-destroyed-by-battle'|
  'source-not-attacker'|'target-not-destroyed'|'target-not-monster'|'condition-missing';
 allowed:boolean;grantsOneAdditionalAttack:boolean;reason:string;replayed:boolean
};
export type ElementSaurusNegationDecision={
 eventId:string;battleId:string;sourceUid:string;sourceSeat:ElementAttributeSeat;sourceTeam:ElementAttributeTeam;
 targetUid:string;targetSeat:ElementAttributeSeat;targetTeam:ElementAttributeTeam;targetCardId?:string;targetZone?:string;
 turn:number;status:'negate'|'wrong-turn'|'source-not-face-up'|'source-team-changed'|'not-destroyed-by-battle'|
  'target-not-destroyed'|'not-effect-monster'|'condition-missing';
 negateEffects:boolean;reason:string;replayed:boolean
};
export type ElementDragonRevalidation={
 status:'ready'|'stale';allowed:boolean;grantsOneAdditionalAttack:boolean;eventId:string;sourceUid:string;
 targetUid:string;reason:string
};
export type ElementSaurusRevalidation={
 status:'ready'|'stale';negateEffects:boolean;eventId:string;sourceUid:string;targetUid:string;
 targetCardId?:string;targetZone?:string;reason:string
};

type LocatedCard={card:CardRef;binding:TargetBinding};
type LocatedMonster={team:ElementAttributeTeam;monster:Monster};
type SourceRule={team:ElementAttributeTeam;monster:Monster;seat:ElementAttributeSeat;binding:TargetBinding;info:ElementAttributeCardInfo};
type DragonPlan={fingerprint:string;decision:ElementDragonAttackDecision;sourceBinding?:TargetBinding;sourceTeam:ElementAttributeTeam;turn:number};
type SaurusPlan={fingerprint:string;decision:ElementSaurusNegationDecision;sourceBinding?:TargetBinding;targetBinding?:TargetBinding;sourceTeam:ElementAttributeTeam;turn:number};
export type ElementAttributeSession={
 duel:TagDuel;lookup:ElementAttributeLookup;inventory:Record<string,string>;
 dragonPlans:Record<string,DragonPlan>;dragonBattleIds:Record<string,string>;
 saurusPlans:Record<string,SaurusPlan>;saurusBattleIds:Record<string,string>
};

const isTeam=(value:unknown):value is ElementAttributeTeam=>value===0||value===1;
const isSeat=(value:unknown):value is ElementAttributeSeat=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=3;
function assertId(value:unknown,label:string,max=128):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>max||!/^[a-zA-Z0-9:_-]+$/.test(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):ElementAttributeSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as ElementAttributeSeat;
}
function teamForSeat(seat:ElementAttributeSeat):ElementAttributeTeam{return (seat%2) as ElementAttributeTeam;}
function clone<T>(value:T):T{return structuredClone(value);}
function normalizeAttribute(value:unknown):string|undefined{
 return typeof value==='string'&&value.trim()?value.trim().toUpperCase():undefined;
}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id);
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
export function assertElementAttributeTagRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Regras incompatíveis: Deck 20–30, Extra 5, zonas 3+3 e mão 6 na End Phase.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Equipe excedeu três Monster Zones.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Equipe excedeu três Spell/Trap Zones.');
  if(!Number.isFinite(player.lp))throw new Error('LP compartilhado inválido.');
  // A Field Zone is independent; hand overflow is deliberately not checked before End Phase.
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(cardIsFusion(card.id))extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
}
function inventorySnapshot(duel:TagDuel):Record<string,string>{
 const result:Record<string,string>={};
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  physicalSeat(card.uid);
  if(Object.hasOwn(result,card.uid))throw new Error('UID físico duplicado: '+card.uid);
  result[card.uid]=card.id;
 }
 return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
function assertSameInventory(before:Record<string,string>,duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(inventorySnapshot(duel)))throw new Error('O adapter alterou a quantidade ou identidade das cartas físicas.');
}
function assertSession(session:ElementAttributeSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||!session.inventory||
  !session.dragonPlans||!session.dragonBattleIds||!session.saurusPlans||!session.saurusBattleIds){
  throw new Error('Sessão Element Attribute inválida.');
 }
 assertElementAttributeTagRules(session.duel);
 assertSameInventory(session.inventory,session.duel);
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function findPhysicalCard(duel:TagDuel,uid:string):LocatedCard|undefined{
 const card=tagInventory(duel).find(item=>item.uid===uid);
 if(!card)return;
 const binding=bindTarget(duel.core,uid);
 return binding?{card,binding}:undefined;
}
function sourceRule(duel:TagDuel,lookup:ElementAttributeLookup,uid:string,expected:ElementAttributeKind):SourceRule|undefined{
 const found=findMonster(duel,uid);
 if(!found||!found.monster.faceUp)return;
 const info=lookup(found.monster.id);
 if(!info||info.kind!==expected||typeof info.baseAtk!=='number'||!Number.isSafeInteger(info.baseAtk)||info.baseAtk<0)return;
 const binding=bindTarget(duel.core,uid);
 if(!binding||binding.zone!=='monsters')return;
 return {team:found.team,monster:found.monster,seat:physicalSeat(uid),binding,info};
}
function fieldHasAttribute(duel:TagDuel,lookup:ElementAttributeLookup,attribute:'FIRE'|'WIND'|'EARTH'):boolean{
 return duel.core.players.some(player=>player.monsters.some(monster=>{
  if(!monster.faceUp)return false;
  return normalizeAttribute(lookup(monster.id)?.attribute)===attribute;
 }));
}
function isMonsterInfo(info:ElementAttributeCardInfo|undefined):boolean{
 return !!info&&(info.kind==='otherMonster'||info.kind==='elementDragon'||info.kind==='elementSaurus');
}
function isEffectMonster(info:ElementAttributeCardInfo|undefined):boolean{
 return isMonsterInfo(info)&&normalizeAttribute(info.monsterType)==='EFFECT';
}
function assertBattleEvent(event:ElementAttributeBattleEvent):void{
 if(!event||typeof event!=='object')throw new Error('Evento de batalha ausente.');
 assertId(event.eventId,'ID do evento');assertId(event.battleId,'ID da batalha');
 assertId(event.sourceUid,'UID da fonte');assertId(event.opponentUid,'UID do oponente');
 assertId(event.attackerUid,'UID do atacante');
 if(!Number.isSafeInteger(event.turn)||event.turn<1||!isTeam(event.sourceTeam)||!isTeam(event.opponentTeam)||
  event.sourceTeam===event.opponentTeam||event.sourceUid===event.opponentUid||
  event.attackerUid!==event.sourceUid&&event.attackerUid!==event.opponentUid||
  typeof event.destroyedByBattle!=='boolean')throw new Error('Fatos do evento de batalha inválidos.');
 physicalSeat(event.sourceUid);physicalSeat(event.opponentUid);
}
function eventFingerprint(event:ElementAttributeBattleEvent):string{
 return JSON.stringify([event.battleId,event.turn,event.sourceUid,event.sourceTeam,event.opponentUid,
  event.opponentTeam,event.attackerUid,event.destroyedByBattle]);
}
export const defaultElementAttributeLookup:ElementAttributeLookup=(id)=>{
 if(id===ELEMENT_DRAGON_ID)return {kind:'elementDragon',attribute:'LIGHT',monsterType:'effect',baseAtk:1500};
 if(id===ELEMENT_SAURUS_ID)return {kind:'elementSaurus',attribute:'DARK',monsterType:'effect',baseAtk:1500};
 const card=engineCard(id)??getDuelCard(id);
 if(!card||card.kind!=='monster')return undefined;
 return {kind:'otherMonster',attribute:card.attribute,monsterType:card.monsterType,baseAtk:card.atk};
};

/** Read-only TagDuel host adapter. It returns stat/attack/negation decisions and never moves or grants cards. */
export function createElementAttributeAdapter(lookup:ElementAttributeLookup=defaultElementAttributeLookup){
 if(typeof lookup!=='function')throw new Error('Consulta Element Attribute inválida.');
 function createSession(input:TagDuel):ElementAttributeSession{
  assertElementAttributeTagRules(input);
  const duel=clone(input);synchronizeCardLifetimes(duel.core);
  return {duel,lookup,inventory:inventorySnapshot(duel),dragonPlans:{},dragonBattleIds:{},saurusPlans:{},saurusBattleIds:{}};
 }
 function evaluateAtk(session:ElementAttributeSession,sourceUid:string):ElementAttributeAtkEvaluation|undefined{
  assertSession(session);assertId(sourceUid,'UID da fonte');
  const found=findMonster(session.duel,sourceUid);
  if(!found||!found.monster.faceUp)return {status:'inactive',sourceUid,reason:'A fonte não está face-up em uma Monster Zone.',firePresent:false,atkDelta:0};
  const info=session.lookup(found.monster.id);
  if(!info||(info.kind!=='elementDragon'&&info.kind!=='elementSaurus'))return;
  if(typeof info.baseAtk!=='number'||!Number.isSafeInteger(info.baseAtk)||info.baseAtk<0)throw new Error('ATK original da fonte inválido.');
  const firePresent=fieldHasAttribute(session.duel,session.lookup,'FIRE');
  const atkDelta=firePresent?500:0;
  return {status:'active',sourceUid,kind:info.kind,team:found.team,seat:physicalSeat(sourceUid),
   turn:session.duel.core.turn,baseAtk:info.baseAtk,existingAtkBoost:found.monster.atkBoost,
   firePresent,atkDelta,previewAtk:Math.max(0,info.baseAtk+found.monster.atkBoost+atkDelta)};
 }
 function recordElementDragonAttack(session:ElementAttributeSession,event:ElementAttributeBattleEvent):ElementDragonAttackDecision{
  assertSession(session);assertBattleEvent(event);
  const fingerprint=eventFingerprint(event),existing=session.dragonPlans[event.eventId];
  if(existing){
   if(existing.fingerprint!==fingerprint)throw new Error('ID de evento Dragon reutilizado com fatos diferentes.');
   return {...clone(existing.decision),replayed:true};
  }
  const priorId=session.dragonBattleIds[event.battleId];
  if(priorId){
   const prior=session.dragonPlans[priorId];
   if(!prior||prior.fingerprint!==fingerprint)throw new Error('ID de batalha Dragon reutilizado com fatos diferentes.');
   return {...clone(prior.decision),replayed:true};
  }
  const source=sourceRule(session.duel,session.lookup,event.sourceUid,'elementDragon');
  const target=findPhysicalCard(session.duel,event.opponentUid);
  const targetOnField=findMonster(session.duel,event.opponentUid);
  let status:ElementDragonAttackDecision['status'];
  if(event.turn!==session.duel.core.turn||session.duel.core.phase==='finished')status='wrong-turn';
  else if(!source)status='source-not-face-up';
  else if(source.team!==event.sourceTeam)status='source-team-changed';
  else if(!event.destroyedByBattle)status='not-destroyed-by-battle';
  else if(event.attackerUid!==event.sourceUid)status='source-not-attacker';
  else if(!target||target.binding.zone==='monsters'||targetOnField)status='target-not-destroyed';
  else if(!isMonsterInfo(session.lookup(target.card.id)))status='target-not-monster';
  else if(!fieldHasAttribute(session.duel,session.lookup,'WIND'))status='condition-missing';
  else status='granted';
  const decision:ElementDragonAttackDecision={eventId:event.eventId,battleId:event.battleId,
   sourceUid:event.sourceUid,sourceSeat:physicalSeat(event.sourceUid),sourceTeam:event.sourceTeam,
   targetUid:event.opponentUid,targetSeat:physicalSeat(event.opponentUid),targetTeam:event.opponentTeam,
   turn:event.turn,status,allowed:status==='granted',grantsOneAdditionalAttack:status==='granted',
   reason:status==='granted'?'WIND face-up e destruição por batalha confirmadas; uma permissão de ataque consecutivo foi gerada.':
    status==='condition-missing'?'Não há monstro WIND face-up no campo compartilhado.':
    status==='source-not-attacker'?'Element Dragon precisa ser o atacante para iniciar o ataque consecutivo.':
    status==='not-destroyed-by-battle'?'O alvo não foi destruído por batalha.':
    status==='target-not-destroyed'?'A instância oponente ainda está no campo ou não foi localizada.':
    status==='target-not-monster'?'O alvo não é um monstro conhecido.':
    status==='source-team-changed'?'A equipe controladora da fonte mudou após a batalha.':
    status==='wrong-turn'?'O evento pertence a outro turno ou o duelo terminou.':'Element Dragon não está face-up no campo.',
   replayed:false};
  session.dragonPlans[event.eventId]={fingerprint,decision:clone(decision),sourceBinding:source?.binding,sourceTeam:event.sourceTeam,turn:event.turn};
  session.dragonBattleIds[event.battleId]=event.eventId;
  assertSession(session);return clone(decision);
 }
 function revalidateElementDragonAttack(session:ElementAttributeSession,eventId:string):ElementDragonRevalidation{
  assertSession(session);assertId(eventId,'ID do evento');
  const plan=session.dragonPlans[eventId];if(!plan)throw new Error('Evento Dragon desconhecido.');
  const decision=plan.decision;
  const stale=(reason:string):ElementDragonRevalidation=>({status:'stale',allowed:false,grantsOneAdditionalAttack:false,
   eventId,sourceUid:decision.sourceUid,targetUid:decision.targetUid,reason});
  if(decision.status!=='granted')return stale('O evento original não concedeu ataque consecutivo.');
  if(plan.turn!==session.duel.core.turn)return stale('O turno mudou após a destruição por batalha.');
  if(!plan.sourceBinding||!targetBindingValid(session.duel.core,plan.sourceBinding))return stale('A instância física de Element Dragon mudou de zona/epoch.');
  const source=findMonster(session.duel,decision.sourceUid);
  if(!source||!source.monster.faceUp||source.team!==plan.sourceTeam)return stale('Element Dragon saiu do campo, virou face-down ou mudou de equipe.');
  if(!fieldHasAttribute(session.duel,session.lookup,'WIND'))return stale('Não existe mais monstro WIND face-up no campo.');
  assertSameInventory(session.inventory,session.duel);
  return {status:'ready',allowed:true,grantsOneAdditionalAttack:true,eventId,sourceUid:decision.sourceUid,
   targetUid:decision.targetUid,reason:'A fonte e a condição WIND continuam válidas; o host pode autorizar um ataque consecutivo.'};
 }
 function recordElementSaurusNegation(session:ElementAttributeSession,event:ElementAttributeBattleEvent):ElementSaurusNegationDecision{
  assertSession(session);assertBattleEvent(event);
  const fingerprint=eventFingerprint(event),existing=session.saurusPlans[event.eventId];
  if(existing){
   if(existing.fingerprint!==fingerprint)throw new Error('ID de evento Saurus reutilizado com fatos diferentes.');
   return {...clone(existing.decision),replayed:true};
  }
  const priorId=session.saurusBattleIds[event.battleId];
  if(priorId){
   const prior=session.saurusPlans[priorId];
   if(!prior||prior.fingerprint!==fingerprint)throw new Error('ID de batalha Saurus reutilizado com fatos diferentes.');
   return {...clone(prior.decision),replayed:true};
  }
  const source=sourceRule(session.duel,session.lookup,event.sourceUid,'elementSaurus');
  const target=findPhysicalCard(session.duel,event.opponentUid);
  const targetOnField=findMonster(session.duel,event.opponentUid);
  const targetInfo=target?session.lookup(target.card.id):undefined;
  let status:ElementSaurusNegationDecision['status'];
  if(event.turn!==session.duel.core.turn||session.duel.core.phase==='finished')status='wrong-turn';
  else if(!source)status='source-not-face-up';
  else if(source.team!==event.sourceTeam)status='source-team-changed';
  else if(!event.destroyedByBattle)status='not-destroyed-by-battle';
  else if(!target||target.binding.zone==='monsters'||targetOnField)status='target-not-destroyed';
  else if(!isEffectMonster(targetInfo))status='not-effect-monster';
  else if(!fieldHasAttribute(session.duel,session.lookup,'EARTH'))status='condition-missing';
  else status='negate';
  const decision:ElementSaurusNegationDecision={eventId:event.eventId,battleId:event.battleId,
   sourceUid:event.sourceUid,sourceSeat:physicalSeat(event.sourceUid),sourceTeam:event.sourceTeam,
   targetUid:event.opponentUid,targetSeat:physicalSeat(event.opponentUid),targetTeam:event.opponentTeam,
   ...(target?{targetCardId:target.card.id,targetZone:target.binding.zone}:{}),turn:event.turn,status,
   negateEffects:status==='negate',
   reason:status==='negate'?'EARTH face-up e Effect Monster destruído por batalha confirmados; os efeitos do alvo devem ser negados.':
    status==='condition-missing'?'Não há monstro EARTH face-up no campo compartilhado.':
    status==='not-effect-monster'?'O monstro destruído não é um Effect Monster.':
    status==='not-destroyed-by-battle'?'O alvo não foi destruído por batalha.':
    status==='target-not-destroyed'?'A instância oponente ainda está no campo ou não foi localizada.':
    status==='source-team-changed'?'A equipe controladora da fonte mudou após a batalha.':
    status==='wrong-turn'?'O evento pertence a outro turno ou o duelo terminou.':'Element Saurus não está face-up no campo.',
   replayed:false};
  session.saurusPlans[event.eventId]={fingerprint,decision:clone(decision),sourceBinding:source?.binding,
   targetBinding:target?.binding,sourceTeam:event.sourceTeam,turn:event.turn};
  session.saurusBattleIds[event.battleId]=event.eventId;
  assertSession(session);return clone(decision);
 }
 function revalidateElementSaurusNegation(session:ElementAttributeSession,eventId:string):ElementSaurusRevalidation{
  assertSession(session);assertId(eventId,'ID do evento');
  const plan=session.saurusPlans[eventId];if(!plan)throw new Error('Evento Saurus desconhecido.');
  const decision=plan.decision;
  const stale=(reason:string):ElementSaurusRevalidation=>({status:'stale',negateEffects:false,eventId,
   sourceUid:decision.sourceUid,targetUid:decision.targetUid,targetCardId:decision.targetCardId,reason});
  if(decision.status!=='negate')return stale('O evento original não concedeu negação.');
  if(plan.turn!==session.duel.core.turn)return stale('O turno mudou após a destruição por batalha.');
  if(!plan.sourceBinding||!targetBindingValid(session.duel.core,plan.sourceBinding))return stale('A instância física de Element Saurus mudou de zona/epoch.');
  const source=findMonster(session.duel,decision.sourceUid);
  if(!source||!source.monster.faceUp||source.team!==plan.sourceTeam)return stale('Element Saurus saiu do campo, virou face-down ou mudou de equipe.');
  if(!plan.targetBinding||!targetBindingValid(session.duel.core,plan.targetBinding))return stale('A instância destruída mudou de zona/epoch.');
  const target=findPhysicalCard(session.duel,decision.targetUid);
  if(!target||target.binding.zone==='monsters'||findMonster(session.duel,decision.targetUid))return stale('O alvo não permanece na zona vinculada.');
  if(!isEffectMonster(session.lookup(target.card.id)))return stale('O alvo deixou de corresponder a um Effect Monster.');
  if(!fieldHasAttribute(session.duel,session.lookup,'EARTH'))return stale('Não existe mais monstro EARTH face-up no campo.');
  assertSameInventory(session.inventory,session.duel);
  return {status:'ready',negateEffects:true,eventId,sourceUid:decision.sourceUid,targetUid:decision.targetUid,
   targetCardId:target.card.id,targetZone:target.binding.zone,
   reason:'A fonte, o alvo e a condição EARTH continuam válidos; o host deve aplicar a negação ao efeito do alvo.'};
 }
 return {createSession,evaluateAtk,recordElementDragonAttack,revalidateElementDragonAttack,
  recordElementSaurusNegation,revalidateElementSaurusNegation};
}
