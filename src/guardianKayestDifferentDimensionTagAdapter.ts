import type {CardRef,Monster} from './duelEngine';
import type {TargetBinding} from './cardLifetime';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid} from './cardLifetime';
import {continuousModifier} from './continuousEffects';
import {rulesFor} from './rulesProfile';
import {engineCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const GUARDIAN_KAYEST_ID='09633505';
export const GUARDIAN_KAYEST_KONAMI_CID=5710;
export const DIFFERENT_DIMENSION_DRAGON_ID='50939127';
export const DIFFERENT_DIMENSION_DRAGON_KONAMI_CID=5696;
export const ROD_OF_SILENCE_KAYEST_ID='95515060';
export const ROD_OF_SILENCE_KAYEST_KONAMI_CID=5728;

export type DefensiveEffect='guardianKayest'|'differentDimensionDragon'|'rodOfSilence';
export type DefensiveCardInfo={
 kind:'monster'|'spell'|'trap';
 realCardId:string;
 effect?:DefensiveEffect;
 atk?:number;
 def?:number;
 monsterType?:string;
};
export type DefensiveImmunityLookup=(id:string)=>DefensiveCardInfo|undefined;
export type DefensiveTeam=0|1;
export type DefensiveSeat=0|1|2|3;
export type EffectSourceKind='spell'|'trap'|'monster';
export type EffectOperation='destroy'|'banish'|'return'|'changeControl'|'negate'|'other';
type BackrowRef=CardRef&{faceUp:boolean;resolved?:boolean;equippedTo?:string};
type LocatedMonster={team:DefensiveTeam;monster:Monster};
type LocatedBackrow={team:DefensiveTeam;card:BackrowRef};
type DecisionKind='summon'|'attackTarget'|'effect'|'battle';
type DecisionRecord={
 kind:DecisionKind;fingerprint:string;turn:number;sourceUid:string;targetUid?:string;
 sourceBinding:TargetBinding;targetBinding?:TargetBinding;team?:DefensiveTeam;
 payload:Record<string,unknown>;result:DefensivePolicyDecision
};
export type DefensivePolicyDecision={
 status:'allowed'|'blocked'|'not-applicable';allowed:boolean;protected:boolean;reason:string;
 decisionId?:string;effect?:DefensiveEffect;sourceUid?:string;targetUid?:string;
 team?:DefensiveTeam;currentAtk?:number;threshold?:number;directAttackUnaffected?:boolean;
 replayed:boolean
};
export type DefensivePolicyRevalidation={
 status:'ready'|'stale';allowed:boolean;protected:boolean;reason:string;decisionId:string;
 effect?:DefensiveEffect;sourceUid:string;targetUid?:string;team?:DefensiveTeam;
 currentAtk?:number;threshold?:number;replayed:false
};
export type DefensiveImmunitySession={
 duel:TagDuel;lookup:DefensiveImmunityLookup;decisions:Record<string,DecisionRecord>
};

const builtins:Record<string,DefensiveCardInfo>={
 [GUARDIAN_KAYEST_ID]:{kind:'monster',realCardId:GUARDIAN_KAYEST_ID,effect:'guardianKayest',atk:1000,def:1800,monsterType:'effect'},
 [DIFFERENT_DIMENSION_DRAGON_ID]:{kind:'monster',realCardId:DIFFERENT_DIMENSION_DRAGON_ID,effect:'differentDimensionDragon',atk:1200,def:1500,monsterType:'effect'},
 [ROD_OF_SILENCE_KAYEST_ID]:{kind:'spell',realCardId:ROD_OF_SILENCE_KAYEST_ID,effect:'rodOfSilence'}
};
const isTeam=(value:unknown):value is DefensiveTeam=>value===0||value===1;
function assertId(value:unknown,label:string,max=128):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>max||!/^[a-zA-Z0-9:_-]+$/.test(value))throw new Error(label+' inválido.');
}
function clone<T>(value:T):T{return structuredClone(value);}
function physicalSeat(uid:string):DefensiveSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido: '+uid);
 return Number(match[1]) as DefensiveSeat;
}
function teamForSeat(seat:DefensiveSeat):DefensiveTeam{return (seat%2) as DefensiveTeam;}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||duel.core.players.length!==2||
  duel.members.length!==4||duel.active.length!==2||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain)||!duel.reserves)throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
}
function isExtraCard(id:string):boolean{
 const card=engineCard(id) as unknown as {kind?:string;monsterType?:string;fusion?:unknown[]}|undefined;
 return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function inventorySnapshot(duel:TagDuel):string{
 return JSON.stringify(tagInventory(duel).map(card=>[card.uid,card.id,card.entityKind??'']).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
}
function assertSameInventory(before:string,duel:TagDuel):void{
 if(before!==inventorySnapshot(duel))throw new Error('O adapter alterou a quantidade ou identidade física das cartas.');
}
export function assertDefensiveImmunityRules(duel:TagDuel):void{
 assertClassicShape(duel);
 const profile=rulesFor(duel.core);
 const inventory=tagInventory(duel).filter(card=>card.entityKind!=='token');
 for(let seat=0;seat<4;seat++){
  const owned=inventory.filter(card=>physicalSeat(card.uid)===seat);
  const extra=owned.filter(card=>isExtraCard(card.id)).length;
  const main=owned.length-extra;
  if(main<profile.mainDeckMin||main>profile.mainDeckMax)throw new Error('Deck Principal físico deve conter de 20 a 30 cartas.');
  if(extra>profile.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>profile.monsterZones)throw new Error('Equipe excedeu três Zonas de Monstro.');
  if(player.backrow.length>profile.spellTrapZones)throw new Error('Equipe excedeu três Zonas de Magia/Armadilha.');
  // A Field Zone is independent and is intentionally not counted above.
  if(player.field&&player.field.faceUp===undefined)throw new Error('Estado da Field Zone inválido.');
 }
}
function infoFor(session:DefensiveImmunitySession,id:string):DefensiveCardInfo|undefined{
 const custom=session.lookup(id);
 if(custom)return custom;
 const known=builtins[id];
 if(known)return known;
 const raw=engineCard(id) as unknown as {kind?:string;atk?:number;defense?:number;def?:number;monsterType?:string}|undefined;
 if(!raw||!['monster','spell','trap'].includes(raw.kind??''))return undefined;
 return {kind:raw.kind as DefensiveCardInfo['kind'],realCardId:id,
  atk:raw.atk,def:raw.defense??raw.def,monsterType:raw.monsterType};
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {team,monster};
 }
}
function findFaceUpRod(session:DefensiveImmunitySession,team:DefensiveTeam):LocatedBackrow|undefined{
 const player=session.duel.core.players[team];
 for(const card of player.backrow as BackrowRef[]){
  const info=infoFor(session,card.id);
  if(info?.effect==='rodOfSilence'&&card.faceUp&&card.resolved!==false)return {team,card};
 }
 return;
}
function currentAtk(session:DefensiveImmunitySession,monster:Monster):number{
 const info=infoFor(session,monster.id);
 if(info?.kind!=='monster')return 0;
 const base=monster.swappedUntil===session.duel.core.turn?info.def:info.atk;
 const value=(typeof base==='number'&&Number.isFinite(base)?base:0)+(monster.atkBoost??0)+continuousModifier(session.duel.core,monster,'atk');
 return Math.max(0,Math.trunc(value));
}
function blocked(reason:string,decisionId?:string,effect?:DefensiveEffect,sourceUid?:string,targetUid?:string,team?:DefensiveTeam):DefensivePolicyDecision{
 return {status:'blocked',allowed:false,protected:false,reason,...decisionId?{decisionId}:{},...effect?{effect}:{},
  ...sourceUid?{sourceUid}:{},...targetUid?{targetUid}:{},...team!==undefined?{team}:{},replayed:false};
}
function notApplicable(reason:string,decisionId?:string):DefensivePolicyDecision{
 return {status:'not-applicable',allowed:true,protected:false,reason,...decisionId?{decisionId}:{},replayed:false};
}
function remember(session:DefensiveImmunitySession,decisionId:string,record:DecisionRecord):DefensivePolicyDecision{
 const existing=session.decisions[decisionId];
 if(existing){
  if(existing.fingerprint!==record.fingerprint)throw new Error('ID de decisão reutilizado com fatos diferentes.');
  return {...existing.result,replayed:true};
 }
 session.decisions[decisionId]=record;
 return {...record.result,replayed:false};
}
function ready(plan:DecisionRecord,reason:string,allowed:boolean,protectedValue:boolean,currentAtkValue?:number):DefensivePolicyRevalidation{
 return {status:'ready',allowed,protected:protectedValue,reason,decisionId:plan.result.decisionId!,
  effect:plan.result.effect,sourceUid:plan.sourceUid,...plan.targetUid?{targetUid:plan.targetUid}:{},
  ...plan.team!==undefined?{team:plan.team}:{},...currentAtkValue!==undefined?{currentAtk:currentAtkValue}:{},
  ...plan.result.threshold!==undefined?{threshold:plan.result.threshold}:{},replayed:false};
}
function stale(plan:DecisionRecord,reason:string):DefensivePolicyRevalidation{
 return {status:'stale',allowed:false,protected:false,reason,decisionId:plan.result.decisionId!,
  effect:plan.result.effect,sourceUid:plan.sourceUid,...plan.targetUid?{targetUid:plan.targetUid}:{},
  ...plan.team!==undefined?{team:plan.team}:{},...plan.result.threshold!==undefined?{threshold:plan.result.threshold}:{},replayed:false};
}
function faceUpMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 const found=findMonster(duel,uid);
 return found?.monster.faceUp?found:undefined;
}
function sourceZoneCanSummon(binding:TargetBinding):boolean{
 return binding.zone==='hand'||binding.zone==='deck'||binding.zone==='grave'||binding.zone==='banished';
}

