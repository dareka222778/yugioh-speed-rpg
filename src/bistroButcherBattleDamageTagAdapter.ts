import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const BISTRO_BUTCHER_ID='71107816';
export const BISTRO_BUTCHER_KONAMI_CID=4529;
export type BistroButcherTeam=0|1;
export type BistroButcherSeat=0|1|2|3;
export type BistroButcherLookup=(id:string)=>'bistro-butcher'|undefined;
export type BistroButcherNegationCheck=(duel:DuelState,uid:string)=>boolean;
type Team=BistroButcherTeam;
type Seat=BistroButcherSeat;
type LocatedMonster={team:Team;monster:Monster};

export type BistroButcherBattleDamageEvent=Readonly<{
 eventId:string;
 sequence:number;
 turn:number;
 activeSeat:Seat;
 attackerUid:string;
 defenderUid:string|null;
 damageToTeam:Team;
 damageKind:'battle'|'effect';
 amount:number;
}>;

export type BistroButcherPlan=Readonly<{
 eventId:string;
 sourceUid:string;
 sourceTeam:Team;
 sourceActiveSeat:Seat;
 opponentTeam:Team;
 opponentActiveSeat:Seat;
 turn:number;
 sequence:number;
 amount:2;
 mandatory:true;
 targeting:false;
 sourceBinding:TargetBinding;
 fingerprint:string;
}>;

export type BistroButcherResult=Readonly<{
 eventId:string;
 sourceUid:string;
 status:'drawn'|'partial-draw'|'deck-empty'|'activation-negated'|'effect-negated'|'active-seat-changed'|'duplicate';
 activeSeat:Seat;
 drawCount:number;
 deckOutPending:boolean;
 drawnUids:readonly string[];
 mandatory:true;
 targeting:false;
 replayed:boolean;
 originalStatus?:BistroButcherResult['status'];
}>;

export type BistroButcherPrepareResult=
 |Readonly<{status:'triggered'|'duplicate';plan:BistroButcherPlan}>
 |Readonly<{status:'not-triggered';reason:string}>;

type Receipt={fingerprint:string;result:BistroButcherResult};
export type BistroButcherSession={
 duel:TagDuel;
 lookup:BistroButcherLookup;
 isNegated:BistroButcherNegationCheck;
 lastSequence:number;
 seen:Record<string,string>;
 plans:Record<string,BistroButcherPlan>;
 pending:Record<string,BistroButcherPlan>;
 receipts:Record<string,Receipt>;
};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function isSeat(value:unknown):value is Seat{return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function fingerprint(event:BistroButcherBattleDamageEvent,sourceUid:string):string{
 return createHash('sha256').update(JSON.stringify([
  event.eventId,event.sequence,event.turn,event.activeSeat,event.attackerUid,event.defenderUid,
  event.damageToTeam,event.damageKind,event.amount,sourceUid
 ])).digest('hex');
}
function locate(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){
   if(found)throw new Error('UID duplicado entre as equipes.');
   found={team,monster};
  }
 }
 return found;
}
function defaultLookup(id:string):'bistro-butcher'|undefined{
 return id===BISTRO_BUTCHER_ID?'bistro-butcher':undefined;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation)throw new Error('The Bistro Butcher exige TagDuel clássico 2v2.');
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física 2v2 inconsistente.');
 }
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||
  rules.spellTrapZones!==3||rules.extraDeckMax!==5){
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
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[seat]++;
  else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  }
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco no assento '+seat+'.');
 }
 // A Field Zone é independente do limite 3+3; a mão só é verificada na End Phase.
}
function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  if(result.has(card.uid))throw new Error('UID físico duplicado.');
  result.set(card.uid,card.id);
 }
 return result;
}
function assertConserved(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size||[...before].some(([uid,id])=>after.get(uid)!==id)){
  throw new Error('A resolução do Bistro Butcher alterou ou concedeu inventário.');
 }
}
function assertSession(session:BistroButcherSession):void{
 if(!session||!session.duel||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||
  !session.seen||!session.plans||!session.pending||!session.receipts){
  throw new Error('Sessão The Bistro Butcher inválida.');
 }
 assertRules(session.duel);
}
function validateEvent(event:BistroButcherBattleDamageEvent):void{
 if(!event||!isSeat(event.activeSeat)||(event.damageToTeam!==0&&event.damageToTeam!==1)||
  (event.damageKind!=='battle'&&event.damageKind!=='effect')||
  !Number.isSafeInteger(event.sequence)||event.sequence<1||
  !Number.isSafeInteger(event.turn)||event.turn<1||
  !Number.isSafeInteger(event.amount)){
  throw new Error('Evento de dano de batalha inválido.');
 }
 assertText(event.eventId,'ID de evento');
 assertText(event.attackerUid,'UID atacante');
 if(event.defenderUid!==null)assertText(event.defenderUid,'UID defensor');
}
function validateActiveBattleSeat(duel:TagDuel,team:Team,seat:Seat,turn:number):void{
 if(duel.core.phase!=='battle'||duel.core.turn!==turn||duel.core.current!==team||
  duel.cursor!==seat||duel.active[team]!==seat||duel.core.teamRotation?.active[team]!==seat){
  throw new Error('Evento fora do turno/assento ativo do atacante.');
 }
}
function validateSequence(session:BistroButcherSession,event:BistroButcherBattleDamageEvent):void{
 if(event.sequence<=session.lastSequence||event.turn!==session.duel.core.turn){
  throw new Error('Evento The Bistro Butcher fora de sequência ou de turno.');
 }
}

