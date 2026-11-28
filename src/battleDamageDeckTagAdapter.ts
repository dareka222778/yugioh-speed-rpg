import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard,getEffect} from './effectRegistry';
import {bindTarget,targetBindingValid,type TargetBinding,synchronizeCardLifetimes} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {ownedPrivateZone} from './teamRotation';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster,CardRef} from './duelEngine';

export const VAMPIRE_LADY_ID='26495087';
export const VAMPIRE_LADY_KONAMI_CID=5958;
export const NUBIAN_GUARD_ID='51616747';
export const NUBIAN_GUARD_KONAMI_CID=6028;

export type BattleDamageEffect='vampire-lady'|'nubian-guard';
export type BattleDamageCardDefinition={id:string;name:string;kind:'monster';effect:BattleDamageEffect;level?:number};
export type BattleDamageLookup=(id:string)=>BattleDamageCardDefinition|undefined;
export type BattleDamageNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type BattleDamageTeam=0|1;
export type BattleDamageSeat=0|1|2|3;
export type BattleDamageKind='monster'|'spell'|'trap';
type CardInfo={kind?:BattleDamageKind;name?:string;englishName?:string;level?:number;fusion?:unknown};
type MonsterOnField={team:BattleDamageTeam;monster:Monster};
type GraveCard={index:number;card:CardRef};
type VampireLadyOptionBinding={uid:string;id:string;name:string;binding:TargetBinding};

const definitions:Readonly<Record<string,BattleDamageCardDefinition>>={
 [VAMPIRE_LADY_ID]:{id:VAMPIRE_LADY_ID,name:'Vampire Lady',kind:'monster',effect:'vampire-lady',level:4},
 [NUBIAN_GUARD_ID]:{id:NUBIAN_GUARD_ID,name:'Nubian Guard',kind:'monster',effect:'nubian-guard',level:2}
};
export function defaultBattleDamageLookup(id:string):BattleDamageCardDefinition|undefined{return definitions[id];}

function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):BattleDamageSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as BattleDamageSeat;
}
function effectOf(id:string,lookup:BattleDamageLookup):BattleDamageEffect|undefined{return lookup(id)?.effect;}
function findMonster(duel:TagDuel,uid:string):MonsterOnField|undefined{
 let found:MonsterOnField|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(value=>value.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}
 }
 return found;
}
function findGraveCard(duel:TagDuel,team:BattleDamageTeam,uid:string):GraveCard|undefined{
 const index=duel.core.players[team].grave.findIndex(card=>card.uid===uid);
 return index<0?undefined:{index,card:duel.core.players[team].grave[index]};
}
function isContinuousSpell(id:string):boolean{
 const info=getDuelCard(id) as CardInfo|undefined;
 return info?.kind==='spell'&&getEffect(id)?.kind==='continuous';
}
function cardName(id:string):string{
 const info=getDuelCard(id) as CardInfo|undefined;
 return info?.englishName||info?.name||id;
}

