import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {sendMonsterToGrave} from './monsterExit';
import {drawCards} from './handFlow';
import type {EconomicServices} from './economicOperations';
import {assertDuelRandom} from './duelRandom';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState,Monster} from './duelEngine';

export const DARK_MIMIC_LV1_ID='74713516';
export const DARK_MIMIC_LV3_ID='01102515';
export const DARK_MIMIC_LV1_CID=6101;
export const DARK_MIMIC_LV3_CID=6102;
export type MimicTeam=0|1;
export type MimicSeat=0|1|2|3;
export type DarkMimicEffect='dark-mimic-lv1'|'dark-mimic-lv3';
export type DarkMimicDefinition={kind:'monster';effect:DarkMimicEffect};
export type DarkMimicLookup=(id:string)=>DarkMimicDefinition|undefined;
export type DarkMimicNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type LocatedMonster={team:MimicTeam;monster:Monster};
type PrivateSnapshot=Record<string,{deck:string[];hand:string[]}>;
type Receipt={fingerprint:string;result:DarkMimicResult};
type FlipPlan={kind:'flip-draw';eventId:string;sourceUid:string;team:MimicTeam;activeSeat:MimicSeat;turn:number;fingerprint:string};
type StandbyPlan={kind:'standby-summon';eventId:string;sourceUid:string;team:MimicTeam;activeSeat:MimicSeat;turn:number;ownerSeat:MimicSeat;fingerprint:string};
type BattlePlan={kind:'battle-draw';eventId:string;sourceUid:string;team:MimicTeam;activeSeat:MimicSeat;turn:number;ownerSeat:MimicSeat;drawCount:1|2;fingerprint:string};
type PendingPlan=FlipPlan|StandbyPlan|BattlePlan;
type Origin={binding:TargetBinding;sourceUid:string;turn:number;controllerTeam:MimicTeam};
export type DarkMimicMetadata={lastSequence:number;usedStandby:Record<string,number>;summonedByLv1:Record<string,Origin>;
 pending:Record<string,PendingPlan>;receipts:Record<string,Receipt>;completed:Record<string,string>};
export type DarkMimicSession={duel:TagDuel;lookup:DarkMimicLookup;isNegated:DarkMimicNegationCheck}&DarkMimicMetadata;

export type MimicFlipEvent={eventId:string;sequence:number;turn:number;sourceUid:string};
export type MimicFlipResolution={eventId:string;activationEventId:string;sequence:number;turn:number;activeSeat:MimicSeat;effectNegated?:boolean};
export type MimicStandbyEvent={eventId:string;sequence:number;turn:number;activeSeat:MimicSeat;phase:'standby';sourceUid:string};
export type MimicStandbyResolution={eventId:string;activationEventId:string;sequence:number;turn:number;activeSeat:MimicSeat;
 targetUid?:string;sourceZone?:'hand'|'deck';effectNegated?:boolean};
export type MimicBattleDestroyedEvent={eventId:string;sequence:number;turn:number;sourceUid:string;
 battleDestroyed:boolean;sentToGrave:boolean};
export type MimicBattleResolution={eventId:string;activationEventId:string;sequence:number;turn:number;activeSeat:MimicSeat;effectNegated?:boolean};
export type DarkMimicResult={eventId:string;activationEventId:string;kind:'flip-draw'|'standby-summon'|'battle-draw';
 cardUid:string;status:'drawn-1'|'drawn-2'|'deck-out'|'effect-negated'|'source-negated'|'active-seat-changed'|
 'no-target'|'no-zone'|'summoned'|'duplicate';activeSeat:MimicSeat;drawCount?:number;replayed:boolean;
 originalStatus?:DarkMimicResult['status']};

