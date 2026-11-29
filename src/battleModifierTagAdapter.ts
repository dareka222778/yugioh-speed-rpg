import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,publicTagDuel,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const HUNTER_WITH_7_WEAPONS_ID='01525329';
export const HUNTER_WITH_7_WEAPONS_KONAMI_CID=5324;
export const AMAZONESS_SWORDS_WOMAN_ID='94004268';
export const AMAZONESS_SWORDS_WOMAN_KONAMI_CID=5284;
export const ROCKET_WARRIOR_ID='30860696';
export const ROCKET_WARRIOR_KONAMI_CID=5067;

export type BattleModifierTeam=0|1;
export type BattleModifierEffect='hunter-seven-weapons'|'amazoness-swords-woman'|'rocket-warrior';
export type MonsterRace=
 |'Spellcaster'|'Dragon'|'Zombie'|'Warrior'|'Beast-Warrior'|'Beast'|'Winged Beast'
 |'Fiend'|'Fairy'|'Insect'|'Dinosaur'|'Reptile'|'Fish'|'Sea Serpent'|'Aqua'
 |'Pyro'|'Thunder'|'Rock'|'Plant'|'Machine'|'Divine-Beast';
export type BattleModifierDefinition=Readonly<{
 id:string;name:string;kind:'monster';effect:BattleModifierEffect
}>;
export type BattleModifierLookup=(physicalCardId:string)=>BattleModifierDefinition|undefined;
export type BattleModifierNegationCheck=(duel:DuelState,uid:string)=>boolean;
type CardInfo={race?:string;fusion?:unknown;kind?:string};
type LocatedMonster={team:BattleModifierTeam;monster:Monster};
type EventReceipt={fingerprint:string};
type BattleResult={status:string;replayed:boolean};

const races=new Set<string>([
 'Spellcaster','Dragon','Zombie','Warrior','Beast-Warrior','Beast','Winged Beast',
 'Fiend','Fairy','Insect','Dinosaur','Reptile','Fish','Sea Serpent','Aqua',
 'Pyro','Thunder','Rock','Plant','Machine','Divine-Beast'
]);
const definitions:Readonly<Record<string,BattleModifierDefinition>>={
 [HUNTER_WITH_7_WEAPONS_ID]:{id:HUNTER_WITH_7_WEAPONS_ID,name:'The Hunter with 7 Weapons',kind:'monster',effect:'hunter-seven-weapons'},
 [AMAZONESS_SWORDS_WOMAN_ID]:{id:AMAZONESS_SWORDS_WOMAN_ID,name:'Amazoness Swords Woman',kind:'monster',effect:'amazoness-swords-woman'},
 [ROCKET_WARRIOR_ID]:{id:ROCKET_WARRIOR_ID,name:'Rocket Warrior',kind:'monster',effect:'rocket-warrior'}
};