/** Checks physical deck totals and the owner's classic 2v2 layout without enforcing hand size mid-turn. */
export function assertBattleDamageRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('A adaptação exige TagDuel clássico.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico do proprietário divergente.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as CardInfo|undefined;
  if(!info)throw new Error('Carta fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // The Field Zone remains independent from the three shared Spell/Trap Zones.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(value=>value.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');
  result.set(card.uid,card.id);
 }
 return result;
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))throw new Error('A adaptação alterou ou concedeu inventário.');
}
function handSnapshot(duel:TagDuel):Record<string,string[]>{
 const result:Record<string,string[]>={};
 for(let seat=0;seat<4;seat++){
  const team=(seat%2) as BattleDamageTeam;
  const hand=duel.active[team]===seat?duel.core.players[team].hand:duel.reserves[String(seat)].hand;
  result[String(seat)]=hand.map(card=>card.uid).sort();
 }
 return result;
}
function assertHandsUnchanged(before:Record<string,string[]>,duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(handSnapshot(duel)))throw new Error('A adaptação alterou uma mão privada.');
}
function assertActiveBattleSeat(duel:TagDuel,team:BattleDamageTeam,activeSeat:BattleDamageSeat,turn:number):void{
 if(turn!==duel.core.turn||duel.core.phase!=='battle'||activeSeat%2!==team||duel.cursor!==activeSeat||
  duel.active[team]!==activeSeat||duel.core.current!==team)throw new Error('Evento fora do assento/turno ativo da Battle Phase.');
}
function assertDamageEvent(duel:TagDuel,event:BattleDamageEvent):{team:BattleDamageTeam;opponentTeam:BattleDamageTeam;attacker:MonsterOnField}{
 assertId(event.eventId,'Evento');assertId(event.attackerUid,'Atacante');
 if(event.defenderUid!==undefined)assertId(event.defenderUid,'Defensor');
 if(event.damageKind!=='battle'||!Number.isSafeInteger(event.amount)||event.amount<=0||
  (event.damageToTeam!==0&&event.damageToTeam!==1))throw new Error('Somente dano de batalha positivo pode disparar estes efeitos.');
 const attacker=findMonster(duel,event.attackerUid);
 if(!attacker||attacker.team===event.damageToTeam||attacker.team!==(1-event.damageToTeam)||
  !attacker.monster.faceUp||attacker.monster.position!=='atk')throw new Error('O evento não representa dano de batalha por um atacante válido.');
 if(event.defenderUid){
  const defender=findMonster(duel,event.defenderUid);
  if(!defender||defender.team!==event.damageToTeam)throw new Error('O defensor não pertence à equipe que recebeu o dano.');
 }
 const team=attacker.team;
 assertActiveBattleSeat(duel,team,event.activeSeat,event.turn);
 return {team,opponentTeam:(1-team) as BattleDamageTeam,attacker};
}
function assertSession(session:BattleDamageSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !session.pendingVampire||!session.vampireOptions||!session.vampireReceipts||!session.pendingNubian||!session.nubianReceipts){
  throw new Error('Sessão de efeitos pós-dano inválida.');
 }
 assertBattleDamageRules(session.duel);
}

export type BattleDamageEvent={
 eventId:string;turn:number;activeSeat:BattleDamageSeat;attackerUid:string;defenderUid?:string;
 damageToTeam:BattleDamageTeam;damageKind:'battle'|'effect';amount:number
};
export type VampireLadyPlan={
 eventId:string;sourceUid:string;team:BattleDamageTeam;opponentTeam:BattleDamageTeam;
 activeSeat:BattleDamageSeat;opponentSeat:BattleDamageSeat;turn:number;declaredKind:BattleDamageKind;
 sourceBinding:TargetBinding;fingerprint:string
};
export type VampireLadyOption={uid:string;id:string;name:string};
export type VampireLadyResult={
 eventId:string;sourceUid:string;status:'sent-to-grave'|'no-eligible-card'|'source-lost'|'source-control-changed'|
 'source-inactive'|'source-negated'|'active-seat-changed'|'opponent-seat-changed'|'selected-card-lost'|'duplicate';
 declaredKind:BattleDamageKind;opponentSeat:BattleDamageSeat;sentUid?:string;sentCardId?:string;
 replayed:boolean;originalStatus?:VampireLadyResult['status']
};
export type NubianGuardPlan={
 eventId:string;sourceUid:string;targetSpellUid:string;team:BattleDamageTeam;activeSeat:BattleDamageSeat;
 ownerSeat:BattleDamageSeat;turn:number;sourceBinding:TargetBinding;targetBinding:TargetBinding;fingerprint:string
};
export type NubianGuardResult={
 eventId:string;sourceUid:string;targetSpellUid:string;status:'returned-to-owner-deck-top'|'source-lost'|
 'source-control-changed'|'source-inactive'|'source-negated'|'active-seat-changed'|'target-lost'|'duplicate';
 ownerSeat:BattleDamageSeat;replayed:boolean;originalStatus?:NubianGuardResult['status']
};
export type BattleDamageSession={
 duel:TagDuel;lookup:BattleDamageLookup;isNegated:BattleDamageNegationCheck;
 pendingVampire:Record<string,VampireLadyPlan>;
 vampireOptions:Record<string,VampireLadyOptionBinding[]>;
 vampireReceipts:Record<string,{fingerprint:string;result:VampireLadyResult}>;
 pendingNubian:Record<string,NubianGuardPlan>;
 nubianReceipts:Record<string,{fingerprint:string;result:NubianGuardResult}>
};
export function createBattleDamageSession(
 input:TagDuel,
 lookup:BattleDamageLookup=defaultBattleDamageLookup,
 isNegated:BattleDamageNegationCheck=monsterEffectsNegated
):BattleDamageSession{
 assertBattleDamageRules(input);
 const session:BattleDamageSession={
  duel:structuredClone(input),lookup,isNegated,pendingVampire:{},vampireOptions:{},vampireReceipts:{},pendingNubian:{},nubianReceipts:{}
 };
 assertSession(session);return session;
}

