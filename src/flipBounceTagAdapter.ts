import type {CardRef,Monster} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {cleanEquips} from './classicEffects';
import {removeToken} from './tokens';

export const HANE_HANE_ID='07089711';
export const HANE_HANE_KONAMI_CID=4547;
export const PENGUIN_SOLDIER_ID='93920745';
export const PENGUIN_SOLDIER_KONAMI_CID=4608;

export type FlipBounceTeam=0|1;
export type FlipBounceSeat=0|1|2|3;
export type FlipBounceEffect='hane-hane'|'penguin-soldier';
export type FlipBounceLookup=(id:string)=>FlipBounceEffect|undefined;
type Team=FlipBounceTeam;
type Seat=FlipBounceSeat;
type Held={hand:CardRef[];extra?:CardRef[]};
type LocatedMonster={team:Team;card:Monster};

export type FlipBounceEvent=Readonly<{
 kind:'flip';
 eventId:string;
 activationId:string;
 actorSeat:Seat;
 sourceUid:string;
 targetUids:readonly string[];
}>;

export type FlipBounceTargetPlan=Readonly<{
 uid:string;
 cardId:string;
 binding:TargetBinding;
 ownerSeat:Seat|null;
 token:boolean;
}>;

export type FlipBouncePlan=Readonly<{
 eventId:string;
 activationId:string;
 actorSeat:Seat;
 actorTeam:Team;
 sourceUid:string;
 sourceCardId:string;
 sourceBinding:TargetBinding;
 sourceTeam:Team;
 effect:FlipBounceEffect;
 turn:number;
 cursorAtActivation:number;
 phaseAtActivation:TagDuel['core']['phase'];
 targets:readonly FlipBounceTargetPlan[];
}>;

export type FlipBounceReceipt=Readonly<{
 targetUid:string;
 ownerSeat:Seat|null;
 destination:'hand'|'extra'|'gone';
}>;

export type FlipBounceResolution=Readonly<{
 activationId:string;
 status:'returned'|'partial'|'no-valid-targets'|'activation-negated'|'effect-negated'|'duplicate';
 receipts:readonly FlipBounceReceipt[];
 replayed:boolean;
}>;

export type FlipBounceSession={
 duel:TagDuel;
 activations:Record<string,FlipBouncePlan>;
 pending:Record<string,FlipBouncePlan>;
 resolved:Record<string,FlipBounceResolution>;
 eventIds:Record<string,string>;
};

const isSeat=(v:unknown):v is Seat=>Number.isInteger(v)&&Number(v)>=0&&Number(v)<=3;
const isTeam=(v:unknown):v is Team=>v===0||v===1;

function assertId(v:unknown,label:string):asserts v is string{
 if(typeof v!=='string'||!v.trim()||v.length>128||!/^[a-zA-Z0-9:_-]+$/.test(v)){
  throw new Error(label+' inválido.');
 }
}

function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}

function assertClassicShape(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation){
  throw new Error('Flip bounce exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||
  duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física do TagDuel inconsistente.');
 }
}

function inventorySnapshot(duel:TagDuel):Map<string,string>{
 const result=new Map<string,string>();
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null||duel.members[seat]?.team!==seat%2||result.has(card.uid)){
   throw new Error('Identidade física sem proprietário verificável: '+card.uid);
  }
  result.set(card.uid,card.id);
 }
 return result;
}

function assertSameInventory(before:Map<string,string>,duel:TagDuel):void{
 const after=inventorySnapshot(duel);
 if(after.size!==before.size)throw new Error('Flip bounce alterou a quantidade de cartas físicas.');
 for(const [uid,id] of before){
  if(after.get(uid)!==id)throw new Error('Flip bounce alterou a identidade física: '+uid);
 }
}

export function assertFlipBounceRules(duel:TagDuel):void{
 assertClassicShape(duel);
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
 for(const held of Object.values(duel.reserves)){
  for(const card of held.extra??[])extraUids.add(card.uid);
 }
 for(const [uid,id] of inventorySnapshot(duel)){
  const seat=physicalSeat(uid);
  if(seat===null)throw new Error('Carta sem assento físico proprietário.');
  if(extraUids.has(uid)||getDuelCard(id)?.fusion)extra[seat]++;
  else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  }
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A Field Zone é independente das três Spell/Trap Zones. A mão só é verificada na End Phase.
}

function locateMonster(duel:TagDuel,uid:string):LocatedMonster|null{
 const found:LocatedMonster[]=[];
 for(const team of [0,1] as const){
  const card=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(card)found.push({team,card});
 }
 if(found.length>1)throw new Error('UID duplicado no campo durante Flip bounce.');
 return found[0]??null;
}

