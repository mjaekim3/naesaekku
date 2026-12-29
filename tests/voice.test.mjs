import { test, expect } from "vitest";
import { normalizePhrase, validateCommands, VoiceCommandGate } from "../core/voice-commands.mjs";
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
