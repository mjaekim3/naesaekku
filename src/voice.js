import "./voice.css";
import { VoiceAudioTimeline, ENROLLMENT_SECONDS, ENROLLMENT_CLIPS, DEFAULT_SPEAKER_THRESHOLD } from "../core/speaker.mjs";
import { DEFAULT_MIC_SENSITIVITY, normalizeSensitivity, thresholdDb, VoiceInputGate } from "../core/voice-input.mjs";
import { DEFAULT_VOICE_COMMANDS, VOICE_ACTIONS, buildCommandGrammar, isConfidentCommand } from "../core/voice-commands.mjs";

const api = window.voiceDesktop;
const root = document.querySelector("#root");
root.innerHTML = `
  <main>
    <header><h1>음성으로 교감하기</h1><p>평소에 불러주던 말에 내새꾸가 반응해요.</p></header>
    <section class="panel">
      <div class="heading"><h2>한국어 음성 인식</h2><span id="mic-status" class="pill" role="status">마이크 OFF</span></div>
      <p id="model-status">한국어 오프라인 모델 확인 중…</p>
      <div class="actions"><button id="install">무료 모델 설치 (87MB)</button><button id="import">모델 ZIP 가져오기</button></div>
      <button id="toggle" class="primary" disabled>마이크 켜기</button>
      <button id="probe">마이크 입력 테스트</button>
      <div class="sensitivity">
        <div class="heading"><label for="sensitivity">마이크 감도</label><strong id="sensitivity-value">40%</strong></div>
        <input id="sensitivity" type="range" min="0" max="100" step="5" value="40">
        <div class="heading small"><span>낮음 · 주변 소리 차단</span><span>높음 · 작은 소리 감지</span></div>
        <p class="small" id="threshold"></p>
      </div>
      <div id="live" hidden><div class="heading"><label for="level">마이크 입력</label><span id="gate-state">대기 중</span></div><meter id="level" min="-60" max="0" value="-60" optimum="0"></meter><p id="input-db" class="small"></p><p id="heard" class="small"></p></div>
      <button id="hide" hidden>창 숨기고 계속 듣기</button>
      <p class="small">음성은 PC에서만 처리되며 원본 녹음·외부 전송하지 않아요. 모델 설치 후 인터넷 연결이 필요 없어요. 창을 닫거나 화면을 잠그면 마이크가 꺼져요.</p>
      <p id="feedback" role="status" aria-live="polite"></p>
    </section>
    <section class="panel">
      <div class="heading"><h2>보호자 목소리 인증</h2><button id="speaker-toggle" disabled>OFF</button></div>
      <p id="speaker-status" class="small">보호자 설정 확인 중…</p>
      <div class="actions"><button id="speaker-install">무료 인증 모델 설치 (40MB)</button><button id="speaker-import">모델 파일 가져오기</button></div>
      <div id="speaker-profiles"></div>
      <div id="enroll-controls" class="actions"><input id="owner-name" maxlength="32" placeholder="보호자 이름" aria-label="보호자 이름"><button id="enroll">목소리 등록</button></div>
      <p class="small" id="enroll-info">등록은 조용한 곳에서 본인 또는 동의한 보호자의 목소리로 진행해 주세요. 암호화된 특징값만 저장합니다.</p>
      <progress id="enroll-progress" max="100" value="0" hidden></progress>
      <div id="speaker-slider"><div class="heading"><label for="speaker-threshold">목소리 일치 기준</label><span id="speaker-threshold-value">55%</span></div><input type="range" id="speaker-threshold" min="40" max="80" step="5" value="55"><div class="heading small"><span>허용 범위 넓음</span><span>엄격</span></div></div>
      <p class="small">인증을 켜면 등록된 보호자의 명령만 실행합니다. 짧은 음성, 비슷한 목소리 또는 녹음은 정확히 구별하지 못할 수 있어요.</p>
    </section>
    <section class="panel">
      <h2>내 명령어</h2><p class="small">말과 동작을 연결해 주세요. 등록한 명령어 중심으로 듣고, 확신도가 낮은 음성은 무시합니다.</p>
      <div id="commands"></div>
      <div class="actions"><button id="add">+ 명령어 추가</button><button id="save">저장</button></div>
      <p class="small">꼬리 흔들기는 반겨주기 2프레임이 있는 신규 동작 시트에서 재생됩니다. 기존 펫은 반겨주기 동작으로 대신해요.</p>
    </section>
  </main>`;