export function createExactBistroButcherLookup():BistroButcherLookup{return id=>defaultLookup(id);}

export function createBistroButcherSession(input:TagDuel,lookup:BistroButcherLookup=defaultLookup,
 isNegated:BistroButcherNegationCheck=monsterEffectsNegated):BistroButcherSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consultas The Bistro Butcher inválidas.');
 assertRules(input);
 const session:BistroButcherSession={
  duel:structuredClone(input),lookup,isNegated,lastSequence:0,seen:Object.create(null),
  plans:Object.create(null),pending:Object.create(null),receipts:Object.create(null)
 };
 assertSession(session);
 return session;
}

/** Mandatory Trigger Effect after this face-up attacker inflicts positive battle damage. */
export function prepareBistroButcherDraw(session:BistroButcherSession,event:BistroButcherBattleDamageEvent,
 sourceUid:string):BistroButcherPrepareResult{
 assertSession(session);
 validateEvent(event);
 assertText(sourceUid,'UID do Bistro Butcher');
 if(event.damageKind!=='battle'||event.amount<=0)return {status:'not-triggered',reason:'not-positive-battle-damage'};
 const source=locate(session.duel,sourceUid),attacker=locate(session.duel,event.attackerUid);
 if(!source||!attacker||sourceUid!==event.attackerUid||attacker.monster.uid!==sourceUid){
  return {status:'not-triggered',reason:'source-did-not-inflict-damage'};
 }
 if(!source.monster.faceUp||source.monster.position!=='atk'){
  return {status:'not-triggered',reason:'source-not-face-up-attacker'};
 }
 if(session.lookup(source.monster.id)!=='bistro-butcher'){
  return {status:'not-triggered',reason:'source-is-not-bistro-butcher'};
 }
 if(session.isNegated(session.duel.core,sourceUid)){
  return {status:'not-triggered',reason:'source-effect-negated'};
 }
 const sourceTeam=source.team,opponentTeam=(1-sourceTeam) as Team;
 if(event.damageToTeam!==opponentTeam){
  return {status:'not-triggered',reason:'damage-was-not-inflicted-to-opponent'};
 }
 validateActiveBattleSeat(session.duel,sourceTeam,event.activeSeat,event.turn);
 if(event.defenderUid!==null&&event.defenderUid===sourceUid){
  throw new Error('Atacante e defensor não podem ser a mesma instância.');
 }
 const opponentActiveSeat=session.duel.active[opponentTeam];
 if(!isSeat(opponentActiveSeat)||opponentActiveSeat%2!==opponentTeam||
  session.duel.core.teamRotation?.active[opponentTeam]!==opponentActiveSeat){
  throw new Error('Assento físico ativo do oponente inválido.');
 }
 const sourceOwner=physicalSeat(source.monster.uid);
 if(sourceOwner===null||!session.duel.members[sourceOwner]){
  throw new Error('Proprietário físico do atacante não verificável.');
 }
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding)throw new Error('Vínculo físico do Bistro Butcher ausente.');
 const fp=fingerprint(event,sourceUid);
 const existing=session.plans[event.eventId];
 if(existing){
  if(existing.fingerprint!==fp)throw new Error('ID de evento reutilizado com fatos diferentes.');
  return {status:'duplicate',plan:existing};
 }
 if(session.seen[event.eventId]&&session.seen[event.eventId]!==fp){
  throw new Error('ID de evento reutilizado com payload divergente.');
 }
 validateSequence(session,event);
 const plan:BistroButcherPlan=Object.freeze({
  eventId:event.eventId,sourceUid,sourceTeam,sourceActiveSeat:event.activeSeat,
  opponentTeam,opponentActiveSeat,turn:event.turn,sequence:event.sequence,
  amount:2,mandatory:true,targeting:false,sourceBinding,fingerprint:fp
 });
 session.plans[event.eventId]=plan;
 session.pending[event.eventId]=plan;
 session.seen[event.eventId]=fp;
 session.lastSequence=event.sequence;
 assertSession(session);
 return {status:'triggered',plan};
}

