import {getPlayableCard} from './effectRegistry';
import {tagInventory,type TagDuel} from './tagDuel';
import {
  COBRAMAN_SAKUZY_ID,planSelfSet,resolveSelfSet,
  type FlipCycleCardLookup,type FlipCycleState,type SelfSetPlan
} from './flipCycleTagAdapter';

export {COBRAMAN_SAKUZY_ID};
export type CobramanSakuzyState=FlipCycleState;
export type CobramanSakuzyLookup=FlipCycleCardLookup;
export type CobramanFlipCause='flip-summon'|'battle'|'effect';
export type CobramanFlipFaceUpEvent={
  kind:'flip-face-up';
  sourceUid:string;
  turn:number;
  previousFaceUp:false;
  faceUp:true;
  cause:CobramanFlipCause;
};
export type CobramanSakuzyPlan={
  kind:'cobraman-sakuzy-private-reveal';
  sourceUid:string;
  sourceOwnerSeat:0|1|2|3;
  controllerTeam:0|1;
  activeSeat:0|1|2|3;
  turn:number;
  cause:CobramanFlipCause;
  targeting:false;
};
export type CobramanRevealCard={uid:string;id:string;zone:'backrow'|'field';index:number};
export type CobramanPrivateReveal={
  visibility:'private-controller-seat';
  recipientSeat:0|1|2|3;
  controllerTeam:0|1;
  cards:CobramanRevealCard[];
};
type CobramanSource={ownerSeat:0|1|2|3;controllerTeam:0|1;activeSeat:0|1|2|3};
const defaultLookup:CobramanSakuzyLookup=id=>getPlayableCard(id);
const allowedCauses=new Set<CobramanFlipCause>(['flip-summon','battle','effect']);

function assertState(state:CobramanSakuzyState):void{
  if(!state||state.version!==1||state.mode!=='tag-classic'||!state.core||
    !Array.isArray(state.core.players)||state.core.players.length!==2||
    !Array.isArray(state.members)||state.members.length!==4||
    !Array.isArray(state.active)||state.active.length!==2||
    !state.core.teamRotation||!Number.isSafeInteger(state.core.turn)||state.core.turn<1||
    !Number.isSafeInteger(state.cursor)||state.cursor<0||state.cursor>3||
    state.core.current!==state.cursor%2||state.active[state.core.current]!==state.cursor||
    state.core.teamRotation.cursor!==state.cursor||
    JSON.stringify(state.active)!==JSON.stringify(state.core.teamRotation.active)||
    JSON.stringify(state.reserves)!==JSON.stringify(state.core.teamRotation.reserves)||
    state.members.some((member,index)=>!member||member.team!==index%2)||
    state.core.players.some(player=>!Array.isArray(player.monsters)||player.monsters.length>3||
      !Array.isArray(player.backrow)||player.backrow.length>3||
      player.field!==undefined&&player.field!==null&&typeof player.field.faceUp!=='boolean'))
    throw Error('Estado TagDuel clássico/rotação ou zonas inválido para Cobraman Sakuzy.');
  const reserveKeys=Object.keys(state.reserves??{});
  if(reserveKeys.length!==2||reserveKeys.some(key=>!/^([0-3])$/.test(key)||state.active.includes(Number(key))))
    throw Error('Reservas físicas inválidas para Cobraman Sakuzy.');
}
function physicalSeat(uid:string):0|1|2|3{
  if(typeof uid!=='string')throw Error('UID físico ausente.');
  const match=/^m([0-3]):/.exec(uid);
  if(!match)throw Error('UID sem proprietário físico válido.');
  return Number(match[1]) as 0|1|2|3;
}
function validatePhysicalOwner(state:CobramanSakuzyState,uid:string):0|1|2|3{
  const seat=physicalSeat(uid);
  if(state.members[seat]?.team!==seat%2)throw Error('Proprietário físico inválido.');
  return seat;
}
function inventorySnapshot(state:CobramanSakuzyState):string{
  const cards=tagInventory(state);
  const uids=cards.map(card=>card.uid);
  if(cards.some(card=>typeof card.uid!=='string'||!card.uid||typeof card.id!=='string'||!card.id)||
    new Set(uids).size!==uids.length)
    throw Error('Inventário físico ausente ou duplicado no estado TagDuel.');
  return cards.map(card=>card.uid+'='+card.id).sort().join('|');
}
function assertConserved(before:string,state:CobramanSakuzyState):void{
  if(inventorySnapshot(state)!==before)throw Error('O reveal de Cobraman Sakuzy alterou o inventário físico.');
}
function sourceContext(
  state:CobramanSakuzyState,sourceUid:string,lookup:CobramanSakuzyLookup
):CobramanSource{
  assertState(state);
  if(typeof sourceUid!=='string'||!sourceUid)throw Error('UID da fonte Cobraman Sakuzy ausente.');
  const before=inventorySnapshot(state);
  const ownerSeat=validatePhysicalOwner(state,sourceUid);
  const matches=state.core.players.flatMap((player,team)=>player.monsters
    .filter(monster=>monster.uid===sourceUid)
    .map(monster=>({monster,team:team as 0|1})));
  if(matches.length!==1)throw Error('Cobraman Sakuzy deve ocupar uma única Zona de Monstro.');
  const {monster,team}=matches[0];
  if(monster.id!==COBRAMAN_SAKUZY_ID)throw Error('A fonte não é Cobraman Sakuzy.');
  const metadata=lookup(monster.id);
  if(!metadata||metadata.kind!=='monster'||metadata.monsterType!=='effect')
    throw Error('Cobraman Sakuzy não está definido como monstro de efeito.');
  if(!monster.faceUp)throw Error('Cobraman Sakuzy precisa estar face-up após a virada.');
  assertConserved(before,state);
  return {ownerSeat,controllerTeam:team,activeSeat:state.active[team] as 0|1|2|3};
}

