import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {Monster} from './duelEngine';

export const PATRICIAN_OF_DARKNESS_ID='19153634';
export type PatricianTeam=0|1;
export type PatricianSeat=0|1|2|3;
export type PatricianLookup=(id:string)=>{kind:'monster';effect:'patrician-of-darkness'}|undefined;
export type PatricianNegationCheck=(duel:TagDuel['core'],uid:string)=>boolean;
export type PatricianAttackEvent={eventId:string;sequence:number;turn:number;chooserSeat:PatricianSeat;attackerUid:string};
export type PatricianResolution={eventId:string;sequence:number;turn:number;chooserSeat:PatricianSeat;attackerUid:string;targetUid:string};
export type PatricianPlan={
 eventId:string;sequence:number;turn:number;chooserSeat:PatricianSeat;sourceUid:string;sourceBinding:TargetBinding;
 attackerUid:string;attackerBinding:TargetBinding;attackerTeam:PatricianTeam;defenderTeam:PatricianTeam;
 declaredTargetUid:string|null;targetOptions:string[];targetBindings:Record<string,TargetBinding>;fingerprint:string;
};
export type PatricianResult={
 eventId:string;sourceUid:string;attackerUid:string;targetUid:string;turn:number;chooserSeat:PatricianSeat;replayed:boolean;
};
type Receipt={fingerprint:string;result:PatricianResult};
export type PatricianSession={
 duel:TagDuel;lookup:PatricianLookup;isNegated:PatricianNegationCheck;lastSequence:number;
 seen:Record<string,string>;pending:Record<string,PatricianPlan>;receipts:Record<string,Receipt>;
};