function ownerHolder(duel:TagDuel,seat:Seat):Held{
 const team=(seat%2) as Team;
 if(duel.active[team]===seat)return duel.core.players[team];
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Mão/Extra Deck privado do proprietário físico ausente.');
 return held;
}

function returnMonsterToOwner(duel:TagDuel,uid:string):{duel:TagDuel;receipt:FlipBounceReceipt}|undefined{
 const before=inventorySnapshot(duel);
 const next=structuredClone(duel);
 const located=locateMonster(next,uid);
 if(!located)return;
 const ownerSeat=physicalSeat(uid);
 if(located.card.entityKind==='token'){
  if(!removeToken(next.core,uid,'return'))return;
  cleanEquips(next.core);
  synchronizeCardLifetimes(next.core);
  assertTagDuel(next);
  assertSameInventory(before,next);
  return {duel:next,receipt:{targetUid:uid,ownerSeat,destination:'gone'}};
 }
 if(ownerSeat===null)throw new Error('Monstro sem proprietário físico identificável.');
 const ownerTeam=(ownerSeat%2) as Team;
 next.core.players[located.team].monsters=next.core.players[located.team].monsters.filter(card=>card.uid!==uid);
 const holder=ownerHolder(next,ownerSeat);
 const fusion=!!getDuelCard(located.card.id)?.fusion;
 const ref:CardRef={uid:located.card.uid,id:located.card.id};
 if(fusion){
  holder.extra??=[];
  holder.extra.push(ref);
 }else holder.hand.push(ref);
 cleanEquips(next.core);
 synchronizeCardLifetimes(next.core);
 assertTagDuel(next);
 assertSameInventory(before,next);
 return {duel:next,receipt:{targetUid:uid,ownerSeat,destination:fusion?'extra':'hand'}};
}

function defaultLookup(id:string):FlipBounceEffect|undefined{
 if(id===HANE_HANE_ID)return 'hane-hane';
 if(id===PENGUIN_SOLDIER_ID)return 'penguin-soldier';
 return undefined;
}

export function defaultFlipBounceEffect(id:string):FlipBounceEffect|undefined{return defaultLookup(id);}

function assertLookup(lookup:FlipBounceLookup):void{
 if(typeof lookup!=='function')throw new Error('Lookup Flip bounce inválido.');
}

function sameActivation(plan:FlipBouncePlan,event:FlipBounceEvent):boolean{
 return plan.eventId===event.eventId&&plan.activationId===event.activationId&&
  plan.actorSeat===event.actorSeat&&plan.sourceUid===event.sourceUid&&
  JSON.stringify(plan.targets.map(target=>target.uid))===JSON.stringify(event.targetUids);
}

function assertSession(session:FlipBounceSession):void{
 if(!session||!session.duel||!session.activations||!session.pending||!session.resolved||!session.eventIds){
  throw new Error('Sessão Flip bounce inválida.');
 }
 assertFlipBounceRules(session.duel);
}

export function createExactFlipBounceLookups():FlipBounceLookup{
 return id=>defaultLookup(id);
}

