import type {Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory,tagMemberHand} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';

export const CIPHER_SOLDIER_ID='79853073';
export const CIPHER_SOLDIER_KONAMI_CID=5034;
export type CipherSoldierTeam=0|1;
export type CipherSoldierSeat=0|1|2|3;
export type CipherSoldierLookup=(id:string)=>'cipher-soldier'|undefined;
export type CipherSoldierNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
export type CipherSoldierRaceLookup=(duel:TagDuel['core'],uid:string)=>string|undefined;
type Team=CipherSoldierTeam;
type Seat=CipherSoldierSeat;
type Located={team:Team;monster:Monster};

export type CipherSoldierDamageEvent=Readonly<{
 eventId:string;
 battleId:string;
 sequence:number;
 turn:number;
 actorSeat:Seat;
 timing:'damage-calculation';
 attackerUid:string;
 defenderUid:string;
 sourceUid:string;
}>;

export type CipherSoldierPlan=Readonly<{
 eventId:string;
 battleId:string;
 turn:number;
 actorSeat:Seat;
 sourceUid:string;
 opponentUid:string;
 attackerUid:string;
 defenderUid:string;
 sourceTeam:Team;
 opponentTeam:Team;
 sourceBinding:TargetBinding;
 opponentBinding:TargetBinding;
 atkBonus:2000;
 defBonus:2000;
 mandatory:true;
 targeting:false;
 duration:'damage-calculation-only';
 fingerprint:string;
}>;

export type CipherSoldierResult=Readonly<{
 eventId:string;
 battleId:string;
 sourceUid:string;
 opponentUid:string;
 status:'applied'|'activation-negated'|'effect-negated'|'battle-context-invalid'|'duplicate';
 atkBonus:number;
 defBonus:number;
 duration:'damage-calculation-only'|null;
 mandatory:true;
 targeting:false;
 replayed:boolean;
}>;

export type CipherSoldierPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:CipherSoldierPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

type Receipt={fingerprint:string;result:CipherSoldierResult};
export type CipherSoldierSession={
 duel:TagDuel;
 lookup:CipherSoldierLookup;
 isNegated:CipherSoldierNegationCheck;
 raceOf:CipherSoldierRaceLookup;
 lastSequence:number;
 seen:Record<string,string>;
 battleSources:Record<string,string>;
 plans:Record<string,CipherSoldierPlan>;
 pending:Record<string,CipherSoldierPlan>;
 receipts:Record<string,Receipt>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)){
  throw new Error(label+' inválido.');
 }
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function fingerprint(event:CipherSoldierDamageEvent):string{
 return JSON.stringify([event.eventId,event.battleId,event.turn,event.actorSeat,event.timing,
  event.attackerUid,event.defenderUid,event.sourceUid]);
}
function locate(duel:TagDuel,uid:string):Located|undefined{
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {team,monster};
 }
 return undefined;
}
function defaultLookup(id:string):'cipher-soldier'|undefined{
 return id===CIPHER_SOLDIER_ID?'cipher-soldier':undefined;
}
function defaultRaceLookup(core:TagDuel['core'],uid:string):string|undefined{
 const monster=core.players.flatMap(player=>player.monsters).find(item=>item.uid===uid);
 return monster?(getDuelCard(monster.id)?.race??undefined):undefined;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('Cipher Soldier exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física 2v2 inconsistente.');
 }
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
  if(seat===null||!duel.members[seat]||duel.members[seat].team!==seat%2){
   throw new Error('Proprietário físico não verificável: '+card.uid);
  }
  if(extraUids.has(card.uid)||getDuelCard(card.id)?.fusion)extra[seat]++;
  else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional excedeu cinco no assento '+seat+'.');
 }
 // A Field Zone não consome Spell/Trap Zone; a mão é limitada apenas na End Phase.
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
 return JSON.stringify(duel.members.map(member=>tagMemberHand(duel,member.id).map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before:Map<string,string>,hands:string,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
 if(handSnapshot(duel)!==hands)throw new Error('O adapter alterou uma mão privada.');
}
function activeSeatForTeam(duel:TagDuel,team:Team,seat:Seat):void{
 if(duel.active[team]!==seat)throw new Error('O assento não representa o controlador ativo do Cipher Soldier.');
}
function validateSequence(session:CipherSoldierSession,event:CipherSoldierDamageEvent):void{
 if(!Number.isSafeInteger(event.sequence)||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn){
  throw new Error('Evento Cipher Soldier fora de sequência ou de turno.');
 }
}
function validateEvent(event:CipherSoldierDamageEvent):void{
 if(!event||event.timing!=='damage-calculation'||!isSeat(event.actorSeat)){
  throw new Error('Evento de Damage Calculation inválido.');
 }
 assertText(event.eventId,'ID de evento');
 assertText(event.battleId,'ID de batalha');
 assertText(event.attackerUid,'UID atacante');
 assertText(event.defenderUid,'UID defensor');
 assertText(event.sourceUid,'UID do Cipher Soldier');
 if(event.attackerUid===event.defenderUid)throw new Error('Participantes de batalha duplicados.');
}

function assertSession(session:CipherSoldierSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  typeof session.raceOf!=='function'||!Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  !session.seen||!session.battleSources||!session.plans||!session.pending||!session.receipts){
  throw new Error('Sessão Cipher Soldier inválida.');
 }
 assertRules(session.duel);
}

