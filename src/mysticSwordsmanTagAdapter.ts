import type {Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory,tagMemberHand} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';

export const MYSTIC_SWORDSMAN_LV2_ID='47507260';
export const MYSTIC_SWORDSMAN_LV4_ID='74591968';
export const MYSTIC_SWORDSMAN_LV6_ID='60482781';
export const MYSTIC_SWORDSMAN_LV2_KONAMI_CID=6103;
export const MYSTIC_SWORDSMAN_LV4_KONAMI_CID=6104;
export const MYSTIC_SWORDSMAN_LV6_KONAMI_CID=6179;
export type MysticSwordsmanLevel=2|4|6;
export type MysticSwordsmanTeam=0|1;
export type MysticSwordsmanSeat=0|1|2|3;
export type MysticSwordsmanLookup=(id:string)=>MysticSwordsmanLevel|undefined;
export type MysticSwordsmanNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
type Team=MysticSwordsmanTeam;
type Seat=MysticSwordsmanSeat;
type Located={team:Team;monster:Monster};
type Held={deck:{uid:string;id:string}[];hand:{uid:string;id:string}[];extra?:{uid:string;id:string}[]};

export type MysticSwordsmanDamageStepEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;actorSeat:Seat;
 timing:'damage-step-start';attackerUid:string;defenderUid:string;sourceUid:string;
}>;
export type MysticSwordsmanDamageStepPlan=Readonly<{
 eventId:string;battleId:string;turn:number;actorSeat:Seat;sourceUid:string;targetUid:string;
 sourceLevel:MysticSwordsmanLevel;sourceTeam:Team;targetTeam:Team;
 sourceBinding:TargetBinding;targetBinding:TargetBinding;targetOwnerSeat:Seat;
 mandatory:true;targeting:false;destroyAt:'damage-step-start';
 canPlaceOnOwnerDeck:boolean;fingerprint:string;
}>;
export type MysticSwordsmanDamageStepResult=Readonly<{
 eventId:string;battleId:string;sourceLevel:MysticSwordsmanLevel;status:
  'destroyed'|'activation-negated'|'effect-negated'|'battle-context-invalid'|'duplicate';
 targetDestination:'grave'|'owner-deck'|null;returnToOwnerDeck:boolean;replayed:boolean;
}>;
export type MysticSwordsmanDamagePrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:MysticSwordsmanDamageStepPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

export type MysticSwordsmanBattleDestructionEvent=Readonly<{
 eventId:string;battleId:string;sequence:number;turn:number;actorSeat:Seat;
 timing:'battle-destruction';attackerUid:string;defenderUid:string;sourceUid:string;
 destroyedUid:string;destroyedByBattle:true;
}>;
export type MysticSwordsmanEndPhaseEvent=Readonly<{
 eventId:string;sequence:number;turn:number;actorSeat:Seat;timing:'end-phase';sourceUid:string;
}>;
export type MysticSwordsmanLevelUpPlan=Readonly<{
 eventId:string;turn:number;actorSeat:Seat;sourceUid:string;sourceLevel:2|4;nextLevel:4|6;
 sourceTeam:Team;sourceOwnerSeat:Seat;sourceBinding:TargetBinding;
 availableFromHand:boolean;availableFromDeck:boolean;optional:true;cost:'send-source-to-owner-grave';
 fingerprint:string;
}>;
export type MysticSwordsmanLevelUpCost=Readonly<{
 eventId:string;turn:number;actorSeat:Seat;sourceUid:string;sourceLevel:2|4;nextLevel:4|6;
 sourceOwnerSeat:Seat;controllerTeam:Team;costPaid:true;fingerprint:string;
}>;
export type MysticSwordsmanLevelUpResult=Readonly<{
 eventId:string;sourceLevel:2|4;nextLevel:4|6;status:
  'summoned'|'activation-negated'|'effect-negated'|'target-unavailable'|'zone-full'|'duplicate';
 summonedUid:string|null;summonedFrom:'hand'|'deck'|null;costPaid:true;replayed:boolean;
}>;
export type MysticSwordsmanLevelUpPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:MysticSwordsmanLevelUpPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;
type Receipt<T>={fingerprint:string;value:T};

