// 복기실 화면. build.mjs가 판독기와 계산 코드까지 한 파일로 묶는다.
import { calibration, filename, fromBackup, black, findArea, readEvolution } from './engine.mjs'
import { labels, outcomes, checkedRounds, newRound, timeline, score, readGrid, additions } from './logic.js'

const $=id=>document.getElementById(id);
const video=$("video"), image=$("image"), canvas=$("roi");
const pct=p=>(p*100).toFixed(3)+"%";
const clock=t=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
const names={prior:"기본 확률",trend:"직전 결과별",shoe:"카드 구성별"};
let rounds=[], rows=timeline([]), position=0, example=false, undo=[], videoKey="";
const isEvo=()=>$("reader").value==="evo";
let source=null, stream=null, url="", fileName="", area=null, start=null, previous="", candidate="", observed=[];
/** 저장하지 않은 변경이 있는지. 창을 닫을 때 묻는다. */
let unsaved=false;
/** 끌기 전의 영역. 끌지 않고 누르기만 했으면 되돌린다. */
let areaBefore=null;
const WAITING="같은 판독 결과가 한 번 더 나오는지 확인 중입니다.";
const FOUND="찾은 로드 판 위치와 판독 결과를 대조하세요. 필요하면 위치를 다시 지정하세요.";
/** 같은 글을 다시 넣으면 화면 낭독기가 되풀이해 읽는다. quiet이면 글만 바꾸고 읽지 않게 한다. */
function say(id,text,quiet=false){
  const e=$(id);
  // 읽지 않게 적어 둔 글은 같은 글이라도 한 번은 읽게 한다.
  if(e.textContent===text && (quiet || e.ariaLive!=="off"))return;
  e.ariaLive=quiet?"off":"polite";e.textContent=text;
}
/** disabled로 막으면 방금 누른 버튼이 초점을 잃는다. */
function enable(id,on){$(id).ariaDisabled=on?null:"true"}
document.addEventListener("click",e=>{
  if(e.target.closest("[aria-disabled=true]")){e.preventDefault();e.stopPropagation()}
},true);
function notify(msg,problem=false) {
  say("status",msg);
  $("status").classList.toggle("warn",problem);
}
function guard(fn) {
  try{fn()}catch(e){notify(e.message,true)}
}
function sequence(){return rounds.map(r=>r.outcome).join("")}
function clearCandidate(message="판독할 영역을 지정하세요.",keepTimes=false,quiet=false){
  previous="";candidate="";
  if(!keepTimes)observed=[];
  $("preview").textContent="";enable("accept",false);say("readInfo",message,quiet);
}
function update(data,cursor,record=true) {
  const checked=checkedRounds(data);
  if(record){
    undo.push({rounds,position,videoKey});
    if(undo.length>120) undo.shift();
  }
  unsaved=true;
  rounds=checked; rows=timeline(rounds,rows); position=cursor;
  clearCandidate(area?"새 결과가 보이면 다시 판독하세요.":undefined);
  render();
}
function replace(data,demo=false,key="") {
  checkedRounds(data);
  if(rounds.length && !confirm("현재 기록을 교체할까요? 저장하지 않은 내용은 사라집니다."))return;
  if(source===video && !stream)video.pause();
  closePicker();
  undo=[];example=demo;videoKey=key;$("auto").checked=false;
  update(data,data.length,false);
  unsaved=false;
  notify(demo?"예시 기록입니다. 실제 자료를 분석하려면 새 슈를 누르세요.":"기록 "+data.length+"판을 열었습니다. 새로 입력한 기록은 창을 닫기 전에 저장하세요.");
  return true;
}
function activeVideoKey(){return source===video && !stream?fileName:""}
function observedTime(){return activeVideoKey() && Number.isFinite(video.currentTime)?video.currentTime:null}
function append(text,times=[]) {
  if(example) throw Error("예시와 실제 결과는 섞을 수 없습니다. 새 슈를 누르세요.");
  if(position!==rounds.length) throw Error("기록 끝에 추가하려면 최신 판을 먼저 누르세요.");
  if(!/^[BPT]+$/.test(text)) throw Error("B, P, T로만 입력하세요.");
  const key=activeVideoKey();
  if(videoKey && key && key!==videoKey) throw Error("다른 영상의 기록입니다. 새 슈를 시작하세요.");
  const lastTime=rounds.findLast(r=>r.time!==null)?.time;
  if(times.some(t=>t!=null && lastTime>t)) throw Error("마지막 기록보다 앞선 시점입니다. 영상을 앞으로 이동하세요.");
  const added=Array.from(text,(k,i)=>newRound(k,times[i]??null));
  update(rounds.concat(added),rounds.length+added.length);
  if(key)videoKey=key;
  const timed=added.filter(r=>r.time!==null).length;
  notify(text.length+"판을 추가했습니다. "+(timed?"관측 시점이 있는 "+timed+"판은 구슬을 눌러 영상으로 돌아갈 수 있습니다.":""));
}
function render(){
  const r=rounds[position-1], row=rows[position], key=$("model").value;
  const calibrated=example && rounds.length===calibration.length && rounds.every((r,i)=>{
    const ref=calibration[i];
    return r.outcome===ref.outcome && r.time===ref.time && r.evidence===ref.evidence && !r.cards;
  });
  $("mode").textContent=calibrated?"원본 보정 자료":example?"합성 예시":position===rounds.length?"최신 기록":"복기 중";
  $("count").textContent=rounds.length+"판";
  $("counts").textContent=outcomes.map(k=>k+" "+rounds.filter(a=>a.outcome===k).length).join("  ");
  $("cursor").max=rounds.length;$("cursor").value=position;
  $("position").textContent=position+" / "+rounds.length+"판";
  enable("back",position>0);enable("forward",position<rounds.length);enable("end",position<rounds.length);
  enable("undo",undo.length>0);$("save").disabled=$("csv").disabled=!rounds.length;
  $("edit").hidden=!r || calibrated;
  let about=r?position+"판 · "+labels[r.outcome]+(r.cards?" · 카드 "+r.cards:"")+(r.time===null?"":" · 관측 "+clock(r.time)):"시작 전";
  if(r?.evidence){
    const from={manual:"수동 입력",auto:"자동 인식",confirmed:"확인 완료",initial:"녹화 전 대로",banner:"결과 배너"};
    const pairs=[r.playerPair?"플레이어 페어":"",r.bankerPair?"뱅커 페어":""].filter(Boolean);
    about+=" · "+from[r.evidence]+(pairs.length?" · "+pairs.join(" / "):"");
  }
  say("roundInfo",about);
  $("cards").value=r?.cards||"";$("winner").value=r?.outcome||"B";
  // 새로 만들면 방금 누른 구슬이 초점을 잃으므로 있던 버튼을 고쳐 쓴다.
  const board=$("board");
  while(board.children.length>rounds.length)board.lastChild.remove();
  rounds.forEach(({outcome},i)=>{
    const n=i+1,b=board.children[i]??board.appendChild(document.createElement("button"));
    b.textContent=outcome;b.title=n+"판 "+labels[outcome];b.setAttribute("aria-label",b.title);
    b.className="ball "+outcome+(n===position?" selected":n>position?" future":"");
    b.ariaCurrent=n===position?"true":null;
    // Tab으로는 구슬판에 한 번만 멈추고, 그 안에서는 방향키로 옮긴다.
    b.tabIndex=n===(position||1)?0:-1;
    b.onclick=()=>go(n);
  });
  const selected=board.children[position-1];
  if(selected) board.scrollLeft=Math.max(0,selected.offsetLeft-board.offsetLeft+selected.offsetWidth+8-board.clientWidth);
  else board.scrollLeft=0;
  $("next").textContent=(position+1)+"판 예상 확률";
  const probs=position>=104?null:row[key];
  $("bars").innerHTML=probs?outcomes.map((k,i)=>'<div class="meter '+k+'"><span>'+labels[k]+'</span><div class="track"><div class="bar" style="width:'+pct(probs[i])+'"></div></div><b>'+pct(probs[i])+'</b></div>').join(""):"";
  $("explain").textContent=position>=104?"한 슈의 기록 한도에 도달했습니다.":key==="prior"?"표준 8덱의 기본값입니다. 지난 승패로 바뀌지 않습니다.":
    key==="trend"?(r?labels[r.outcome]+" 다음에 나온 기존 사례 "+row.n+"건과 기본값 30판을 반영했습니다.":"이전 관측이 없어 기본값을 씁니다.")+" 검증 전 실험치입니다.":
    probs?"입력한 카드를 제외한 "+row.remaining+"장의 조합으로 계산했습니다.":row.remaining<6?"계산할 카드가 부족합니다.":"선택한 판까지 모든 카드 점수를 입력하세요.";
  $("reveal").textContent=position<rounds.length?"실제 "+(position+1)+"판은 "+labels[rounds[position].outcome]+"입니다."+(probs?" 위 확률에는 이 판을 넣지 않았습니다.":""):"다음 결과는 아직 확인되지 않았습니다.";
  $("scores").innerHTML=Object.entries(names).map(([k,name])=>{
    const s=score(rounds,rows,position,k,calibrated);
    return "<tr><td>"+name+"</td><td>"+s.n+"</td><td>"+(s.error?.toFixed(5)??"—")+"</td><td>"+(s.ref?.toFixed(5)??"—")+"</td></tr>";
  }).join("");
  $("caution").textContent=(example?"합성 예시입니다. ":"")+"첫 판은 세 방식 모두 기본값으로 시작합니다. 이 기록의 오차만으로 다음 슈의 예측력을 판단할 수 없습니다.";
  if(calibrated)$("caution").textContent="원본 44판 중 녹화 전 10판은 이력으로만 씁니다. 결과 배너로 확인한 11~44판 중 선택한 시점까지 평가합니다. 보정용 한 슈로 실전 예측력을 판단할 수 없습니다.";
  const compared=score(rounds,rows,position,"trend",calibrated);
  const delta=compared.error-compared.ref;
  $("comparison").textContent=!compared.n?"평가할 판이 없습니다.":Math.abs(delta)<.000005?"두 방식의 오차가 같습니다.":"직전 결과별 추정의 오차가 기본 확률보다 "+Math.abs(delta).toFixed(5)+(delta>0?" 높습니다.":" 낮습니다.");
  $("history").innerHTML=rounds.slice(0,position).map((hand,i)=>{
    const p=rows[i][key];
    return "<tr><td>"+(i+1)+'</td><td class="'+hand.outcome+'">'+hand.outcome+"</td>"+outcomes.map((_,j)=>"<td>"+(p?pct(p[j]):"—")+"</td>").join("")+"</tr>";
  }).reverse().join("");
}
function go(n) {
  position=n;render();
  const t=rounds[n-1]?.time;
  if(t!=null && videoKey && activeVideoKey()===videoKey){
    video.pause(); video.currentTime=t;
  }
}
$("cursor").oninput=e=>go(Number(e.target.value));
$("board").onkeydown=e=>{
  if(e.altKey||e.ctrlKey||e.metaKey)return;
  const n=e.key==="Home"?1:e.key==="End"?rounds.length:position+({ArrowUp:-1,ArrowDown:1,ArrowLeft:-6,ArrowRight:6})[e.key];
  if(!(n>=1 && n<=rounds.length))return;
  e.preventDefault();go(n);$("board").children[n-1].focus();
};
$("back").onclick=()=>go(position-1);$("forward").onclick=()=>go(position+1);$("end").onclick=()=>go(rounds.length);
$("model").onchange=render;
$("editForm").onsubmit=e=>{
  e.preventDefault(); guard(()=>{
    const data=rounds.slice();
    const hand=data[position-1];
    data[position-1]={...hand,cards:$("cards").value,outcome:$("winner").value,
      evidence:hand.outcome===$("winner").value?hand.evidence:"manual"};
    update(data,position);notify(position+"판을 수정하고 이후의 확률과 오차를 다시 계산했습니다.");
  });
};
document.querySelectorAll("[data-add]").forEach(b=>b.onclick=()=>guard(()=>append(b.dataset.add,[observedTime()])));
$("bulk").onsubmit=e=>{
  e.preventDefault();guard(()=>{
    append($("sequence").value.toUpperCase().replace(/[\s,]+/g,""));$("sequence").value="";
  });
};
$("undo").onclick=()=>{
  const state=undo.pop();videoKey=state.videoKey;update(state.rounds,state.position,false);notify("마지막 변경을 되돌렸습니다.");
};
$("fixture").onclick=()=>{
  if(replace(calibration,true,filename))notify("에볼루션 스피드 모바일 44판 · 원본에 포함된 보정 기록입니다. 영상은 포함되지 않았습니다.");
};
$("sample").onclick=()=>replace(Array.from("BBPTPBPPTBBBBPTPBBPPBPTB",k=>newRound(k)),true);
$("reset").onclick=()=>replace([]);
function download(name,data,type){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
$("save").onclick=()=>{
  download("bacara-"+Date.now()+".json",JSON.stringify({format:1,example,videoKey,rounds},null,2),"application/json");
  unsaved=false;
};
let imported=[];
function closePicker(){
  if($("picker").contains(document.activeElement))$("load").focus();
  imported=[];$("shoes").replaceChildren();$("picker").hidden=true;
}
$("cancelShoe").onclick=closePicker;
$("openShoe").onclick=()=>guard(()=>{
  const shoe=imported[$("shoes").selectedIndex];
  if(shoe && replace(shoe.rounds))notify(shoe.title+" · "+shoe.rounds.length+"판을 열었습니다. 저장된 시각은 영상 시점으로 사용하지 않습니다.");
});
$("load").onchange=async e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file)return;
  closePicker();
  if(file.size>100*1024*1024)return notify("기록 파일이 너무 큽니다.",true);
  try{
    const data=JSON.parse(await file.text());
    if(data?.format==="baccarat-scoreboard"){
      imported=fromBackup(data);
      if(imported.length===1){replace(imported[0].rounds);return}
      const list=$("shoes");
      imported.forEach((s,i)=>list.add(new Option((i+1)+". "+s.title+" · "+s.rounds.length+"판 · "+s.start,i)));
      $("picker").hidden=false;
      notify("불러올 슈를 선택하세요. 빈 슈와 숨긴 슈는 제외했습니다.");return;
    }
    if(data.format!==1 || typeof data.example!=="boolean" || typeof data.videoKey!=="string") throw Error();
    replace(data.rounds,data.example,data.videoKey);
  }catch(err){notify(err instanceof SyntaxError || err instanceof TypeError?"스코어보드 또는 복기실의 JSON 파일을 선택하세요.":err.message||"지원하지 않는 기록입니다.",true)}
};
function exportCSV(data,estimates,demo){
  const columns=["round","outcome","cards","observed_s","demo","evidence","player_pair","banker_pair",...Object.keys(names).flatMap(k=>outcomes.map(v=>k+"_"+v))];
  return [columns.join(","),...data.map((r,i)=>[i+1,r.outcome,r.cards,r.time,demo,r.evidence,r.playerPair,r.bankerPair,
    ...Object.keys(names).flatMap(k=>estimates[i][k]||["","",""])].join(","))].join("\r\n");
}
$("csv").onclick=()=>download("bacara-"+Date.now()+".csv","\ufeff"+exportCSV(rounds,rows,example),"text/csv;charset=utf-8");
function disconnect(){
  source=null;area=null;start=null;video.onseeked=null;
  if(stream) stream.getTracks().forEach(t=>t.stop());
  stream=null;video.pause();video.srcObject=null;video.removeAttribute("src");video.load();image.removeAttribute("src");
  if(url) URL.revokeObjectURL(url);
  url="";fileName="";$("play").textContent="재생";video.hidden=image.hidden=canvas.hidden=$("transport").hidden=true;$("empty").hidden=false;
  $("detect").disabled=$("auto").disabled=$("full").disabled=$("read").disabled=$("sides").disabled=true;enable("close",false);$("auto").checked=false;
  $("source").textContent="영상과 사진은 기기 안에서만 처리됩니다.";clearCandidate();
}
$("close").onclick=disconnect;
function showSource(el,description){
  source=el;$("empty").hidden=true;el.hidden=canvas.hidden=false;
  $("full").disabled=$("sides").disabled=false;enable("close",true);$("source").textContent=description;
  $("transport").hidden=el!==video||!!stream;
  $("auto").disabled=el!==video;
  if(el===video && !stream)video.ontimeupdate();
  draw();
  $("detect").disabled=false;
  if(isEvo()){
    if(el===video){
      const key=stream||url;
      notify("첫 화면을 준비하고 있습니다.");
      function firstRead(retries){
        if(source!==video || (stream||url)!==key || !isEvo() || area || start)return;
        if(retries && (video.readyState<2 || black(frame()))){
          setTimeout(()=>firstRead(retries-1),250);
          return;
        }
        detect($("auto").checked);
      }
      setTimeout(()=>firstRead(8),100);
    }else detect();
  }
  else notify("구슬판의 왼쪽 위부터 오른쪽 아래까지 드래그하세요. 6행 전체와 빈칸도 포함하세요.");
}
$("file").onchange=e=>{
  const file=e.target.files[0];
  // 비워 두지 않으면 같은 파일을 다시 골라도 브라우저가 알리지 않는다.
  e.target.value="";
  if(!file)return;
  disconnect();url=URL.createObjectURL(file);fileName=file.name;
  if(file.type.startsWith("image/")){
    image.onload=()=>showSource(image,file.name);
    image.onerror=()=>notify("사진을 열 수 없습니다.",true);image.src=url;
  }else{
    const open=()=>{video.onseeked=null;showSource(video,file.name)};
    video.onloadeddata=()=>{
      if(Number.isFinite(video.duration))return open();
      // 브라우저로 녹화한 파일에는 길이가 없을 때가 있다. 끝으로 옮겨 봐야 길이를 알 수 있다.
      video.onseeked=()=>{video.onseeked=open;video.currentTime=0};
      video.currentTime=Number.MAX_SAFE_INTEGER;
    };
    video.src=url;
  }
};
video.onerror=()=>{if(video.hasAttribute("src"))notify("영상을 열지 못했습니다. 브라우저가 지원하는 MP4 또는 WebM을 선택하세요.",true)};
$("share").onclick=async()=>{
  if(!navigator.mediaDevices?.getDisplayMedia)return notify("이 환경에서는 화면 공유를 지원하지 않습니다. 녹화본을 여세요.",true);
  try{
    const capture=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
    disconnect();stream=capture;
    capture.getVideoTracks()[0].onended=()=>{
      if(stream!==capture)return;
      disconnect();notify("화면 공유가 끝났습니다. 추가한 기록은 그대로 있습니다. 이어서 읽으려면 다시 공유하세요.");
    };
    video.onloadeddata=()=>showSource(video,"화면 공유 중 · 권한이 있는 화면만 선택하세요.");
    video.srcObject=capture;await video.play();
  }catch{notify("공유를 시작하지 못했습니다. 권한을 확인하거나 녹화본을 여세요.",true)}
};
$("play").onclick=()=>video.paused?video.play():video.pause();
video.onplay=()=>$("play").textContent="일시 정지";
video.onpause=()=>{
  $("play").textContent="재생";
  if($("readInfo").textContent===WAITING)say("readInfo","재생이 중지되어 한 번만 읽었습니다. 이 화면을 읽으려면 현재 판독을 누르세요.");
};
video.ondurationchange=()=>{if(Number.isFinite(video.duration))$("seek").max=video.duration};
video.ontimeupdate=()=>{$("seek").value=video.currentTime;$("time").textContent=clock(video.currentTime)+" / "+(Number.isFinite(video.duration)?clock(video.duration):"…")};
$("seek").oninput=e=>{video.pause();video.currentTime=Number(e.target.value)};
video.onseeking=()=>clearCandidate("이동한 화면에서 다시 판독하세요.");
function dimensions(){
  const w=source.videoWidth||source.naturalWidth,h=source.videoHeight||source.naturalHeight;
  const factor=Math.min(canvas.clientWidth/w,canvas.clientHeight/h);
  return {w,h,scale:factor,left:(canvas.clientWidth-w*factor)/2,top:(canvas.clientHeight-h*factor)/2};
}
function point(e){
  const {w,h,scale,left,top}=dimensions(),rect=canvas.getBoundingClientRect();
  const clip=x=>Math.min(1,Math.max(0,x));
  return [clip((e.clientX-rect.left-left)/(w*scale)),clip((e.clientY-rect.top-top)/(h*scale))];
}
/** 영역의 네 변(픽셀). 아직 정하지 않았으면 화면 전체다. */
function edges(){
  const {w,h}=dimensions(),a=area??{x:0,y:0,w:1,h:1};
  return {left:a.x*w,top:a.y*h,right:(a.x+a.w)*w,bottom:(a.y+a.h)*h};
}
for(const id of ["left","top","right","bottom"]){
  $(id).oninput=e=>{
    const {w,h}=dimensions(),now=edges(),value=e.target.valueAsNumber;
    // 맞은편 변을 넘지 않는다.
    now[id]={left:Math.min(value,now.right-8),right:Math.max(value,now.left+8),
      top:Math.min(value,now.bottom-8),bottom:Math.max(value,now.top+8)}[id];
    area={x:now.left/w,y:now.top/h,w:(now.right-now.left)/w,h:(now.bottom-now.top)/h};
    candidate="";enable("accept",false);$("read").disabled=false;draw();
  };
  // 한 픽셀씩 옮길 수 있어야 하므로 드래그와 달리 가까운 판에 맞추지 않는다.
  $(id).onchange=()=>scan(false);
}
function draw(){
  if(!source)return;
  canvas.width=canvas.clientWidth;canvas.height=canvas.clientHeight;
  const {w:across,h:down}=dimensions();
  $("left").max=$("right").max=across;$("top").max=$("bottom").max=down;
  for(const [id,value] of Object.entries(edges()))$(id).value=value;
  if(!area)return;
  const ctx=canvas.getContext("2d"),d=dimensions(),cols=Number($("cols").value);
  const x=d.left+area.x*d.w*d.scale,y=d.top+area.y*d.h*d.scale,w=area.w*d.w*d.scale,h=area.h*d.h*d.scale;
  ctx.strokeStyle="#55ffce";ctx.lineWidth=2;ctx.strokeRect(x,y,w,h);
  if(isEvo())return;
  ctx.lineWidth=1;ctx.globalAlpha=.62;
  if(!Number.isInteger(cols)||cols<1||cols>40)return;
  for(let i=1;i<cols;i++)ctx.strokeRect(x+w*i/cols,y,0,h);
  for(let i=1;i<6;i++)ctx.strokeRect(x,y+h*i/6,w,0);
}
new ResizeObserver(draw).observe($("stage"));
// 고정된 안내줄이 초점을 가리지 않게 그만큼 비우고 옮긴다. 안내줄의 높이는 글에 따라 바뀐다.
new ResizeObserver(()=>{document.documentElement.style.scrollPaddingTop=$("status").offsetHeight+12+"px"}).observe($("status"));
canvas.onpointerdown=e=>{
  if(!source)return;
  canvas.setPointerCapture(e.pointerId);start=point(e);areaBefore=area;
};
canvas.onpointermove=e=>{
  if(!start)return;
  const [x,y]=point(e),[a,b]=start;
  area={x:Math.min(x,a),y:Math.min(y,b),w:Math.abs(x-a),h:Math.abs(y-b)};draw();
};
canvas.onpointerup=e=>{
  if(!start)return;
  canvas.onpointermove(e);start=null;
  const {w,h,scale}=dimensions();
  if(area.w*w*scale<8 && area.h*h*scale<8){area=areaBefore;draw();return}
  if(isEvo()){area=snap(area)??area;draw()}
  clearCandidate();$("read").disabled=false;scan(false);
};
canvas.onpointercancel=()=>{start=null;area=areaBefore;draw()};
$("cols").oninput=()=>{clearCandidate("열 수를 확인한 뒤 현재 판독을 누르세요.");draw()};
function frame(){
  const {w,h}=dimensions();
  const scale=Math.min(1,Math.sqrt(3500000/(w*h)));
  const tmp=document.createElement("canvas");
  tmp.width=Math.round(w*scale);tmp.height=Math.round(h*scale);
  const ctx=tmp.getContext("2d");
  ctx.drawImage(source,0,0,tmp.width,tmp.height);
  return ctx.getImageData(0,0,tmp.width,tmp.height);
}
/** 지정한 영역과 겹치는 로드 판의 정확한 자리. 찾지 못하면 null이다. */
function snap(drawn){
  try{return findArea(frame(),drawn)}catch{return null}
}
function detect(auto=false){
  const near=area;
  clearCandidate(undefined,false,auto);area=null;$("read").disabled=true;draw();
  if(!source)return;
  guard(()=>{
    area=(near && snap(near))??findArea(frame());draw();$("read").disabled=false;
    notify(FOUND);scan(auto);
  });
  if(!area && !auto)$("place").open=true;
}
$("detect").onclick=()=>detect();
$("reader").onchange=()=>{
  area=null;clearCandidate();draw();$("read").disabled=true;
  $("colLabel").hidden=$("beadHint").hidden=isEvo();
  $("hint").hidden=$("detect").hidden=!isEvo();
  if(source && isEvo())detect();
  else if(source)notify("구슬판을 드래그하거나 전체 영역을 선택하세요.");
};
function beadGrid(){
  const cols=Number($("cols").value),{w,h}=dimensions();
  if(!Number.isInteger(cols)||cols<1||cols>40) throw Error("열 수는 1~40 사이의 정수로 입력하세요.");
  if(area.w*w/cols<7 || area.h*h/6<7) throw Error("구슬판을 더 크게 보여 주세요.");
  const patch=document.createElement("canvas");
  patch.width=cols*32;patch.height=192;
  const ctx=patch.getContext("2d");
  ctx.drawImage(source,area.x*w,area.y*h,area.w*w,area.h*h,0,0,patch.width,patch.height);
  return readGrid(ctx.getImageData(0,0,patch.width,patch.height).data,patch.width,patch.height,cols);
}
let told="";
/** 스스로 읽을 때는 새 결과가 나왔을 때만 화면 낭독기에 알린다. */
function scan(auto){
  if(!source||!area||start)return;
  let seen="";
  try{
    if(source===video && (video.seeking||video.readyState<2)) throw Error("영상이 준비된 뒤 다시 읽으세요.");
    seen=isEvo()?readEvolution(frame(),area,rounds):beadGrid();
    if(auto && previous!==seen){
      clearCandidate(WAITING,true,true);previous=seen;return;
    }
    previous=seen;
    const extra=additions(sequence(),seen);
    const time=observedTime();
    if(time!==null && extra){
      observed=observed.filter(o=>seen.startsWith(o.seen));
      if(observed.at(-1)?.seen!==seen) observed.push({seen,time});
    }
    candidate=extra;$("preview").textContent=seen;
    enable("accept",extra && !example);
    const info=example?"새 슈를 눌러 예시를 닫으세요.":extra?"총 "+seen.length+"판 · 추가 후보 "+extra.length+"판 "+extra:"기록과 일치합니다. 추가할 판이 없습니다.";
    say("readInfo",info,auto && info===told);told=info;
    // 자동 찾기가 실패한 뒤 직접 가리켜 읽었으면 찾지 못했다는 안내를 거둔다.
    if(!auto && isEvo() && $("status").classList.contains("warn"))notify(FOUND);
  }catch(e){
    clearCandidate(e.message,true,auto);
    // 읽었지만 기록에 잇지 못한 화면이다. 잊으면 자동 판독이 까닭과 확인 중이라는 글을 번갈아 보여 준다.
    previous=seen;
  }
}
$("full").onclick=()=>{
  clearCandidate();area={x:0,y:0,w:1,h:1};$("read").disabled=false;draw();scan(false);
};
$("read").onclick=()=>scan(false);
$("accept").onclick=()=>guard(()=>{
  const times=Array(candidate.length).fill(null);
  for(const o of observed) times[o.seen.length-rounds.length-1]=o.time;
  append(candidate,times);
});
$("auto").onchange=()=>clearCandidate("자동 판독 설정을 바꿨습니다. 재생하거나 현재 판독을 누르세요.");
setInterval(()=>{
  if(!$("auto").checked || source!==video || video.paused || video.seeking || start)return;
  if(!area && isEvo())detect(true);
  else scan(true);
},450);
window.addEventListener("beforeunload",e=>{if(unsaved && rounds.length)e.preventDefault()});
window.addEventListener("pagehide",()=>{if(stream)disconnect()});
render();