export function createExactCipherSoldierLookup():CipherSoldierLookup{return id=>defaultLookup(id);}

export function createCipherSoldierSession(input:TagDuel,lookup:CipherSoldierLookup=defaultLookup,
 isNegated:CipherSoldierNegationCheck=monsterEffectsNegated,
 raceOf:CipherSoldierRaceLookup=defaultRaceLookup):CipherSoldierSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function'||typeof raceOf!=='function'){
  throw new Error('Consultas Cipher Soldier inválidas.');
 }
 assertRules(input);
 const duel=structuredClone(input);
 const rotation=duel.core.teamRotation;
 if(!rotation)throw new Error('Rotação física 2v2 ausente.');
 duel.active=rotation.active;duel.cursor=rotation.cursor;duel.reserves=rotation.reserves;
 const session:CipherSoldierSession={duel,lookup,isNegated,raceOf,lastSequence:0,seen:Object.create(null),
  battleSources:Object.create(null),plans:Object.create(null),pending:Object.create(null),receipts:Object.create(null)};
 assertSession(session);
 return session;
}

/** Mandatory, non-targeting Trigger Effect. Call only after the host opens Damage Calculation. */
export function prepareCipherSoldierDamageCalculation(session:CipherSoldierSession,event:CipherSoldierDamageEvent):CipherSoldierPrepareResult{
 assertSession(session);
 validateEvent(event);
 const duel=session.duel,core=duel.core,pending=core.pending;
 if(core.phase!=='response'||pending.kind!=='attack'||pending.stage!=='calculation'||
  !core.damageStep||core.resume!=='battle'){
  return {status:'not-triggered',reason:'damage-calculation-window-not-open'};
 }
 if(pending.card!==event.attackerUid||pending.target!==event.defenderUid){
  return {status:'not-triggered',reason:'battle-participants-mismatch'};
 }
 if(event.sourceUid!==event.attackerUid&&event.sourceUid!==event.defenderUid){
  return {status:'not-triggered',reason:'source-not-a-battle-participant'};
 }
 const source=locate(duel,event.sourceUid),opponentUid=event.sourceUid===event.attackerUid?event.defenderUid:event.attackerUid;
 const opponent=locate(duel,opponentUid);
 if(!source||!opponent)return {status:'not-triggered',reason:'battle-participant-left-field'};
 if(source.team===opponent.team)return {status:'not-triggered',reason:'battle-participants-on-same-team'};
 if(!source.monster.faceUp||!opponent.monster.faceUp)return {status:'not-triggered',reason:'battle-participant-not-face-up'};
 if(session.lookup(source.monster.id)!=='cipher-soldier')return {status:'not-triggered',reason:'source-is-not-cipher-soldier'};
 if(session.raceOf(core,opponentUid)!=='Warrior')return {status:'not-triggered',reason:'opponent-is-not-warrior'};
 if(session.isNegated(core,source.monster.uid))return {status:'not-triggered',reason:'source-effect-negated'};
 if(!isSeat(event.actorSeat))throw new Error('Assento ativo do efeito inválido.');
 activeSeatForTeam(duel,source.team,event.actorSeat);
 const sourceOwner=physicalSeat(source.monster.uid),opponentOwner=physicalSeat(opponent.monster.uid);
 if(sourceOwner===null||opponentOwner===null||!duel.members[sourceOwner]||!duel.members[opponentOwner]){
  throw new Error('Proprietário físico de participante de batalha não verificável.');
 }
 const sourceBinding=bindTarget(core,source.monster.uid),opponentBinding=bindTarget(core,opponent.monster.uid);
 if(!sourceBinding||!opponentBinding)return {status:'not-triggered',reason:'battle-zone-binding-missing'};
 const key=event.battleId+':'+event.sourceUid,fp=fingerprint(event);
 const existing=session.plans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento Cipher Soldier reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp){
  throw new Error('ID de evento Cipher Soldier reutilizado com payload diferente.');
 }
 if(session.battleSources[key]&&session.battleSources[key]!==event.eventId){
  throw new Error('Cipher Soldier já disparou para esta batalha/instância.');
 }
 validateSequence(session,event);
 const before=inventorySnapshot(duel),hands=handSnapshot(duel);
 const plan:CipherSoldierPlan=Object.freeze({
  eventId:event.eventId,battleId:event.battleId,turn:event.turn,actorSeat:event.actorSeat,
  sourceUid:event.sourceUid,opponentUid,attackerUid:event.attackerUid,defenderUid:event.defenderUid,
  sourceTeam:source.team,opponentTeam:opponent.team,sourceBinding,opponentBinding,
  atkBonus:2000,defBonus:2000,mandatory:true,targeting:false,duration:'damage-calculation-only',fingerprint:fp
 });
 session.plans[event.eventId]=plan;session.pending[event.eventId]=plan;
 session.seen[event.eventId]=fp;session.battleSources[key]=event.eventId;session.lastSequence=event.sequence;
 assertConserved(before,hands,duel);assertSession(session);
 return {status:'triggered',plan};
}

