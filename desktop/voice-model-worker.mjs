import { workerData, parentPort } from "node:worker_threads";
import { downloadVoiceModel, prepareVoiceModel } from "./voice-model.mjs";
try {
  if (workerData.zip) await prepareVoiceModel(workerData.zip, workerData.target);
  else await downloadVoiceModel(workerData.target);
  parentPort.postMessage({ ok: true });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error.message || error).slice(0, 300) });
}
