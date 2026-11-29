import {createHash} from 'node:crypto';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {bindTarget,synchronizeCardLifetimes,targetBindingValid,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {atk as duelAtk} from './duelEngine';

export const AQUA_SPIRIT_ID='40916023';
export const AQUA_SPIRIT_KONAMI_CID=5253;
export const THE_ROCK_SPIRIT_ID='76305638';
export const THE_ROCK_SPIRIT_KONAMI_CID=5254;
export const GARUDA_THE_WIND_SPIRIT_ID='12800777';
export const GARUDA_THE_WIND_SPIRIT_KONAMI_CID=5255;
export const SPIRIT_OF_FLAMES_ID='13522325';
export const SPIRIT_OF_FLAMES_KONAMI_CID=5252;

export type SpiritTeam=0|1;
export type SpiritSeat=0|1|2|3;
export type SpiritAttribute='WATER'|'EARTH'|'WIND'|'FIRE';
export type SpiritEffect='aqua-position'|'rock-opponent-battle-boost'|'garuda-end-position'|'flames-own-battle-boost';
export type SpiritDefinition=Readonly<{id:string;name:string;attribute:SpiritAttribute;effect:SpiritEffect}>;
export type SpiritLookup=(id:string)=>SpiritDefinition|undefined;
type Monster=TagDuel['core']['players'][number]['monsters'][number];
type Card=TagDuel['core']['players'][number]['grave'][number];
type PrivateZones={deck:Card[];hand:Card[];extra?:Card[]};

export const ATTRIBUTE_SPIRITS:readonly SpiritDefinition[]=Object.freeze([
 {id:AQUA_SPIRIT_ID,name:'Aqua Spirit',attribute:'WATER',effect:'aqua-position'},
 {id:THE_ROCK_SPIRIT_ID,name:'The Rock Spirit',attribute:'EARTH',effect:'rock-opponent-battle-boost'},
 {id:GARUDA_THE_WIND_SPIRIT_ID,name:'Garuda the Wind Spirit',attribute:'WIND',effect:'garuda-end-position'},
 {id:SPIRIT_OF_FLAMES_ID,name:'Spirit of Flames',attribute:'FIRE',effect:'flames-own-battle-boost'}
]);

export function createExactAttributeSpiritLookup():SpiritLookup{
 const byId=new Map(ATTRIBUTE_SPIRITS.map(card=>[card.id,card]));
 return id=>byId.get(id);
}

export type SpiritSummonResult=Readonly<{
 status:'summoned'|'summon-negated'|'no-space';
 state:TagDuel;
 sourceUid:string;
 summonedUid:string|null;
 banishedCostUid:string|null;
 graveUid:string|null;
 sequence:number;
 replayed:boolean;
}>;

export type SpiritPositionWindow='opponent-standby'|'opponent-end';
export type SpiritPositionEvent=Readonly<{
 eventId:string;
 sequence:number;
 turn:number;
 window:SpiritPositionWindow;
 activeTeam:SpiritTeam;
 activeSeat:SpiritSeat;
 sourceUid:string;
 sourceBinding:TargetBinding;
 targetUid:string;
 targetBinding:TargetBinding;
 effectNegated?:boolean;
}>;

export type SpiritPositionResult=Readonly<{
 status:'changed'|'effect-negated'|'no-target'|'already-used';
 state:TagDuel;
 sourceUid:string;
 targetUid:string;
 position:'atk'|'def'|null;
 lockedThrough:number|null;
 sequence:number;
 replayed:boolean;
}>;

type StoredReceipt={fingerprint:string;sequence:number;summary:Record<string,unknown>};
export type AttributeSpiritSession={
 duel:TagDuel;
 lookup:SpiritLookup;
 isNegated:(state:TagDuel,uid:string)=>boolean;
 lastSequence:number;
 receipts:Map<string,StoredReceipt>;
};

const isTeam=(value:unknown):value is SpiritTeam=>value===0||value===1;
const isSeat=(value:unknown):value is SpiritSeat=>Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;
const validId=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9:_-]{1,100}$/.test(value);

