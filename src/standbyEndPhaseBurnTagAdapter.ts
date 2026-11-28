import {createHash} from 'node:crypto';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {rulesFor,RULES_PROFILE} from './rulesProfile';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';

export const SOLAR_FLARE_DRAGON_ID='45985838';
export const SOLAR_FLARE_DRAGON_KONAMI_CID=5974;
export const BOWGANIAN_ID='52090844';
export const BOWGANIAN_KONAMI_CID=5687;

export type BurnTeam=0|1;
export type BurnSeat=0|1|2|3;
export type BurnPhase='standby'|'end';
export type BurnCardKind='solar-flare-dragon'|'bowganian';

export type BurnLookups=Readonly<{
 isSolarFlareDragon:(id:string)=>boolean;
 isBowganian:(id:string)=>boolean;
 isPyro:(id:string)=>boolean;
 isEffectNegated?:(state:TagDuel,uid:string)=>boolean;
}>;

export function createExactBurnLookups(
 isEffectNegated:(state:TagDuel,uid:string)=>boolean=()=>false
):BurnLookups{
 return {
  isSolarFlareDragon:id=>id===SOLAR_FLARE_DRAGON_ID,
  isBowganian:id=>id===BOWGANIAN_ID,
  isPyro:id=>id===SOLAR_FLARE_DRAGON_ID||getDuelCard(id)?.race==='Pyro',
  isEffectNegated
 };
}

export type BurnPhaseEvent=Readonly<{
 kind:'tag-burn-phase';
 eventId:string;
 sequence:number;
 turn:number;
 team:BurnTeam;
 seat:BurnSeat;
 phase:BurnPhase;
}>;

export type BurnPending=Readonly<{
 eventId:string;
 eventFingerprint:string;
 sequence:number;
 turn:number;
 phase:BurnPhase;
 cardKind:BurnCardKind;
 sourceUid:string;
 sourceCardId:string;
 sourceBinding:TargetBinding;
 controllerTeam:BurnTeam;
 targetTeam:BurnTeam;
 damage:number;
}>;

export type BurnProcessed=Readonly<{
 eventId:string;
 eventFingerprint:string;
 sequence:number;
 turn:number;
 phase:BurnPhase;
 cardKind:BurnCardKind;
 sourceUid:string|null;
 status:'no-trigger'|'already-used'|'damage'|'effect-negated'|'source-moved';
}>;

export type BurnLedger=Readonly<{
 version:1;
 lastSequence:number;
 pending:readonly BurnPending[];
 processed:readonly BurnProcessed[];
}>;

export type BurnCaptureResult=Readonly<{
 status:'scheduled'|'no-trigger'|'duplicate';
 ledger:BurnLedger;
 scheduled:number;
}>;

export type BurnResolutionWindow=Readonly<{
 kind:'tag-burn-resolution';
 eventId:string;
 sourceUid:string;
 turn:number;
 effectNegated?:boolean;
}>;

export type BurnResolutionResult=Readonly<{
 status:'damage'|'effect-negated'|'source-moved'|'duplicate';
 ledger:BurnLedger;
 damage:Readonly<{team:BurnTeam;amount:number}>|null;
}>;

const isTeam=(value:unknown):value is BurnTeam=>value===0||value===1;
const isSeat=(value:unknown):value is BurnSeat=>Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>256)throw new Error(label+' inválido.');
}