const definitions:Readonly<Record<string,DarkMimicDefinition>>={
 [DARK_MIMIC_LV1_ID]:{kind:'monster',effect:'dark-mimic-lv1'},
 [DARK_MIMIC_LV3_ID]:{kind:'monster',effect:'dark-mimic-lv3'}
};
export function defaultDarkMimicLookup(id:string):DarkMimicDefinition|undefined{return definitions[id];}
const validTeam=(x:unknown):x is MimicTeam=>x===0||x===1;
const validSeat=(x:unknown):x is MimicSeat=>x===0||x===1||x===2||x===3;
function validId(x:unknown,label:string):asserts x is string{
 if(typeof x!=='string'||!x.trim()||x.length>128||!/^[a-zA-Z0-9:_-]+$/.test(x)||
  ['__proto__','constructor','prototype'].includes(x))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):MimicSeat{
 const match=/^m([0-3]):/.exec(uid);if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as MimicSeat;
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||duel.core.players.length!==2||
  !Array.isArray(duel.active)||duel.active.length!==2||!Array.isArray(duel.members)||duel.members.length!==4||
  !duel.reserves||!duel.core.teamRotation||!Array.isArray(duel.core.chain))
  throw new Error('O adapter Dark Mimic exige TagDuel clássico 2v2.');
}
function heldForSeat(duel:TagDuel,seat:MimicSeat):Held{
 const team=seat%2;if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];if(!held)throw new Error('Zona privada do assento físico indisponível.');
 return held;
}
function assertPhysicalOwner(duel:TagDuel,uid:string,ownerTeam:number|undefined):MimicSeat{
 const seat=physicalSeat(uid),team=duel.members[seat]?.team;
 if(team===undefined||team!==seat%2||ownerTeam!==undefined&&ownerTeam!==team)
  throw new Error('Proprietário físico incompatível com UID/controle.');
 return seat;
}
export function assertDarkMimicRules(duel:TagDuel):void{
 assertClassicShape(duel);assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end')
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5 são obrigatórios.');
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>3)throw new Error('Mais de três Monster Zones na equipe.');
  if(player.backrow.length>3)throw new Error('Mais de três Spell/Trap Zones na equipe.');
  if(player.field){const field=getDuelCard(player.field.id);
   if(field?.kind!=='spell'||field.field!==true)throw new Error('A Field Zone é separada e aceita somente Magias de Campo.');}
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(duel.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
  const info=getDuelCard(card.id);if(!info)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||!!info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Mão 6 é verificada apenas na End Phase; draws e Special Summons nunca truncam mãos.
}
function assertSession(session:DarkMimicSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||!session.receipts||!session.completed||
  !session.usedStandby||!session.summonedByLv1||!Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>128||Object.keys(session.receipts).length>4096||
  Object.keys(session.completed).length>4096||Object.keys(session.usedStandby).length>4096||
  Object.keys(session.summonedByLv1).length>4096)throw new Error('Sessão Dark Mimic inválida.');
 assertDarkMimicRules(session.duel);assertDuelRandom(session.duel.core.random);
 for(const [uid,origin] of Object.entries(session.summonedByLv1)){
  if(!/^m[0-3]:/.test(uid)||origin.binding.uid!==uid||origin.binding.zone!=='monsters'||
   !Number.isSafeInteger(origin.binding.epoch)||!Number.isSafeInteger(origin.turn)||!validTeam(origin.controllerTeam))
   throw new Error('Origem de Invocação do Dark Mimic inválida.');
 }
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}}
 return found;
}
function effectOf(session:DarkMimicSession,monster:Monster):DarkMimicEffect|undefined{
 const def=session.lookup(monster.id);return def?.kind==='monster'?def.effect:undefined;
}
function isDarkMimicLv3(session:DarkMimicSession,id:string):boolean{
 const def=session.lookup(id);return def?.kind==='monster'&&def.effect==='dark-mimic-lv3';
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const map=new Map<string,string>();for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  if(map.has(card.uid))throw new Error('UID físico duplicado.');map.set(card.uid,card.id);}
 return map;
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))
  throw new Error('O adapter concedeu, removeu ou alterou uma carta física.');
}
function privateSnapshot(duel:TagDuel):PrivateSnapshot{
 const result:PrivateSnapshot={};for(let seat=0;seat<4;seat++){
  const held=heldForSeat(duel,seat as MimicSeat);
  result[String(seat)]={deck:held.deck.map(c=>c.uid),hand:held.hand.map(c=>c.uid)};
 }return result;
}
function assertNoPrivateChange(before:PrivateSnapshot,duel:TagDuel):void{
 if(JSON.stringify(before)!==JSON.stringify(privateSnapshot(duel)))throw new Error('O adapter alterou uma mão/deck privado sem autorização.');
}
function assertPrivateDraw(before:PrivateSnapshot,duel:TagDuel,seat:MimicSeat,count:number):void{
 const after=privateSnapshot(duel);
 for(let i=0;i<4;i++){
  const key=String(i),old=before[key],now=after[key];
  if(i!==seat){if(JSON.stringify(old)!==JSON.stringify(now))throw new Error('Draw vazou para outro assento privado.');continue;}
  if(now.hand.length!==old.hand.length+count||now.deck.length!==old.deck.length-count||
   JSON.stringify(now.hand.slice(0,old.hand.length))!==JSON.stringify(old.hand)||
   JSON.stringify(now.hand.slice(old.hand.length))!==JSON.stringify(old.deck.slice(0,count))||
   JSON.stringify(now.deck)!==JSON.stringify(old.deck.slice(count)))
   throw new Error('Draw não veio do topo do Deck privado do representante ativo.');
 }
}
function assertPrivateMove(before:PrivateSnapshot,duel:TagDuel,seat:MimicSeat,zone:'hand'|'deck',uid:string):void{
 const after=privateSnapshot(duel);
 for(let i=0;i<4;i++){
  const key=String(i),old=before[key],now=after[key];
  if(i!==seat){if(JSON.stringify(old)!==JSON.stringify(now))throw new Error('Invocação acessou a mão/deck de outro assento.');continue;}
  const expected={deck:old.deck.filter(id=>zone!=='deck'||id!==uid),hand:old.hand.filter(id=>zone!=='hand'||id!==uid)};
  if(JSON.stringify(expected)!==JSON.stringify(now))throw new Error('Invocação não moveu exatamente a carta escolhida da zona privada.');
 }
}
function finish(s:DuelState,winner:number|null,reason:string):void{
 s.phase='finished';s.winner=winner===null?null:s.players[winner].id;s.reason=reason;s.chain=[];
 s.pending={kind:'none'};s.pendingNegated=false;s.choice=undefined;s.handFlow=undefined;
 s.graveTriggers=[];s.summonTriggers=[];s.triggerBuild=undefined;s.chainRoot=undefined;
 s.afterMonsterEffect=undefined;s.battleFlip=undefined;s.damageStep=undefined;
}
function checkLP(s:DuelState):void{
 const loser=s.players.findIndex(p=>p.lp<=0);if(loser>=0)finish(s,1-loser,'PV esgotados.');
}
const economicServices:EconomicServices={finish,checkLP};
function duplicate(session:DarkMimicSession,event:{eventId:string}):DarkMimicResult|undefined{
 const old=session.receipts[event.eventId];if(!old)return;
 if(old.fingerprint!==fingerprint(event))throw new Error('Replay Dark Mimic reutilizou ID com payload diferente.');
 return {...JSON.parse(JSON.stringify(old.result)),status:'duplicate',replayed:true,originalStatus:old.result.status};
}
function validEvent(session:DarkMimicSession,event:{eventId:string;sequence:number;turn:number},current=false,activeSeat?:number):void{
 validId(event?.eventId,'Evento');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||(activeSeat!==undefined&&!validSeat(activeSeat)))throw new Error('Evento Dark Mimic inválido ou fora de sequência.');
 if(current&&(event.turn!==session.duel.core.turn||activeSeat!==session.duel.cursor||
  session.duel.core.current!==activeSeat%2||session.duel.active[activeSeat%2]!==activeSeat||session.duel.core.turnEnding))
  throw new Error('Evento fora do assento/turno ativo.');
}
function result(eventId:string,activationEventId:string,kind:DarkMimicResult['kind'],cardUid:string,
 status:DarkMimicResult['status'],activeSeat:MimicSeat,drawCount?:number):DarkMimicResult{
 return {eventId,activationEventId,kind,cardUid,status,activeSeat,...(drawCount===undefined?{}:{drawCount}),replayed:false};
}
function commit(session:DarkMimicSession,event:{eventId:string;sequence:number},activationEventId:string,
 value:DarkMimicResult):DarkMimicResult{
 session.lastSequence=event.sequence;delete session.pending[activationEventId];session.completed[activationEventId]=event.eventId;
 session.receipts[event.eventId]={fingerprint:fingerprint(event),result:JSON.parse(JSON.stringify(value))};
 assertSession(session);return JSON.parse(JSON.stringify(value));
}
function drawForTeam(session:DarkMimicSession,team:MimicTeam,count:1|2):'drawn'|'deck-out'{
 const ok=drawCards(session.duel.core,team,count,economicServices);synchronizeCardLifetimes(session.duel.core);
 return ok?'drawn':session.duel.core.phase==='finished'?'deck-out':'drawn';
}
export function createDarkMimicSession(input:TagDuel,lookup:DarkMimicLookup=defaultDarkMimicLookup,
 isNegated:DarkMimicNegationCheck=monsterEffectsNegated,metadata?:Partial<DarkMimicMetadata>):DarkMimicSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consulta Dark Mimic inválida.');
 assertDarkMimicRules(input);assertDuelRandom(input.core.random);
 const duel=JSON.parse(JSON.stringify(input)) as TagDuel;
 // JSON cloning breaks the shared aliases that TagDuel keeps between its public
 // coordinator and DuelState.teamRotation. Rebind them before any private-zone
 // mutation, or an inactive member's card remains duplicated in the serialized
 // coordinator and is rejected by duel integrity.
 if(duel.mode==='tag-classic'&&duel.core.teamRotation){
  duel.core.teamRotation.active=duel.active;
  duel.core.teamRotation.cursor=duel.cursor;
  duel.core.teamRotation.reserves=duel.reserves as any;
 }
 const session:DarkMimicSession={duel,lookup,isNegated,
  lastSequence:metadata?.lastSequence??0,usedStandby:metadata?.usedStandby??Object.create(null),
  summonedByLv1:metadata?.summonedByLv1??Object.create(null),pending:metadata?.pending??Object.create(null),
  receipts:metadata?.receipts??Object.create(null),completed:metadata?.completed??Object.create(null)};
 assertSession(session);return session;
}
export function snapshotDarkMimicMetadata(session:DarkMimicSession):DarkMimicMetadata{
 assertSession(session);return JSON.parse(JSON.stringify({lastSequence:session.lastSequence,usedStandby:session.usedStandby,
  summonedByLv1:session.summonedByLv1,pending:session.pending,receipts:session.receipts,completed:session.completed}));
}
/** FLIP: draw 1. The draw belongs to the active representative of the controller's team. */
export function prepareDarkMimicFlip(session:DarkMimicSession,event:MimicFlipEvent):FlipPlan|undefined{
 assertSession(session);const prior=session.pending[event.eventId],fp=fingerprint(event);
 if(prior){if(prior.kind!=='flip-draw'||prior.fingerprint!==fp)throw new Error('Flip reutilizado com payload diferente.');return JSON.parse(JSON.stringify(prior));}
 if(Object.hasOwn(session.completed,event.eventId))throw new Error('Flip já resolvido.');
 validEvent(session,event);validId(event.sourceUid,'Fonte');
 if(event.turn!==session.duel.core.turn)throw new Error('Flip fora do turno atual.');
 const found=findMonster(session.duel,event.sourceUid);session.lastSequence=event.sequence;
 if(!found||!found.monster.faceUp||effectOf(session,found.monster)!=='dark-mimic-lv1'||
  session.isNegated(session.duel.core,event.sourceUid)){assertSession(session);return undefined;}
 const activeSeat=session.duel.active[found.team] as MimicSeat;
 const plan:FlipPlan={kind:'flip-draw',eventId:event.eventId,sourceUid:event.sourceUid,team:found.team,
  activeSeat,turn:event.turn,fingerprint:fp};
 session.pending[event.eventId]=plan;assertSession(session);return JSON.parse(JSON.stringify(plan));
}
export function resolveDarkMimicFlip(session:DarkMimicSession,event:MimicFlipResolution):DarkMimicResult{
 assertSession(session);const cached=duplicate(session,event);if(cached)return cached;
 validEvent(session,event,false,event.activeSeat);validId(event.activationEventId,'Ativação');
 const plan=session.pending[event.activationEventId];if(!plan||plan.kind!=='flip-draw')throw new Error('Ativação FLIP inexistente.');
 const beforeInv=inventorySnapshot(session.duel),beforePrivate=privateSnapshot(session.duel);
 let status:DarkMimicResult['status']='drawn-1';
 if(event.effectNegated===true)status='effect-negated';
 else if(plan.turn!==event.turn||plan.activeSeat!==event.activeSeat||session.duel.core.turn!==plan.turn||
  session.duel.active[plan.team]!==plan.activeSeat)status='active-seat-changed';
 else if(session.isNegated(session.duel.core,plan.sourceUid))status='source-negated';
 else status=drawForTeam(session,plan.team,1)==='drawn'?'drawn-1':'deck-out';
 const value=result(event.eventId,event.activationEventId,'flip-draw',plan.sourceUid,status,event.activeSeat,
  status==='drawn-1'?1:undefined),committed=commit(session,event,event.activationEventId,value);
 assertInventoryUnchanged(beforeInv,session.duel);
 assertPrivateDraw(beforePrivate,session.duel,plan.activeSeat,status==='drawn-1'?1:0);
 return committed;
}
/** Standby cost is paid immediately; LV3 is selected only from the active seat's private hand/deck at resolution. */
export function prepareDarkMimicStandby(session:DarkMimicSession,event:MimicStandbyEvent):StandbyPlan{
 assertSession(session);const prior=session.pending[event.eventId],fp=fingerprint(event);
 if(prior){if(prior.kind!=='standby-summon'||prior.fingerprint!==fp)throw new Error('Standby reutilizado com payload diferente.');return JSON.parse(JSON.stringify(prior));}
 if(Object.hasOwn(session.completed,event.eventId))throw new Error('Standby já resolvido.');
 validEvent(session,event,true,event.activeSeat);validId(event.sourceUid,'Fonte');
 if(event.phase!=='standby'||session.duel.core.phase!=='main')throw new Error('Efeito exige a Standby Phase.');
 const team=event.activeSeat%2 as MimicTeam,found=findMonster(session.duel,event.sourceUid);
 if(!found||found.team!==team||!found.monster.faceUp||effectOf(session,found.monster)!=='dark-mimic-lv1'||
  session.isNegated(session.duel.core,event.sourceUid))throw new Error('Dark Mimic LV1 não está face-up e ativo.');
 if(session.usedStandby[event.sourceUid]===event.turn)throw new Error('Efeito de Standby já usado neste turno.');
 const ownerSeat=assertPhysicalOwner(session.duel,event.sourceUid,found.monster.owner);
 const beforeInv=inventorySnapshot(session.duel),beforePrivate=privateSnapshot(session.duel);
 if(!sendMonsterToGrave(session.duel.core,event.sourceUid,false,'tribute'))throw new Error('Custo de enviar LV1 ao Cemitério falhou.');
 session.usedStandby[event.sourceUid]=event.turn;session.lastSequence=event.sequence;
 const plan:StandbyPlan={kind:'standby-summon',eventId:event.eventId,sourceUid:event.sourceUid,team,
  activeSeat:event.activeSeat,turn:event.turn,ownerSeat,fingerprint:fp};
 session.pending[event.eventId]=plan;assertSession(session);
 assertInventoryUnchanged(beforeInv,session.duel);assertNoPrivateChange(beforePrivate,session.duel);
 return JSON.parse(JSON.stringify(plan));
}
export function resolveDarkMimicStandby(session:DarkMimicSession,event:MimicStandbyResolution):DarkMimicResult{
 assertSession(session);const cached=duplicate(session,event);if(cached)return cached;
 validEvent(session,event,false,event.activeSeat);validId(event.activationEventId,'Ativação');
 const plan=session.pending[event.activationEventId];if(!plan||plan.kind!=='standby-summon')throw new Error('Ativação de Standby inexistente.');
 const beforeInv=inventorySnapshot(session.duel),beforePrivate=privateSnapshot(session.duel);
 let status:DarkMimicResult['status']='no-target',summonedUid=plan.sourceUid;
 if(event.effectNegated===true)status='effect-negated';
 else if(plan.turn!==event.turn||plan.activeSeat!==event.activeSeat||session.duel.core.turn!==plan.turn||
  session.duel.cursor!==plan.activeSeat||session.duel.core.current!==plan.team||
  session.duel.active[plan.team]!==plan.activeSeat)status='active-seat-changed';
 else if(!event.targetUid||!event.sourceZone)status='no-target';
 else{
  validId(event.targetUid,'Alvo');
  if(event.sourceZone!=='hand'&&event.sourceZone!=='deck')throw new Error('Zona privada de Invocação inválida.');
  const held=heldForSeat(session.duel,plan.activeSeat),list=held[event.sourceZone],index=list.findIndex(c=>c.uid===event.targetUid&&isDarkMimicLv3(session,c.id));
  if(index<0||physicalSeat(event.targetUid)!==plan.activeSeat)status='no-target';
  else if(session.duel.core.players[plan.team].monsters.length>=3)status='no-zone';
  else{
   const [card]=list.splice(index,1),turn=session.duel.core.turn;
   const monster:Monster={...card,position:'atk',faceUp:true,entered:turn,lastSummonedTurn:turn,changed:turn,
    attacked:0,atkBoost:0,defBoost:0,owner:plan.team};
   session.duel.core.players[plan.team].monsters.push(monster);synchronizeCardLifetimes(session.duel.core);
   const binding=bindTarget(session.duel.core,card.uid);
   if(!binding||binding.zone!=='monsters')throw new Error('Vínculo do LV3 invocado ausente.');
   session.summonedByLv1[card.uid]={binding,sourceUid:plan.sourceUid,turn:plan.turn,controllerTeam:plan.team};
   summonedUid=card.uid;status='summoned';
  }
 }
 const value=result(event.eventId,event.activationEventId,'standby-summon',summonedUid,status,event.activeSeat),
  committed=commit(session,event,event.activationEventId,value);
 assertInventoryUnchanged(beforeInv,session.duel);
 if(status==='summoned')assertPrivateMove(beforePrivate,session.duel,plan.activeSeat,event.sourceZone!,event.targetUid!);
 else assertNoPrivateChange(beforePrivate,session.duel);
 return committed;
}
/** Capture the controller and LV1-origin flag before the host moves a battle-destroyed LV3 to the Graveyard. */
export function prepareDarkMimicBattleDestroyed(session:DarkMimicSession,event:MimicBattleDestroyedEvent):BattlePlan{
 assertSession(session);const prior=session.pending[event.eventId],fp=fingerprint(event);
 if(prior){if(prior.kind!=='battle-draw'||prior.fingerprint!==fp)throw new Error('Battle trigger reutilizado com payload diferente.');return JSON.parse(JSON.stringify(prior));}
 if(Object.hasOwn(session.completed,event.eventId))throw new Error('Battle trigger já resolvido.');
 validEvent(session,event);validId(event.sourceUid,'Fonte');
 if(event.turn!==session.duel.core.turn)throw new Error('Gatilho de batalha fora do turno atual.');
 if(event.battleDestroyed!==true||event.sentToGrave!==true)throw new Error('LV3 só compra quando destruído em batalha e enviado ao Cemitério.');
 const found=findMonster(session.duel,event.sourceUid);
 if(!found||effectOf(session,found.monster)!=='dark-mimic-lv3')throw new Error('Fonte não é Dark Mimic LV3 no campo.');
 const binding=bindTarget(session.duel.core,event.sourceUid);
 if(!binding||binding.zone!=='monsters')throw new Error('Vínculo de batalha LV3 ausente.');
 const origin=session.summonedByLv1[event.sourceUid];
 const fromLv1=!!origin&&origin.binding.epoch===binding.epoch&&targetBindingValid(session.duel.core,origin.binding);
 const activeSeat=session.duel.active[found.team] as MimicSeat,ownerSeat=assertPhysicalOwner(session.duel,event.sourceUid,found.monster.owner);
 delete session.summonedByLv1[event.sourceUid];session.lastSequence=event.sequence;
 const plan:BattlePlan={kind:'battle-draw',eventId:event.eventId,sourceUid:event.sourceUid,team:found.team,
  activeSeat,turn:event.turn,ownerSeat,drawCount:fromLv1?2:1,fingerprint:fp};
 session.pending[event.eventId]=plan;assertSession(session);return JSON.parse(JSON.stringify(plan));
}
export function resolveDarkMimicBattleDestroyed(session:DarkMimicSession,event:MimicBattleResolution):DarkMimicResult{
 assertSession(session);const cached=duplicate(session,event);if(cached)return cached;
 validEvent(session,event,false,event.activeSeat);validId(event.activationEventId,'Ativação');
 const plan=session.pending[event.activationEventId];if(!plan||plan.kind!=='battle-draw')throw new Error('Ativação de batalha inexistente.');
 const beforeInv=inventorySnapshot(session.duel),beforePrivate=privateSnapshot(session.duel);
 let status:DarkMimicResult['status']='drawn-1';
 if(event.effectNegated===true)status='effect-negated';
 else if(plan.turn!==event.turn||plan.activeSeat!==event.activeSeat||session.duel.core.turn!==plan.turn||
  session.duel.active[plan.team]!==plan.activeSeat)status='active-seat-changed';
 else status=drawForTeam(session,plan.team,plan.drawCount)==='drawn'?(plan.drawCount===2?'drawn-2':'drawn-1'):'deck-out';
 const value=result(event.eventId,event.activationEventId,'battle-draw',plan.sourceUid,status,event.activeSeat,
  status==='drawn-2'?2:status==='drawn-1'?1:undefined),committed=commit(session,event,event.activationEventId,value);
 assertInventoryUnchanged(beforeInv,session.duel);
 assertPrivateDraw(beforePrivate,session.duel,plan.activeSeat,status==='drawn-2'?2:status==='drawn-1'?1:0);
 return committed;
}