function assertClassicShape(state:TagDuel):void{
 if(!state||state.version!==1||state.mode!=='tag-classic'||!Array.isArray(state.members)||state.members.length!==4||
  !Array.isArray(state.active)||state.active.length!==2||!Number.isInteger(state.cursor)||state.cursor<0||state.cursor>3||
  !state.core||!Array.isArray(state.core.players)||state.core.players.length!==2||!state.core.teamRotation){
  throw new Error('Adapter Attribute Spirit exige TagDuel clássico 2v2.');
 }
 assertTagDuel(state);
 const rotation=state.core.teamRotation;
 if(rotation.cursor!==state.cursor||rotation.active[0]!==state.active[0]||rotation.active[1]!==state.active[1]||
  state.core.current!==state.cursor%2||
  state.active[state.cursor%2]!==state.cursor&&
   !(rotation.overflowReturn?.seat===state.cursor&&rotation.overflowReturn.team===state.cursor%2)){
  throw new Error('Rotação física do TagDuel inconsistente.');
 }
}

function ownerSeatOfUid(state:TagDuel,uid:string):SpiritSeat{
 const match=/^m([0-3]):(.+)$/.exec(uid);
 if(!match)throw new Error('UID físico sem assento proprietário verificável.');
 const seat=Number(match[1]) as SpiritSeat;
 if(state.members[seat]?.team!==seat%2)throw new Error('UID físico não corresponde ao proprietário do assento.');
 return seat;
}

function holder(state:TagDuel,seat:SpiritSeat):PrivateZones{
 const team=seat%2;
 if(state.active[team]===seat)return state.core.players[team];
 const held=state.reserves[String(seat)];
 if(!held)throw new Error('Reserva privada do assento ausente.');
 return held;
}

function findMonster(state:TagDuel,uid:string):{monster:Monster;team:SpiritTeam}|undefined{
 for(const team of [0,1] as const){
  const monster=state.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster)return {monster,team};
 }
 return undefined;
}

function inventorySnapshot(state:TagDuel):string[]{
 return tagInventory(state).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}

function privateSnapshot(state:TagDuel){
 return [0,1,2,3].map(seat=>{
  const zones=holder(state,seat as SpiritSeat);
  return {
   hand:zones.hand.map(card=>card.uid+'|'+card.id).sort(),
   deck:zones.deck.map(card=>card.uid+'|'+card.id).sort(),
   extra:(zones.extra??[]).map(card=>card.uid+'|'+card.id).sort()
  };
 });
}

function assertPrivateConservation(before:ReturnType<typeof privateSnapshot>,after:TagDuel,seat:SpiritSeat,sourceUid:string):void{
 const next=privateSnapshot(after);
 for(let index=0;index<4;index++){
  const expectedHand=index===seat?before[index].hand.filter(value=>!value.startsWith(sourceUid+'|')):before[index].hand;
  if(JSON.stringify(expectedHand)!==JSON.stringify(next[index].hand)||
   JSON.stringify(before[index].deck)!==JSON.stringify(next[index].deck)||
   JSON.stringify(before[index].extra)!==JSON.stringify(next[index].extra)){
   throw new Error('O procedimento alterou uma mão, Deck ou Extra Deck privado que não lhe pertence.');
  }
 }
}

