import {test,expect} from "vitest";
import {SPEAKER_DIM,unitVector,centroid,cosine,matchSpeaker,validateAudio,VoiceAudioTimeline} from "../core/speaker.mjs";
import {createSpeakerService,SPEAKER_MODEL_BYTES} from "../desktop/speaker-service.mjs";
import {mkdtemp,rm,writeFile,truncate,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const vec=i=>Array.from({length:SPEAKER_DIM},(_,j)=>j===i?1:0);
const pcm=sec=>Float32Array.from({length:16000*sec},(_,i)=>Math.sin(i*.05)*.1);
test("normalized embeddings match enrolled speaker and reject a different vector",()=>{
  const a=vec(0),b=vec(1);
  expect(cosine(a,a)).toBeCloseTo(1);
  expect(cosine(a,b)).toBeCloseTo(0);
  expect(centroid([a,a])).toEqual(a);
  expect(matchSpeaker([{id:"a",name:"owner",embedding:a}],b,.55)).toBeNull();
  expect(matchSpeaker([{id:"a",name:"owner",embedding:a}],a,.55)?.name).toBe("owner");
  expect(()=>unitVector([1])).toThrow();
});
test("speaker timeline returns only the finalized utterance and refuses lost or short intervals",()=>{
  const t=new VoiceAudioTimeline();
  t.push(new Float32Array(16000).fill(.1));t.push(new Float32Array(16000).fill(.2));
  const extracted=t.slice([{start:1,end:2}]);
  expect(extracted.length).toBe(16000);
  expect(extracted.every(x=>Math.abs(x-.2)<.001)).toBe(true);
  expect(t.slice([{start:1,end:2}])).toBeNull();
  expect(t.slice([{start:0,end:.3}])).toBeNull();
  expect(t.slice([{start:1,end:3}])).toBeNull();
  for(let i=0;i<20;i++)t.push(new Float32Array(16000));
  expect(t.slice([{start:0,end:1}])).toBeNull();
  t.clear();
  expect(t.slice([{start:0,end:1}])).toBeNull();
});
test("short, quiet and invalid input cannot enroll or verify",()=>{
  expect(()=>validateAudio(new Float32Array(16000))).toThrow();
  expect(()=>validateAudio(pcm(.2))).toThrow();
  expect(validateAudio(pcm(1))).toHaveLength(16000);
  expect(()=>validateAudio(pcm(1),5,7)).toThrow();
});
test("enrollment persists only encrypted feature data; opt-in, nonmatches and deletion",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"speaker-"));
  // Test fake encryption and injected embedding; production uses Electron safeStorage and native model.
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(Buffer.from(s).toString("base64")),decryptString:b=>Buffer.from(b.toString(),"base64").toString()};
  let embedding=vec(0);
  const options={dir,safeStorage,embedOverride:async()=>embedding};
  let service;
  try{
    const model=join(dir,"speaker-eres2net.onnx");await writeFile(model,"");await truncate(model,SPEAKER_MODEL_BYTES);
    service=await createSpeakerService(options);
    expect((await service.summary()).enabled).toBe(false);
    await expect(service.setEnabled(true)).rejects.toThrow();
    await service.startEnrollment("장프로");
    for(let i=0;i<4;i++)expect((await service.addSample(pcm(6))).complete).toBe(false);
    const r=await service.addSample(pcm(6));expect(r.complete).toBe(true);
    expect(r.settings.profiles).toHaveLength(1);
    expect(r.settings.enabled).toBe(false);
    const saved=JSON.parse(safeStorage.decryptString(await readFile(join(dir,"speaker-profiles.encrypted"))));
    expect(saved.profiles[0].embedding).toHaveLength(SPEAKER_DIM);
    expect(saved.profiles[0]).not.toHaveProperty("audio");
    await service.setEnabled(true);await service.setThreshold(.6);
    expect((await service.verify(pcm(1))).allowed).toBe(true);
    embedding=vec(1);
    expect((await service.verify(pcm(1))).allowed).toBe(false);
    expect((await service.verify(null)).allowed).toBe(false);
    service.close();service=await createSpeakerService(options);
    expect((await service.summary()).enabled).toBe(true);
    expect((await service.summary()).threshold).toBe(.6);
    await service.setEnabled(false);
    expect((await service.verify(null)).allowed).toBe(true);
    await service.setEnabled(true);
    await service.remove((await service.summary()).profiles[0].id);
    expect((await service.summary())).toMatchObject({enabled:false,profiles:[]});
  }finally{service?.close();await rm(dir,{recursive:true,force:true});}
});