export type MysticSwordsmanSession={
 duel:TagDuel;lookup:MysticSwordsmanLookup;isNegated:MysticSwordsmanNegationCheck;
 lastSequence:number;seen:Record<string,string>;
 damagePlans:Record<string,MysticSwordsmanDamageStepPlan>;
 damagePending:Record<string,MysticSwordsmanDamageStepPlan>;
 damageReceipts:Record<string,Receipt<MysticSwordsmanDamageStepResult>>;
 damageBattleSources:Record<string,string>;
 battleProofs:Record<string,Receipt<{turn:number;sourceUid:string;sourceLevel:2|4;actorSeat:Seat;
  sourceBinding:TargetBinding;destroyedUid:string;battleId:string}>>;
 levelPlans:Record<string,MysticSwordsmanLevelUpPlan>;
 levelPending:Record<string,MysticSwordsmanLevelUpPlan>;
 levelCosts:Record<string,Receipt<MysticSwordsmanLevelUpCost>>;
 levelReceipts:Record<string,Receipt<MysticSwordsmanLevelUpResult>>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):MysticSwordsmanLevel|undefined{
 if(id===MYSTIC_SWORDSMAN_LV2_ID)return 2;
 if(id===MYSTIC_SWORDSMAN_LV4_ID)return 4;
 if(id===MYSTIC_SWORDSMAN_LV6_ID)return 6;
 return undefined;
}
function fingerprintDamage(event:MysticSwordsmanDamageStepEvent):string{
 return JSON.stringify([event.eventId,event.battleId,event.turn,event.actorSeat,event.timing,
  event.attackerUid,event.defenderUid,event.sourceUid]);
}
function fingerprintBattle(event:MysticSwordsmanBattleDestructionEvent):string{
 return JSON.stringify([event.eventId,event.battleId,event.turn,event.actorSeat,event.timing,
  event.attackerUid,event.defenderUid,event.sourceUid,event.destroyedUid,event.destroyedByBattle]);
}
function fingerprintEnd(event:MysticSwordsmanEndPhaseEvent):string{
 return JSON.stringify([event.eventId,event.turn,event.actorSeat,event.timing,event.sourceUid]);
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function privateZones(duel:TagDuel,seat:Seat):Held{
 const team=(seat%2) as Team;
 if(duel.active[team]===seat)return duel.core.players[team] as Held;
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Mão/Deck privado indisponível para o assento '+seat+'.');
 return held;
}
function activeSeatForTeam(duel:TagDuel,team:Team,seat:Seat):void{
 if(duel.active[team]!==seat)throw new Error('O assento não representa o controlador ativo da equipe.');
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('Mystic Swordsman exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1])throw new Error('Rotação física 2v2 inconsistente.');
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null||!duel.members[seat]||duel.members[seat].team!==seat%2)throw new Error('Proprietário físico não verificável: '+card.uid);
  if(extraUids.has(card.uid)||getDuelCard(card.id)?.fusion)extra[seat]++;
  else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional excedeu cinco no assento '+seat+'.');
 }
 // A Field Zone é separada; a mão só é conferida na End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const map=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(map.has(card.uid))throw new Error('UID físico duplicado.');
  map.set(card.uid,card.id);
 }
 return map;
}
function handSnapshot(duel:TagDuel):string{
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertInventoryConserved(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
}
function validateSequence(session:MysticSwordsmanSession,sequence:number,turn:number):void{
 if(!Number.isSafeInteger(sequence)||sequence<=session.lastSequence||
  !Number.isSafeInteger(turn)||turn!==session.duel.core.turn)throw new Error('Evento Mystic Swordsman fora de sequência ou de turno.');
}
function validateDamageEvent(event:MysticSwordsmanDamageStepEvent):void{
 if(!event||event.timing!=='damage-step-start'||!isSeat(event.actorSeat))throw new Error('Evento de início da Damage Step inválido.');
 assertText(event.eventId,'ID de evento');assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');assertText(event.defenderUid,'UID defensor');assertText(event.sourceUid,'UID fonte');
 if(event.attackerUid===event.defenderUid)throw new Error('Participantes de batalha duplicados.');
}
function validateBattleEvent(event:MysticSwordsmanBattleDestructionEvent):void{
 if(!event||event.timing!=='battle-destruction'||!isSeat(event.actorSeat)||event.destroyedByBattle!==true){
  throw new Error('Evento de destruição por batalha inválido.');
 }
 assertText(event.eventId,'ID de evento');assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');assertText(event.defenderUid,'UID defensor');
 assertText(event.sourceUid,'UID fonte');assertText(event.destroyedUid,'UID destruído');
 if(event.attackerUid===event.defenderUid||event.destroyedUid===event.sourceUid)throw new Error('Participantes de batalha inválidos.');
}
function validateEndEvent(event:MysticSwordsmanEndPhaseEvent):void{
 if(!event||event.timing!=='end-phase'||!isSeat(event.actorSeat))throw new Error('Evento de End Phase inválido.');
 assertText(event.eventId,'ID de evento');assertText(event.sourceUid,'UID fonte');
}
function assertSession(session:MysticSwordsmanSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||!session.seen||
  !session.damagePlans||!session.damagePending||!session.damageReceipts||!session.damageBattleSources||
  !session.battleProofs||!session.levelPlans||!session.levelPending||!session.levelCosts||!session.levelReceipts){
  throw new Error('Sessão Mystic Swordsman inválida.');
 }
 assertRules(session.duel);
}
function levelUpKey(uid:string,turn:number):string{return uid+':'+turn;}
function nextLevel(level:2|4):4|6{return level===2?4:6;}
function hasLevelCard(duel:TagDuel,seat:Seat,level:MysticSwordsmanLevel,from:'hand'|'deck',lookup:MysticSwordsmanLookup):boolean{
 return privateZones(duel,seat)[from].some(card=>typeof card.id==='string'&&lookup(card.id)===level);
}
function removeSourceToOwnerGrave(duel:TagDuel,source:Monster,team:Team,ownerSeat:Seat):void{
 const player=duel.core.players[team],index=player.monsters.findIndex(item=>item.uid===source.uid);
 if(index<0)throw new Error('Mystic Swordsman não está mais no campo.');
 const [card]=player.monsters.splice(index,1);
 duel.core.players[ownerSeat%2].grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
}
export function createExactMysticSwordsmanLookup():MysticSwordsmanLookup{return id=>defaultLookup(id);}
export function createMysticSwordsmanSession(input:TagDuel,lookup:MysticSwordsmanLookup=defaultLookup,
 isNegated:MysticSwordsmanNegationCheck=monsterEffectsNegated):MysticSwordsmanSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas Mystic Swordsman inválidas.');
 assertRules(input);
 const duel=structuredClone(input),rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:MysticSwordsmanSession={
  duel,lookup,isNegated,lastSequence:0,seen:Object.create(null),
  damagePlans:Object.create(null),damagePending:Object.create(null),damageReceipts:Object.create(null),
  damageBattleSources:Object.create(null),battleProofs:Object.create(null),
  levelPlans:Object.create(null),levelPending:Object.create(null),levelCosts:Object.create(null),
  levelReceipts:Object.create(null)
 };
 assertSession(session);return session;
}