export function assertAttributeSpiritRules(state:TagDuel):void{
 assertClassicShape(state);
 const rules=rulesFor(state.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 for(const player of state.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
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
 // A mão pode ultrapassar seis durante o turno; a conferência é somente na End Phase.
}

function assertLookup(lookup:SpiritLookup):void{
 if(typeof lookup!=='function')throw new Error('Lookup Attribute Spirit inválido.');
}

function fingerprint(value:unknown):string{
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function replay<T extends {state:TagDuel;sequence:number;replayed:boolean}>(
 session:AttributeSpiritSession,eventId:string,hash:string
):T|undefined{
 const previous=session.receipts.get(eventId);
 if(!previous)return undefined;
 if(previous.fingerprint!==hash)throw new Error('ID de evento reutilizado com conteúdo diferente.');
 return {...previous.summary,state:session.duel,sequence:previous.sequence,replayed:true} as T;
}

function store<T extends {state:TagDuel;sequence:number;replayed:boolean}>(
 session:AttributeSpiritSession,eventId:string,hash:string,summary:T
):T{
 session.lastSequence++;
 const stored={...summary,sequence:session.lastSequence,replayed:false};
 const {state:_,...plain}=stored;
 session.receipts.set(eventId,{fingerprint:hash,sequence:session.lastSequence,summary:plain});
 return stored;
}

export function createAttributeSpiritSession(
 input:TagDuel,lookup:SpiritLookup=createExactAttributeSpiritLookup(),
 isNegated:(state:TagDuel,uid:string)=>boolean=(state,uid)=>monsterEffectsNegated(state.core,uid)
):AttributeSpiritSession{
 assertAttributeSpiritRules(input);assertLookup(lookup);
 return {duel:structuredClone(input),lookup,isNegated,lastSequence:0,receipts:new Map()};
}

export function isAttributeSpiritSpecialSummonOnly(id:string,lookup:SpiritLookup=createExactAttributeSpiritLookup()):boolean{
 assertLookup(lookup);return !!lookup(id);
}

export function assertAttributeSpiritNormalSummonForbidden(id:string,lookup:SpiritLookup=createExactAttributeSpiritLookup()):void{
 if(isAttributeSpiritSpecialSummonOnly(id,lookup))throw new Error('Attribute Spirit não pode ser Invocado por Invocação-Normal nem Baixado.');
}

export function specialSummonAttributeSpiritFromHand(
 session:AttributeSpiritSession,eventId:string,seat:SpiritSeat,candidateUid:string,costUid:string,
 options:{position?:'atk'|'def';summonNegated?:boolean}={}
):SpiritSummonResult{
 const input=session.duel;assertAttributeSpiritRules(input);
 if(!validId(eventId)||!validId(candidateUid)||!validId(costUid))throw new Error('Identidade do procedimento de Invocação inválida.');
 const position=options.position??'atk',summonNegated=options.summonNegated??false;
 if(!['atk','def'].includes(position)||typeof summonNegated!=='boolean')throw new Error('Opções de Invocação inválidas.');
 const hash=fingerprint(['attribute-spirit-summon',eventId,seat,candidateUid,costUid,position,summonNegated,input.core.turn]);
 const previous=replay<SpiritSummonResult>(session,eventId,hash);if(previous)return previous;
 if(!isSeat(seat)||seat!==input.cursor||input.active[seat%2]!==seat)throw new Error('Somente o assento físico ativo pode Invocar o Attribute Spirit.');
 const team=(seat%2) as SpiritTeam,core=input.core;
 if(core.phase!=='main'||core.resume!=='main'||core.current!==team||core.priority!==team||core.pending.kind!=='none'||core.chain.length){
  throw new Error('O procedimento exige a Fase Principal livre da equipe controladora.');
 }
 const privateZones=holder(input,seat),handIndex=privateZones.hand.findIndex(card=>card.uid===candidateUid);
 if(handIndex<0||ownerSeatOfUid(input,candidateUid)!==seat)throw new Error('O Attribute Spirit deve estar na mão privada do assento ativo.');
 const candidate=privateZones.hand[handIndex],definition=session.lookup(candidate.id);
 if(candidate.entityKind==='token')throw new Error('Token não pode ser candidato Attribute Spirit.');
 if(!definition)throw new Error('Carta candidata não pertence à família Attribute Spirit.');
 const candidateInfo=getDuelCard(candidate.id);
 if(candidateInfo&&(candidateInfo.kind!=='monster'||candidateInfo.fusion||candidateInfo.attribute!==definition.attribute)){
  throw new Error('Fixture do Attribute Spirit não corresponde ao Atributo da carta.');
 }
 const grave=core.players[team].grave,cost=grave.find(card=>card.uid===costUid);
 if(!cost)throw new Error('O custo deve estar no Cemitério compartilhado da equipe.');
 const costInfo=getDuelCard(cost.id);
 if(!costInfo||cost.entityKind==='token'||costInfo.kind!=='monster'||costInfo.attribute!==definition.attribute){
  throw new Error('O custo deve ser um Monstro do mesmo Atributo no Cemitério da equipe.');
 }
 if(core.players[team].monsters.length>=rulesFor(core).monsterZones){
  return {status:'no-space',state:input,sourceUid:candidateUid,summonedUid:null,banishedCostUid:null,graveUid:null,sequence:session.lastSequence,replayed:false};
 }
 const beforeInventory=inventorySnapshot(input),beforePrivate=privateSnapshot(input),state=structuredClone(input);
 const zones=holder(state,seat),nextHandIndex=zones.hand.findIndex(card=>card.uid===candidateUid);
 if(nextHandIndex<0)throw new Error('A mão privada mudou antes da Invocação.');
 const summoned=zones.hand.splice(nextHandIndex,1)[0];
 const nextGrave=state.core.players[team].grave,nextCostIndex=nextGrave.findIndex(card=>card.uid===costUid);
 if(nextCostIndex<0)throw new Error('O custo deixou o Cemitério antes da Invocação.');
 const paid=nextGrave.splice(nextCostIndex,1)[0],banished=state.core.players[team].banished??=[];
 state.core.players[team].banished=banished;banished.push(paid);
 let summonedUid:string|null=null,graveUid:string|null=null;
 if(summonNegated){
  state.core.players[team].grave.push(summoned);graveUid=summoned.uid;
 }else{
  const monster:Monster={...summoned,properlySummoned:true,position,faceUp:true,entered:state.core.turn,
   lastSummonedTurn:state.core.turn,changed:state.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
  state.core.players[team].monsters.push(monster);summonedUid=monster.uid;
 }
 synchronizeCardLifetimes(state.core);assertAttributeSpiritRules(state);
 const afterInventory=inventorySnapshot(state);
 if(beforeInventory.length!==afterInventory.length||beforeInventory.some((value,index)=>value!==afterInventory[index])){
  throw new Error('Invocação Attribute Spirit alterou o inventário físico.');
 }
 assertPrivateConservation(beforePrivate,state,seat,candidateUid);
 session.duel=state;
 const summary:SpiritSummonResult={status:summonNegated?'summon-negated':'summoned',state,sourceUid:candidateUid,
  summonedUid,banishedCostUid:paid.uid,graveUid,sequence:0,replayed:false};
 return store(session,eventId,hash,summary);
}

function sameBinding(state:TagDuel,binding:TargetBinding):boolean{
 const current=bindTarget(state.core,binding.uid);
 return !!current&&current.uid===binding.uid&&current.zone===binding.zone&&current.epoch===binding.epoch;
}

function canChangePosition(monster:Monster,turn:number):boolean{
 return monster.faceUp&&monster.entered<turn&&(monster.lastSummonedTurn??monster.entered)<turn&&
  monster.changed<turn&&monster.attacked<turn&&(monster.positionLockedThrough??0)<turn;
}

export function resolveAttributeSpiritPositionChange(
 session:AttributeSpiritSession,event:SpiritPositionEvent
):SpiritPositionResult{
 const state=session.duel;assertAttributeSpiritRules(state);
 if(!event||!validId(event.eventId)||!validId(event.sourceUid)||!validId(event.targetUid)||
  !Number.isSafeInteger(event.sequence)||event.sequence<1||!Number.isSafeInteger(event.turn)||event.turn<1||
  !isTeam(event.activeTeam)||!isSeat(event.activeSeat)||!['opponent-standby','opponent-end'].includes(event.window)||
  !event.sourceBinding||!event.targetBinding||event.sourceBinding.uid!==event.sourceUid||
  event.targetBinding.uid!==event.targetUid||event.sourceBinding.zone!=='monsters'||event.targetBinding.zone!=='monsters'||
  event.effectNegated!==undefined&&typeof event.effectNegated!=='boolean'){
  throw new Error('Evento de mudança de posição Attribute Spirit inválido.');
 }
 const hash=fingerprint(['attribute-spirit-position',event]);
 const previous=replay<SpiritPositionResult>(session,event.eventId,hash);if(previous)return previous;
 if(event.sequence!==session.lastSequence+1)throw new Error('Sequência de eventos Attribute Spirit fora de ordem.');
 if(event.turn!==state.core.turn||event.activeTeam!==state.core.current||event.activeSeat!==state.cursor||
  state.active[event.activeTeam]!==event.activeSeat||event.activeSeat%2!==event.activeTeam){
  throw new Error('Janela de fase não corresponde ao assento/equipe ativa.');
 }
 const sourceFound=findMonster(state,event.sourceUid);
 if(!sourceFound||!sourceFound.monster.faceUp||!sameBinding(state,event.sourceBinding)){
  throw new Error('Fonte Attribute Spirit não está face-up no Campo com a identidade esperada.');
 }
 const definition=session.lookup(sourceFound.monster.id);
 const expectedWindow=definition?.effect==='aqua-position'?'opponent-standby':
  definition?.effect==='garuda-end-position'?'opponent-end':null;
 if(!expectedWindow||expectedWindow!==event.window||event.activeTeam===sourceFound.team){
  throw new Error('A carta não possui efeito de posição nesta janela do turno oponente.');
 }
 if(session.isNegated(state,event.sourceUid))throw new Error('Efeito Attribute Spirit negado antes da ativação.');
 if(sourceFound.monster.effectUsedTurn===event.turn){
  const result:SpiritPositionResult={status:'already-used',state,sourceUid:event.sourceUid,targetUid:event.targetUid,
   position:null,lockedThrough:null,sequence:0,replayed:false};
  return store(session,event.eventId,hash,result);
 }
 // A target that left the field after activation makes the effect resolve without changing position.
 if(!targetBindingValid(state.core,event.targetBinding)){
  const next=structuredClone(state),nextSource=findMonster(next,event.sourceUid)!.monster;
  nextSource.effectUsedTurn=event.turn;session.duel=next;assertAttributeSpiritRules(next);
  const result:SpiritPositionResult={status:'no-target',state:next,sourceUid:event.sourceUid,targetUid:event.targetUid,
   position:null,lockedThrough:null,sequence:0,replayed:false};
  return store(session,event.eventId,hash,result);
 }
 const targetFound=findMonster(state,event.targetUid);
 if(!targetFound||targetFound.team===sourceFound.team||!targetFound.monster.faceUp||
  !canChangePosition(targetFound.monster,event.turn)){
  throw new Error('Alvo deve ser Monstro face-up do oponente que ainda pode mudar de posição.');
 }
 if(event.effectNegated){
  const next=structuredClone(state),nextSource=findMonster(next,event.sourceUid)!.monster;
  nextSource.effectUsedTurn=event.turn;session.duel=next;assertAttributeSpiritRules(next);
  const result:SpiritPositionResult={status:'effect-negated',state:next,sourceUid:event.sourceUid,targetUid:event.targetUid,
   position:targetFound.monster.position,lockedThrough:null,sequence:0,replayed:false};
  return store(session,event.eventId,hash,result);
 }
 const before=inventorySnapshot(state),next=structuredClone(state),nextTarget=findMonster(next,event.targetUid)!.monster;
 const nextSource=findMonster(next,event.sourceUid)!.monster;nextSource.effectUsedTurn=event.turn;
 nextTarget.position=nextTarget.position==='atk'?'def':'atk';nextTarget.changed=event.turn;
 if(definition!.effect==='aqua-position')nextTarget.positionLockedThrough=event.turn;
 synchronizeCardLifetimes(next.core);assertAttributeSpiritRules(next);
 const after=inventorySnapshot(next);
 if(before.length!==after.length||before.some((value,index)=>value!==after[index])){
  throw new Error('Mudança de posição alterou o inventário físico.');
 }
 session.duel=next;
 const result:SpiritPositionResult={status:'changed',state:next,sourceUid:event.sourceUid,targetUid:event.targetUid,
  position:nextTarget.position,lockedThrough:nextTarget.positionLockedThrough??null,sequence:0,replayed:false};
 return store(session,event.eventId,hash,result);
}

export function effectiveAttributeSpiritAtk(session:AttributeSpiritSession,uid:string):number{
 assertAttributeSpiritRules(session.duel);
 const found=findMonster(session.duel,uid);
 if(!found)throw new Error('Attribute Spirit não está no Campo.');
 const base=duelAtk(found.monster,session.duel.core);
 if(!Number.isSafeInteger(base))throw new Error('ATK base do Attribute Spirit indisponível.');
 if(!found.monster.faceUp||session.isNegated(session.duel,uid)||session.duel.core.phase!=='battle')return Math.max(0,base);
 const definition=session.lookup(found.monster.id);
 const opponentBattle=definition?.effect==='rock-opponent-battle-boost'&&session.duel.core.current!==found.team;
 const ownBattle=definition?.effect==='flames-own-battle-boost'&&session.duel.core.current===found.team;
 return Math.max(0,base+(opponentBattle||ownBattle?300:0));
}