export type HunterDeclaration=Readonly<{
 sourceUid:string;sourceBinding:TargetBinding;declaredRace:MonsterRace;turn:number;sequence:number
}>;
export type HunterDeclarationEvent=Readonly<{
 eventId:string;sequence:number;turn:number;summonType:'normal'|'special'|'flip';
 sourceUid:string;sourceBinding:TargetBinding;declaredRace:MonsterRace
}>;
export type HunterDeclarationResult=Readonly<{
 eventId:string;sourceUid:string;status:'declared'|'duplicate'|'not-normal-summon'|'stale-source'|'source-not-face-up'|'wrong-source'|'not-summoned-this-turn'|'effect-negated';
 declaredRace?:MonsterRace;replayed:boolean
}>;
export type HunterBattleEvent=Readonly<{
 eventId:string;sequence:number;turn:number;phase:'damage-calculation';
 sourceUid:string;sourceBinding:TargetBinding;targetUid:string;targetBinding:TargetBinding
}>;
export type HunterBattleResult=Readonly<{
 eventId:string;sourceUid:string;targetUid:string;
 status:'applied'|'no-declaration'|'stale-source'|'stale-target'|'source-not-face-up'|'target-face-down'|'wrong-source'|'effect-negated'|'no-match'|'wrong-phase';
 atkBonus:number;replayed:boolean
}>;
export type RocketProtectionEvent=Readonly<{
 sourceUid:string;sourceBinding:TargetBinding;battleCardUids:readonly string[];
 damageToTeam:BattleModifierTeam;damage:number
}>;
export type RocketProtectionResult=Readonly<{
 sourceUid:string;controllerTeam?:BattleModifierTeam;
 status:'protected'|'inactive'|'not-involved'|'stale-source'|'source-not-face-up'|'wrong-source'|'effect-negated';
 cannotBeDestroyedByBattle:boolean;damageBefore:number;damageAfter:number;damagePrevented:number
}>;
export type RocketAfterDamageEvent=Readonly<{
 eventId:string;sequence:number;turn:number;phase:'after-damage-calculation';
 sourceUid:string;sourceBinding:TargetBinding;attackerUid:string;
 targetUid:string;targetBinding:TargetBinding
}>;
export type RocketAfterDamageResult=Readonly<{
 eventId:string;sourceUid:string;targetUid:string;
 status:'resolved'|'not-attacking'|'stale-source'|'stale-target'|'source-not-face-up'|'target-face-down'|'wrong-source'|'effect-negated';
 targetAtkDelta:number;expiresTurn?:number;replayed:boolean
}>;
export type BattleCardBinding=Readonly<{uid:string;binding:TargetBinding}>;
export type AmazonessBattleDamageEvent=Readonly<{
 eventId:string;sequence:number;turn:number;phase:'battle-damage';
 battleCards:readonly BattleCardBinding[];damageToTeam:BattleModifierTeam;damage:number
}>;
export type AmazonessBattleDamageResult=Readonly<{
 eventId:string;status:'redirected'|'not-involved'|'no-damage'|'stale-source'|'source-not-face-up'|'effect-negated'|'wrong-source';
 sourceUid?:string;fromTeam?:BattleModifierTeam;toTeam?:BattleModifierTeam;
 amount:number;replayed:boolean
}>;

export type BattleModifierSession={
 duel:TagDuel;lookup:BattleModifierLookup;isNegated:BattleModifierNegationCheck;
 lastSequence:number;declarations:Record<string,HunterDeclaration>;
 events:Record<string,EventReceipt>;receipts:Record<string,BattleResult>
};

export function defaultBattleModifierLookup(id:string):BattleModifierDefinition|undefined{return definitions[id];}
export function createBattleModifierSession(
 duel:TagDuel,
 lookup:BattleModifierLookup=defaultBattleModifierLookup,
 isNegated:BattleModifierNegationCheck=monsterEffectsNegated
):BattleModifierSession{
 const session:BattleModifierSession={
  duel,lookup,isNegated,lastSequence:0,
  declarations:Object.create(null),events:Object.create(null),receipts:Object.create(null)
 };
 assertSession(session);
 return session;
}