/** Call before the host reveals the defender at attack-declaration -> Damage Step transition. */
export function prepareMysticSwordsmanDamageStep(session:MysticSwordsmanSession,
 event:MysticSwordsmanDamageStepEvent):MysticSwordsmanDamagePrepareResult{
 assertSession(session);validateDamageEvent(event);
 const duel=session.duel,core=duel.core,pending=core.pending;
 if(core.phase!=='response'||pending.kind!=='attack'||pending.stage!=='declare'||
  core.resume!=='battle'||core.damageStep===true){
  return {status:'not-triggered',reason:'pre-reveal-damage-step-window-not-open'};
 }
 if(pending.card!==event.attackerUid||pending.target!==event.defenderUid){
  return {status:'not-triggered',reason:'battle-participants-mismatch'};
 }
 if(event.sourceUid!==event.attackerUid)return {status:'not-triggered',reason:'mystic-swordsman-must-be-attacker'};
 const source=locate(duel,event.sourceUid),target=locate(duel,event.defenderUid);
 if(!source||!target)return {status:'not-triggered',reason:'battle-participant-left-field'};
 if(source.team===target.team)return {status:'not-triggered',reason:'battle-participants-on-same-team'};
 if(!source.monster.faceUp)return {status:'not-triggered',reason:'source-not-face-up'};
 if(target.monster.faceUp||target.monster.position!=='def'||target.monster.entityKind==='token'){
  return {status:'not-triggered',reason:'target-not-face-down-defense'};
 }
 const level=session.lookup(source.monster.id);
 if(level!==2&&level!==4&&level!==6)return {status:'not-triggered',reason:'source-is-not-mystic-swordsman'};
 if(session.isNegated(core,source.monster.uid))return {status:'not-triggered',reason:'source-effect-negated'};
 activeSeatForTeam(duel,source.team,event.actorSeat);
 const sourceOwner=physicalSeat(source.monster.uid),targetOwner=physicalSeat(target.monster.uid);
 if(sourceOwner===null||targetOwner===null||!duel.members[sourceOwner]||!duel.members[targetOwner]){
  throw new Error('Proprietário físico de participante de batalha não verificável.');
 }
 const sourceBinding=bindTarget(core,source.monster.uid),targetBinding=bindTarget(core,target.monster.uid);
 if(!sourceBinding||!targetBinding)return {status:'not-triggered',reason:'battle-zone-binding-missing'};
 const fp=fingerprintDamage(event),existing=session.damagePlans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Mystic Swordsman reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp)throw new Error('ID de evento reutilizado com payload divergente.');
 const battleKey=event.battleId+':'+event.sourceUid;
 if(session.damageBattleSources[battleKey]&&session.damageBattleSources[battleKey]!==event.eventId){
  throw new Error('Mystic Swordsman já processou esta batalha/instância.');
 }
 validateSequence(session,event.sequence,event.turn);
 const before=inventorySnapshot(duel),hands=handSnapshot(duel);
 const plan:MysticSwordsmanDamageStepPlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,turn:event.turn,actorSeat:event.actorSeat,
  sourceUid:event.sourceUid,targetUid:event.defenderUid,sourceLevel:level,sourceTeam:source.team,
  targetTeam:target.team,sourceBinding,targetBinding,targetOwnerSeat:targetOwner,
  mandatory:true,targeting:false,destroyAt:'damage-step-start',canPlaceOnOwnerDeck:level===6,fingerprint:fp
 });
 session.damagePlans[event.eventId]=plan;session.damagePending[event.eventId]=plan;
 session.damageBattleSources[battleKey]=event.eventId;session.seen[event.eventId]=fp;
 session.lastSequence=event.sequence;
 assertInventoryConserved(before,duel);
 if(handSnapshot(duel)!==hands)throw new Error('A preparação expôs ou alterou mãos privadas.');
 assertSession(session);return {status:'triggered',plan};
}

