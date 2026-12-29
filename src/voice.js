import "./voice.css";
import { DEFAULT_VOICE_COMMANDS, VOICE_ACTIONS } from "../core/voice-commands.mjs";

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
      <button id="hide" hidden>창 숨기고 계속 듣기</button>
      <p class="small">음성은 PC에서만 처리되며 녹음·저장·외부 전송하지 않아요. 모델 설치 후 인터넷 연결이 필요 없어요. 창을 닫거나 화면을 잠그면 마이크가 꺼져요.</p>
      <p id="feedback" role="status" aria-live="polite"></p>
    </section>
    <section class="panel">
      <h2>내 명령어</h2><p class="small">말과 동작을 연결해 주세요. 저장한 문장 전체를 인식하면 반응합니다.</p>
      <div id="commands"></div>
      <div class="actions"><button id="add">+ 명령어 추가</button><button id="save">저장</button></div>
      <p class="small">꼬리 흔들기는 반겨주기 2프레임이 있는 신규 동작 시트에서 재생됩니다. 기존 펫은 반겨주기 동작으로 대신해요.</p>
    </section>
  </main>`;
const $ = id => document.getElementById(id);
let rows = [], modelReady = false, busy = false, active = false, starting = false, dirty = false;
let epoch = 0, model, recognizer, stream, context, source, processor, muted, pendingModel, cancelLoad;
function feedback(text) { $("feedback").textContent = text; }
function controls() {
  $("mic-status").textContent = active ? "마이크 ON" : starting ? "준비 중" : "마이크 OFF";
  $("mic-status").classList.toggle("on", active);
  $("model-status").textContent = modelReady ? "한국어 모델 설치 완료 · 오프라인" : "최초 1회 무료 모델 설치가 필요해요.";
  $("install").hidden = modelReady; $("import").hidden = modelReady;
  $("install").disabled = busy || !api; $("import").disabled = busy || !api;
  $("toggle").disabled = !api || busy || !modelReady || (dirty && !active && !starting);
  $("toggle").textContent = active || starting ? "마이크 끄기" : "마이크 켜기";
  $("hide").hidden = !active;
  $("add").disabled = busy || active || starting || rows.length >= 30;
  $("save").disabled = busy || active || starting || !dirty;
  $("commands").querySelectorAll("input,select,button").forEach(el => { el.disabled = busy || active || starting; });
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
  rows = state.commands.map(row => ({...row})); modelReady = state.modelReady; dirty=false; renderRows();
}
async function release() {
  epoch++; active=false; starting=false;
  cancelLoad?.(); cancelLoad=null;
  if (processor) { processor.onaudioprocess=null; processor.disconnect(); }
  source?.disconnect(); muted?.disconnect();
  stream?.getTracks().forEach(track => track.stop());
  if (context && context.state !== "closed") context.close().catch(() => {});
  recognizer?.remove(); model?.terminate(); pendingModel?.terminate();
  processor=source=muted=stream=context=recognizer=model=pendingModel=null;
  controls();
}
async function stop(message = "마이크가 꺼졌어요.") {
  await release(); feedback(message);
  try { await api?.disable(); } catch {}
}
async function start() {
  if (active || starting || busy || dirty || !modelReady) return;
  starting=true; const token=++epoch; controls(); feedback("로컬 인식 모델을 불러오는 중이에요…");
  try {
    await api.enable();
    if (epoch !== token) return;
    const { Model } = await import("vosk-browser");
    if (epoch !== token) return;
    const candidate = new Model(new URL("./model-ko-0.22.tar.gz", document.baseURI).href, -2);
    pendingModel=candidate;
    await new Promise((resolve,reject) => {
      const timeout=setTimeout(() => reject(Error("모델 준비 시간이 초과됐어요.")), 120000);
      cancelLoad=()=>{clearTimeout(timeout);reject(Error("Canceled"));};
      candidate.on("load", ev => { clearTimeout(timeout); ev.result ? resolve() : reject(Error("음성 모델을 열지 못했어요.")); });
      candidate.on("error", ev => { clearTimeout(timeout); reject(Error(ev.error || "음성 모델 오류")); });
    });
    if (epoch !== token) { candidate.terminate(); return; }
    cancelLoad=null; pendingModel=null; model=candidate;
    const media = await navigator.mediaDevices.getUserMedia({ video:false, audio:{ channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true } });
    if (epoch !== token) { media.getTracks().forEach(t => t.stop()); return; }
    stream=media;
    context=new AudioContext({sampleRate:16000});
    await context.resume();
    if (epoch !== token) return;
    recognizer=new model.KaldiRecognizer(context.sampleRate);
    recognizer.on("result", async event => {
      if (!active || epoch !== token) return;
      const text=event.result?.text || "";
      if (!text.trim()) return;
      try { const action=await api.transcript(text); if (epoch === token && active && action) feedback("명령을 알아들었어요! · " + VOICE_ACTIONS[action]); } catch {}
    });
    recognizer.on("error", () => { if (epoch === token) stop("음성 인식 오류로 마이크를 껐어요."); });
    stream.getTracks().forEach(track => track.addEventListener("ended", () => { if (epoch === token) stop("마이크 연결이 끊겼어요."); }));
    source=context.createMediaStreamSource(stream);
    // ScriptProcessor is compatible with Vosk's browser API. A muted output
    // keeps the audio graph running without playing the user's microphone back.
    processor=context.createScriptProcessor(4096,1,1);
    muted=context.createGain(); muted.gain.value=0;
    processor.onaudioprocess=event => { if (active && epoch === token) { try { recognizer.acceptWaveform(event.inputBuffer); } catch { stop("음성 인식 오류로 마이크를 껐어요."); } } };
    source.connect(processor); processor.connect(muted); muted.connect(context.destination);
    active=true; starting=false; controls(); feedback("듣고 있어요. “산책 갈까?”라고 말해 보세요.");
  } catch (error) {
    if (epoch === token) await stop("시작하지 못했어요. " + (error?.name === "NotAllowedError" ? "Windows 마이크 권한을 확인해 주세요." : "모델과 마이크 연결을 확인해 주세요."));
  }
}
async function install(imported) {
  busy=true; controls(); feedback("한국어 모델을 준비하는 중이에요. 잠시 기다려 주세요.");
  try { update(await (imported ? api.importModel() : api.install())); feedback(modelReady ? "모델 설치 완료. 마이크를 켜 보세요." : "설치가 취소됐어요."); }
  catch (error) { feedback("모델 설치 실패: " + error.message); }
  finally { busy=false; controls(); }
}
$("install").onclick=()=>install(false); $("import").onclick=()=>install(true);
$("toggle").onclick=()=>active||starting ? stop() : start(); $("hide").onclick=()=>api.hide();
$("add").onclick=()=>{ rows.push({phrase:"",action:"wag"}); dirty=true; renderRows(); };
$("save").onclick=async()=>{ busy=true; controls(); try { update(await api.saveCommands(rows)); feedback("명령어를 저장했어요."); } catch(error){ feedback(error.message); } finally {busy=false; controls();} };
api?.onStop(()=> { if (active || starting) { release(); feedback("마이크가 꺼졌어요."); } });
window.addEventListener("pagehide",()=>release());
if (api) { try{ update(await api.status()); } catch { feedback("음성 설정을 불러오지 못했어요."); } }
else { update({ commands:DEFAULT_VOICE_COMMANDS, modelReady:false }); feedback("데스크톱 앱에서 음성 인식을 사용할 수 있어요."); }