/** Resolve after the mandatory Trigger Effect's chain link; bonuses never persist on Monster.atkBoost/defBoost. */
export function resolveCipherSoldierDamageCalculation(session:CipherSoldierSession,event:CipherSoldierDamageEvent,
 options:{negatedActivation?:boolean;negatedEffect?:boolean}={}):CipherSoldierResult{
 assertSession(session);validateEvent(event);
 if(!options||options.negatedActivation!==undefined&&typeof options.negatedActivation!=='boolean'||
  options.negatedEffect!==undefined&&typeof options.negatedEffect!=='boolean'){
  throw new Error('Opções de negação Cipher Soldier inválidas.');
 }
 const plan=session.plans[event.eventId];
 if(!plan)throw new Error('Trigger Cipher Soldier não foi preparado.');
 if(plan.fingerprint!==fingerprint(event))throw new Error('Payload de resolução Cipher Soldier diverge da ativação.');
 const cached=session.receipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==plan.fingerprint)throw new Error('Replay Cipher Soldier divergente.');
  return {...cached.result,status:'duplicate',replayed:true};
 }
 if(!session.pending[event.eventId])throw new Error('Trigger Cipher Soldier não aguarda resolução.');
 validateSequence(session,event);
 const before=inventorySnapshot(session.duel),hands=handSnapshot(session.duel);
 let status:CipherSoldierResult['status']='battle-context-invalid';
 if(options.negatedActivation===true)status='activation-negated';
 else if(options.negatedEffect===true||session.isNegated(session.duel.core,plan.sourceUid))status='effect-negated';
 else{
  const source=locate(session.duel,plan.sourceUid),opponent=locate(session.duel,plan.opponentUid);
  const valid=!!source&&!!opponent&&source.monster.faceUp&&opponent.monster.faceUp&&
   targetBindingValid(session.duel.core,plan.sourceBinding)&&targetBindingValid(session.duel.core,plan.opponentBinding)&&
   session.raceOf(session.duel.core,plan.opponentUid)==='Warrior';
  if(valid)status='applied';
 }
 const applied=status==='applied';
 const result:CipherSoldierResult={eventId:event.eventId,battleId:event.battleId,sourceUid:plan.sourceUid,
  opponentUid:plan.opponentUid,status,atkBonus:applied?2000:0,defBonus:applied?2000:0,
  duration:applied?'damage-calculation-only':null,mandatory:true,targeting:false,replayed:false};
 session.lastSequence=event.sequence;delete session.pending[event.eventId];
 session.receipts[event.eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertConserved(before,hands,session.duel);assertSession(session);
 return result;
}

export function applyCipherSoldierDamageBonus(uid:string,base:{atk:number;def:number},result:CipherSoldierResult):{atk:number;def:number}{
 if(!uid||!base||!Number.isFinite(base.atk)||!Number.isFinite(base.def))throw new Error('Stats base de batalha inválidos.');
 const applies=result.status==='applied'&&uid===result.sourceUid;
 return {atk:base.atk+(applies?result.atkBonus:0),def:base.def+(applies?result.defBonus:0)};
}

export function publicCipherSoldierResult(result:CipherSoldierResult):{
 status:CipherSoldierResult['status'];atkBonus:number;defBonus:number;
 duration:CipherSoldierResult['duration'];mandatory:true;targeting:false;
}{
 return {status:result.status,atkBonus:result.atkBonus,defBonus:result.defBonus,
  duration:result.duration,mandatory:true,targeting:false};
}