/** Resolve the mandatory destruction. LV6 may replace the Graveyard destination with the target owner's Deck. */
export function resolveMysticSwordsmanDamageStep(session:MysticSwordsmanSession,
 event:MysticSwordsmanDamageStepEvent,options:{negatedActivation?:boolean;negatedEffect?:boolean;returnToOwnerDeck?:boolean}={}):MysticSwordsmanDamageStepResult{
 assertSession(session);validateDamageEvent(event);
 if(!options||['negatedActivation','negatedEffect','returnToOwnerDeck'].some(key=>
  (options as Record<string,unknown>)[key]!==undefined&&typeof (options as Record<string,unknown>)[key]!=='boolean')){
  throw new Error('Opções de resolução Mystic Swordsman inválidas.');
 }
 const plan=session.damagePlans[event.eventId];
 if(!plan)throw new Error('Efeito Mystic Swordsman não foi preparado.');
 if(plan.fingerprint!==fingerprintDamage(event))throw new Error('Payload de resolução Mystic Swordsman diverge da ativação.');
 if(options.returnToOwnerDeck===true&&!plan.canPlaceOnOwnerDeck)throw new Error('Somente LV6 pode substituir o destino pelo Deck.');
 const cached=session.damageReceipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay Mystic Swordsman divergente.');
  return {...cached.value,status:'duplicate',replayed:true};
 }
 if(!session.damagePending[event.eventId])throw new Error('Efeito Mystic Swordsman não aguarda resolução.');
 validateSequence(session,event.sequence,event.turn);
 const duel=session.duel,before=inventorySnapshot(duel),hands=handSnapshot(duel);
 let status:MysticSwordsmanDamageStepResult['status']='battle-context-invalid';
 let targetDestination:MysticSwordsmanDamageStepResult['targetDestination']=null;
 if(options.negatedActivation===true)status='activation-negated';
 else if(options.negatedEffect===true||session.isNegated(duel.core,plan.sourceUid))status='effect-negated';
 else{
  const target=locate(duel,plan.targetUid);
  if(target&&targetBindingValid(duel.core,plan.targetBinding)&&target.monster.entityKind!=='token'){
   const player=duel.core.players[target.team],index=player.monsters.findIndex(item=>item.uid===plan.targetUid);
   const [card]=player.monsters.splice(index,1);
   if(options.returnToOwnerDeck===true){
    privateZones(duel,plan.targetOwnerSeat).deck.unshift({uid:card.uid,id:card.id});
    targetDestination='owner-deck';
   }else{
    duel.core.players[plan.targetOwnerSeat%2].grave.push({uid:card.uid,id:card.id});
    targetDestination='grave';
   }
   synchronizeCardLifetimes(duel.core);status='destroyed';
  }
 }
 const result:MysticSwordsmanDamageStepResult={
  eventId:event.eventId,battleId:event.battleId,sourceLevel:plan.sourceLevel,status,targetDestination,
  returnToOwnerDeck:targetDestination==='owner-deck',replayed:false
 };
 session.lastSequence=event.sequence;delete session.damagePending[event.eventId];
 session.damageReceipts[event.eventId]={fingerprint:plan.fingerprint,value:structuredClone(result)};
 assertInventoryConserved(before,duel);
 if(handSnapshot(duel)!==hands)throw new Error('A destruição alterou uma mão privada.');
 assertTagDuel(duel);assertRules(duel);assertSession(session);return result;
}