/** Draws up to two cards into the opponent's active physical seat hand; overflow waits for End Phase. */
export function resolveBistroButcherDraw(session:BistroButcherSession,eventId:string,
 options:{negatedActivation?:boolean;negatedEffect?:boolean}={}):BistroButcherResult{
 assertSession(session);
 assertText(eventId,'ID de evento');
 if(!options||options.negatedActivation!==undefined&&typeof options.negatedActivation!=='boolean'||
  options.negatedEffect!==undefined&&typeof options.negatedEffect!=='boolean'){
  throw new Error('Opções de negação The Bistro Butcher inválidas.');
 }
 const cached=session.receipts[eventId];
 if(cached){
  return {...cached.result,status:'duplicate',drawCount:0,drawnUids:[],deckOutPending:false,replayed:true,originalStatus:cached.result.status};
 }
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Gatilho The Bistro Butcher não foi preparado.');
 const before=inventorySnapshot(session.duel);
 let status:BistroButcherResult['status']='drawn';
 let drawCount=0,deckOutPending=false;
 const drawnUids:string[]=[];
 if(options.negatedActivation===true)status='activation-negated';
 else if(options.negatedEffect===true)status='effect-negated';
 else if(session.duel.core.turn!==plan.turn||session.duel.core.phase!=='battle'||
  session.duel.cursor!==plan.sourceActiveSeat||session.duel.active[plan.sourceTeam]!==plan.sourceActiveSeat||
  session.duel.core.current!==plan.sourceTeam||
  session.duel.active[plan.opponentTeam]!==plan.opponentActiveSeat||
  session.duel.core.teamRotation?.active[plan.opponentTeam]!==plan.opponentActiveSeat){
  status='active-seat-changed';
 }else{
  const opponent=session.duel.core.players[plan.opponentTeam];
  while(drawCount<plan.amount&&opponent.deck.length>0){
   const next=opponent.deck[0];
   if(physicalSeat(next.uid)!==plan.opponentActiveSeat){
    throw new Error('A compra tentaria expor o Deck privado de outro assento.');
   }
   const card=opponent.deck.shift()!;
   opponent.hand.push(card);
   drawnUids.push(card.uid);
   drawCount++;
  }
  deckOutPending=drawCount<plan.amount;
  if(drawCount===0)status='deck-empty';
  else if(drawCount<plan.amount)status='partial-draw';
  synchronizeCardLifetimes(session.duel.core);
 }
 delete session.pending[eventId];
 const result:BistroButcherResult={
  eventId,sourceUid:plan.sourceUid,status,activeSeat:plan.opponentActiveSeat,
  drawCount,deckOutPending,drawnUids,mandatory:true,targeting:false,replayed:false
 };
 session.receipts[eventId]={fingerprint:plan.fingerprint,result:structuredClone(result)};
 assertSession(session);
 assertConserved(before,session.duel);
 return result;
}

export function publicBistroButcherResult(result:BistroButcherResult):{
 status:BistroButcherResult['status'];activeSeat:Seat;drawCount:number;deckOutPending:boolean;
 mandatory:true;targeting:false;replayed:boolean;
}{
 return {status:result.status,activeSeat:result.activeSeat,drawCount:result.drawCount,
  deckOutPending:result.deckOutPending,mandatory:true,targeting:false,replayed:result.replayed};
}