export function createFlipBounceAdapter(lookup:FlipBounceLookup=defaultLookup){
 assertLookup(lookup);

 function createSession(duel:TagDuel):FlipBounceSession{
  assertFlipBounceRules(duel);
  return {duel:structuredClone(duel),activations:{},pending:{},resolved:{},eventIds:{}};
 }

 function activateFlipBounce(session:FlipBounceSession,event:FlipBounceEvent):{status:'triggered'|'duplicate';plan:FlipBouncePlan}{
  assertSession(session);
  if(session.duel.core.phase==='finished')throw new Error('Duelo encerrado.');
  if(!event||event.kind!=='flip'||!isSeat(event.actorSeat)){
   throw new Error('Evento FLIP inválido.');
  }
  assertId(event.eventId,'ID do evento FLIP');
  assertId(event.activationId,'ID da ativação FLIP');
  assertId(event.sourceUid,'UID da fonte FLIP');
  if(!Array.isArray(event.targetUids)||event.targetUids.some(uid=>typeof uid!=='string'||!uid.trim())||
   new Set(event.targetUids).size!==event.targetUids.length){
   throw new Error('Lista de alvos FLIP inválida ou duplicada.');
  }

  const previous=session.activations[event.activationId];
  if(previous){
   if(!sameActivation(previous,event))throw new Error('ID de ativação FLIP reutilizado com fatos diferentes.');
   return {status:'duplicate',plan:previous};
  }
  const priorEvent=session.eventIds[event.eventId];
  if(priorEvent)throw new Error('Evento FLIP já consumido por outra ativação.');

  const source=locateMonster(session.duel,event.sourceUid);
  if(!source||!source.card.faceUp||lookup(source.card.id)===undefined){
   throw new Error('A fonte FLIP precisa estar face-up e pertencer à família admitida.');
  }
  const effect=lookup(source.card.id)!;
  const actorTeam=(event.actorSeat%2) as Team;
  if(source.team!==actorTeam||session.duel.active[actorTeam]!==event.actorSeat){
   throw new Error('O assento ativo da equipe controladora da fonte FLIP é inválido.');
  }
  if(monsterEffectsNegated(session.duel.core,event.sourceUid)){
   throw new Error('A fonte FLIP está com os efeitos negados e não pode ativar.');
  }
  const maxTargets=effect==='hane-hane'?1:2;
  if(event.targetUids.length<1||event.targetUids.length>maxTargets){
   throw new Error(effect==='hane-hane'?'Hane-Hane exige exatamente um alvo.':'Penguin Soldier exige um ou dois alvos.');
  }
  const sourceBinding=bindTarget(session.duel.core,event.sourceUid);
  if(!sourceBinding||sourceBinding.zone!=='monsters')throw new Error('Binding da fonte FLIP ausente.');
  const targets:FlipBounceTargetPlan[]=event.targetUids.map(uid=>{
   const located=locateMonster(session.duel,uid);
   if(!located)throw new Error('Alvo FLIP não está em uma Monster Zone.');
   const binding=bindTarget(session.duel.core,uid);
   if(!binding||binding.zone!=='monsters')throw new Error('Binding de alvo FLIP ausente.');
   const ownerSeat=physicalSeat(uid);
   if(located.card.entityKind!=='token'&&ownerSeat===null)throw new Error('Alvo FLIP sem proprietário físico.');
   if(ownerSeat!==null&&session.duel.members[ownerSeat]?.team!==ownerSeat%2){
    throw new Error('Proprietário físico do alvo FLIP inconsistente.');
   }
   return {uid,cardId:located.card.id,binding,ownerSeat,token:located.card.entityKind==='token'};
  });
  const plan:FlipBouncePlan=Object.freeze({
   eventId:event.eventId,activationId:event.activationId,actorSeat:event.actorSeat,actorTeam,
   sourceUid:event.sourceUid,sourceCardId:source.card.id,sourceBinding,sourceTeam:source.team,
   effect,turn:session.duel.core.turn,cursorAtActivation:session.duel.cursor,
   phaseAtActivation:session.duel.core.phase,targets
  });
  session.activations[event.activationId]=plan;
  session.pending[event.activationId]=plan;
  session.eventIds[event.eventId]=event.activationId;
  return {status:'triggered',plan};
 }

 function resolveFlipBounce(session:FlipBounceSession,activationId:string,options:{negatedActivation?:boolean;negatedEffect?:boolean}={}):FlipBounceResolution{
  assertSession(session);
  assertId(activationId,'ID da ativação FLIP');
  if(!options||options.negatedActivation!==undefined&&typeof options.negatedActivation!=='boolean'||
   options.negatedEffect!==undefined&&typeof options.negatedEffect!=='boolean'){
   throw new Error('Opções de negação FLIP inválidas.');
  }
  const previous=session.resolved[activationId];
  if(previous)return {...previous,status:'duplicate',replayed:true};
  const plan=session.pending[activationId];
  if(!plan)throw new Error('Ativação FLIP pendente não encontrada.');

  const receipts:FlipBounceReceipt[]=[];
  let status:FlipBounceResolution['status'];
  if(options.negatedActivation===true){
   status='activation-negated';
  }else{
   const sourceStillOnField=locateMonster(session.duel,plan.sourceUid)!==null;
   const sourceNegated=sourceStillOnField&&monsterEffectsNegated(session.duel.core,plan.sourceUid);
   if(options.negatedEffect===true||sourceNegated){
    status='effect-negated';
   }else{
    let skipped=0;
    for(const target of plan.targets){
     const current=locateMonster(session.duel,target.uid);
     if(!current||!targetBindingValid(session.duel.core,target.binding)){
      skipped++;
      continue;
     }
     const returned=returnMonsterToOwner(session.duel,target.uid);
     if(!returned){skipped++;continue;}
     session.duel=returned.duel;
     receipts.push(returned.receipt);
    }
    status=receipts.length===0?'no-valid-targets':skipped===0?'returned':'partial';
   }
  }
  delete session.pending[activationId];
  const result:FlipBounceResolution={activationId,status,receipts,replayed:false};
  session.resolved[activationId]=result;
  return result;
 }

 return {createSession,activateFlipBounce,resolveFlipBounce};
}

export function publicFlipBounceResolution(result:FlipBounceResolution):{
 status:FlipBounceResolution['status'];returnedCount:number;destinations:readonly {ownerSeat:Seat|null;destination:'hand'|'extra'|'gone'}[];
}{
 return {
  status:result.status,returnedCount:result.receipts.length,
  destinations:result.receipts.map(receipt=>({ownerSeat:receipt.ownerSeat,destination:receipt.destination}))
 };
}
