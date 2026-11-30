import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {cleanEquips} from './classicEffects';
import {assertDuelRandom,randomIndex} from './duelRandom';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {CardRef,DuelState,Monster} from './duelEngine';

export const SPIRIT_REAPER_ID='23205979';
export const REAPER_ON_THE_NIGHTMARE_ID='85684223';
export const SPIRIT_REAPER_KONAMI_CID=5526;
export const REAPER_ON_THE_NIGHTMARE_KONAMI_CID=5528;
export type ReaperTeam=0|1;
export type ReaperSeat=0|1|2|3;
export type ReaperEffect='spirit-reaper'|'reaper-on-the-nightmare';
export type ReaperDefinition={kind:'monster';effect:ReaperEffect};
export type ReaperLookup=(id:string)=>ReaperDefinition|undefined;
export type ReaperNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type ReaperEffectSourceKind='spell'|'trap'|'effect-monster';
type Held={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type LocatedMonster={team:ReaperTeam;monster:Monster};
type PrivateHands=Record<string,string[]>;
type Receipt={fingerprint:string;result:ReaperResult};
type DirectPlan={kind:'direct-damage';eventId:string;sourceUid:string;team:ReaperTeam;activeSeat:ReaperSeat;
 opponentTeam:ReaperTeam;opponentSeat:ReaperSeat;turn:number;sourceOwnerSeat:ReaperSeat;
 sourceBinding:TargetBinding;fingerprint:string};
type TargetPlan={kind:'targeted-effect';eventId:string;targetUid:string;team:ReaperTeam;activeSeat:ReaperSeat;
 turn:number;targetOwnerSeat:ReaperSeat;sourceKind:ReaperEffectSourceKind;targetBinding:TargetBinding;fingerprint:string};
type PendingPlan=DirectPlan|TargetPlan;

export type ReaperDirectDamageEvent={eventId:string;sequence:number;turn:number;activeSeat:ReaperSeat;sourceUid:string;
 damageToTeam:ReaperTeam;damageKind:'battle'|'effect';directAttack:boolean;amount:number};
export type ReaperDirectDamageResolution={eventId:string;activationEventId:string;sequence:number;turn:number;
 activeSeat:ReaperSeat;effectNegated?:boolean};
export type ReaperTargetedEffectEvent={eventId:string;sequence:number;turn:number;activeSeat:ReaperSeat;
 targetUid:string;sourceKind:ReaperEffectSourceKind};
export type ReaperTargetedEffectResolution={eventId:string;activationEventId:string;sequence:number;turn:number;
 activeSeat:ReaperSeat;effectResolved:boolean;effectNegated?:boolean};
export type ReaperResult={eventId:string;activationEventId:string;kind:'direct-damage'|'targeted-effect';cardUid:string;
 status:'random-discarded'|'no-op-empty-hand'|'effect-negated'|'source-lost'|'source-negated'|
 'opponent-seat-changed'|'active-seat-changed'|'effect-not-resolved'|'target-lost'|'target-face-down'|
 'target-negated'|'destroyed'|'duplicate';activeSeat:ReaperSeat;ownerSeat?:ReaperSeat;opponentSeat?:ReaperSeat;
 randomCounterBefore?:number;randomCounterAfter?:number;replayed:boolean;originalStatus?:ReaperResult['status']};
export type SpiritReaperFamilySession={duel:TagDuel;lookup:ReaperLookup;isNegated:ReaperNegationCheck;lastSequence:number;
 pending:Record<string,PendingPlan>;receipts:Record<string,Receipt>;completed:Record<string,string>};

const definitions:Readonly<Record<string,ReaperDefinition>>={
 [SPIRIT_REAPER_ID]:{kind:'monster',effect:'spirit-reaper'},
 [REAPER_ON_THE_NIGHTMARE_ID]:{kind:'monster',effect:'reaper-on-the-nightmare'}
};
export function defaultSpiritReaperFamilyLookup(id:string):ReaperDefinition|undefined{return definitions[id];}
const validTeam=(value:unknown):value is ReaperTeam=>value===0||value===1;
const validSeat=(value:unknown):value is ReaperSeat=>value===0||value===1||value===2||value===3;
function validId(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function physicalSeat(uid:string):ReaperSeat{
 const match=/^m([0-3]):/.exec(uid);if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as ReaperSeat;
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core||!Array.isArray(duel.core.players)||
  duel.core.players.length!==2||!Array.isArray(duel.active)||duel.active.length!==2||
  !Array.isArray(duel.members)||duel.members.length!==4||!duel.reserves||!duel.core.teamRotation||
  !Array.isArray(duel.core.chain))throw new Error('O adapter exige um TagDuel clássico 2v2 válido.');
}
function heldForSeat(duel:TagDuel,seat:ReaperSeat):Held{
 const team=seat%2;if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];if(!held)throw new Error('Zona privada do assento físico indisponível.');
 return held;
}
/** Invariants are checked against physical owners, not current controllers. */
export function assertSpiritReaperFamilyRules(duel:TagDuel):void{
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
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // Field Zone is independent; hands are not truncated until the End Phase.
}
function assertSession(session:SpiritReaperFamilySession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.isNegated!=='function'||!session.pending||!session.receipts||!session.completed||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  Object.keys(session.pending).length>128||Object.keys(session.receipts).length>4096||
  Object.keys(session.completed).length>4096)throw new Error('Sessão M734 inválida.');
 assertSpiritReaperFamilyRules(session.duel);assertDuelRandom(session.duel.core.random);
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');result.set(card.uid,card.id);
 }
 return result;
}
function assertInventoryUnchanged(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id))
  throw new Error('O adapter concedeu, removeu ou alterou uma carta física.');
}
function handsSnapshot(duel:TagDuel):PrivateHands{
 const result:PrivateHands={};for(let seat=0;seat<4;seat++)
  result[String(seat)]=heldForSeat(duel,seat as ReaperSeat).hand.map(card=>card.uid);
 return result;
}
function assertPrivateHands(before:PrivateHands,duel:TagDuel,allowedSeat?:ReaperSeat,oneDiscard=false):void{
 const after=handsSnapshot(duel);
 for(let seat=0;seat<4;seat++){
  const key=String(seat),old=before[key],current=after[key];
  if(oneDiscard&&seat===allowedSeat){
   const removed=old.filter(uid=>!current.includes(uid));
   if(removed.length!==1||current.length!==old.length-1||current.some(uid=>!old.includes(uid))||
    physicalSeat(removed[0])!==seat)throw new Error('O descarte não foi exatamente uma carta da mão privada do assento adversário ativo.');
  }else if(JSON.stringify(old)!==JSON.stringify(current))
   throw new Error('O adapter alterou uma mão privada não autorizada: '+seat+'.');
 }
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}}
 return found;
}
function assertPhysicalOwner(duel:TagDuel,uid:string,ownerTeam:number|undefined):ReaperSeat{
 const seat=physicalSeat(uid),team=duel.members[seat]?.team;
 if(team===undefined||team!==seat%2||ownerTeam!==undefined&&ownerTeam!==team)
  throw new Error('Proprietário físico incompatível com UID/controle.');
 return seat;
}
function assertEventBase(session:SpiritReaperFamilySession,
 event:{eventId:string;sequence:number;turn:number;activeSeat:ReaperSeat},
 requireCurrent:boolean,window?:'battle'):void{
 validId(event?.eventId,'Evento');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||event.sequence<=session.lastSequence||
  !Number.isSafeInteger(event.turn)||!validSeat(event.activeSeat))throw new Error('Evento M734 inválido ou fora de sequência.');
 const duel=session.duel,team=event.activeSeat%2;
 if(requireCurrent&&(event.turn!==duel.core.turn||event.activeSeat!==duel.cursor||
  duel.core.current!==team||duel.active[team]!==event.activeSeat||duel.core.turnEnding))
  throw new Error('Evento fora do assento/turno físico ativo.');
 if(window==='battle'&&duel.core.phase!=='battle'&&duel.core.resume!=='battle')
  throw new Error('Dano direto exige uma janela confirmada da Battle Phase.');
}
function duplicate(session:SpiritReaperFamilySession,event:{eventId:string}):ReaperResult|undefined{
 const previous=session.receipts[event.eventId];if(!previous)return;
 if(previous.fingerprint!==fingerprint(event))throw new Error('Replay M734 tentou reutilizar um ID com payload diferente.');
 return {...structuredClone(previous.result),status:'duplicate',replayed:true,originalStatus:previous.result.status};
}
function createResult(eventId:string,activationEventId:string,kind:ReaperResult['kind'],cardUid:string,
 status:ReaperResult['status'],activeSeat:ReaperSeat,extra:Partial<ReaperResult>={}):ReaperResult{
 return {eventId,activationEventId,kind,cardUid,status,activeSeat,replayed:false,...extra};
}
function commitResolution(session:SpiritReaperFamilySession,event:{eventId:string;sequence:number},
 activationEventId:string,result:ReaperResult):ReaperResult{
 session.lastSequence=event.sequence;delete session.pending[activationEventId];
 session.completed[activationEventId]=event.eventId;
 session.receipts[event.eventId]={fingerprint:fingerprint(event),result:structuredClone(result)};
 assertSession(session);return structuredClone(result);
}
function isFamilyMonster(session:SpiritReaperFamilySession,monster:Monster):ReaperEffect|undefined{
 const definition=session.lookup(monster.id);return definition?.kind==='monster'?definition.effect:undefined;
}
/** Both cards resist battle destruction only while face-up and their monster effects are active. */
export function isBattleIndestructible(session:SpiritReaperFamilySession,uid:string):boolean{
 assertSession(session);const found=findMonster(session.duel,uid);
 return !!found&&found.monster.faceUp&&!!isFamilyMonster(session,found.monster)&&!session.isNegated(session.duel.core,uid);
}
/** Spirit Reaper follows normal direct-attack eligibility; Reaper on the Nightmare bypasses monsters. */
export function canDeclareDirectAttack(session:SpiritReaperFamilySession,uid:string):boolean{
 assertSession(session);const found=findMonster(session.duel,uid);
 if(!found||!found.monster.faceUp||found.monster.position!=='atk'||session.isNegated(session.duel.core,uid))return false;
 const effect=isFamilyMonster(session,found.monster);
 if(effect==='reaper-on-the-nightmare')return true;
 if(effect==='spirit-reaper')return session.duel.core.players[1-found.team].monsters.length===0;
 return false;
}
export function createSpiritReaperFamilySession(input:TagDuel,lookup:ReaperLookup=defaultSpiritReaperFamilyLookup,
 isNegated:ReaperNegationCheck=monsterEffectsNegated):SpiritReaperFamilySession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consulta de cartas/negação inválida.');
 assertSpiritReaperFamilyRules(input);assertDuelRandom(input.core.random);
 const session:SpiritReaperFamilySession={duel:structuredClone(input),lookup,isNegated,lastSequence:0,
  pending:Object.create(null) as Record<string,PendingPlan>,receipts:Object.create(null) as Record<string,Receipt>,
  completed:Object.create(null) as Record<string,string>};
 assertSession(session);return session;
}
/** Captures positive direct battle damage. The host must call this after damage calculation. */
export function prepareDirectAttackDamage(session:SpiritReaperFamilySession,event:ReaperDirectDamageEvent):DirectPlan{
 assertSession(session);
 const eventFingerprint=fingerprint(event),prior=session.pending[event.eventId];
 if(prior){if(prior.kind!=='direct-damage'||prior.fingerprint!==eventFingerprint)
  throw new Error('Evento de dano direto reutilizado com payload diferente.');return structuredClone(prior);}
 if(Object.hasOwn(session.completed,event.eventId))throw new Error('Evento de dano direto já resolvido.');
 assertEventBase(session,event,true,'battle');validId(event.sourceUid,'Fonte');
 if(event.damageKind!=='battle'||event.directAttack!==true||!Number.isSafeInteger(event.amount)||
  event.amount<=0||!validTeam(event.damageToTeam))
  throw new Error('Somente dano de batalha positivo por ataque direto dispara o descarte.');
 const located=findMonster(session.duel,event.sourceUid),team=event.activeSeat%2 as ReaperTeam;
 if(!located||located.team!==team||event.damageToTeam===team||event.damageToTeam!==(1-team)||
  !located.monster.faceUp||located.monster.position!=='atk'||!isFamilyMonster(session,located.monster)||
  session.isNegated(session.duel.core,event.sourceUid))
  throw new Error('A fonte não é um Reaper face-up ativo que causou dano direto.');
 if(!canDeclareDirectAttack(session,event.sourceUid))
  throw new Error('A carta não pode declarar ataque direto contra o campo adversário atual.');
 const sourceOwnerSeat=assertPhysicalOwner(session.duel,event.sourceUid,located.monster.owner);
 const opponentTeam=(1-team) as ReaperTeam,opponentSeat=session.duel.active[opponentTeam] as ReaperSeat;
 const sourceBinding=bindTarget(session.duel.core,event.sourceUid);
 if(!sourceBinding||sourceBinding.zone!=='monsters')throw new Error('Vínculo de campo do Reaper ausente.');
 const plan:DirectPlan={kind:'direct-damage',eventId:event.eventId,sourceUid:event.sourceUid,team,
  activeSeat:event.activeSeat,opponentTeam,opponentSeat,turn:event.turn,sourceOwnerSeat,sourceBinding,
  fingerprint:eventFingerprint};
 session.pending[event.eventId]=plan;session.lastSequence=event.sequence;assertSession(session);
 return structuredClone(plan);
}
/** Uses only the opposing active seat's private hand and the persisted HMAC random stream. */
export function resolveDirectAttackDamage(session:SpiritReaperFamilySession,event:ReaperDirectDamageResolution):ReaperResult{
 assertSession(session);const cached=duplicate(session,event);if(cached)return cached;
 assertEventBase(session,event,false);validId(event.activationEventId,'Ativação');
 const plan=session.pending[event.activationEventId];
 if(!plan||plan.kind!=='direct-damage')throw new Error('Ativação de dano direto M734 inexistente.');
 if(Object.hasOwn(session.completed,event.activationEventId))throw new Error('Ativação M734 já consumida.');
 const duel=session.duel,beforeInventory=inventorySnapshot(duel),beforeHands=handsSnapshot(duel);
 const randomCounterBefore=duel.core.random!.counter;
 let status:ReaperResult['status']='random-discarded';
 if(event.effectNegated===true)status='effect-negated';
 else if(plan.turn!==event.turn||plan.activeSeat!==event.activeSeat||duel.core.turn!==plan.turn||
  duel.cursor!==plan.activeSeat||duel.core.current!==plan.team||duel.active[plan.team]!==plan.activeSeat)
  status='active-seat-changed';
 else if(duel.active[plan.opponentTeam]!==plan.opponentSeat)status='opponent-seat-changed';
 else{
  const source=findMonster(duel,plan.sourceUid);
  if(!source||source.team!==plan.team||!targetBindingValid(duel.core,plan.sourceBinding))status='source-lost';
  else if(!source.monster.faceUp||source.monster.position!=='atk')status='source-lost';
  else if(session.isNegated(duel.core,plan.sourceUid))status='source-negated';
  else{
   const held=heldForSeat(duel,plan.opponentSeat);
   if(held.hand.some(card=>physicalSeat(card.uid)!==plan.opponentSeat))
    throw new Error('A mão consultada não pertence ao assento adversário ativo.');
   if(!held.hand.length)status='no-op-empty-hand';
   else{
    const random=duel.core.random;assertDuelRandom(random);
    const [discarded]=held.hand.splice(randomIndex(random,held.hand.length),1);
    duel.core.players[plan.opponentTeam].grave.push(discarded);
    synchronizeCardLifetimes(duel.core);status='random-discarded';
   }
  }
 }
 const randomCounterAfter=duel.core.random!.counter;
 const result=createResult(event.eventId,event.activationEventId,'direct-damage',plan.sourceUid,status,event.activeSeat,
  {ownerSeat:plan.sourceOwnerSeat,opponentSeat:plan.opponentSeat,randomCounterBefore,randomCounterAfter});
 const committed=commitResolution(session,event,event.activationEventId,result);
 assertInventoryUnchanged(beforeInventory,duel);
 assertPrivateHands(beforeHands,duel,status==='random-discarded'?plan.opponentSeat:undefined,status==='random-discarded');
 return committed;
}
/** Called when a Spell, Trap or Effect Monster has selected a face-up Reaper as a target. */
export function prepareTargetedEffect(session:SpiritReaperFamilySession,event:ReaperTargetedEffectEvent):TargetPlan|undefined{
 assertSession(session);const eventFingerprint=fingerprint(event),prior=session.pending[event.eventId];
 if(prior){if(prior.kind!=='targeted-effect'||prior.fingerprint!==eventFingerprint)
  throw new Error('Evento de alvo M734 reutilizado com payload diferente.');return structuredClone(prior);}
 if(Object.hasOwn(session.completed,event.eventId))throw new Error('Evento de alvo M734 já resolvido.');
 assertEventBase(session,event,true);
 if(!['spell','trap','effect-monster'].includes(event.sourceKind))throw new Error('Tipo de efeito-alvo inválido.');
 validId(event.targetUid,'Alvo');
 const located=findMonster(session.duel,event.targetUid);session.lastSequence=event.sequence;
 if(!located||!located.monster.faceUp||!isFamilyMonster(session,located.monster)||
  session.isNegated(session.duel.core,event.targetUid)){assertSession(session);return undefined;}
 const targetOwnerSeat=assertPhysicalOwner(session.duel,event.targetUid,located.monster.owner);
 const targetBinding=bindTarget(session.duel.core,event.targetUid);
 if(!targetBinding||targetBinding.zone!=='monsters')throw new Error('Vínculo de alvo M734 ausente.');
 const plan:TargetPlan={kind:'targeted-effect',eventId:event.eventId,targetUid:event.targetUid,team:located.team,
  activeSeat:event.activeSeat,turn:event.turn,targetOwnerSeat,sourceKind:event.sourceKind,targetBinding,
  fingerprint:eventFingerprint};
 session.pending[event.eventId]=plan;assertSession(session);return structuredClone(plan);
}
/** Self-destruction occurs only after the targeting effect resolved and the same card stayed face-up. */
export function resolveTargetedEffect(session:SpiritReaperFamilySession,event:ReaperTargetedEffectResolution):ReaperResult{
 assertSession(session);const cached=duplicate(session,event);if(cached)return cached;
 assertEventBase(session,event,false);validId(event.activationEventId,'Ativação');
 const plan=session.pending[event.activationEventId];
 if(!plan||plan.kind!=='targeted-effect')throw new Error('Ativação de alvo M734 inexistente.');
 if(Object.hasOwn(session.completed,event.activationEventId))throw new Error('Ativação M734 já consumida.');
 const duel=session.duel,beforeInventory=inventorySnapshot(duel),beforeHands=handsSnapshot(duel);
 let status:ReaperResult['status']='destroyed';
 if(plan.turn!==event.turn||plan.activeSeat!==event.activeSeat||duel.core.turn!==plan.turn||
  duel.cursor!==plan.activeSeat||duel.core.current!==plan.activeSeat%2)status='active-seat-changed';
 else if(event.effectNegated===true)status='effect-negated';
 else if(event.effectResolved!==true)status='effect-not-resolved';
 else if(!targetBindingValid(duel.core,plan.targetBinding))status='target-lost';
 else{
  const target=findMonster(duel,plan.targetUid);
  if(!target||target.team!==plan.team)status='target-lost';
  else if(!target.monster.faceUp)status='target-face-down';
  else if(session.isNegated(duel.core,plan.targetUid))status='target-negated';
  else{
   const ownerSeat=assertPhysicalOwner(duel,plan.targetUid,target.monster.owner),ownerTeam=ownerSeat%2 as ReaperTeam;
   duel.core.players[target.team].monsters=duel.core.players[target.team].monsters.filter(card=>card.uid!==plan.targetUid);
   const ref:CardRef={uid:target.monster.uid,id:target.monster.id,
    ...(target.monster.properlySummoned===undefined?{}:{properlySummoned:target.monster.properlySummoned})};
   duel.core.players[ownerTeam].grave.push(ref);cleanEquips(duel.core);synchronizeCardLifetimes(duel.core);
  }
 }
 const result=createResult(event.eventId,event.activationEventId,'targeted-effect',plan.targetUid,status,event.activeSeat,
  {ownerSeat:plan.targetOwnerSeat});
 const committed=commitResolution(session,event,event.activationEventId,result);
 assertInventoryUnchanged(beforeInventory,duel);assertPrivateHands(beforeHands,duel);
 return committed;
}