/** The opponent's choice is exposed only to the currently active physical opponent seat. */
export function prepareVampireLadyEffect(
 session:BattleDamageSession,event:BattleDamageEvent,sourceUid:string,declaredKind:BattleDamageKind
):VampireLadyPlan{
 assertSession(session);
 const {team,opponentTeam,attacker}=assertDamageEvent(session.duel,event);
 assertId(sourceUid,'Vampire Lady');
 if(!['monster','spell','trap'].includes(declaredKind))throw new Error('Tipo declarado inválido.');
 if(sourceUid!==event.attackerUid||attacker.monster.uid!==sourceUid||
  effectOf(attacker.monster.id,session.lookup)!=='vampire-lady'||session.isNegated(session.duel.core,sourceUid)){
  throw new Error('Vampire Lady não causou dano de batalha com o efeito ativo.');
 }
 if(Object.hasOwn(session.pendingVampire,event.eventId)||Object.hasOwn(session.vampireReceipts,event.eventId))
  throw new Error('Evento Vampire Lady duplicado.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding)throw new Error('Vínculo físico de Vampire Lady ausente.');
 const opponentSeat=session.duel.active[opponentTeam] as BattleDamageSeat;
 const payload={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,opponentSeat,
  turn:event.turn,declaredKind,amount:event.amount,sourceBinding};
 const plan:VampireLadyPlan={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,
  opponentSeat,turn:event.turn,declaredKind,sourceBinding,fingerprint:fingerprint(payload)};
 session.pendingVampire[event.eventId]=plan;
 assertSession(session);return structuredClone(plan);
}

/** This list contains only cards in the opponent's active physical Deck, never the partner's reserve Deck. */
export function listVampireLadyDeckOptions(
 session:BattleDamageSession,eventId:string,viewerSeat:BattleDamageSeat
):VampireLadyOption[]{
 assertSession(session);assertId(eventId,'Evento');
 const plan=session.pendingVampire[eventId];
 if(!plan)throw new Error('Vampire Lady não aguarda escolha.');
 if(viewerSeat!==plan.opponentSeat)throw new Error('A inspeção do Deck é privada ao assento adversário ativo.');
 if(session.duel.active[plan.opponentTeam]!==plan.opponentSeat)throw new Error('O assento adversário mudou antes da escolha.');
 let options=session.vampireOptions[eventId];
 if(!options){
  options=session.duel.core.players[plan.opponentTeam].deck.flatMap(card=>{
   if(physicalSeat(card.uid)!==plan.opponentSeat)throw new Error('O Deck consultado não pertence ao assento adversário ativo.');
   const info=getDuelCard(card.id) as CardInfo|undefined;
   if(info?.kind!==plan.declaredKind)return [];
   const binding=bindTarget(session.duel.core,card.uid);
   if(!binding)return [];
   return [{uid:card.uid,id:card.id,name:cardName(card.id),binding}];
  });
  session.vampireOptions[eventId]=options;
 }
 return options.filter(option=>targetBindingValid(session.duel.core,option.binding)&&
  session.duel.core.players[plan.opponentTeam].deck.some(card=>card.uid===option.uid))
  .map(({uid,id,name})=>({uid,id,name}));
}

/** Sends the chosen card from the active opponent's private Deck to that team's shared Graveyard. */
export function resolveVampireLadyEffect(
 session:BattleDamageSession,eventId:string,selectedUid?:string
):VampireLadyResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.vampireReceipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pendingVampire[eventId];
 if(!plan)throw new Error('Vampire Lady não foi preparada.');
 if(!Object.hasOwn(session.vampireOptions,eventId))throw new Error('A escolha privada do oponente ainda não foi apresentada.');
 const options=session.vampireOptions[eventId];
 if(options.length&&(!selectedUid||!options.some(option=>option.uid===selectedUid)))
  throw new Error('Selecione uma carta da lista privada do próprio Deck.');
 if(!options.length&&selectedUid!==undefined)throw new Error('Não há carta elegível no Deck para selecionar.');
 const before=inventorySnapshot(session.duel),handsBefore=handSnapshot(session.duel);
 const source=findMonster(session.duel,plan.sourceUid);
 let status:VampireLadyResult['status']='sent-to-grave',sentUid:string|undefined,sentCardId:string|undefined;
 if(!source||!targetBindingValid(session.duel.core,plan.sourceBinding))status='source-lost';
 else if(source.team!==plan.team)status='source-control-changed';
 else if(!source.monster.faceUp)status='source-inactive';
 else if(session.isNegated(session.duel.core,plan.sourceUid))status='source-negated';
 else if(session.duel.core.turn!==plan.turn||session.duel.core.phase!=='battle'||session.duel.cursor!==plan.activeSeat||
  session.duel.active[plan.team]!==plan.activeSeat||session.duel.core.current!==plan.team)status='active-seat-changed';
 else if(session.duel.active[plan.opponentTeam]!==plan.opponentSeat)status='opponent-seat-changed';
 else if(!options.length)status='no-eligible-card';
 else{
  const selected=options.find(option=>option.uid===selectedUid);
  const deck=session.duel.core.players[plan.opponentTeam].deck;
  const index=deck.findIndex(card=>card.uid===selectedUid);
  if(!selected||index<0||!targetBindingValid(session.duel.core,selected.binding))status='selected-card-lost';
  else{
   const [card]=deck.splice(index,1);
   if(physicalSeat(card.uid)!==plan.opponentSeat)throw new Error('A seleção tentaria acessar o Deck do parceiro.');
   session.duel.core.players[plan.opponentTeam].grave.push(card);
   sentUid=card.uid;sentCardId=card.id;
   synchronizeCardLifetimes(session.duel.core);
  }
 }
 delete session.pendingVampire[eventId];delete session.vampireOptions[eventId];
 const result:VampireLadyResult={eventId,sourceUid:plan.sourceUid,status,declaredKind:plan.declaredKind,
  opponentSeat:plan.opponentSeat,...sentUid?{sentUid,sentCardId}:{},replayed:false};
 session.vampireReceipts[eventId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);assertHandsUnchanged(handsBefore,session.duel);
 return structuredClone(result);
}