/** The host supplies a post-combat proof; effect destruction at Damage Step start is deliberately not accepted. */
export function recordMysticSwordsmanBattleDestruction(session:MysticSwordsmanSession,
 event:MysticSwordsmanBattleDestructionEvent):'recorded'|'not-triggered'|'duplicate'{
 assertSession(session);validateBattleEvent(event);
 const fp=fingerprintBattle(event),prior=session.seen[event.eventId];
 if(prior){if(prior!==fp)throw new Error('ID de batalha Mystic Swordsman reutilizado com fatos diferentes.');return 'duplicate';}
 if(event.sourceUid!==event.attackerUid&&event.sourceUid!==event.defenderUid)return 'not-triggered';
 const destroyedIsOpponent=event.sourceUid===event.attackerUid?event.destroyedUid===event.defenderUid:event.destroyedUid===event.attackerUid;
 if(!destroyedIsOpponent)return 'not-triggered';
 const source=locate(session.duel,event.sourceUid);
 if(!source||!source.monster.faceUp||locate(session.duel,event.destroyedUid))return 'not-triggered';
 const level=session.lookup(source.monster.id);
 if(level!==2&&level!==4)return 'not-triggered';
 activeSeatForTeam(session.duel,source.team,event.actorSeat);
 const sourceOwner=physicalSeat(source.monster.uid);
 if(sourceOwner===null||!session.duel.members[sourceOwner])throw new Error('Proprietário físico do Mystic Swordsman não verificável.');
 if(!tagInventory(session.duel).some(card=>card.uid===event.destroyedUid))return 'not-triggered';
 const sourceBinding=bindTarget(session.duel.core,source.monster.uid);
 if(!sourceBinding)return 'not-triggered';
 validateSequence(session,event.sequence,event.turn);
 const key=levelUpKey(event.sourceUid,event.turn),proof={
  turn:event.turn,sourceUid:event.sourceUid,sourceLevel:level as 2|4,actorSeat:event.actorSeat,
  sourceBinding,destroyedUid:event.destroyedUid,battleId:event.battleId
 };
 session.battleProofs[key]={fingerprint:fp,value:proof};session.seen[event.eventId]=fp;
 session.lastSequence=event.sequence;return 'recorded';
}

