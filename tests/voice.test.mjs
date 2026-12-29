import { test, expect } from "vitest";
import { normalizePhrase, validateCommands, VoiceCommandGate, buildCommandGrammar, isConfidentCommand } from "../core/voice-commands.mjs";
import { PetModel } from "../core/pet.mjs";
import { isVoicePermission } from "../desktop/voice.mjs";

test("Korean spacing, punctuation and Unicode normalization are consistent", () => {
  expect(normalizePhrase(" 산책 갈까？ ")).toBe("산책갈까");
  expect(normalizePhrase("산책".normalize("NFD"))).toBe("산책");
  expect(normalizePhrase(null)).toBe("");
});
test("custom commands validate allowlist, duplicate phrases and length", () => {
  expect(validateCommands([{phrase:" 초롱아 ",action:"wag"}])).toEqual([{phrase:"초롱아",action:"wag"}]);
  expect(() => validateCommands([{phrase:"산책 갈까",action:"wag"},{phrase:"산책갈까?",action:"walk"}])).toThrow();
  expect(() => validateCommands([{phrase:"산책 갈까",action:"execute"}])).toThrow();
  expect(() => validateCommands([{phrase:"?",action:"wag"}])).toThrow();
  expect(() => validateCommands(null)).toThrow();
  expect(() => validateCommands(Array(31).fill({}))).toThrow();
});
test("microphone defaults OFF; only full commands match, repeat and global cooldown work", () => {
  let now=10000;
  const gate=new VoiceCommandGate(undefined,()=>now);
  expect(gate.accept("산책 갈까")).toBeNull();
  gate.setEnabled(true);
  expect(gate.accept("오늘 산책 갈까")).toBeNull();
  expect(gate.accept("산책")).toBeNull();
  expect(gate.accept("산책갈까?")).toBe("wag");
  now+=2500;
  expect(gate.accept("산책 가자")).toBeNull();
  expect(gate.accept("잘 자")).toBe("sleep");
  expect(gate.accept("일어나")).toBeNull();
  now+=2500;
  expect(gate.accept("산책 갈까")).toBe("wag");
  gate.setEnabled(false);
  expect(gate.accept("산책 갈까")).toBeNull();
  gate.setCommands([{phrase:"초롱아",action:"pet"}]);
  gate.setEnabled(true);
  expect(gate.accept("산책 갈까")).toBeNull();
  expect(gate.accept("초롱아!")).toBe("pet");
});
test("audio permission is restricted to enabled, trusted microphone only", () => {
  const good={enabled:true,trusted:true,permission:"media",mediaTypes:["audio"]};
  expect(isVoicePermission(good)).toBe(true);
  for (const patch of [{enabled:false},{trusted:false},{permission:"geolocation"},{mediaTypes:["audio","video"]},{mediaTypes:["video"]},{mediaTypes:[]}])
    expect(isVoicePermission({...good,...patch})).toBe(false);
});
test("walking invitation selects alternating greeting frames, then returns to idle", () => {
  const displays=[{id:1,workArea:{x:0,y:0,width:1600,height:900}}];
  const p=new PetModel({displays,greetingEnabled:true,roaming:false});
  p.act("wag");
  expect(p.state).toBe("wag");
  expect(p.frame()).toBe(8);
  for(let i=0;i<2;i++) p.tick(100);
  expect(p.frame()).toBe(9);
  for(let i=0;i<25;i++) p.tick(100);
  expect(p.state).toBe("idle");
  const legacy=new PetModel({displays});
  legacy.act("wag");
  expect(legacy.state).toBe("happy");
});

test("microphone-only probe works without a model and cannot trigger commands", async () => {
  const { createVoice, VOICE_PAGE }=await import("../desktop/voice.mjs");
  const handlers=new Map(), actions=[];
  let requestPermission;
  const ses={protocol:{handle(){}},setPermissionRequestHandler(fn){requestPermission=fn;},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}};
  class Window {
    constructor(){
      const mainFrame={url:VOICE_PAGE};
      this.webContents={mainFrame,getURL:()=>VOICE_PAGE,setWindowOpenHandler(){},on(){},send(){}};
      Window.last=this;
    }
    isDestroyed(){return false;} on(){} async loadURL(){} show(){} focus(){} hide(){}
  }
  const {mkdtemp,rm,readFile}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"voice-probe-"));
  try {
    const voice=await createVoice({electron:{BrowserWindow:Window,ipcMain:{handle:(key,fn)=>handlers.set(key,fn)},session:{fromPartition:()=>ses},dialog:{}},dir,root:dir,onAction:a=>actions.push(a),onChanged(){}});
    await voice.open();
    const sender=Window.last.webContents;
    const event={sender,senderFrame:sender.mainFrame};
    const invoke=(name,value)=>handlers.get("voice:"+name)(event,value);
    const allowed=()=>new Promise(resolve=>requestPermission(sender,"media",resolve,{isMainFrame:true,mediaTypes:["audio"]}));
    expect(await allowed()).toBe(false);
    expect(await invoke("status")).toMatchObject({sensitivity:40});
    expect(await invoke("probe")).toMatchObject({enabled:true,modelReady:false});
    expect(await invoke("save-sensitivity",25)).toBe(25);
    expect(await invoke("status")).toMatchObject({sensitivity:25});
    expect(JSON.parse(await readFile(join(dir,"voice-preferences.json"),"utf8"))).toEqual({sensitivity:25});
    await expect(invoke("save-sensitivity","bad")).rejects.toThrow();
    expect(await allowed()).toBe(true);
    expect(await invoke("transcript","산책 갈까")).toBe(null);
    expect(actions).toEqual([]);
    await invoke("disable");
    expect(await allowed()).toBe(false);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test("Korean command grammar uses model-aware spacing and rejection tokens", () => {
  const commands=[{phrase:"이리 와",action:"pet"},{phrase:"산책 가자",action:"wag"},{phrase:"초롱아!",action:"pet"}];
  const grammar=JSON.parse(buildCommandGrammar(commands));
  expect(grammar).toContain("이리와");
  expect(grammar).not.toContain("이리 와");
  expect(grammar).toContain("산책 가 자");
  expect(grammar).toContain("초 롱 아");
  expect(grammar).toContain("<UNK>");
  expect(grammar).toContain("<SPOKEN_NOISE>");
  expect(grammar).not.toContain("의료원");
});
test("noise, missing confidence and low confidence cannot trigger an action", () => {
  expect(isConfidentCommand({text:"이리와",result:[{word:"이리와",conf:0.9}]})).toBe(true);
  expect(isConfidentCommand({text:"산책 갈까",result:[{word:"산책",conf:0.9},{word:"갈까",conf:0.7}]})).toBe(true);
  expect(isConfidentCommand({text:"이리와",result:[{word:"이리와",conf:0.5}]})).toBe(false);
  expect(isConfidentCommand({text:"<UNK> 이리와",result:[{word:"<UNK>",conf:0.99},{word:"이리와",conf:0.99}]})).toBe(false);
  expect(isConfidentCommand({text:"이리와"})).toBe(false);
  expect(isConfidentCommand({text:"산책 갈까",result:[{word:"산책",conf:0.99},{word:"갈까",conf:0.31}]})).toBe(false);
});
