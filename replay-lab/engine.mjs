// 저장소의 판독기와 백업 해석기를 복기실에 잇는다.
import { decodeShoeExport, isOverdrawn, readHand } from '@scoreboard/core'
import { SCREEN_PROFILES, MIN_CONFIDENCE, locatePanel, readBoard, connectScreen, isBlackFrame } from '@scoreboard/vision'
import fixture from '../fixtures/evolution-speed-mobile/shoe-01.json' with {type:'json'}

const profile = SCREEN_PROFILES.find(p => p.id === 'evolution-speed-mobile')
const code = {banker:'B',player:'P',tie:'T'}
const side = {B:'banker',P:'player',T:'tie'}
/** 로드 판이 기준 크기의 이 배율보다 작으면 가려지지 않아도 읽지 못하는 장면이 나온다. */
const LEAST_SCALE = 0.6
/** 드래그한 영역과 찾은 자리를 합친 넓이 가운데 겹친 부분이 이보다 적으면 옆 테이블일 수 있다. */
const NEARBY = 0.5

export const calibration = fixture.rounds.map(r => ({
  outcome:code[r.winner], time:r.resultAt, cards:'',
  evidence:r.verified && r.evidence==='banner'?'banner':'initial',
  playerPair:r.playerPair, bankerPair:r.bankerPair
}))
export const filename = fixture.video.file

/** 복기실은 결과와 맞지 않는 카드를 받지 않으므로 그 판의 카드만 뺀다. 한 슈를 넘으면 어느 판이 틀렸는지 알 수 없어 모두 뺀다. */
function cardsOf(rounds) {
  const hands=rounds.map(({cards,winner})=>({cards:cards && readHand(cards)?.winner===winner?cards:undefined}))
  const isBroken=isOverdrawn(hands)
  return hands.map(({cards})=>isBroken || !cards?'':cards.join(''))
}

export function fromBackup(data) {
  const parsed = decodeShoeExport(data)
  if(!parsed.ok) throw Error('스코어보드 백업 형식 또는 버전을 확인하세요.')
  const shoes=parsed.value.filter(s=>s.deletedAt===undefined && s.rounds.length>0)
  if(!shoes.length) throw Error('백업에 표시할 판이 없습니다.')
  return shoes.map(s=>{
    const cards=cardsOf(s.rounds)
    return {
      title:s.title || '제목 없는 슈',
      start:new Date(s.startedAt).toISOString().slice(0,16).replace('T',' ')+' UTC',
      rounds:s.rounds.map((r,i)=>({
        outcome:code[r.winner], time:null, cards:cards[i], evidence:r.source,
        playerPair:r.playerPair, bankerPair:r.bankerPair
      }))
    }
  })
}

function overlapOf(a,b) {
  const across=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)
  const down=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)
  const both=Math.max(0,across)*Math.max(0,down)
  return both/(a.width*a.height+b.width*b.height-both)
}

/** 로드 판의 자리를 찾는다. 사용자가 드래그한 영역(drawn)을 주면 그 영역과 겹치는 판만 찾는다. */
export function findArea(frame,drawn) {
  if(isBlackFrame(frame)) throw Error('화면이 검게 나옵니다. 허용된 녹화본을 확인하세요.')
  const near=drawn && {x:drawn.x,y:drawn.y,width:drawn.w,height:drawn.h}
  const region=locatePanel(frame,profile,near)
  if(!region || (near && overlapOf(region,near)<NEARBY)) throw Error('대로를 찾지 못했습니다. 집계와 아래 중국점을 포함해 로드 판 전체를 직접 지정하세요.')
  return {x:region.x,y:region.y,w:region.width,h:region.height}
}

export function readEvolution(frame,area,history) {
  if(area.w*frame.width<280 || area.h*frame.height<80) throw Error('로드 판이 너무 작습니다. 화면을 확대하세요.')
  if(isBlackFrame(frame)) throw Error('화면이 검게 나옵니다. 판독을 중단했습니다.')
  const small=area.w*frame.width<profile.panelSize.width*LEAST_SCALE?'로드 판이 작아 읽지 못했습니다. 화면을 확대하세요.':null
  const screen=readBoard(frame,{x:area.x,y:area.y,width:area.w,height:area.h},profile)
  if(!screen.counts || screen.covered.length || screen.minConfidence<MIN_CONFIDENCE)
    throw Error(small ?? '집계나 칸이 불명확합니다. 화면이 가리지 않도록 위치를 확인하세요.')
  if(!screen.counts.total) throw Error('빈 로드 판입니다. 슈가 바뀌었는지 확인하세요.')
  if(screen.counts.total>104) throw Error('표준 8덱 한 슈의 범위를 벗어났습니다.')
  const ledger=history.map(r=>({winner:side[r.outcome]}))
  const match=connectScreen(screen,ledger,profile)
  if(match.relation==='differs') {
    const isEarlier=match.candidates.some(c=>c.length<=ledger.length && c.every((w,i)=>w===ledger[i].winner))
    throw Error(isEarlier?'화면의 판이 기록보다 적습니다. 영상을 되돌렸거나 새 슈를 시작했는지 확인하세요.':'다른 슈이거나 기록과 다릅니다. 원본을 대조하세요.')
  }
  if(match.candidates.length>1 || match.problem==='too-many-ties')
    throw Error('가능한 순서가 여러 개입니다. 타이 위치를 보고 수동 입력하세요.')
  if(match.problem==='scrolled') throw Error('대로의 왼쪽 열이 화면에 없어 전체 순서를 확인할 수 없습니다. 기록에 없는 판을 먼저 수동 입력하세요.')
  if(match.candidates.length!==1) throw Error(small ?? '순서를 확인하지 못했습니다. 집계, 대로, 아래 중국점이 모두 보이는지 확인하세요.')
  const seen=match.candidates[0].map(w=>code[w]).join('')
  if(seen.length!==screen.counts.total) throw Error('화면 집계가 일치하지 않습니다.')
  return seen
}
export const black = isBlackFrame