const $ = id => document.getElementById(id);
let rows = [], modelReady = false, busy = false, active = false, starting = false, dirty = false, probing = false;
let epoch = 0, model, recognizer, stream, context, source, processor, muted, pendingModel, cancelLoad, inputGate;
let sensitivity=DEFAULT_MIC_SENSITIVITY;
let speakerState={enabled:false,threshold:DEFAULT_SPEAKER_THRESHOLD,profiles:[],modelReady:false,available:false};
let enrolling=null,timeline=null,speakerThresholdDraft=null;
function renderSpeaker(){
  const v=speakerState;
  $("speaker-toggle").textContent=v.enabled?"ON":"OFF";
  $("speaker-toggle").classList.toggle("speaker-on",v.enabled);
  $("speaker-toggle").disabled=busy||active||starting||v.locked||!v.available||(!v.enabled&&(!v.modelReady||!v.profiles.length));
  $("speaker-status").textContent=v.locked?"저장된 특징값을 열 수 없어요. 인증 명령은 차단됩니다.":!v.available?"PC의 데이터 암호화 기능을 사용할 수 없어요.":v.modelReady?(v.enabled?"등록된 목소리만 반응":"인증 OFF · 모든 목소리 허용"):"최초 1회 무료 인증 모델 설치가 필요해요.";
  $("speaker-install").hidden=v.modelReady||!v.available;
  $("speaker-import").hidden=v.modelReady||!v.available;
  $("speaker-install").disabled=$("speaker-import").disabled=busy||active||starting;
  $("owner-name").disabled=busy||active||starting||!v.modelReady||v.locked||!v.available;
  $("enroll").disabled=busy||starting||(!enrolling&&(active||!v.modelReady||!v.available||v.locked||v.profiles.length>=8));
  $("enroll").textContent=enrolling?"등록 취소":"목소리 등록";
  $("speaker-threshold").disabled=busy||starting||!!enrolling||!v.available||v.locked;
  const displayedThreshold=speakerThresholdDraft??Math.round(v.threshold*100);
  $("speaker-threshold").value=displayedThreshold;
  $("speaker-threshold-value").textContent=displayedThreshold+"%";
  $("speaker-profiles").replaceChildren();
  for(const profile of v.profiles){
    const row=document.createElement("div");row.className="owner-row";
    const name=document.createElement("span");name.textContent=profile.name;
    const del=document.createElement("button");del.textContent="삭제";del.disabled=busy||active||starting||v.locked;
    del.onclick=()=>{if(confirm(profile.name+"의 목소리 특징값을 삭제할까요?"))speakerOperation(()=>api.speakerDelete(profile.id));};
    row.append(name,del);$("speaker-profiles").append(row);
  }
}
function speakerUpdate(value){if(value)speakerState=value;renderSpeaker();}
async function speakerOperation(fn){
  busy=true;controls();
  try{const result=await fn();speakerUpdate(result.speaker);feedback("보호자 설정을 업데이트했어요.");}
  catch(e){feedback("보호자 설정 오류: "+String(e.message||e).slice(0,240));}
  finally{busy=false;controls();}
}
function collectEnrollment(samples,token){
  const session=enrolling;if(!session||session.sending)return;
  session.parts.push(Float32Array.from(samples));session.size+=samples.length;
  const target=16000*ENROLLMENT_SECONDS;
  $("enroll-progress").value=Math.min(100,100*(session.count+session.size/target)/ENROLLMENT_CLIPS);
  if(session.size<target)return;
  const audio=new Float32Array(target);let offset=0;
  for(const part of session.parts){const n=Math.min(part.length,target-offset);if(n>0)audio.set(part.subarray(0,n),offset);offset+=n;if(offset>=target)break;}
  session.size=0;session.parts=[];session.sending=true;
  $("enroll-info").textContent="목소리 특징을 분석하는 중…";
  api.speakerSample(audio).then(async result=>{
    if(epoch!==token||enrolling!==session)return;
    session.count=result.count;
    if(result.complete){
      speakerUpdate(result.settings);await stop("보호자 목소리를 등록했어요. 원하는 경우 인증을 켜 주세요.");
      $("enroll-info").textContent="등록 완료. 보호자 목소리 인증을 켤 수 있어요.";
    }else{
      session.sending=false;
      $("enroll-info").textContent="등록 "+session.count+"/"+ENROLLMENT_CLIPS+" 완료 · 계속 다른 문장을 자연스럽게 말해 주세요.";
    }
  }).catch(error=>{
    if(epoch!==token||enrolling!==session)return;
    session.sending=false;
    $("enroll-info").textContent="다시 시도: "+String(error.message||error).slice(0,180)+" · 6초 동안 말해 주세요.";
  });
}

