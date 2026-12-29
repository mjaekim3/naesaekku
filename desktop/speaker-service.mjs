import {readFile,writeFile,rename,rm,stat} from "node:fs/promises";
import {createHash,randomUUID} from "node:crypto";
import {join} from "node:path";
import {Worker} from "node:worker_threads";
import {SPEAKER_DIM,DEFAULT_SPEAKER_THRESHOLD,ENROLLMENT_CLIPS,speakerThreshold,unitVector,centroid,cosine,matchSpeaker,validateAudio} from "../core/speaker.mjs";

export const SPEAKER_MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx";
export const SPEAKER_MODEL_SHA="f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498";
export const SPEAKER_MODEL_BYTES=39593762;
export async function createSpeakerService({dir,safeStorage,embedOverride}){
  const path=join(dir,"speaker-profiles.encrypted"), model=join(dir,"speaker-eres2net.onnx");
  const available=()=>!!safeStorage?.isEncryptionAvailable();
  const modelReady=()=>stat(model).then(s=>s.size===SPEAKER_MODEL_BYTES,()=>false);
  let profiles=[],enabled=false,threshold=DEFAULT_SPEAKER_THRESHOLD,locked=false,installing=false,worker=null,ready=null,sequence=0,change=0;
  let enrollment=null,checking=false,writes=Promise.resolve();
  const pending=new Map();
  try{
    const data=await readFile(path);
    if(!available())throw Error("Encryption unavailable");
    const state=JSON.parse(safeStorage.decryptString(data));
    if(!Array.isArray(state.profiles)||state.profiles.length>8)throw Error("Invalid profiles");
    profiles=state.profiles.map(p=>({id:String(p.id),name:String(p.name).slice(0,32),embedding:unitVector(p.embedding)}));
    enabled=state.enabled===true; threshold=speakerThreshold(state.threshold);
  }catch(e){if(e.code!=="ENOENT"){locked=true;enabled=true;}}
  const summary=async()=>({enabled,threshold,locked,available:available(),modelReady:await modelReady(),installing,profiles:profiles.map(({id,name})=>({id,name})),enrolled:enrollment?.vectors.length??0});
  function save(next,valid=()=>true){
    if(locked||!available())throw Error("Windows 로컬 데이터 암호화를 사용할 수 없어요.");
    const operation=writes.catch(()=>{}).then(async()=>{
      if(!valid())throw Error("등록이 취소됐어요.");
      const value=next({profiles,enabled,threshold});
      await writeFile(path+".tmp",safeStorage.encryptString(JSON.stringify(value)),{mode:0o600});
      if(!valid()){await rm(path+".tmp",{force:true});throw Error("등록이 취소됐어요.");}
      await rename(path+".tmp",path);
      ({profiles,enabled,threshold}=value);change++;
    });
    writes=operation;return operation;
  }
  async function verifyFile(file){
    const info=await stat(file);
    if(info.size!==SPEAKER_MODEL_BYTES)throw Error("화자 인증 모델 크기가 일치하지 않아요.");
    const bytes=await readFile(file);
    if(createHash("sha256").update(bytes).digest("hex")!==SPEAKER_MODEL_SHA)throw Error("화자 인증 모델 무결성 검사 실패");
    return bytes;
  }
  async function install(file){
    if(installing||enrollment||checking)throw Error("다른 작업을 먼저 끝내 주세요.");
    if(!available())throw Error("로컬 데이터 암호화 기능을 사용할 수 없어요.");
    installing=true;
    try{
      if(await modelReady()){await verifyFile(model);return;}
      let bytes;
      if(file)bytes=await verifyFile(file);
      else {
        const response=await fetch(SPEAKER_MODEL_URL,{signal:AbortSignal.timeout(180000)});
        if(!response.ok||!response.body)throw Error("화자 모델 다운로드 실패");
        const chunks=[];let size=0;
        for await(const chunk of response.body){size+=chunk.length;if(size>SPEAKER_MODEL_BYTES)throw Error("모델 크기 제한 초과");chunks.push(Buffer.from(chunk));}
        bytes=Buffer.concat(chunks);
        if(bytes.length!==SPEAKER_MODEL_BYTES||createHash("sha256").update(bytes).digest("hex")!==SPEAKER_MODEL_SHA)throw Error("화자 모델 무결성 검사 실패");
      }
      await writeFile(model+".tmp",bytes,{mode:0o600});await rename(model+".tmp",model);
    }finally{installing=false;await rm(model+".tmp",{force:true});}
  }
  function shutdown(){
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error("화자 인증 종료"));}
    pending.clear();worker?.terminate();worker=null;ready=null;
  }
  async function compute(audio){
    if(embedOverride)return unitVector(await embedOverride(audio));
    if(!ready){
      await verifyFile(model);
      if(!ready) ready=new Promise((resolve,reject)=>{
        const w=new Worker(new URL("./speaker-worker.mjs",import.meta.url),{workerData:{model}});worker=w;
        const timer=setTimeout(()=>{shutdown();reject(Error("화자 엔진 준비 시간 초과"));},30000);
        w.on("message",message=>{
          if(message.ready){clearTimeout(timer);if(message.dim!==SPEAKER_DIM){shutdown();reject(Error("화자 모델 차원 불일치"));}else resolve();return;}
          if(message.error&&!message.id){clearTimeout(timer);shutdown();reject(Error(message.error));return;}
          const p=pending.get(message.id);if(!p)return;pending.delete(message.id);clearTimeout(p.timer);
          if(message.error)p.reject(Error(message.error));else p.resolve(message.embedding);
        });
        w.on("error",e=>{clearTimeout(timer);reject(e);if(worker===w)shutdown();});
        w.on("exit",()=>{clearTimeout(timer);reject(Error("화자 엔진 종료"));if(worker===w)shutdown();});
      });
    }
    await ready;
    const v=await new Promise((resolve,reject)=>{
      if(!worker){reject(Error("화자 엔진이 준비되지 않았어요."));return;}
      const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(Error("화자 인증 시간 초과"));shutdown();},15000);
      pending.set(id,{resolve,reject,timer});worker.postMessage({id,samples:audio});
    });
    return unitVector(v);
  }
  return {
    summary,install,required:()=>enabled||locked,
    async setEnabled(value){
      if(typeof value!=="boolean")throw Error("잘못된 설정");
      if(value&&(!(await modelReady())||!profiles.length))throw Error("보호자 목소리를 먼저 등록해 주세요.");
      await save(s=>({...s,enabled:value}));return summary();
    },
    async setThreshold(value){if(typeof value!=="number"||!Number.isFinite(value))throw Error("잘못된 인증 감도");await save(s=>({...s,threshold:speakerThreshold(value)}));return summary();},
    async remove(id){await save(s=>({...s,profiles:s.profiles.filter(p=>p.id!==id),enabled:s.enabled&&s.profiles.some(p=>p.id!==id)}));return summary();},
    async startEnrollment(name){
      if(locked||!available()||!(await modelReady())||installing||enrollment||checking)throw Error("화자 인증 모델과 보호자 설정을 확인해 주세요.");
      if(typeof name!=="string"||!name.trim()||name.trim().length>32||profiles.length>=8)throw Error("보호자 이름을 입력해 주세요. 최대 8명까지 등록할 수 있어요.");
      enrollment={name:name.trim(),vectors:[],running:false};return summary();
    },
    cancel(){enrollment=null;change++;},
    async addSample(audio){
      const session=enrollment;if(!session||session.running)throw Error("목소리 등록을 다시 시작해 주세요.");
      validateAudio(audio,5,7);session.running=true;
      try{
        const vector=await compute(audio);
        if(enrollment!==session)throw Error("등록이 취소됐어요.");
        if(session.vectors.length&&cosine(centroid(session.vectors),vector)<.35)throw Error("앞선 목소리와 달라요. 혼자서 다시 말해 주세요.");
        session.vectors.push(vector);
        if(session.vectors.length<ENROLLMENT_CLIPS)return {complete:false,count:session.vectors.length};
        // Serialize only normalized features, never the PCM buffers.
        await save(s=>{if(enrollment!==session)throw Error("등록이 취소됐어요.");return {...s,profiles:[...s.profiles,{id:randomUUID(),name:session.name,embedding:centroid(session.vectors)}]};},()=>enrollment===session);
        enrollment=null;return {complete:true,count:ENROLLMENT_CLIPS,settings:await summary()};
      }finally{session.running=false;}
    },
    async verify(audio){
      if(!enabled&&!locked)return {allowed:true};
      if(locked||checking||!profiles.length)return {allowed:false};
      try{validateAudio(audio);}catch{return {allowed:false,reason:"목소리가 너무 짧거나 작아요."};}
      checking=true;const token=change;
      try{if(!(await modelReady()))return {allowed:false,reason:"화자 인증 모델이 없어요."};const embedding=await compute(audio);if(token!==change||!enabled)return {allowed:false};const match=matchSpeaker(profiles,embedding,threshold);return {allowed:!!match,name:match?.name,reason:match?undefined:"등록된 목소리와 일치하지 않아요."};}
      catch{return {allowed:false,reason:"화자 인증 엔진 오류"};}
      finally{checking=false;}
    },
    close(){enrollment=null;change++;shutdown();}
  };
}