/** Optional End Phase effect; it is available only after a real battle-destruction proof this turn. */
export function prepareMysticSwordsmanLevelUp(session:MysticSwordsmanSession,
 event:MysticSwordsmanEndPhaseEvent):MysticSwordsmanLevelUpPrepareResult{
 assertSession(session);validateEndEvent(event);
 const duel=session.duel,core=duel.core;
 if(!core.turnEnding||core.phase==='discard'||core.phase==='finished'){
  return {status:'not-triggered',reason:'end-phase-window-not-open-before-hand-discard'};
 }
 if(event.turn!==core.turn)return {status:'not-triggered',reason:'wrong-turn'};
 const source=locate(duel,event.sourceUid);
 if(!source||!source.monster.faceUp)return {status:'not-triggered',reason:'source-not-face-up-on-field'};
 const level=session.lookup(source.monster.id);
 if(level!==2&&level!==4)return {status:'not-triggered',reason:'source-has-no-next-level'};
 const proofEntry=session.battleProofs[levelUpKey(event.sourceUid,event.turn)];
 if(!proofEntry||proofEntry.value.sourceLevel!==level||
  !targetBindingValid(core,proofEntry.value.sourceBinding))return {status:'not-triggered',reason:'no-current-battle-destruction-proof'};
 if(session.isNegated(core,event.sourceUid))return {status:'not-triggered',reason:'source-effect-negated'};
 activeSeatForTeam(duel,source.team,event.actorSeat);
 const next=nextLevel(level),handAvailable=hasLevelCard(duel,event.actorSeat,next,'hand',session.lookup);
 const deckAvailable=hasLevelCard(duel,event.actorSeat,next,'deck',session.lookup);
 if(!handAvailable&&!deckAvailable)return {status:'not-triggered',reason:'next-level-not-in-active-controller-hand-or-deck'};
 const sourceOwner=physicalSeat(source.monster.uid);
 if(sourceOwner===null||!duel.members[sourceOwner])throw new Error('Proprietário físico do Mystic Swordsman não verificável.');
 const sourceBinding=bindTarget(core,event.sourceUid);
 if(!sourceBinding)return {status:'not-triggered',reason:'source-binding-missing'};
 const fp=fingerprintEnd(event),existing=session.levelPlans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de End Phase Mystic Swordsman reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp)throw new Error('ID de End Phase reutilizado com payload divergente.');
 validateSequence(session,event.sequence,event.turn);
 const plan:MysticSwordsmanLevelUpPlan=Object.freeze({
  eventId:event.eventId,turn:event.turn,actorSeat:event.actorSeat,sourceUid:event.sourceUid,
  sourceLevel:level,nextLevel:next,sourceTeam:source.team,sourceOwnerSeat:sourceOwner,sourceBinding,
  availableFromHand:handAvailable,availableFromDeck:deckAvailable,optional:true,
  cost:'send-source-to-owner-grave',fingerprint:fp
 });
 session.levelPlans[event.eventId]=plan;session.levelPending[event.eventId]=plan;
 session.seen[event.eventId]=fp;session.lastSequence=event.sequence;
 return {status:'triggered',plan};
}