function assertId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function hash(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function isRecord(value:unknown):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value);
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A família battle-modifier exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.extraDeckMax!==5||rules.monsterZones!==3||rules.spellTrapZones!==3||
  rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico divergente: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))
  for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const match=/^m([0-3]):/.exec(ref.uid);
  if(!match)throw new Error('UID físico 2v2 inválido.');
  const seat=Number(match[1]);
  if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde à equipe proprietária.');
  const info=getDuelCard(ref.id) as CardInfo|undefined;
  if(!info)throw new Error('Carta física fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>5)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone remains independent; this adapter never changes hands or checks six cards before End Phase.
}
function inventorySnapshot(duel:TagDuel):string[]{
 return tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function assertInventoryUnchanged(before:readonly string[],duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.length!==before.length||after.some((entry,index)=>entry!==before[index]))
  throw new Error('A adaptação alterou ou concedeu inventário.');
}
function publicSnapshot(duel:TagDuel):string{return JSON.stringify(publicTagDuel(duel));}
function assertPublicUnchanged(before:string,duel:TagDuel):void{
 if(publicSnapshot(duel)!==before)throw new Error('A adaptação alterou o estado público do duelo.');
}
function assertSession(session:BattleModifierSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !isRecord(session.declarations)||!isRecord(session.events)||!isRecord(session.receipts)||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||session.lastSequence>1_000_000||
  Object.keys(session.declarations).length>4096||Object.keys(session.events).length>4096||
  Object.keys(session.receipts).length>4096){
  throw new Error('Sessão battle-modifier inválida.');
 }
 assertRules(session.duel);
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(let team=0;team<2;team++){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster)return {team:team as BattleModifierTeam,monster};
 }
 return undefined;
}
function bindingMatches(duel:TagDuel,binding:TargetBinding):boolean{
 const current=bindTarget(duel.core,binding.uid);
 return !!current&&current.zone===binding.zone&&current.epoch===binding.epoch;
}
function assertBinding(binding:TargetBinding,uid:string,label:string):void{
 if(!binding||binding.uid!==uid||binding.zone!=='monsters'||
  !Number.isSafeInteger(binding.epoch)||binding.epoch<0)throw new Error(label+' inválido.');
}
function assertEventEnvelope(session:BattleModifierSession,event:{eventId:string;sequence:number;turn:number}):void{
 assertId(event.eventId,'Evento battle-modifier');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn){
  throw new Error('Sequência ou turno battle-modifier inválido.');
 }
}
function replay<T extends BattleResult>(session:BattleModifierSession,eventId:string,fingerprint:string):T|undefined{
 const previous=session.events[eventId];
 if(!previous)return undefined;
 if(previous.fingerprint!==fingerprint)throw new Error('ID de evento reutilizado com outro conteúdo.');
 return {...session.receipts[eventId] as T,replayed:true};
}
function record<T extends BattleResult>(
 session:BattleModifierSession,eventId:string,sequence:number,fingerprint:string,result:T
):T{
 session.events[eventId]={fingerprint};
 session.receipts[eventId]=result;
 session.lastSequence=sequence;
 return result;
}
function definitionIs(
 session:BattleModifierSession,monster:Monster,id:string,effect:BattleModifierEffect
):boolean{
 const definition=session.lookup(monster.id);
 return !!definition&&definition.id===id&&definition.kind==='monster'&&definition.effect===effect;
}
function assertStable(beforeInventory:readonly string[],beforePublic:string,duel:TagDuel):void{
 assertInventoryUnchanged(beforeInventory,duel);
 assertPublicUnchanged(beforePublic,duel);
}

export function prepareHunterDeclaration(
 session:BattleModifierSession,event:HunterDeclarationEvent
):HunterDeclarationResult{
 assertSession(session);
 assertId(event.sourceUid,'UID Hunter');
 assertBinding(event.sourceBinding,event.sourceUid,'Binding Hunter');
 if(!races.has(event.declaredRace))throw new Error('Raça declarada pelo Hunter inválida.');
 const beforeInventory=inventorySnapshot(session.duel),beforePublic=publicSnapshot(session.duel);
 const fingerprint=hash([event.eventId,event.sequence,event.turn,event.summonType,event.sourceUid,
  event.sourceBinding.zone,event.sourceBinding.epoch,event.declaredRace]);
 const prior=replay<HunterDeclarationResult>(session,event.eventId,fingerprint);
 if(prior){assertStable(beforeInventory,beforePublic,session.duel);return prior;}
 assertEventEnvelope(session,event);
 let result:HunterDeclarationResult={
  eventId:event.eventId,sourceUid:event.sourceUid,status:'stale-source',replayed:false
 };
 if(event.summonType!=='normal'){
  result={...result,status:'not-normal-summon'};
 }else{
  const located=findMonster(session.duel,event.sourceUid);
  if(!located||!bindingMatches(session.duel,event.sourceBinding)){
   result={...result,status:'stale-source'};
  }else if(!located.monster.faceUp){
   result={...result,status:'source-not-face-up'};
  }else if(!definitionIs(session,located.monster,HUNTER_WITH_7_WEAPONS_ID,'hunter-seven-weapons')){
   result={...result,status:'wrong-source'};
  }else if((located.monster.lastSummonedTurn??located.monster.entered)!==event.turn){
   result={...result,status:'not-summoned-this-turn'};
  }else if(session.isNegated(session.duel.core,event.sourceUid)){
   result={...result,status:'effect-negated'};
  }else{
   const old=session.declarations[event.sourceUid];
   if(old&&old.sourceBinding.epoch===event.sourceBinding.epoch){
    result={...result,status:'duplicate',declaredRace:old.declaredRace};
   }else{
    session.declarations[event.sourceUid]={
     sourceUid:event.sourceUid,sourceBinding:event.sourceBinding,declaredRace:event.declaredRace,
     turn:event.turn,sequence:event.sequence
    };
    result={...result,status:'declared',declaredRace:event.declaredRace};
   }
  }
 }
 const saved=record(session,event.eventId,event.sequence,fingerprint,result);
 assertStable(beforeInventory,beforePublic,session.duel);
 return saved;
}

