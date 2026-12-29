// Installation is an explicit, one-time download of public Apache-2.0 Vosk model
// weights. No microphone audio or recognized speech is sent to this endpoint.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile, rename, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { unzipSync } from "fflate";

export const MODEL_URL = "https://alphacephei.com/vosk/models/vosk-model-small-ko-0.22.zip";
export const MODEL_SHA256 = "eea36124087fed26c59996a4761519458e3bd185e8ea9d9865ad8760c4a1d989";
export const MODEL_BYTES = 86914329;
export const MODEL_FILE = "vosk-ko-0.22.tar.gz";
const ROOT = "vosk-model-small-ko-0.22/";

function tarHeader(name, size, directory = false) {
  const header = Buffer.alloc(512);
  const write = (value, start, length) => header.write(value, start, length, "ascii");
  write(name, 0, 100);
  write(directory ? "0000755\0" : "0000644\0", 100, 8);
  write("0000000\0", 108, 8); write("0000000\0", 116, 8);
  write(size.toString(8).padStart(11, "0") + "\0", 124, 12);
  write("00000000000\0", 136, 12);
  header.fill(32, 148, 156);
  write(directory ? "5" : "0", 156, 1);
  write("ustar\0", 257, 6); write("00", 263, 2);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return header;
}
export async function prepareVoiceModel(zipPath, target) {
  const info = await stat(zipPath);
  if (info.size !== MODEL_BYTES) throw Error("한국어 모델 파일 크기가 일치하지 않아요.");
  const bytes = await readFile(zipPath);
  if (createHash("sha256").update(bytes).digest("hex") !== MODEL_SHA256)
    throw Error("공식 모델의 무결성을 확인하지 못했어요.");
  const files = unzipSync(bytes);
  // The Vosk worker strips the top-level directory on extraction.
  const archive = function* () {
    for (const [name, content] of Object.entries(files)) {
      if (!name.startsWith(ROOT) || name.length > 99 || !/^[\w./-]+$/.test(name) || name.split("/").includes(".."))
        throw Error("모델 파일 경로가 올바르지 않아요.");
      const directory = name.endsWith("/");
      yield tarHeader(name, content.length, directory);
      if (!directory) {
        yield content;
        if (content.length % 512) yield Buffer.alloc(512 - content.length % 512);
      }
    }
    yield Buffer.alloc(1024);
  };
  const temp = target + ".tmp";
  try {
    await pipeline(Readable.from(archive()), createGzip({ level: 6 }), createWriteStream(temp, { flags: "wx" }));
    await rename(temp, target);
  } finally { await rm(temp, { force: true }); }
}

export async function downloadVoiceModel(target) {
  const temp = target + ".zip.tmp";
  try {
    const response = await fetch(MODEL_URL, { redirect: "error", signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw Error("한국어 모델 다운로드에 실패했어요.");
    let total = 0;
    const bounded = async function* () {
      for await (const chunk of Readable.fromWeb(response.body)) {
        total += chunk.byteLength;
        if (total > MODEL_BYTES) throw Error("모델 크기가 올바르지 않아요.");
        yield chunk;
      }
    };
    await pipeline(Readable.from(bounded()), createWriteStream(temp, { flags: "wx" }));
    await prepareVoiceModel(temp, target);
  } finally { await rm(temp, { force: true }); }
}