/** Nubian Guard targets a Continuous Spell in the shared team Graveyard, but returns it to its physical owner's Deck. */
export function prepareNubianGuardRecovery(
 session:BattleDamageSession,event:BattleDamageEvent,sourceUid:string,targetSpellUid:string
):NubianGuardPlan{
 assertSession(session);
 const {team,attacker}=assertDamageEvent(session.duel,event);
 assertId(sourceUid,'Nubian Guard');assertId(targetSpellUid,'Magia Contínua');
 if(sourceUid!==event.attackerUid||attacker.monster.uid!==sourceUid||
  effectOf(attacker.monster.id,session.lookup)!=='nubian-guard'||session.isNegated(session.duel.core,sourceUid)){
  throw new Error('Nubian Guard não causou dano de batalha com o efeito ativo.');
 }
 const target=findGraveCard(session.duel,team,targetSpellUid);
 if(!target||physicalSeat(target.card.uid)%2!==team||!isContinuousSpell(target.card.id))
  throw new Error('Nubian Guard exige uma Magia Contínua no Cemitério da própria equipe.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid),targetBinding=bindTarget(session.duel.core,targetSpellUid);
 if(!sourceBinding||!targetBinding)throw new Error('Vínculo físico de Nubian Guard/Magia ausente.');
 if(Object.hasOwn(session.pendingNubian,event.eventId)||Object.hasOwn(session.nubianReceipts,event.eventId))
  throw new Error('Evento Nubian Guard duplicado.');
 const ownerSeat=physicalSeat(targetSpellUid);
 const payload={eventId:event.eventId,sourceUid,targetSpellUid,team,activeSeat:event.activeSeat,ownerSeat,
  turn:event.turn,amount:event.amount,sourceBinding,targetBinding};
 const plan:NubianGuardPlan={eventId:event.eventId,sourceUid,targetSpellUid,team,activeSeat:event.activeSeat,
  ownerSeat,turn:event.turn,sourceBinding,targetBinding,fingerprint:fingerprint(payload)};
 session.pendingNubian[event.eventId]=plan;
 assertSession(session);return structuredClone(plan);
}
export function resolveNubianGuardRecovery(session:BattleDamageSession,eventId:string):NubianGuardResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.nubianReceipts[eventId];
 if(cached)return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 const plan=session.pendingNubian[eventId];
 if(!plan)throw new Error('Recuperação de Nubian Guard não preparada.');
 const before=inventorySnapshot(session.duel),handsBefore=handSnapshot(session.duel);
 const source=findMonster(session.duel,plan.sourceUid);
 let status:NubianGuardResult['status']='returned-to-owner-deck-top';
 if(!source||!targetBindingValid(session.duel.core,plan.sourceBinding))status='source-lost';
 else if(source.team!==plan.team)status='source-control-changed';
 else if(!source.monster.faceUp)status='source-inactive';
 else if(session.isNegated(session.duel.core,plan.sourceUid))status='source-negated';
 else if(session.duel.core.turn!==plan.turn||session.duel.core.phase!=='battle'||session.duel.cursor!==plan.activeSeat||
  session.duel.active[plan.team]!==plan.activeSeat||session.duel.core.current!==plan.team)status='active-seat-changed';
 else{
  const target=findGraveCard(session.duel,plan.team,plan.targetSpellUid);
  if(!target||!targetBindingValid(session.duel.core,plan.targetBinding)||!isContinuousSpell(target.card.id))status='target-lost';
  else{
   const [card]=session.duel.core.players[plan.team].grave.splice(target.index,1);
   ownedPrivateZone(session.duel.core,card,plan.team,'deck').unshift(card);
   synchronizeCardLifetimes(session.duel.core);
  }
 }
 delete session.pendingNubian[eventId];
 const result:NubianGuardResult={eventId,sourceUid:plan.sourceUid,targetSpellUid:plan.targetSpellUid,
  status,ownerSeat:plan.ownerSeat,replayed:false};
 session.nubianReceipts[eventId]={fingerprint:plan.fingerprint,result};
 assertSession(session);assertInventoryUnchanged(before,session.duel);assertHandsUnchanged(handsBefore,session.duel);
 return structuredClone(result);
}
