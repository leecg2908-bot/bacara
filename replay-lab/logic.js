// 판별 확률과 채점, 일반 구슬판 판독. 화면(DOM)을 쓰지 않는다.
export const labels = {B:"뱅커", P:"플레이어", T:"타이"};
export const outcomes = Object.keys(labels);
export const fresh = () => [128,...Array(9).fill(32)];
function nextDraw(cards) {
  const [p1,b1,p2,b2,x] = cards;
  const p=(p1+p2)%10, b=(b1+b2)%10;
  if (p>=8 || b>=8) return "";
  if (p>=6) return b<=5 && cards.length===4 ? "B" : "";
  if (cards.length===4) return "P";
  const draws=[true,true,true,x!==8,x>=2&&x<=7,x>=4&&x<=7,x===6||x===7,false];
  return cards.length===5 && draws[b] ? "B" : "";
}
function result(cards) {
  let [p,b,p2,b2]=cards;
  p=(p+p2)%10; b=(b+b2)%10;
  const playerDraws=p<=5;
  if (playerDraws) p=(p+(cards[4]??0))%10;
  b=(b+(cards[playerDraws ? 5 : 4]??0))%10;
  return p===b ? "T" : p>b ? "P" : "B";
}
export function checkedHand(values) {
  if(!/^[0-9]{4,6}$/.test(values)) throw Error("카드 점수는 숫자 4~6개로 적으세요.");
  const hand=[];
  for (const v of values) {
    if(hand.length>=4 && !nextDraw(hand)) throw Error("규칙상 추가 카드가 없는 판입니다.");
    hand.push(Number(v));
  }
  if(nextDraw(hand)) throw Error("추가 카드가 필요합니다.");
  return result(hand);
}
export function enumerate(remaining) {
  const deck=remaining.slice(), total=deck.reduce((a,b)=>a+b,0);
  if(total<6) return null;
  const hand=[], counts={B:0,P:0,T:0};
  function deal(weight,n) {
    if(hand.length>=4 && !nextDraw(hand)) {
      // Extend short deals to equally weighted six-card sequences.
      counts[result(hand)]+=weight*(hand.length===4?n*(n-1):hand.length===5?n:1);
      return;
    }
    for(let i=0;i<=9;i++) if(deck[i]){
      const copies=deck[i]--;
      hand.push(i); deal(weight*copies,n-1); hand.pop(); deck[i]++;
    }
  }
  deal(1,total);
  const all=counts.B+counts.P+counts.T;
  return outcomes.map(k=>counts[k]/all);
}
export const base=enumerate(fresh());
export function checkedRounds(raw) {
  if(!Array.isArray(raw)||raw.length>104) throw Error("한 슈에 최대 104판까지 기록할 수 있습니다.");
  const deck=fresh(); let used=0;
  return raw.map((r,i)=>{
    if(!r || !outcomes.includes(r.outcome) || typeof r.cards!=="string" ||
      !(r.time===null || (Number.isFinite(r.time)&&r.time>=0))) throw Error((i+1)+"판 형식을 확인하세요.");
    if(r.cards && checkedHand(r.cards)!==r.outcome) throw Error((i+1)+"판의 결과와 카드가 다릅니다.");
    for(const value of r.cards) if(--deck[value]<0) throw Error("8덱의 카드 수를 초과했습니다.");
    used+=r.cards.length||4;
    if(used>416) throw Error("한 슈의 카드 수를 초과했습니다.");
    const clean={outcome:r.outcome,cards:r.cards,time:r.time};
    if(["manual","auto","confirmed","initial","banner"].includes(r.evidence)){
      clean.evidence=r.evidence;
      for(const key of ["playerPair","bankerPair"])clean[key]=typeof r[key]==="boolean"?r[key]:null;
    }
    return clean;
  });
}
export function newRound(outcome,time=null) {return {outcome,time,cards:""}}
export function timeline(rounds,previous=[]) {
  const transitions={B:[0,0,0],P:[0,0,0],T:[0,0,0]};
  const deck=fresh(), rows=[];
  let last=null, complete=true, signature="";
  for(let i=0;i<=rounds.length;i++){
    const observed=last?transitions[last]:[0,0,0];
    const n=observed.reduce((a,b)=>a+b,0);
    const trend=base.map((p,k)=>(p*30+observed[k])/(30+n));
    const shoe=!complete?null:!i?base:previous[i]?.signature===signature?previous[i].shoe:enumerate(deck);
    rows.push({prior:base,trend,shoe,n,signature,remaining:deck.reduce((a,b)=>a+b,0)});
    if(i===rounds.length) break;
    const {outcome,cards}=rounds[i];
    if(last) transitions[last][outcomes.indexOf(outcome)]++;
    last=outcome;
    if(!cards) complete=false;
    for(const value of cards) deck[value]--;
    signature+="/"+cards;
  }
  return rows;
}
function brier(probs,actual) {
  return probs.reduce((s,p,i)=>s+(p-Number(outcomes[i]===actual))**2,0);
}
export function score(rounds,rows,limit,key,verifiedOnly=false) {
  let error=0,ref=0,n=0;
  for(let i=0;i<limit;i++){
    if(verifiedOnly && rounds[i].evidence!=="banner") continue;
    const p=rows[i][key];
    if(!p) continue;
    error+=brier(p,rounds[i].outcome);
    ref+=brier(base,rounds[i].outcome); n++;
  }
  return {n,error:n?error/n:null,ref:n?ref/n:null};
}
export function readGrid(pixels,width,height,cols) {
  const results=[];
  let ended=false;
  for(let col=0;col<cols;col++) for(let row=0;row<6;row++){
    const votes=[0,0,0];
    let samples=0, corners=0;
    for(let x=2;x<=14;x++) for(let y=2;y<=14;y++){
      const px=Math.floor((col+x/16)*width/cols),py=Math.floor((row+y/16)*height/6);
      const i=(py*width+px)*4;
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      samples++;
      if(Math.max(r,g,b)<78) continue;
      if(r-Math.max(g,b)>38) votes[0]++;
      else if(b-r>45 && b-g>20) votes[1]++;
      else if(g-r>32 && g-b>14) votes[2]++;
      else continue;
      if(Math.abs(x-8)===6 && Math.abs(y-8)===6) corners++;
    }
    const best=Math.max(...votes);
    if(best/samples<.07){ended=true;continue}
    if(ended || corners===4 || best/samples<.23 || votes.reduce((a,b)=>a+b)-best>best*.42)
      throw Error((col+1)+"열 "+(row+1)+"행이 불분명하거나 앞에 빈칸이 있습니다. 범위를 확인하세요.");
    results.push(outcomes[votes.indexOf(best)]);
  }
  if(!results.length) throw Error("구슬을 찾지 못했습니다. 범위와 열 수를 확인하세요.");
  return results.join("");
}
export function additions(history,seen) {
  if(!seen.startsWith(history)) throw Error("기존 기록과 다릅니다. 첫 판과 슈 전환 여부를 확인하세요.");
  if(seen.length>104) throw Error("판 수가 한 슈를 초과합니다. 영역을 확인하세요.");
  return seen.slice(history.length);
}