export function defaultDefensiveImmunityLookup(id:string):DefensiveCardInfo|undefined{
 const known=builtins[id];
 if(known)return {...known};
 const raw=engineCard(id) as unknown as {kind?:string;atk?:number;defense?:number;def?:number;monsterType?:string}|undefined;
 if(!raw||!['monster','spell','trap'].includes(raw.kind??''))return undefined;
 return {kind:raw.kind as DefensiveCardInfo['kind'],realCardId:id,atk:raw.atk,def:raw.defense??raw.def,monsterType:raw.monsterType};
}

export function createDefensiveImmunityTagAdapter(lookup:DefensiveImmunityLookup=defaultDefensiveImmunityLookup){
 if(typeof lookup!=='function')throw new Error('É necessário informar o lookup das identidades defensivas.');
 return {
  createSession(input:TagDuel):DefensiveImmunitySession{
   assertClassicShape(input);
   const duel=clone(input);
   synchronizeCardLifetimes(duel.core);
   assertDefensiveImmunityRules(duel);
   return {duel,lookup,decisions:{}};
  },
  evaluateGuardianKayestSummon(session:DefensiveImmunitySession,decisionId:string,uid:string,team:DefensiveTeam):DefensivePolicyDecision{
   assertId(decisionId,'ID de decisão');assertId(uid,'UID da carta');
   if(!isTeam(team))return blocked('Equipe controladora inválida.',decisionId);
   assertDefensiveImmunityRules(session.duel);
   const before=inventorySnapshot(session.duel),binding=bindTarget(session.duel.core,uid);
   const card=tagInventory(session.duel).find(item=>item.uid===uid);
   if(!binding||!card)return blocked('Instância física ausente do duelo.',decisionId);
   const info=infoFor(session,card.id);
   if(info?.effect!=='guardianKayest')return blocked('A instância não corresponde a Guardian Kay’est.',decisionId,'guardianKayest',uid,uid,team);
   if(!sourceZoneCanSummon(binding))return blocked('A carta já está em uma zona de campo ou não pode ser Invocada desta zona.',decisionId,'guardianKayest',uid,uid,team);
   if(binding.zone==='hand'){const seat=physicalSeat(uid);if(teamForSeat(seat)!==team||session.duel.cursor!==seat)return blocked('A mão é privada do assento físico ativo da equipe.',decisionId,'guardianKayest',uid,uid,team);}
   const rod=findFaceUpRod(session,team);
   if(!rod)return blocked('A equipe não controla Rod of Silence - Kay’est face-up.',decisionId,'guardianKayest',uid,uid,team);
   if(session.duel.core.players[team].monsters.length>=3)return blocked('A equipe não possui Zona de Monstro livre.',decisionId,'guardianKayest',uid,uid,team);
   const fingerprint=JSON.stringify(['summon',uid,team,session.duel.core.turn]);
   const result:DefensivePolicyDecision={status:'allowed',allowed:true,protected:false,reason:'Rod of Silence - Kay’est face-up satisfaz a condição de Invocação.',decisionId,effect:'guardianKayest',sourceUid:uid,targetUid:uid,team,replayed:false};
   const record:DecisionRecord={kind:'summon',fingerprint,turn:session.duel.core.turn,sourceUid:uid,targetUid:uid,sourceBinding:binding,team,
    payload:{sourceZone:binding.zone,rodUid:rod.card.uid,...binding.zone==='hand'?{handSeat:physicalSeat(uid)}:{}},result};
   const output=remember(session,decisionId,record);assertSameInventory(before,session.duel);return output;
  },
  evaluateGuardianAttackTarget(session:DefensiveImmunitySession,decisionId:string,attackerUid:string,targetUid:string,targetEffectNegated=false):DefensivePolicyDecision{
   assertId(decisionId,'ID de decisão');assertId(attackerUid,'UID do atacante');assertId(targetUid,'UID do alvo');
   assertDefensiveImmunityRules(session.duel);
   const before=inventorySnapshot(session.duel),attacker=faceUpMonster(session.duel,attackerUid),target=findMonster(session.duel,targetUid);
   if(!attacker||!target)return blocked('Atacante ou alvo não está na Zona de Monstro face-up.',decisionId);
   if(attacker.team===target.team||session.duel.core.current!==attacker.team||session.duel.core.phase!=='battle')return blocked('O ataque não pertence à equipe ativa na Battle Phase.',decisionId);
   const targetInfo=infoFor(session,target.monster.id);
   if(targetInfo?.effect!=='guardianKayest')return notApplicable('O alvo não é Guardian Kay’est.',decisionId);
   const protectedValue=target.monster.faceUp&&!targetEffectNegated;
   const fingerprint=JSON.stringify(['attackTarget',attackerUid,targetUid,targetEffectNegated,session.duel.core.turn]);
   const result:DefensivePolicyDecision={
    status:protectedValue?'blocked':'allowed',allowed:!protectedValue,protected:protectedValue,
    reason:protectedValue?'Guardian Kay’est não pode ser escolhido como alvo de ataque.':'A proteção de ataque não está ativa.',
    decisionId,effect:'guardianKayest',sourceUid:attackerUid,targetUid,team:target.team,directAttackUnaffected:true,replayed:false
   };
   const record:DecisionRecord={kind:'attackTarget',fingerprint,turn:session.duel.core.turn,sourceUid:attackerUid,targetUid,
    sourceBinding:bindTarget(session.duel.core,attackerUid)!,targetBinding:bindTarget(session.duel.core,targetUid)!,team:target.team,
    payload:{targetEffectNegated,targetFaceUp:target.monster.faceUp,attackerTeam:attacker.team},result};
   const output=remember(session,decisionId,record);assertSameInventory(before,session.duel);return output;
  },
  evaluateEffectProtection(
   session:DefensiveImmunitySession,decisionId:string,targetUid:string,sourceKind:EffectSourceKind,
   operation:EffectOperation,targetsSource:boolean,targetEffectNegated=false
  ):DefensivePolicyDecision{
   assertId(decisionId,'ID de decisão');assertId(targetUid,'UID do alvo');
   if(!['spell','trap','monster'].includes(sourceKind)||!['destroy','banish','return','changeControl','negate','other'].includes(operation))throw new Error('Contexto de efeito inválido.');
   assertDefensiveImmunityRules(session.duel);
   const before=inventorySnapshot(session.duel),target=findMonster(session.duel,targetUid);
   if(!target)return blocked('O alvo não está na Zona de Monstro.',decisionId);
   const info=infoFor(session,target.monster.id);
   if(info?.effect!=='guardianKayest'&&info?.effect!=='differentDimensionDragon')return notApplicable('O alvo não pertence à família defensiva M773.',decisionId);
   const active=target.monster.faceUp&&!targetEffectNegated;
   const protectedValue=active&&(
    info.effect==='guardianKayest'&&sourceKind==='spell'||
    info.effect==='differentDimensionDragon'&&(sourceKind==='spell'||sourceKind==='trap')&&operation==='destroy'&&!targetsSource
   );
   const reason=!active?'A proteção contínua está inativa ou foi negada.':
    protectedValue&&info.effect==='guardianKayest'?'Guardian Kay’est é imune a todos os efeitos de Magia.':
    protectedValue?'Different Dimension Dragon não pode ser destruído por efeito de Magia/Armadilha que não o escolha como alvo.':
    'A proteção da carta não cobre esta fonte/operação.';
   const result:DefensivePolicyDecision={status:protectedValue?'blocked':'allowed',allowed:!protectedValue,protected:protectedValue,
    reason,decisionId,effect:info.effect,sourceUid:targetUid,targetUid,team:target.team,replayed:false};
   const binding=bindTarget(session.duel.core,targetUid)!;
   const fingerprint=JSON.stringify(['effect',targetUid,sourceKind,operation,targetsSource,targetEffectNegated,session.duel.core.turn]);
   const record:DecisionRecord={kind:'effect',fingerprint,turn:session.duel.core.turn,sourceUid:targetUid,targetUid,
    sourceBinding:binding,targetBinding:binding,team:target.team,
    payload:{sourceKind,operation,targetsSource,targetEffectNegated,targetFaceUp:target.monster.faceUp,effect:info.effect},result};
   const output=remember(session,decisionId,record);assertSameInventory(before,session.duel);return output;
  },
  evaluateBattleProtection(
   session:DefensiveImmunitySession,decisionId:string,attackerUid:string,targetUid:string,targetEffectNegated=false
  ):DefensivePolicyDecision{
   assertId(decisionId,'ID de decisão');assertId(attackerUid,'UID do atacante');assertId(targetUid,'UID do alvo');
   assertDefensiveImmunityRules(session.duel);
   const before=inventorySnapshot(session.duel),attacker=faceUpMonster(session.duel,attackerUid),target=findMonster(session.duel,targetUid);
   if(!attacker||!target)return blocked('Atacante ou alvo não está na Zona de Monstro.',decisionId);
   if(attacker.team===target.team||session.duel.core.current!==attacker.team||session.duel.core.phase!=='battle')return blocked('A batalha não pertence à equipe ativa na Battle Phase.',decisionId);
   const info=infoFor(session,target.monster.id);
   if(info?.effect!=='differentDimensionDragon')return notApplicable('O alvo não é Different Dimension Dragon.',decisionId);
   const value=currentAtk(session,attacker.monster),active=target.monster.faceUp&&!targetEffectNegated;
   const protectedValue=active&&value<=1900;
   const fingerprint=JSON.stringify(['battle',attackerUid,targetUid,targetEffectNegated,session.duel.core.turn,value]);
   const result:DefensivePolicyDecision={status:protectedValue?'blocked':'allowed',allowed:!protectedValue,protected:protectedValue,
    reason:!active?'A proteção de batalha está inativa ou foi negada.':
     protectedValue?'Different Dimension Dragon não é destruído em batalha por monstro com ATK de até 1900.':'O ATK atual do atacante excede 1900.',
    decisionId,effect:'differentDimensionDragon',sourceUid:attackerUid,targetUid,team:target.team,currentAtk:value,threshold:1900,replayed:false};
   const record:DecisionRecord={kind:'battle',fingerprint,turn:session.duel.core.turn,sourceUid:attackerUid,targetUid,
    sourceBinding:bindTarget(session.duel.core,attackerUid)!,targetBinding:bindTarget(session.duel.core,targetUid)!,team:target.team,
    payload:{targetEffectNegated,targetFaceUp:target.monster.faceUp,attackerTeam:attacker.team,attackerAtk:value},result};
   const output=remember(session,decisionId,record);assertSameInventory(before,session.duel);return output;
  },
  revalidate(session:DefensiveImmunitySession,decisionId:string):DefensivePolicyRevalidation{
   assertId(decisionId,'ID de decisão');assertDefensiveImmunityRules(session.duel);
   const before=inventorySnapshot(session.duel),plan=session.decisions[decisionId];
   if(!plan)throw new Error('Decisão defensiva desconhecida.');
   const duel=session.duel;
   const fail=(reason:string)=>{assertSameInventory(before,duel);return stale(plan,reason);};
   if(plan.turn!==duel.core.turn)return fail('O turno mudou após a decisão.');
   if(!targetBindingValid(duel.core,plan.sourceBinding))return fail('A instância física de origem mudou de zona ou epoch.');
   if(plan.targetBinding&&!targetBindingValid(duel.core,plan.targetBinding))return fail('A instância física alvo mudou de zona ou epoch.');
   if(plan.kind==='summon'){
    const info=infoFor(session,tagInventory(duel).find(card=>card.uid===plan.sourceUid)?.id??'');
    if(info?.effect!=='guardianKayest'||!sourceZoneCanSummon(plan.sourceBinding))return fail('Guardian Kay’est saiu da zona de Invocação.');
    if(plan.sourceBinding.zone==='hand'){const seat=physicalSeat(plan.sourceUid);if(teamForSeat(seat)!==plan.team||duel.cursor!==seat)return fail('A mão privada deixou de pertencer ao assento físico ativo da equipe.');}
    if(!findFaceUpRod(session,plan.team!))return fail('Rod of Silence - Kay’est deixou de estar face-up sob controle da equipe.');
    if(duel.core.players[plan.team!].monsters.length>=3)return fail('A Zona de Monstro deixou de estar livre.');
    assertSameInventory(before,duel);return ready(plan,'Condição de Invocação continua satisfeita.',true,false);
   }
   if(plan.kind==='attackTarget'){
    const attacker=findMonster(duel,plan.sourceUid),target=findMonster(duel,plan.targetUid!);
    if(!attacker||!target||duel.core.phase!=='battle'||duel.core.current!==attacker.team||attacker.team===target.team)return fail('A janela de ataque ou a relação entre equipes mudou.');
    const info=infoFor(session,target.monster.id),negated=plan.payload.targetEffectNegated===true;
    if(info?.effect!=='guardianKayest'||target.monster.faceUp!==(plan.payload.targetFaceUp===true))return fail('A identidade ou posição do alvo mudou.');
    const protectedValue=target.monster.faceUp&&!negated;
    if(protectedValue!==plan.result.protected)return fail('A proteção de alvo de ataque mudou desde a avaliação.');
    assertSameInventory(before,duel);return ready(plan,plan.result.reason,!protectedValue,protectedValue);
   }
   if(plan.kind==='effect'){
    const target=findMonster(duel,plan.targetUid!);
    if(!target||target.monster.faceUp!==(plan.payload.targetFaceUp===true))return fail('A carta mudou de posição desde a avaliação.');
    const info=infoFor(session,target.monster.id);
    if(!info||info.effect!==plan.payload.effect)return fail('A identidade da carta alvo mudou.');
    const sourceKind=plan.payload.sourceKind as EffectSourceKind,operation=plan.payload.operation as EffectOperation;
    const targetsSource=plan.payload.targetsSource===true,negated=plan.payload.targetEffectNegated===true;
    const active=target.monster.faceUp&&!negated;
    const protectedValue=active&&(info.effect==='guardianKayest'&&sourceKind==='spell'||
     info.effect==='differentDimensionDragon'&&(sourceKind==='spell'||sourceKind==='trap')&&operation==='destroy'&&!targetsSource);
    if(protectedValue!==plan.result.protected)return fail('A política de proteção mudou desde a avaliação.');
    assertSameInventory(before,duel);return ready(plan,plan.result.reason,!protectedValue,protectedValue);
   }
   if(plan.kind==='battle'){
    const attacker=findMonster(duel,plan.sourceUid),target=findMonster(duel,plan.targetUid!);
    if(!attacker||!target||duel.core.phase!=='battle'||duel.core.current!==attacker.team||attacker.team===target.team)return fail('A batalha deixou de ser válida.');
    const info=infoFor(session,target.monster.id);
    if(info?.effect!=='differentDimensionDragon'||target.monster.faceUp!==(plan.payload.targetFaceUp===true))return fail('A identidade ou posição do alvo mudou.');
    const value=currentAtk(session,attacker.monster),active=target.monster.faceUp&&plan.payload.targetEffectNegated!==true,protectedValue=active&&value<=1900;
    if(protectedValue!==plan.result.protected)return fail('O ATK do atacante ou o estado de negação mudou e exige nova avaliação.');
    assertSameInventory(before,duel);return ready(plan,plan.result.reason,!protectedValue,protectedValue,value);
   }
   return fail('Tipo de decisão defensiva desconhecido.');
  }
 };
}