function showSensitivity(value) {
  sensitivity=normalizeSensitivity(value);
  $("sensitivity").value=sensitivity;
  $("sensitivity-value").textContent=sensitivity+"%";
  const db=thresholdDb(sensitivity);
  $("threshold").textContent="감지 기준: "+Math.round(db)+" dBFS · 값보다 작은 입력은 무시해요.";
  $("level").low=Math.max(-60,db); $("level").high=Math.max(-60,db);
  inputGate?.setSensitivity(sensitivity);
}
function feedback(text) { $("feedback").textContent = text; }
function controls() {
  $("mic-status").textContent = active ? "마이크 ON" : starting ? "준비 중" : "마이크 OFF";
  $("mic-status").classList.toggle("on", active);
  $("model-status").textContent = modelReady ? "한국어 모델 설치 완료 · 오프라인" : "최초 1회 무료 모델 설치가 필요해요.";
  $("install").hidden = modelReady; $("import").hidden = modelReady;
  $("sensitivity").disabled=busy||!api;
  $("install").disabled = busy || !api; $("import").disabled = busy || !api;
  $("toggle").disabled = !api || busy || (!modelReady && !active && !starting) || (dirty && !active && !starting);
  $("probe").disabled = !api || busy || ((active || starting) && !probing);
  $("probe").textContent = probing ? "입력 테스트 종료" : "마이크 입력 테스트";
  $("live").hidden = !active;
  $("toggle").textContent = active || starting ? "마이크 끄기" : "마이크 켜기";
  $("hide").hidden = !active || probing;
  $("add").disabled = busy || active || starting || rows.length >= 30;
  $("save").disabled = busy || active || starting || !dirty;
  $("commands").querySelectorAll("input,select,button").forEach(el => { el.disabled = busy || active || starting; });
  renderSpeaker();
}
function renderRows() {
  $("commands").replaceChildren();
  rows.forEach((row, index) => {
    const div = document.createElement("div"); div.className = "command";
    const phrase = document.createElement("input"); phrase.value = row.phrase; phrase.maxLength = 80; phrase.placeholder = "예: 산책 갈까?";
    phrase.setAttribute("aria-label", `명령어 ${index+1}`);
    phrase.oninput = () => { row.phrase = phrase.value; dirty = true; controls(); };
    const select = document.createElement("select"); select.setAttribute("aria-label", `동작 ${index+1}`);
    Object.entries(VOICE_ACTIONS).forEach(([value, label]) => { const opt = document.createElement("option"); opt.value=value; opt.textContent=label; select.append(opt); });
    select.value = row.action; select.onchange = () => { row.action=select.value; dirty=true; controls(); };
    const test = document.createElement("button"); test.textContent = "테스트"; test.title = "동작 미리보기";
    test.onclick = async () => { if (dirty) return feedback("명령어를 먼저 저장해 주세요."); await api?.testAction(row.action); };
    const remove = document.createElement("button"); remove.textContent = "삭제"; remove.setAttribute("aria-label", `명령어 ${index+1} 삭제`);
    remove.onclick = () => { rows.splice(index,1); dirty=true; renderRows(); };
    div.append(phrase, select, test, remove); $("commands").append(div);
  });
  controls();
}
function update(state) {
  rows = state.commands.map(row => ({...row})); modelReady = state.modelReady; dirty=false; showSensitivity(state.sensitivity); speakerUpdate(state.speaker); renderRows();
}
async function release() {
  epoch++; active=false; starting=false; probing=false;
  enrolling=null;timeline?.clear();timeline=null; $("enroll-progress").hidden=true;
  $("enroll-info").textContent="조용한 곳에서 30초 이상 자연스럽게 말해 주세요. 원본 음성은 저장하지 않아요.";
  $("level").value=-60; $("heard").textContent=""; $("input-db").textContent=""; $("gate-state").textContent="대기 중"; inputGate=null;
  cancelLoad?.(); cancelLoad=null;
  if (processor) { processor.onaudioprocess=null; processor.disconnect(); }
  source?.disconnect(); muted?.disconnect();
  stream?.getTracks().forEach(track => track.stop());
  if (context && context.state !== "closed") context.close().catch(() => {});
  try { recognizer?.remove(); } catch {}
  for (const item of [model,pendingModel]) { try { item?.terminate(); } catch {} try { item?.worker?.terminate(); } catch {} }
  processor=source=muted=stream=context=recognizer=model=pendingModel=null;
  controls();
}
async function stop(message = "마이크가 꺼졌어요.") {
  await release(); feedback(message);
  try { await api?.disable(); } catch {}
}
async function start(probeOnly = false, enrollName = null) {
  if (active || starting || busy || (!probeOnly && (dirty || !modelReady))) return;
  starting=true; probing=probeOnly; const token=++epoch;
  if(enrollName){enrolling={parts:[],size:0,count:0,sending:false};$("enroll-progress").value=0;$("enroll-progress").hidden=false;}
  let stage="마이크 사용 권한";
  controls(); feedback("마이크 사용 준비 중…");
  try {
    const state=await (enrollName?api.speakerEnroll(enrollName):probeOnly ? api.probe() : api.enable());
    if(epoch===token)speakerUpdate(state.speaker);
    if (epoch !== token) return;
    if (!probeOnly) {
      stage="음성 인식 엔진";
      feedback("로컬 인식 엔진을 불러오는 중이에요…");
      const { Model } = await import("vosk-browser");
      if (epoch !== token) return;
      stage="한국어 모델";
      feedback("한국어 모델을 불러오는 중이에요. 첫 실행은 오래 걸릴 수 있어요.");
      // A new cache key avoids any partially extracted model from the prior release.
      const candidate = new Model(new URL("./model-ko-0.22.tar.gz?cache=2", document.baseURI).href, -2);
      pendingModel=candidate;
      await new Promise((resolve,reject) => {
        const timeout=setTimeout(() => reject(Error("모델 준비 시간이 초과됐어요.")), 180000);
        const fail=message=>{clearTimeout(timeout);reject(Error(message));};
        cancelLoad=()=>fail("Canceled");
        candidate.on("load", ev => { clearTimeout(timeout); ev.result ? resolve() : fail("음성 모델을 열지 못했어요."); });
        candidate.on("error", ev => fail(ev.error || "음성 모델 오류"));
        // vosk-browser 0.0.8 does not forward native Worker errors itself.
        candidate.worker?.addEventListener("error", ev => fail(ev.message || "음성 인식 워커 오류"), {once:true});
      });
      if (epoch !== token) return;
      cancelLoad=null; pendingModel=null; model=candidate;
    }
    stage="마이크 연결";
    feedback("Windows 마이크에 연결하는 중이에요…");
    const media = await navigator.mediaDevices.getUserMedia({ video:false, audio:{ channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:false } });
    if (epoch !== token) { media.getTracks().forEach(t => t.stop()); return; }
    stream=media;
    stage="오디오 처리";
    context=new AudioContext({sampleRate:16000});
    await context.resume();
    if (epoch !== token) return;
    if (!probeOnly) {
      stage="한국어 인식기";
      if(speakerState.enabled)timeline=new VoiceAudioTimeline(context.sampleRate);
      recognizer=new model.KaldiRecognizer(context.sampleRate, buildCommandGrammar(rows));
      recognizer.setWords(true);
      recognizer.on("result", async event => {
        if (!active || epoch !== token) return;
        const text=event.result?.text || "";
        if (!text.trim()) return;
        $("heard").textContent="인식: "+text;
        if (!isConfidentCommand(event.result)) { feedback("확실히 알아듣지 못했어요. 다시 말해 주세요."); return; }
        try {
          const audio=speakerState.enabled?timeline?.slice(event.result.result):null;
          if(speakerState.enabled&&!audio){feedback("목소리 인증에는 충분한 길이의 음성이 필요해요. 조금 천천히 말해 주세요.");return;}
          const result=await api.transcript(speakerState.enabled?{text,audio}:text);
          const action=typeof result==="string"?result:result?.action;
          if (epoch === token && active) feedback(action ? (result?.name?result.name+"님의 명령 · ":"명령을 알아들었어요! · ")+VOICE_ACTIONS[action] : result?.reason||"등록된 문장으로 말해 보세요.");
        } catch { if(epoch===token)feedback("음성 명령 확인 중 오류가 발생했어요."); }
      });
      recognizer.on("error", event => { if (epoch === token) stop("한국어 인식 오류: "+(event.error || "알 수 없는 오류")); });
    }
    stage="오디오 입력";
    stream.getTracks().forEach(track => track.addEventListener("ended", () => { if (epoch === token) stop("마이크 연결이 끊겼어요."); }));
    source=context.createMediaStreamSource(stream);
    inputGate=new VoiceInputGate({sampleRate:context.sampleRate,sensitivity});
    processor=context.createScriptProcessor(2048,1,1);
    muted=context.createGain(); muted.gain.value=0;
    processor.onaudioprocess=event => {
      if (!active || epoch !== token) return;
      try {
        const input=inputGate.process(event.inputBuffer.getChannelData(0));
        $("level").value=Math.max(-60,input.db);
        $("input-db").textContent="현재 "+Math.round(input.db)+" dBFS / 기준 "+Math.round(input.threshold)+" dBFS";
        $("gate-state").textContent=input.above?"감지 중":input.open?"입력 유지":"주변 소리 차단";
        if(enrolling)collectEnrollment(input.samples,token);
        if (!probeOnly) {timeline?.push(input.samples);recognizer.acceptWaveformFloat(input.samples,context.sampleRate);}
      } catch (error) { stop("오디오 입력 오류: "+(error.message || error)); }
    };
    source.connect(processor); processor.connect(muted); muted.connect(context.destination);
    active=true; starting=false; controls();
    if(enrollName){$("enroll-info").textContent="등록 중 0/5 · 약 30초 동안 자연스럽게 여러 문장을 말해 주세요.";feedback("등록 중에는 명령을 실행하지 않아요.");}
    else feedback(probeOnly ? "말해 보세요. 입력 막대가 움직이면 마이크가 연결된 거예요. 테스트 중에는 명령을 실행하지 않아요." : "듣고 있어요. “산책 갈까?”라고 말해 보세요.");
  } catch (error) {
    if (epoch === token) await stop(stage+" 실패: "+(error?.name === "NotAllowedError" ? "Windows 마이크 권한을 확인해 주세요." : String(error?.message || error).slice(0,300)));
  }
}
async function install(imported) {
  busy=true; controls(); feedback("한국어 모델을 준비하는 중이에요. 잠시 기다려 주세요.");
  try { update(await (imported ? api.importModel() : api.install())); feedback(modelReady ? "모델 설치 완료. 마이크를 켜 보세요." : "설치가 취소됐어요."); }
  catch (error) { feedback("모델 설치 실패: " + error.message); }
  finally { busy=false; controls(); }
}
$("speaker-install").onclick=()=>{feedback("화자 인증 모델을 다운로드하는 중이에요…");speakerOperation(()=>api.speakerInstall());};
$("speaker-import").onclick=()=>speakerOperation(()=>api.speakerImport());
$("speaker-toggle").onclick=()=>speakerOperation(()=>api.speakerEnabled(!speakerState.enabled));
$("speaker-threshold").oninput=()=>{
  speakerThresholdDraft=Number($("speaker-threshold").value);
  $("speaker-threshold-value").textContent=speakerThresholdDraft+"%";
};
$("speaker-threshold").onchange=async()=>{
  // Snapshot the thumb value before speakerOperation refreshes the controls.
  const selected=Number($("speaker-threshold").value);
  speakerThresholdDraft=selected;
  try { await speakerOperation(()=>api.speakerThreshold(selected/100)); }
  finally { speakerThresholdDraft=null; renderSpeaker(); }
};
$("enroll").onclick=()=>{if(enrolling){stop();return;}const name=$("owner-name").value.trim();if(!name){feedback("보호자 이름을 입력해 주세요.");return;}if(confirm("본인 또는 동의한 보호자의 목소리 특징값을 암호화해 이 PC에 등록할까요?"))start(true,name);};
$("sensitivity").oninput=()=>showSensitivity(Number($("sensitivity").value));
$("sensitivity").onchange=async()=>{ try { await api?.saveSensitivity(sensitivity); } catch { feedback("마이크 감도를 저장하지 못했어요."); } };
$("install").onclick=()=>install(false); $("import").onclick=()=>install(true);
$("toggle").onclick=()=>active||starting ? stop() : start(); $("probe").onclick=()=>probing ? stop() : start(true); $("hide").onclick=()=>api.hide();
$("add").onclick=()=>{ rows.push({phrase:"",action:"wag"}); dirty=true; renderRows(); };
$("save").onclick=async()=>{ busy=true; controls(); try { update(await api.saveCommands(rows)); feedback("명령어를 저장했어요."); } catch(error){ feedback(error.message); } finally {busy=false; controls();} };
api?.onStop(()=> { if (active || starting) { release(); feedback("마이크가 꺼졌어요."); } });
window.addEventListener("pagehide",()=>release());
if (api) { try{ update(await api.status()); } catch { feedback("음성 설정을 불러오지 못했어요."); } }
else { update({ commands:DEFAULT_VOICE_COMMANDS, modelReady:false }); feedback("데스크톱 앱에서 음성 인식을 사용할 수 있어요."); }