export function calculateHunterAtkBonus(
 session:BattleModifierSession,event:HunterBattleEvent
):HunterBattleResult{
 assertSession(session);
 assertId(event.sourceUid,'UID Hunter');assertId(event.targetUid,'UID alvo Hunter');
 assertBinding(event.sourceBinding,event.sourceUid,'Binding Hunter');
 assertBinding(event.targetBinding,event.targetUid,'Binding alvo Hunter');
 const beforeInventory=inventorySnapshot(session.duel),beforePublic=publicSnapshot(session.duel);
 const fingerprint=hash([event.eventId,event.sequence,event.turn,event.phase,event.sourceUid,
  event.sourceBinding.epoch,event.targetUid,event.targetBinding.epoch]);
 const prior=replay<HunterBattleResult>(session,event.eventId,fingerprint);
 if(prior){assertStable(beforeInventory,beforePublic,session.duel);return prior;}
 assertEventEnvelope(session,event);
 const base:HunterBattleResult={
  eventId:event.eventId,sourceUid:event.sourceUid,targetUid:event.targetUid,
  status:'no-declaration',atkBonus:0,replayed:false
 };
 let result=base;
 if(event.phase!=='damage-calculation'){
  result={...base,status:'wrong-phase'};
 }else{
  const declaration=session.declarations[event.sourceUid];
  const located=findMonster(session.duel,event.sourceUid);
  const target=findMonster(session.duel,event.targetUid);
  if(!declaration||declaration.sourceBinding.epoch!==event.sourceBinding.epoch){
   result={...base,status:'no-declaration'};
  }else if(!located||!bindingMatches(session.duel,event.sourceBinding)||
   declaration.sourceBinding.zone!==event.sourceBinding.zone){
   result={...base,status:'stale-source'};
  }else if(!located.monster.faceUp){
   result={...base,status:'source-not-face-up'};
  }else if(!definitionIs(session,located.monster,HUNTER_WITH_7_WEAPONS_ID,'hunter-seven-weapons')){
   result={...base,status:'wrong-source'};
  }else if(session.isNegated(session.duel.core,event.sourceUid)){
   result={...base,status:'effect-negated'};
  }else if(!target||!bindingMatches(session.duel,event.targetBinding)){
   result={...base,status:'stale-target'};
  }else if(!target.monster.faceUp){
   result={...base,status:'target-face-down'};
  }else{
   const info=getDuelCard(target.monster.id) as CardInfo|undefined;
   if(info?.race===declaration.declaredRace)result={...base,status:'applied',atkBonus:1000};
   else result={...base,status:'no-match'};
  }
 }
 const saved=record(session,event.eventId,event.sequence,fingerprint,result);
 assertStable(beforeInventory,beforePublic,session.duel);
 return saved;
}