function ownerSeatOfUid(state:TagDuel,uid:string):BurnSeat{
 const match=/^m([0-3]):(.+)$/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário.');
 const seat=Number(match[1]) as BurnSeat;
 if(state.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao assento proprietário.');
 return seat;
}

function ownerSeatFromUid(uid:string):BurnSeat{
 const match=/^m([0-3]):(.+)$/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário.');
 return Number(match[1]) as BurnSeat;
}

function assertRules(state:TagDuel):void{
 if(!state||state.version!==1||state.mode!=='tag-classic'||!Array.isArray(state.members)||state.members.length!==4||
  !Array.isArray(state.active)||state.active.length!==2||!Number.isInteger(state.cursor)||state.cursor<0||state.cursor>3||
  !state.core||!Array.isArray(state.core.players)||state.core.players.length!==2||!state.core.teamRotation){
  throw new Error('Adapter de dano exige TagDuel clássico 2v2.');
 }
 assertTagDuel(state);
 const rules=rulesFor(state.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 for(const player of state.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones||player.backrow.length>RULES_PROFILE.spellTrapZones){
   throw new Error('Limite compartilhado 3+3 excedido; Field Zone permanece separada.');
  }
 }
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(state).filter(item=>item.entityKind!=='token')){
  const seat=ownerSeatOfUid(state,card.uid),info=getDuelCard(card.id);
  if(!info)throw new Error('Carta física sem metadata habilitado.');
  if(info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A mão pode ultrapassar seis durante a resolução; o limite só é aplicado na End Phase.
 synchronizeCardLifetimes(state.core);
}

function assertLookups(lookups:BurnLookups):void{
 if(!lookups||typeof lookups.isSolarFlareDragon!=='function'||typeof lookups.isBowganian!=='function'||
  typeof lookups.isPyro!=='function'||lookups.isEffectNegated!==undefined&&typeof lookups.isEffectNegated!=='function'){
  throw new Error('Lookups de dano recorrente inválidos.');
 }
}

function isNegated(state:TagDuel,uid:string,lookups:BurnLookups):boolean{
 return lookups.isEffectNegated?.(state,uid)??false;
}

function eventFingerprint(event:BurnPhaseEvent):string{
 return createHash('sha256').update(JSON.stringify([
  event.kind,event.eventId,event.sequence,event.turn,event.team,event.seat,event.phase
 ])).digest('hex');
}

function sourceKey(eventId:string,sourceUid:string|null):string{
 return eventId+'\\u0000'+(sourceUid??'__no-source__');
}

function assertLedger(ledger:BurnLedger):void{
 if(!ledger||ledger.version!==1||!Number.isSafeInteger(ledger.lastSequence)||ledger.lastSequence<0||
  !Array.isArray(ledger.pending)||ledger.pending.length>4096||
  !Array.isArray(ledger.processed)||ledger.processed.length>4096){
  throw new Error('Ledger de dano recorrente inválido.');
 }
 const keys=new Set<string>();
 for(const item of [...ledger.pending,...ledger.processed]){
  if(!item||typeof item.eventId!=='string'||!item.eventId||typeof item.eventFingerprint!=='string'||
   !/^[a-f0-9]{64}$/.test(item.eventFingerprint)||!Number.isSafeInteger(item.sequence)||item.sequence<1||
   item.sequence>ledger.lastSequence||!Number.isSafeInteger(item.turn)||item.turn<0||
   !['standby','end'].includes(item.phase)){
   throw new Error('Evento de dano recorrente inválido.');
  }
  const sourceUid=item.sourceUid;
  const key=sourceKey(item.eventId,sourceUid);
  if(keys.has(key))throw new Error('Evento de dano recorrente duplicado.');
  keys.add(key);
  if(sourceUid!==null)ownerSeatFromUid(sourceUid);
  if(item.cardKind!=='solar-flare-dragon'&&item.cardKind!=='bowganian'){
   throw new Error('Identidade de dano recorrente inválida.');
  }
 }
 for(const item of ledger.pending){
  if(!isTeam(item.controllerTeam)||!isTeam(item.targetTeam)||item.targetTeam===item.controllerTeam||
   !item.sourceCardId||item.sourceBinding.uid!==item.sourceUid||item.sourceBinding.zone!=='monsters'||
   !Number.isSafeInteger(item.sourceBinding.epoch)||item.sourceBinding.epoch<0||
   item.damage!==(item.cardKind==='solar-flare-dragon'?500:600)||
   item.phase!==(item.cardKind==='solar-flare-dragon'?'end':'standby')){
   throw new Error('Gatilho de dano pendente inválido.');
  }
 }
}

export function createBurnLedger():BurnLedger{
 return {version:1,lastSequence:0,pending:[],processed:[]};
}

function isCurrentPhysicalSeat(state:TagDuel,team:BurnTeam,seat:BurnSeat):boolean{
 const overflow=state.core.teamRotation?.overflowReturn;
 return state.cursor===seat&&state.core.current===team&&
  (state.active[team]===seat||overflow?.seat===seat&&overflow.team===team);
}

function phaseCardKind(phase:BurnPhase):BurnCardKind{
 return phase==='end'?'solar-flare-dragon':'bowganian';
}

/** Captures one physical Standby/End Phase event. Each face-up copy creates an
 * independent trigger; a team has shared LP/field but keeps four physical hands. */
export function captureBurnPhaseEvent(
 state:TagDuel,ledger:BurnLedger,event:BurnPhaseEvent,lookups:BurnLookups
):BurnCaptureResult{
 assertRules(state);assertLedger(ledger);assertLookups(lookups);
 if(!event||event.kind!=='tag-burn-phase')throw new Error('Evento de fase de dano inválido.');
 assertText(event.eventId,'ID do evento de dano');
 if(!Number.isSafeInteger(event.sequence)||event.sequence<1||
  !Number.isSafeInteger(event.turn)||event.turn!==state.core.turn||
  !isTeam(event.team)||!isSeat(event.seat)||!['standby','end'].includes(event.phase)||
  !isCurrentPhysicalSeat(state,event.team,event.seat)){
  throw new Error('Turno, equipe, assento físico ou fase do evento de dano inválido.');
 }
 const hash=eventFingerprint(event);
 const previous=[...ledger.pending,...ledger.processed].filter(item=>item.eventId===event.eventId);
 if(previous.length){
  if(previous.some(item=>item.eventFingerprint!==hash))throw new Error('Replay divergente de evento de dano.');
  return {status:'duplicate',ledger,scheduled:0};
 }
 if(event.sequence<=ledger.lastSequence)throw new Error('Sequência de evento de dano fora de ordem.');
 const cardKind=phaseCardKind(event.phase);
 const isSource=cardKind==='solar-flare-dragon'?lookups.isSolarFlareDragon:lookups.isBowganian;
 const damage=cardKind==='solar-flare-dragon'?500:600;
 const sources=state.core.players[event.team].monsters.filter(monster=>
  monster.faceUp&&isSource(monster.id)&&!isNegated(state,monster.uid,lookups)
 );
 const pending:BurnPending[]=[];
 let alreadyUsed=0;
 for(const monster of sources){
  const used=[...ledger.pending,...ledger.processed].some(item=>
   item.sourceUid===monster.uid&&item.turn===event.turn&&item.phase===event.phase
  );
  if(used){alreadyUsed++;continue;}
  const binding=bindTarget(state.core,monster.uid);
  if(!binding||binding.zone!=='monsters')continue;
  pending.push({
   eventId:event.eventId,eventFingerprint:hash,sequence:event.sequence,turn:event.turn,phase:event.phase,
   cardKind,sourceUid:monster.uid,sourceCardId:monster.id,sourceBinding:binding,
   controllerTeam:event.team,targetTeam:(1-event.team) as BurnTeam,damage
  });
 }
 if(!pending.length){
  const processed:BurnProcessed={
   eventId:event.eventId,eventFingerprint:hash,sequence:event.sequence,turn:event.turn,phase:event.phase,
   cardKind,sourceUid:null,status:alreadyUsed?'already-used':'no-trigger'
  };
  return {status:'no-trigger',ledger:{...ledger,lastSequence:event.sequence,processed:[...ledger.processed,processed]},scheduled:0};
 }
 return {status:'scheduled',ledger:{...ledger,lastSequence:event.sequence,pending:[...ledger.pending,...pending]},scheduled:pending.length};
}

/** Resolves one queued copy into a damage instruction for the authoritative host.
 * This adapter never mutates LP or inventory; the engine applies the returned plan. */
export function resolveBurnPhaseTrigger(
 state:TagDuel,ledger:BurnLedger,window:BurnResolutionWindow
):BurnResolutionResult{
 assertRules(state);assertLedger(ledger);
 if(!window||window.kind!=='tag-burn-resolution')throw new Error('Janela de resolução de dano inválida.');
 assertText(window.eventId,'ID da resolução de dano');assertText(window.sourceUid,'UID da resolução de dano');
 if(!Number.isSafeInteger(window.turn)||window.turn<0||window.turn!==state.core.turn){
  throw new Error('Resolução de dano fora do turno capturado.');
 }
 const processed=ledger.processed.find(item=>item.eventId===window.eventId&&item.sourceUid===window.sourceUid);
 if(processed)return {status:'duplicate',ledger,damage:null};
 const pending=ledger.pending.find(item=>item.eventId===window.eventId&&item.sourceUid===window.sourceUid);
 if(!pending)throw new Error('Gatilho de dano pendente não encontrado.');
 const source=state.core.players[pending.controllerTeam].monsters.find(monster=>monster.uid===pending.sourceUid);
 let status:BurnResolutionResult['status']='damage';
 if(!source||source.id!==pending.sourceCardId||!source.faceUp||!targetBindingValid(state.core,pending.sourceBinding))status='source-moved';
 else if(window.effectNegated===true)status='effect-negated';
 const nextPending=ledger.pending.filter(item=>!(item.eventId===window.eventId&&item.sourceUid===window.sourceUid));
 const nextProcessed:BurnProcessed={
  eventId:pending.eventId,eventFingerprint:pending.eventFingerprint,sequence:pending.sequence,turn:pending.turn,
  phase:pending.phase,cardKind:pending.cardKind,sourceUid:pending.sourceUid,status
 };
 const nextLedger:BurnLedger={...ledger,pending:nextPending,processed:[...ledger.processed,nextProcessed]};
 return {
  status,ledger:nextLedger,
  damage:status==='damage'?{team:pending.targetTeam,amount:pending.damage}:null
 };
}

/** Solar Flare Dragon is protected from attack only while its controller's
 * shared field contains another face-up Pyro monster. The source itself is excluded. */
export function solarFlareCanBeAttacked(
 state:TagDuel,targetUid:string,lookups:BurnLookups
):boolean{
 assertRules(state);assertLookups(lookups);assertText(targetUid,'UID do alvo de ataque');
 const controllerTeam=state.core.players.findIndex(player=>player.monsters.some(monster=>monster.uid===targetUid));
 if(controllerTeam<0)return true;
 const target=state.core.players[controllerTeam].monsters.find(monster=>monster.uid===targetUid);
 if(!target||!target.faceUp||!lookups.isSolarFlareDragon(target.id)||isNegated(state,target.uid,lookups))return true;
 return !state.core.players[controllerTeam].monsters.some(monster=>
  monster.uid!==targetUid&&monster.faceUp&&lookups.isPyro(monster.id)
 );
}
