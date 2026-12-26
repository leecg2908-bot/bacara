import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { screenOf } from './examples.mjs'
import * as lab from './engine.mjs'
import * as api from './logic.js'

const hands=s=>api.checkedRounds([...s].map(c=>api.newRound(c)));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,a+" != "+b);

test("8덱의 전체 조합과 기준 확률",()=>{
  const numbers=[2292252566437888,2230518282592256,475627426473216];
  const total=416*415*414*413*412*411;
  assert.equal(numbers.reduce((a,b)=>a+b),total);
  api.base.forEach((p,i)=>close(p,numbers[i]/total));
});
test("내추럴과 세 번째 카드 규칙",()=>{
  assert.equal(api.checkedHand("4821"),"B");
  assert.equal(api.checkedHand("9100"),"P");
  assert.equal(api.checkedHand("8899"),"T");
  assert.equal(api.checkedHand("60035"),"B");
  assert.equal(api.checkedHand("60038"),"P");
  assert.equal(api.checkedHand("03008"),"P");
  assert.equal(api.checkedHand("030070"),"P");
  assert.equal(api.checkedHand("060064"),"P");
  assert.equal(api.checkedHand("06005"),"B");
  for(const s of ["", "48210","6003","03007","060050","0000a","600389"])assert.throws(()=>api.checkedHand(s),s);
});
test("입력 자료와 카드 수 검사",()=>{
  assert.throws(()=>hands("BPX"));
  assert.throws(()=>hands("B".repeat(105)));
  assert.throws(()=>api.checkedRounds([{...api.newRound("P"),cards:"4821"}]));
  assert.throws(()=>api.checkedRounds([{...api.newRound("B"),time:-1}]));
  assert.throws(()=>api.checkedRounds(Array(33).fill({...api.newRound("B"),cards:"4821"})));
  const input=hands("BTTP");
  assert.deepEqual(api.checkedRounds(JSON.parse(JSON.stringify(input))),input);
});
test("복기 시점 이후의 결과가 앞선 확률과 점수에 영향을 주지 않음",()=>{
  const prefix=hands("BBPTPBPPTBBBBPTPBBPPBPTB"),all=api.timeline(prefix);
  for(let i=0;i<prefix.length;i++){
    const partial=prefix.slice(0,i);
    const modified=partial.concat(hands("TTTPBB"));
    assert.deepEqual(all[i],api.timeline(partial)[i]);
    assert.deepEqual(all[i],api.timeline(modified)[i]);
    close(all[i].trend.reduce((a,b)=>a+b),1);
  }
  close(all[2].trend[0],(30*api.base[0]+1)/31);
  assert.equal(all[2].n,1);
  const n=11, part=prefix.slice(0,n);
  assert.deepEqual(api.score(prefix,all,n,"trend"),api.score(part,api.timeline(part),n,"trend"));
  assert.equal(api.score(prefix,all,24,"shoe").n,1);
  close(api.score(prefix,all,1,"prior").error,(1-api.base[0])**2+api.base[1]**2+api.base[2]**2);
});
test("확인한 카드만 제외하고 누락부터는 계산 중단, 정정 후 재계산",()=>{
  const prefix=hands("BBP");prefix[0].cards="4821";
  const row=api.timeline(prefix);
  assert.equal(row[1].remaining,412);
  assert.equal(row[2].shoe,null);
  const left=api.fresh();
  for(const c of [4,8,2,1])left[c]--;
  assert.deepEqual(row[1].shoe,api.enumerate(left));
  assert.notDeepEqual(row[1].shoe,api.base);
  prefix[0].cards="0801";
  const edited=api.timeline(api.checkedRounds(prefix),row);
  assert.notDeepEqual(row[1].shoe,edited[1].shoe);
  assert.deepEqual(edited,api.timeline(prefix));
});
function grid(seq,solid=false) {
  const colors={B:[216,29,57],P:[41,113,215],T:[23,168,84]};
  const w=384,h=192,pixels=new Uint8ClampedArray(w*h*4);
  for(let x=0;x<w;x++)for(let y=0;y<h;y++){
    const color=colors[seq[Math.floor(x/32)*6+Math.floor(y/32)]];
    if(color && (solid || Math.hypot(x%32-16,y%32-16)<14))pixels.set(color,4*(w*y+x));
  }
  return api.readGrid(pixels,w,h,12);
}
test("같은 결과의 연속, 중복 화면, 빠진 칸, 뒤집힌 결과, 단색 배경",()=>{
  const seq="BBPTPBPPTBBBBPTPBBPPBPTB";
  assert.equal(grid(seq),seq);
  assert.equal(api.additions(seq,grid(seq)),"");
  assert.equal(api.additions(seq,grid(seq+"BB")),"BB");
  assert.throws(()=>api.additions(seq,"P"+seq));
  assert.throws(()=>grid("BP PT"));
  assert.throws(()=>grid(""));
  assert.throws(()=>grid("B".repeat(72),true));
});