export function resolveRocketWarriorBattleProtection(
 session:BattleModifierSession,event:RocketProtectionEvent
):RocketProtectionResult{
 assertSession(session);
 assertId(event.sourceUid,'UID Rocket Warrior');
 assertBinding(event.sourceBinding,event.sourceUid,'Binding Rocket Warrior');
 if(!Array.isArray(event.battleCardUids)||event.battleCardUids.length<2||
  new Set(event.battleCardUids).size!==event.battleCardUids.length||
  !event.battleCardUids.every(uid=>typeof uid==='string'&&uid.length>0)||
  (event.damageToTeam!==0&&event.damageToTeam!==1)||
  !Number.isSafeInteger(event.damage)||event.damage<0){
  throw new Error('Evento de proteção Rocket Warrior inválido.');
 }
 const beforeInventory=inventorySnapshot(session.duel),beforePublic=publicSnapshot(session.duel);
 const base:RocketProtectionResult={
  sourceUid:event.sourceUid,status:'not-involved',cannotBeDestroyedByBattle:false,
  damageBefore:event.damage,damageAfter:event.damage,damagePrevented:0
 };
 if(!event.battleCardUids.includes(event.sourceUid)){
  assertStable(beforeInventory,beforePublic,session.duel);return base;
 }
 const located=findMonster(session.duel,event.sourceUid);
 if(!located||!bindingMatches(session.duel,event.sourceBinding)){
  const result={...base,status:'stale-source' as const};
  assertStable(beforeInventory,beforePublic,session.duel);return result;
 }
 if(!located.monster.faceUp){
  const result={...base,status:'source-not-face-up' as const,controllerTeam:located.team};
  assertStable(beforeInventory,beforePublic,session.duel);return result;
 }
 if(!definitionIs(session,located.monster,ROCKET_WARRIOR_ID,'rocket-warrior')){
  const result={...base,status:'wrong-source' as const,controllerTeam:located.team};
  assertStable(beforeInventory,beforePublic,session.duel);return result;
 }
 if(session.isNegated(session.duel.core,event.sourceUid)){
  const result={...base,status:'effect-negated' as const,controllerTeam:located.team};
  assertStable(beforeInventory,beforePublic,session.duel);return result;
 }
 const core=session.duel.core;
 const inBattle=core.phase==='battle'||((core.phase==='response'||core.phase==='choice')&&core.resume==='battle');
 if(!inBattle||core.current!==located.team){
  const result={...base,status:'inactive' as const,controllerTeam:located.team};
  assertStable(beforeInventory,beforePublic,session.duel);return result;
 }
 const damageAfter=event.damageToTeam===located.team?0:event.damage;
 const result:RocketProtectionResult={
  sourceUid:event.sourceUid,controllerTeam:located.team,status:'protected',
  cannotBeDestroyedByBattle:true,damageBefore:event.damage,damageAfter,
  damagePrevented:event.damage-damageAfter
 };
 assertStable(beforeInventory,beforePublic,session.duel);
 return result;
}

export function resolveRocketWarriorAfterDamage(
 session:BattleModifierSession,event:RocketAfterDamageEvent
):RocketAfterDamageResult{
 assertSession(session);
 assertId(event.sourceUid,'UID Rocket Warrior');assertId(event.attackerUid,'UID atacante');
 assertId(event.targetUid,'UID alvo Rocket Warrior');
 assertBinding(event.sourceBinding,event.sourceUid,'Binding Rocket Warrior');
 assertBinding(event.targetBinding,event.targetUid,'Binding alvo Rocket Warrior');
 const beforeInventory=inventorySnapshot(session.duel),beforePublic=publicSnapshot(session.duel);
 const fingerprint=hash([event.eventId,event.sequence,event.turn,event.phase,event.sourceUid,
  event.sourceBinding.epoch,event.attackerUid,event.targetUid,event.targetBinding.epoch]);
 const prior=replay<RocketAfterDamageResult>(session,event.eventId,fingerprint);
 if(prior){assertStable(beforeInventory,beforePublic,session.duel);return prior;}
 assertEventEnvelope(session,event);
 const base:RocketAfterDamageResult={
  eventId:event.eventId,sourceUid:event.sourceUid,targetUid:event.targetUid,
  status:'not-attacking',targetAtkDelta:0,replayed:false
 };
 let result=base;
 if(event.phase!=='after-damage-calculation'){
  result={...base,status:'not-attacking'};
 }else if(event.attackerUid!==event.sourceUid){
  result={...base,status:'not-attacking'};
 }else{
  const source=findMonster(session.duel,event.sourceUid);
  if(!source||!bindingMatches(session.duel,event.sourceBinding)){
   result={...base,status:'stale-source'};
  }else if(!source.monster.faceUp){
   result={...base,status:'source-not-face-up'};
  }else if(!definitionIs(session,source.monster,ROCKET_WARRIOR_ID,'rocket-warrior')){
   result={...base,status:'wrong-source'};
  }else if(session.isNegated(session.duel.core,event.sourceUid)){
   result={...base,status:'effect-negated'};
  }else{
   const target=findMonster(session.duel,event.targetUid);
   if(!target||!bindingMatches(session.duel,event.targetBinding)){
    result={...base,status:'stale-target'};
   }else if(!target.monster.faceUp){
    result={...base,status:'target-face-down'};
   }else{
    result={...base,status:'resolved',targetAtkDelta:-500,expiresTurn:event.turn};
   }
  }
 }
 const saved=record(session,event.eventId,event.sequence,fingerprint,result);
 assertStable(beforeInventory,beforePublic,session.duel);
 return saved;
}