const defaultLookup:PatricianLookup=id=>id===PATRICIAN_OF_DARKNESS_ID?{kind:'monster',effect:'patrician-of-darkness'}:undefined;
const validTeam=(value:unknown):value is PatricianTeam=>value===0||value===1;
function physicalSeat(uid:string):PatricianSeat|null{
 const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as PatricianSeat:null;
}
function validEventId(value:unknown):value is string{
 return typeof value==='string'&&value.trim().length>0&&value.length<=128&&/^[-a-zA-Z0-9:_]+$/.test(value);
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const cards=tagInventory(duel).filter(card=>card.entityKind!=='token'),result=new Map<string,string>();
 for(const card of cards){
  if(result.has(card.uid))throw new Error('UID físico duplicado: '+card.uid);
  if(physicalSeat(card.uid)===null)throw new Error('UID físico 2v2 inválido: '+card.uid);
  result.set(card.uid,card.id);
 }
 return result;
}
function handSnapshot(duel:TagDuel):string[]{
 const result:string[]=[];
 for(const player of duel.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('O adapter alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before)if(after.get(uid)!==id)throw new Error('O adapter alterou a identidade física: '+uid);
}
function assertHandsUnchanged(before:string[],duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(handSnapshot(duel)))throw new Error('O adapter alterou uma mão privada.');
}
export function assertPatricianRules(duel:TagDuel):void{
 if(duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 }
 const extraUids=new Set<string>(),extra=[0,0,0,0],main=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const [uid,id] of inventorySnapshot(duel)){
  const seat=physicalSeat(uid);if(seat===null)throw new Error('Carta sem proprietário físico.');
  if(extraUids.has(uid)||!!getDuelCard(id)?.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A Field Zone é independente e não consome uma das três Spell/Trap Zones.
}
function assertSession(session:PatricianSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||!session.seen||!session.pending||!session.receipts){
  throw new Error('Sessão Patrician inválida.');
 }
 assertPatricianRules(session.duel);
}
function findMonster(duel:TagDuel,team:PatricianTeam,uid:string):Monster|undefined{
 return duel.core.players[team].monsters.find(monster=>monster.uid===uid);
}
function activePatrician(session:PatricianSession,team:PatricianTeam):Monster|undefined{
 return session.duel.core.players[team].monsters.find(monster=>{
  const definition=session.lookup(monster.id);
  return monster.faceUp&&definition?.kind==='monster'&&definition.effect==='patrician-of-darkness'&&
   !session.isNegated(session.duel.core,monster.uid);
 });
}
function readAttackDeclaration(duel:TagDuel,event:Pick<PatricianAttackEvent,'chooserSeat'|'attackerUid'>){
 const pending=duel.core.pending;
 if(duel.core.phase!=='response'||pending.kind!=='attack'||pending.stage!=='declare'||
  duel.core.choice||duel.core.turnEnding||duel.core.damageStep){
  throw new Error('Patrician só escolhe alvo durante a declaração de ataque, antes do cálculo de dano.');
 }
 const attackerTeam=duel.core.current as PatricianTeam,defenderTeam=(1-attackerTeam) as PatricianTeam;
 if(!validTeam(attackerTeam)||pending.actor!==attackerTeam||duel.core.priority!==defenderTeam||
  !Number.isInteger(event.chooserSeat)||duel.active[defenderTeam]!==event.chooserSeat){
  throw new Error('Somente o representante ativo da equipe defensora escolhe o alvo.');
 }
 const attacker=findMonster(duel,attackerTeam,event.attackerUid);
 if(!attacker||pending.card!==event.attackerUid||!attacker.faceUp||attacker.position!=='atk'||
  attacker.attacked<1||(attacker.attackCount??0)<1){
  throw new Error('Atacante declarado inválido ou fora da equipe atacante.');
 }
 const declaredTargetUid=typeof pending.target==='string'?pending.target:null;
 if(declaredTargetUid&&!findMonster(duel,defenderTeam,declaredTargetUid)){
  throw new Error('O alvo declarado não pertence à equipe defensora.');
 }
 return {attackerTeam,defenderTeam,attackerUid:attacker.uid,declaredTargetUid,turn:duel.core.turn};
}
function validateEvent(session:PatricianSession,event:PatricianAttackEvent|PatricianResolution):void{
 if(!validEventId(event.eventId)||!Number.isSafeInteger(event.sequence)||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn||
  !Number.isInteger(event.chooserSeat)||event.chooserSeat<0||event.chooserSeat>3){
  throw new Error('Evento Patrician inválido ou fora de sequência.');
 }
}
export function createPatricianSession(input:TagDuel,lookup:PatricianLookup=defaultLookup,
 isNegated:PatricianNegationCheck=monsterEffectsNegated):PatricianSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consulta Patrician inválida.');
 assertPatricianRules(input);
 const duel=structuredClone(input);
 const session:PatricianSession={duel,lookup,isNegated,lastSequence:0,seen:Object.create(null),
  pending:Object.create(null),receipts:Object.create(null)};
 assertSession(session);return session;
}
/** A continuous Patrician effect asks the defending active representative to choose among that team's shared monsters. */
export function preparePatricianAttackTarget(session:PatricianSession,event:PatricianAttackEvent):PatricianPlan|undefined{
 assertSession(session);
 const fp=fingerprint(event),seen=session.seen[event.eventId];
 if(seen){
  if(seen!==fp)throw new Error('ID de evento Patrician reutilizado com payload diferente.');
  if(session.receipts[event.eventId])throw new Error('Ataque Patrician já resolvido.');
  return session.pending[event.eventId]?structuredClone(session.pending[event.eventId]):undefined;
 }
 validateEvent(session,event);
 const window=readAttackDeclaration(session.duel,event);
 session.lastSequence=event.sequence;session.seen[event.eventId]=fp;
 const source=activePatrician(session,window.defenderTeam);
 if(!source)return undefined;
 const sourceSeat=physicalSeat(source.uid);
 if(sourceSeat===null||sourceSeat%2!==window.defenderTeam)throw new Error('Patrician sem proprietário físico da equipe defensora.');
 const targetOptions=session.duel.core.players[window.defenderTeam].monsters.map(monster=>monster.uid);
 if(targetOptions.length===0)return undefined;
 const sourceBinding=bindTarget(session.duel.core,source.uid),attackerBinding=bindTarget(session.duel.core,window.attackerUid);
 if(!sourceBinding||!attackerBinding)throw new Error('Identidade de zona do Patrician/atacante ausente.');
 const targetBindings:Record<string,TargetBinding>={};
 for(const uid of targetOptions){
  const binding=bindTarget(session.duel.core,uid);
  if(!binding)throw new Error('Identidade de zona do alvo ausente: '+uid);
  targetBindings[uid]=binding;
 }
 const plan:PatricianPlan={eventId:event.eventId,sequence:event.sequence,turn:window.turn,chooserSeat:event.chooserSeat,
  sourceUid:source.uid,sourceBinding,attackerUid:window.attackerUid,attackerBinding,attackerTeam:window.attackerTeam,
  defenderTeam:window.defenderTeam,declaredTargetUid:window.declaredTargetUid,targetOptions,targetBindings,fingerprint:fp};
 session.pending[event.eventId]=structuredClone(plan);
 assertSession(session);return structuredClone(plan);
}
/** Commits only the target UID; the central battle resolver still owns damage, destruction and attack counters. */
export function resolvePatricianAttackTarget(session:PatricianSession,event:PatricianResolution):PatricianResult{
 assertSession(session);
 const fp=fingerprint(event),cached=session.receipts[event.eventId];
 if(cached){
  if(cached.fingerprint!==fp)throw new Error('Resolução Patrician duplicada com payload diferente.');
  return {...structuredClone(cached.result),replayed:true};
 }
 const plan=session.pending[event.eventId];
 if(!plan)throw new Error('Ataque Patrician não aguarda escolha de alvo.');
 validateEvent(session,event);
 if(event.turn!==plan.turn||event.chooserSeat!==plan.chooserSeat)throw new Error('Turno/representante mudou antes da escolha.');
 if(!targetBindingValid(session.duel.core,plan.attackerBinding))throw new Error('Atacante mudou de zona antes da escolha.');
 const window=readAttackDeclaration(session.duel,event);
 if(window.turn!==plan.turn||window.attackerTeam!==plan.attackerTeam||window.defenderTeam!==plan.defenderTeam||
  window.attackerUid!==plan.attackerUid||window.declaredTargetUid!==plan.declaredTargetUid){
  throw new Error('A declaração de ataque mudou antes da escolha.');
 }
 const source=findMonster(session.duel,plan.defenderTeam,plan.sourceUid);
 const attacker=findMonster(session.duel,plan.attackerTeam,plan.attackerUid);
 if(!source||!source.faceUp||session.lookup(source.id)?.effect!=='patrician-of-darkness'||
  session.isNegated(session.duel.core,source.uid)||!targetBindingValid(session.duel.core,plan.sourceBinding)){
  throw new Error('Patrician saiu do campo, virou face-down ou foi negado antes da escolha.');
 }
 if(!attacker||!targetBindingValid(session.duel.core,plan.attackerBinding))throw new Error('Atacante mudou de zona antes da escolha.');
 if(!plan.targetOptions.includes(event.targetUid))throw new Error('Alvo não oferecido pela equipe defensora.');
 const target=findMonster(session.duel,plan.defenderTeam,event.targetUid),binding=plan.targetBindings[event.targetUid];
 if(!target||!binding||!targetBindingValid(session.duel.core,binding))throw new Error('Alvo deixou o campo ou mudou de zona antes da escolha.');
 const before=inventorySnapshot(session.duel),beforeHands=handSnapshot(session.duel);
 const working=structuredClone(session.duel),pending=working.core.pending;
 if(pending.kind!=='attack'||pending.stage!=='declare')throw new Error('A declaração de ataque não está mais pendente.');
 pending.target=event.targetUid;
 session.duel=working;session.lastSequence=event.sequence;
 const result:PatricianResult={eventId:event.eventId,sourceUid:plan.sourceUid,attackerUid:plan.attackerUid,
  targetUid:event.targetUid,turn:plan.turn,chooserSeat:plan.chooserSeat,replayed:false};
 delete session.pending[event.eventId];session.receipts[event.eventId]={fingerprint:fp,result:structuredClone(result)};
 assertInventoryUnchanged(before,session.duel);assertHandsUnchanged(beforeHands,session.duel);
 assertSession(session);return structuredClone(result);
}