const data=lab.calibration;
const seq="BPPPBPPPPPBPPBBPTPBBPBBBPPPBPBPBBPPBPBPPPPPB";
test("원본 보정 기록 44판 순서, 근거와 시간 보존",()=>{
  assert.equal(data.map(h=>h.outcome).join(""),seq);
  assert.equal(data.filter(h=>h.evidence==="initial").length,10);
  assert.equal(data.filter(h=>h.evidence==="banner").length,34);
  assert.equal(data[43].time,860.3);
  assert.deepEqual(api.checkedRounds(JSON.parse(JSON.stringify(data))),data);
});
test("결과 배너가 확인된 34판만 평가하고 해당 판을 예측에 사용하지 않음",()=>{
  const rows=api.timeline(data);
  assert.equal(api.score(data,rows,10,"trend",true).n,0);
  assert.equal(api.score(data,rows,11,"trend",true).n,1);
  const scores=api.score(data,rows,44,"trend",true);
  assert.equal(scores.n,34);
  close(scores.error,0.5416949128675631);
  close(scores.ref,0.5357636861936549);
  for(let i=10;i<44;i++)assert.deepEqual(rows[i],api.timeline(data.slice(0,i)).at(-1));
});
test("스코어보드 백업의 슈 분리, 페어와 출처 보존, 잘못된 형식 거절",()=>{
  const raw=JSON.parse(readFileSync(new URL('./backup.json', import.meta.url), 'utf8'));
  const decoded=lab.fromBackup(raw);
  assert.deepEqual(decoded.map(s=>s.rounds.map(x=>x.outcome).join("")),["PBTBP","BBPPPBTB"]);
  assert.equal(decoded[1].rounds.at(-1).playerPair,true);
  assert.equal(decoded[1].rounds.at(-1).time,null);
  assert.equal(decoded[1].rounds.at(-1).evidence,"confirmed");
  raw.shoes[1].deletedAt=0;
  assert.equal(lab.fromBackup(raw).length,1);
  assert.throws(()=>lab.fromBackup({...raw,v:2}));
  raw.shoes[0].rounds.rounds[0].w="X";
  assert.throws(()=>lab.fromBackup(raw));
});
test("에볼루션 대로 화면에서 41~44판 복원, 동일 화면과 검은 화면 처리",()=>{
  for(let n=41;n<=44;n++){
    const frame=screenOf(n),region=lab.findArea(frame);
    const seen=lab.readEvolution(frame,region,[]);
    assert.equal(seen,seq.slice(0,n));
    assert.equal(api.additions(seen,lab.readEvolution(frame,region,data.slice(0,n))),"");
    assert.equal(api.additions(seen.slice(0,-1),lab.readEvolution(frame,region,data.slice(0,n-1))),seen.at(-1));
    assert.throws(()=>lab.readEvolution({...frame,data:new Uint8ClampedArray(frame.data.length)},region,[]));
  }
});
