import {test,expect} from "vitest";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {join,dirname} from "node:path";
import {tmpdir} from "node:os";
import {dependencyState,missingDependencyFiles} from "../scripts/run-local.mjs";
test("updater uses lazy Electron CLI and Windows platform package, not missing executable or command shim",()=>{
  const root=mkdtempSync(join(tmpdir(),"naesaekku-runner-"));
  try{
    for(const file of ["package.json","package-lock.json","node_modules/electron/cli.js","node_modules/vite/bin/vite.js","node_modules/vitest/vitest.mjs","node_modules/sharp/package.json","node_modules/vosk-browser/package.json","node_modules/sherpa-onnx-node/package.json","node_modules/sherpa-onnx-win-x64/sherpa-onnx.node"]){
      const p=join(root,file);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,"{}");
    }
    expect(missingDependencyFiles(root,"win32","x64")).toEqual([]);
    let state=dependencyState(root,"win32","x64");
    expect(state.needsInstall).toBe(true);writeFileSync(state.marker,state.hash);
    expect(dependencyState(root,"win32","x64").needsInstall).toBe(false);
    writeFileSync(join(root,"package-lock.json"),"changed");
    expect(dependencyState(root,"win32","x64").needsInstall).toBe(true);
    rmSync(join(root,"node_modules","sherpa-onnx-win-x64","sherpa-onnx.node"));
    expect(missingDependencyFiles(root,"win32","x64")).toEqual(["sherpa-onnx-win-x64/sherpa-onnx.node"]);
  }finally{rmSync(root,{recursive:true,force:true});}
});