/** Reuses the durable M550/M551 UID+epoch Main Phase self-set marker. */
export function planCobramanSakuzySelfSet(
  state:CobramanSakuzyState,sourceUid:string,lookup:CobramanSakuzyLookup=defaultLookup
):SelfSetPlan{
  const plan=planSelfSet(state,sourceUid,lookup);
  if(plan.cardId!==COBRAMAN_SAKUZY_ID)throw Error('O auto-set pertence a Cobraman Sakuzy.');
  return plan;
}
export function resolveCobramanSakuzySelfSet(
  state:CobramanSakuzyState,plan:SelfSetPlan,effectNegated=false
){
  if(!plan||plan.cardId!==COBRAMAN_SAKUZY_ID)throw Error('Plano de auto-set não pertence a Cobraman Sakuzy.');
  return resolveSelfSet(state,plan,effectNegated);
}

/** The trigger is any real face-down -> face-up transition, not only a Flip Summon. */
export function planCobramanSakuzyFlipFaceUp(
  state:CobramanSakuzyState,event:CobramanFlipFaceUpEvent,sourceUid:string,
  lookup:CobramanSakuzyLookup=defaultLookup
):CobramanSakuzyPlan{
  if(!event||event.kind!=='flip-face-up'||event.sourceUid!==sourceUid||
    event.turn!==state.core.turn||event.previousFaceUp!==false||event.faceUp!==true||
    !allowedCauses.has(event.cause))
    throw Error('Cobraman Sakuzy exige uma transição real para face-up.');
  const source=sourceContext(state,sourceUid,lookup);
  return {
    kind:'cobraman-sakuzy-private-reveal',sourceUid,sourceOwnerSeat:source.ownerSeat,
    controllerTeam:source.controllerTeam,activeSeat:source.activeSeat,turn:state.core.turn,
    cause:event.cause,targeting:false
  };
}

/**
 * Reveals current opposing Set Spell/Trap cards at resolution time. The result is
 * deliberately out-of-state and must be delivered only to recipientSeat; no public
 * log, shared state, hand, Deck, field or inventory is changed.
 */
export function resolveCobramanSakuzyFlipFaceUp(
  input:CobramanSakuzyState,plan:CobramanSakuzyPlan,effectNegated=false
):{status:'resolved'|'negated';state:CobramanSakuzyState;privateReveal:CobramanPrivateReveal}{
  assertState(input);
  if(!plan||plan.kind!=='cobraman-sakuzy-private-reveal'||plan.targeting!==false||
    plan.turn!==input.core.turn||
    (plan.controllerTeam!==0&&plan.controllerTeam!==1)||
    plan.activeSeat!==input.active[plan.controllerTeam]||
    input.members[plan.activeSeat]?.team!==plan.controllerTeam||
    plan.sourceOwnerSeat!==validatePhysicalOwner(input,plan.sourceUid)||
    !allowedCauses.has(plan.cause))
    throw Error('Plano Cobraman Sakuzy obsoleto ou inválido.');
  const before=inventorySnapshot(input);
  const next=structuredClone(input) as CobramanSakuzyState;
  const empty:CobramanPrivateReveal={
    visibility:'private-controller-seat',recipientSeat:plan.activeSeat,
    controllerTeam:plan.controllerTeam,cards:[]
  };
  if(effectNegated){
    assertConserved(before,next);
    return {status:'negated',state:next,privateReveal:empty};
  }

  const opponent=next.core.players[(1-plan.controllerTeam) as 0|1];
  const cards:CobramanRevealCard[]=[];
  if(opponent.field){
    const field=opponent.field;
    validatePhysicalOwner(next,field.uid);
    if(typeof field.id!=='string'||!field.id||typeof field.faceUp!=='boolean')
      throw Error('Carta da Field Zone inválida.');
    if(!field.faceUp)cards.push({uid:field.uid,id:field.id,zone:'field',index:0});
  }
  for(let index=0;index<opponent.backrow.length;index++){
    const card=opponent.backrow[index];
    validatePhysicalOwner(next,card.uid);
    if(typeof card.id!=='string'||!card.id||typeof card.faceUp!=='boolean')
      throw Error('Carta Spell/Trap inválida.');
    if(!card.faceUp)cards.push({uid:card.uid,id:card.id,zone:'backrow',index});
  }
  assertConserved(before,next);
  return {
    status:'resolved',state:next,
    privateReveal:{visibility:'private-controller-seat',recipientSeat:plan.activeSeat,
      controllerTeam:plan.controllerTeam,cards}
  };
}