/** Pays the activation cost by sending the source to its physical owner's shared Graveyard. */
export function commitMysticSwordsmanLevelUp(session:MysticSwordsmanSession,
 event:MysticSwordsmanEndPhaseEvent):MysticSwordsmanLevelUpCost{
 assertSession(session);validateEndEvent(event);
 const plan=session.levelPlans[event.eventId];
 if(!plan||plan.fingerprint!==fingerprintEnd(event))throw new Error('Efeito de Level Up não foi preparado.');
 const cached=session.levelCosts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Custo Mystic Swordsman divergente.');
  return structuredClone(cached.value);
 }
 if(!session.levelPending[event.eventId])throw new Error('Level Up não aguarda pagamento do custo.');
 if(!session.duel.core.turnEnding||session.duel.core.phase==='discard'||session.duel.core.phase==='finished')throw new Error('A janela de End Phase terminou antes do custo.');
 validateSequence(session,event.sequence,event.turn);
 const duel=session.duel,source=locate(duel,plan.sourceUid);
 if(!source||!source.monster.faceUp||!targetBindingValid(duel.core,plan.sourceBinding)||
  session.isNegated(duel.core,plan.sourceUid))throw new Error('Fonte Mystic Swordsman deixou de ser elegível antes do custo.');
 activeSeatForTeam(duel,plan.sourceTeam,plan.actorSeat);
 if(!hasLevelCard(duel,plan.actorSeat,plan.nextLevel,'hand',session.lookup)&&!hasLevelCard(duel,plan.actorSeat,plan.nextLevel,'deck',session.lookup)){
  throw new Error('Não há próxima forma na mão ou Deck privado do controlador ativo.');
 }
 const before=inventorySnapshot(duel);
 removeSourceToOwnerGrave(duel,source.monster,plan.sourceTeam,plan.sourceOwnerSeat);
 const cost:MysticSwordsmanLevelUpCost={
  eventId:event.eventId,turn:event.turn,actorSeat:plan.actorSeat,sourceUid:plan.sourceUid,
  sourceLevel:plan.sourceLevel,nextLevel:plan.nextLevel,sourceOwnerSeat:plan.sourceOwnerSeat,
  controllerTeam:plan.sourceTeam,costPaid:true,fingerprint:plan.fingerprint
 };
 session.levelCosts[event.eventId]={fingerprint:plan.fingerprint,value:cost};
 session.lastSequence=event.sequence;assertInventoryConserved(before,duel);assertTagDuel(duel);assertRules(duel);
 return structuredClone(cost);
}

