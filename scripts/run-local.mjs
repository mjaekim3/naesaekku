// The stable desktop shortcut fetches the repository, then runs this current file.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function dependencyFingerprint(root, node=process.version, platform=process.platform, arch=process.arch) {
  return createHash("sha256")
    .update(readFileSync(join(root,"package-lock.json")))
    .update(readFileSync(join(root,"package.json")))
    .update(node+platform+arch).digest("hex");
}
export function missingDependencyFiles(root,platform=process.platform,arch=process.arch) {
  const relative=[
    "electron/cli.js","vite/bin/vite.js","vitest/vitest.mjs",
    "sharp/package.json","vosk-browser/package.json","sherpa-onnx-node/package.json",
  ];
  // Electron 44 lazy-downloads the executable; do not test dist/electron.exe here.
  // Check the package entry, not npm-generated .cmd shims.
  if(platform==="win32")relative.push("sherpa-onnx-win-"+arch+"/sherpa-onnx.node");
  return relative.filter(file=>!existsSync(join(root,"node_modules",file)));
}
export function dependencyState(root,platform=process.platform,arch=process.arch) {
  const marker=join(root,"node_modules",".naesaekku-deps.sha256");
  const hash=dependencyFingerprint(root,process.version,platform,arch);
  const missing=missingDependencyFiles(root,platform,arch);
  let installed="";
  try {installed=readFileSync(marker,"utf8");} catch {}
  return {marker,hash,missing,needsInstall:installed!==hash||missing.length>0};
}
function run(command,args,root,env,shell=false) {
  console.log("> "+[command,...args].join(" "));
  const result=spawnSync(command,args,{cwd:root,env,stdio:"inherit",shell});
  if(result.error)throw Error("Unable to run "+command+": "+result.error.message);
  if(result.status!==0)throw Error(command+" exited with code "+(result.status??result.signal??"unknown"));
}
export function runLocal(root=resolve(import.meta.dirname,"..")) {
  const env={...process.env};
  delete env.OPENAI_API_KEY;
  delete env.ELECTRON_RUN_AS_NODE;
  if(!env.ONGI_DATA_DIR){
    if(process.platform!=="win32"||!env.LOCALAPPDATA)throw Error("Development data directory is not configured.");
    env.ONGI_DATA_DIR=join(env.LOCALAPPDATA,"Naesaekku-Cloudflare-Test");
  }
  mkdirSync(env.ONGI_DATA_DIR,{recursive:true});
  console.log("Checking dependencies...");
  const state=dependencyState(root);
  if(state.needsInstall){
    console.log("Dependency versions changed; preparing locked npm packages.");
    // No packaging-only lifecycle scripts are needed for the development app.
    // Electron itself lazily installs its runtime below. Never approve unknown scripts.
    run(process.platform==="win32"?"npm.cmd":"npm",["ci","--ignore-scripts","--no-audit","--no-fund"],root,env,process.platform==="win32");
    const missing=missingDependencyFiles(root);
    if(missing.length)throw Error("Missing dependency files after npm ci: "+missing.join(", "));
    writeFileSync(state.marker,state.hash);
  }else console.log("Dependencies already up to date.");
  console.log("Preparing Electron runtime (first launch may download it)...");
  const electron=join(root,"node_modules","electron","cli.js");
  run(process.execPath,[electron,"--version"],root,env);
  console.log("[4/4] Building the local app...");
  run(process.execPath,[join(root,"node_modules","vite","bin","vite.js"),"build"],root,env);
  console.log("Launching v"+JSON.parse(readFileSync(join(root,"package.json"),"utf8")).version);
  run(process.execPath,[electron,"."],root,env);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{runLocal();}catch(error){console.error("Local runner stopped:",error.message);process.exitCode=1;}
}