export function redirectAmazonessBattleDamage(
 session:BattleModifierSession,event:AmazonessBattleDamageEvent
):AmazonessBattleDamageResult{
 assertSession(session);
 if(!event||!Array.isArray(event.battleCards)||event.battleCards.length!==2||
  new Set(event.battleCards.map(card=>card.uid)).size!==2||
  (event.damageToTeam!==0&&event.damageToTeam!==1)||
  !Number.isSafeInteger(event.damage)||event.damage<0){
  throw new Error('Evento de dano de batalha Amazoness inválido.');
 }
 for(const card of event.battleCards){
  assertId(card.uid,'UID de batalha');assertBinding(card.binding,card.uid,'Binding de batalha');
 }
 const beforeInventory=inventorySnapshot(session.duel),beforePublic=publicSnapshot(session.duel);
 const fingerprint=hash([event.eventId,event.sequence,event.turn,event.phase,event.damageToTeam,event.damage,
  event.battleCards.map(card=>[card.uid,card.binding.zone,card.binding.epoch])]);
 const prior=replay<AmazonessBattleDamageResult>(session,event.eventId,fingerprint);
 if(prior){assertStable(beforeInventory,beforePublic,session.duel);return prior;}
 assertEventEnvelope(session,event);
 const base:AmazonessBattleDamageResult={
  eventId:event.eventId,status:'not-involved',amount:event.damage,replayed:false
 };
 let result=base;
 if(event.phase!=='battle-damage'){
  result={...base,status:'not-involved'};
 }else if(event.damage===0){
  result={...base,status:'no-damage'};
 }else{
  const sources=event.battleCards.map(card=>{
   const located=findMonster(session.duel,card.uid);
   return {card,located};
  }).filter(entry=>entry.located&&entry.located.team===event.damageToTeam);
  let candidate=false,negated=false,stale=false,hidden=false;
  for(const entry of sources){
   const located=entry.located!;
   if(!bindingMatches(session.duel,entry.card.binding)){stale=true;continue;}
   const definition=session.lookup(located.monster.id);
   if(!definition||definition.id!==AMAZONESS_SWORDS_WOMAN_ID||
    definition.kind!=='monster'||definition.effect!=='amazoness-swords-woman')continue;
   candidate=true;
   if(!located.monster.faceUp){hidden=true;continue;}
   if(session.isNegated(session.duel.core,located.monster.uid)){negated=true;continue;}
   result={
    eventId:event.eventId,status:'redirected',sourceUid:located.monster.uid,
    fromTeam:located.team,toTeam:(1-located.team) as BattleModifierTeam,
    amount:event.damage,replayed:false
   };
   break;
  }
  if(result.status!=='redirected'){
   if(candidate&&negated)result={...base,status:'effect-negated'};
   else if(candidate&&hidden)result={...base,status:'source-not-face-up'};
   else if(stale)result={...base,status:'stale-source'};
   else result={...base,status:'not-involved'};
  }
 }
 const saved=record(session,event.eventId,event.sequence,fingerprint,result);
 assertStable(beforeInventory,beforePublic,session.duel);
 return saved;
}