/** Resolves after the chain. A negated activation/effect never refunds the already-paid source cost. */
export function resolveMysticSwordsmanLevelUp(session:MysticSwordsmanSession,
 event:MysticSwordsmanEndPhaseEvent,options:{summonUid:string;summonFrom:'hand'|'deck';
  negatedActivation?:boolean;negatedEffect?:boolean}):MysticSwordsmanLevelUpResult{
 assertSession(session);validateEndEvent(event);
 if(!options||typeof options.summonUid!=='string'||typeof options.summonFrom!=='string'||
  !['hand','deck'].includes(options.summonFrom)||
  options.negatedActivation!==undefined&&typeof options.negatedActivation!=='boolean'||
  options.negatedEffect!==undefined&&typeof options.negatedEffect!=='boolean'){
  throw new Error('Opções de resolução Level Up inválidas.');
 }
 assertText(options.summonUid,'UID da próxima forma');
 const plan=session.levelPlans[event.eventId],costEntry=session.levelCosts[event.eventId];
 if(!plan||!costEntry||plan.fingerprint!==fingerprintEnd(event)||costEntry.fingerprint!==plan.fingerprint){
  throw new Error('Custo de Level Up não foi pago para este evento.');
 }
 const cached=session.levelReceipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay Level Up divergente.');
  return {...cached.value,status:'duplicate',replayed:true};
 }
 if(!session.levelPending[event.eventId])throw new Error('Level Up não aguarda resolução.');
 validateSequence(session,event.sequence,event.turn);
 const duel=session.duel,holder=privateZones(duel,plan.actorSeat),pool=holder[options.summonFrom];
 let status:MysticSwordsmanLevelUpResult['status']='target-unavailable',summonedUid:string|null=null;
 if(options.negatedActivation===true)status='activation-negated';
 else if(options.negatedEffect===true)status='effect-negated';
 else if(duel.core.turn!==plan.turn||!duel.core.turnEnding||duel.core.phase==='discard'||duel.core.phase==='finished'||duel.active[plan.sourceTeam]!==plan.actorSeat)status='target-unavailable';
 else if(duel.core.players[plan.sourceTeam].monsters.length>=RULES_PROFILE.monsterZones)status='zone-full';
 else{
  const index=pool.findIndex(card=>card.uid===options.summonUid&&session.lookup(card.id)===plan.nextLevel);
  if(index>=0){
   const [card]=pool.splice(index,1);
   const monster:Monster={...card,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,
    attacked:0,atkBoost:0,defBoost:0,owner:plan.actorSeat%2};
   duel.core.players[plan.sourceTeam].monsters.push(monster);
   synchronizeCardLifetimes(duel.core);summonedUid=card.uid;status='summoned';
  }
 }
 const result:MysticSwordsmanLevelUpResult={
  eventId:event.eventId,sourceLevel:plan.sourceLevel,nextLevel:plan.nextLevel,status,
  summonedUid,summonedFrom:status==='summoned'?options.summonFrom:null,costPaid:true,replayed:false
 };
 session.lastSequence=event.sequence;delete session.levelPending[event.eventId];
 session.levelReceipts[event.eventId]={fingerprint:plan.fingerprint,value:structuredClone(result)};
 assertTagDuel(duel);assertRules(duel);assertSession(session);return result;
}

export function mysticSwordsmanNormalSummonAllowed(id:string,action:'summon'|'set',
 lookup:MysticSwordsmanLookup=defaultLookup):boolean{
 const level=lookup(id);
 return level===undefined||action==='set'||level===2;
}
export function publicMysticSwordsmanDamageResult(result:MysticSwordsmanDamageStepResult):{
 status:MysticSwordsmanDamageStepResult['status'];sourceLevel:MysticSwordsmanLevel;
 targetDestination:MysticSwordsmanDamageStepResult['targetDestination'];returnToOwnerDeck:boolean;
}{
 return {status:result.status,sourceLevel:result.sourceLevel,targetDestination:result.targetDestination,
  returnToOwnerDeck:result.returnToOwnerDeck};
}
export function publicMysticSwordsmanLevelUpResult(result:MysticSwordsmanLevelUpResult):{
 status:MysticSwordsmanLevelUpResult['status'];sourceLevel:2|4;nextLevel:4|6;
 summonedFrom:'hand'|'deck'|null;costPaid:true;
}{
 return {status:result.status,sourceLevel:result.sourceLevel,nextLevel:result.nextLevel,
  summonedFrom:result.summonedFrom,costPaid:true};
}
