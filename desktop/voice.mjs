import { readFile, writeFile, rename, access, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { DEFAULT_VOICE_COMMANDS, validateCommands, VoiceCommandGate, normalizePhrase } from "../core/voice-commands.mjs";
import { DEFAULT_MIC_SENSITIVITY, normalizeSensitivity } from "../core/voice-input.mjs";
import { createSpeakerService } from "./speaker-service.mjs";
import { MODEL_FILE } from "./voice-model.mjs";

export const VOICE_PAGE = "app://voice/voice.html";
export const VOICE_PARTITION = "persist:ongi-voice";

export function isVoicePermission({ enabled, trusted, permission, mediaTypes }) {
  return enabled && trusted && permission === "media" &&
    Array.isArray(mediaTypes) && mediaTypes.length === 1 && mediaTypes[0] === "audio";
}

export async function createVoice({ electron, dir, root, onAction, onChanged }) {
  const { BrowserWindow, ipcMain, session, dialog } = electron;
  const speaker=await createSpeakerService({dir,safeStorage:electron.safeStorage});
  const settingsPath = join(dir, "voice-commands.json");
  const modelPath = join(dir, MODEL_FILE);
  const preferencesPath = join(dir, "voice-preferences.json");
  let sensitivity=DEFAULT_MIC_SENSITIVITY;
  try { sensitivity=normalizeSensitivity(JSON.parse(await readFile(preferencesPath,"utf8")).sensitivity); } catch {}
  const modelReady = () => access(modelPath).then(() => true, () => false);
  let commands = DEFAULT_VOICE_COMMANDS;
  try { commands = validateCommands(JSON.parse(await readFile(settingsPath, "utf8"))); } catch {}
  const gate = new VoiceCommandGate(commands);
  let win = null, installing = false, installWorker = null, closing = false, disabled = false;
  let writes = Promise.resolve();
  let generation = 0, probing = false;
  const ses = session.fromPartition(VOICE_PARTITION);
  ses.protocol.handle("app", request => {
    const url = new URL(request.url);
    if (url.host !== "voice" || request.method !== "GET")
      return new Response("Forbidden", { status: 403 });
    if (url.pathname === "/model-ko-0.22.tar.gz")
      return electron.net.fetch(pathToFileURL(modelPath).href);
    let file;
    try { file = resolve(root, "." + decodeURIComponent(url.pathname)); }
    catch { return new Response("Bad request", { status: 400 }); }
    if (!file.startsWith(root + sep) || (url.pathname !== "/voice.html" && !url.pathname.startsWith("/assets/")))
      return new Response("Forbidden", { status: 403 });
    return electron.net.fetch(pathToFileURL(file).href);
  });
  const trustedWeb = (webContents) => !!win && !win.isDestroyed() &&
    webContents === win.webContents && webContents.getURL() === VOICE_PAGE;
  const trustedEvent = (e) => trustedWeb(e.sender) &&
    e.senderFrame === e.sender.mainFrame && e.senderFrame.url === VOICE_PAGE;
  const enabled = () => gate.enabled || probing;
  ses.setPermissionRequestHandler((webContents, permission, callback, details) =>
    callback(isVoicePermission({ enabled: enabled(), trusted: trustedWeb(webContents) && details.isMainFrame === true,
      permission, mediaTypes: details.mediaTypes })));
  ses.setPermissionCheckHandler((webContents, permission, origin, details) =>
    isVoicePermission({ enabled: enabled(), trusted: trustedWeb(webContents) && /^app:\/\/voice\/?$/.test(origin) && details.isMainFrame === true,
      permission, mediaTypes: details.mediaType ? [details.mediaType] : [] }));
  // The recognition renderer must not make internet requests, even if a dependency changes.
  ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_details, callback) => callback({ cancel: true }));

  function stop() {
    generation++;
    speaker.cancel();
    probing = false;
    gate.setEnabled(false);
    if (win && !win.isDestroyed()) win.webContents.send("voice:stop");
    onChanged();
  }
  async function status() {
    return { commands: gate.commands, modelReady: await modelReady(), enabled: enabled(), installing, sensitivity, speaker:await speaker.summary() };
  }
  async function install(zip) {
    if (closing || installing || enabled()) throw Error("마이크를 먼저 끄고 다시 시도해 주세요.");
    installing = true;
    try {
      if (await modelReady()) return await status();
      // A previous interrupted download must not leave an untrusted partial model.
      await rm(modelPath + ".tmp", { force: true });
      await rm(modelPath + ".zip.tmp", { force: true });
      await new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./voice-model-worker.mjs", import.meta.url), { workerData: { zip, target: modelPath } });
        installWorker = worker;
        worker.once("message", result => result.ok ? resolve() : reject(Error(result.error)));
        worker.once("error", reject);
        worker.once("exit", code => { if (code !== 0) reject(Error("모델 설치가 중단되었어요.")); });
      });
    } finally { installing = false; installWorker = null; }
    return status();
  }
  function handler(name, fn) {
    ipcMain.handle("voice:" + name, async (e, value) => {
      if (!trustedEvent(e) || closing) throw Error("Forbidden");
      return fn(value);
    });
  }
  handler("status", status);
  handler("install", () => install());
  handler("import-model", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "공식 한국어 Vosk 모델 ZIP 선택",
      properties: ["openFile"], filters: [{ name: "Vosk model ZIP", extensions: ["zip"] }],
    });
    if (result.canceled) return status();
    return install(result.filePaths[0]);
  });
  handler("save-commands", async value => {
    if (enabled()) throw Error("명령어를 편집하기 전에 마이크를 꺼 주세요.");
    const next = validateCommands(value);
    const operation = writes.catch(() => {}).then(async () => {
      await writeFile(settingsPath + ".tmp", JSON.stringify(next, null, 2), "utf8");
      await rename(settingsPath + ".tmp", settingsPath);
      gate.setCommands(next);
    });
    writes = operation;
    await operation;
    return status();
  });
  handler("save-sensitivity", async value => {
    if (typeof value!=="number" || !Number.isFinite(value)) throw Error("잘못된 마이크 감도입니다.");
    const next=normalizeSensitivity(value);
    const operation=writes.catch(()=>{}).then(async()=>{
      await writeFile(preferencesPath+".tmp",JSON.stringify({sensitivity:next}),"utf8");
      await rename(preferencesPath+".tmp",preferencesPath);
      sensitivity=next;
    });
    writes=operation;
    await operation;
    return sensitivity;
  });
  handler("speaker-install", async () => {
    if(enabled())throw Error("마이크를 먼저 꺼 주세요.");
    await speaker.install();return status();
  });
  handler("speaker-import", async () => {
    if(enabled())throw Error("마이크를 먼저 꺼 주세요.");
    const result=await dialog.showOpenDialog(win,{title:"화자 인증 ONNX 모델 선택",properties:["openFile"],filters:[{name:"ONNX",extensions:["onnx"]}]});
    if(!result.canceled)await speaker.install(result.filePaths[0]);
    return status();
  });
  handler("speaker-enabled", async value => {
    if(enabled())throw Error("마이크를 먼저 꺼 주세요.");
    await speaker.setEnabled(value);return status();
  });
  handler("speaker-threshold", async value => {await speaker.setThreshold(value);return status();});
  handler("speaker-delete", async id => {
    if(enabled())throw Error("마이크를 먼저 꺼 주세요.");
    await speaker.remove(id);return status();
  });
  handler("speaker-enroll", async name => {
    if(closing||disabled||installing||enabled())throw Error("마이크를 먼저 꺼 주세요.");
    const token=generation;
    await speaker.startEnrollment(name);
    if(token!==generation||disabled||closing){speaker.cancel();throw Error("등록이 취소됐어요.");}
    gate.setEnabled(false);probing=true;onChanged();return status();
  });
  handler("speaker-sample", async audio => {
    if(!probing)throw Error("등록 모드가 아니에요.");
    return speaker.addSample(audio);
  });
  handler("enable", async () => {
    const token = generation;
    if (disabled || installing || !(await modelReady())) throw Error("모델을 먼저 설치해 주세요.");
    if (closing || disabled || token !== generation) throw Error("마이크를 켤 수 없어요.");
    probing = false;
    gate.setEnabled(true);
    onChanged();
    return status();
  });
  handler("probe", () => {
    if (closing || disabled || installing || enabled()) throw Error("마이크를 사용할 수 없는 상태예요.");
    gate.setEnabled(false);
    probing = true;
    onChanged();
    return status();
  });
  handler("disable", () => { stop(); return status(); });
  handler("hide", () => { if (gate.enabled) win.hide(); });
  handler("transcript", async value => {
    const text=typeof value==="string"?value:value?.text;
    if(!gate.enabled||typeof text!=="string"||text.length>240||!gate.lookup.has(normalizePhrase(text)))return null;
    const token=generation;
    let authorized;
    if(speaker.required()){
      authorized=await speaker.verify(value?.audio);
      if(!authorized.allowed||token!==generation||!gate.enabled)return {action:null,reason:authorized.reason||"보호자 목소리를 확인하지 못했어요."};
    }
    if(token!==generation)return null;
    const action=gate.accept(text);
    if(action)onAction(action);
    return authorized?{action,name:authorized.name}:action;
  });
  handler("test-action", (action) => {
    // Explicit click on one of the user's saved actions, not a microphone event.
    if (!gate.commands.some(row => row.action === action)) return false;
    onAction(action);
    return true;
  });
  async function open() {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return; }
    win = new BrowserWindow({
      width: 560, height: 680, minWidth: 440, minHeight: 460, title: "음성으로 교감하기",
      show: false, webPreferences: { preload: join(import.meta.dirname, "voice-preload.cjs"),
        partition: VOICE_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", e => e.preventDefault());
    win.webContents.on("will-attach-webview", e => e.preventDefault());
    win.webContents.on("render-process-gone", stop);
    win.on("close", () => stop());
    win.on("closed", () => { win = null; });
    await win.loadURL(VOICE_PAGE);
    if (win && !win.isDestroyed()) win.show();
  }
  return {
    open, stop, enabled, modelPath,
    suspend: () => { disabled = true; stop(); },
    resume: () => { disabled = false; },
    close: () => { closing = true; stop(); speaker.close(); installWorker?.terminate(); if (win && !win.isDestroyed()) win.destroy(); },
  };
}
