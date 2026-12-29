import sharp from "sharp";
import { removeChroma, renderPoses } from "./local-ai.mjs";

export const cfModel = motion => "@cf/black-forest-labs/flux-2-klein-" + (motion ? "4b" : "9b");

export function cloudflareRenderer(config, fetcher = globalThis.fetch) {
  if (config?.freePlan !== true || !/^[a-f0-9]{32}$/i.test(config?.account || "") ||
      typeof config.token !== "string" || !/^[!-~]{12,512}$/.test(config.token))
    throw Error("Workers Free 계정 확인, 계정 ID와 Workers AI 토큰이 필요해요.");
  return async ({ images, prompt, motion = false, signal, onProgress = () => {} }) => {
    if (images.length !== 1) throw Error("CF_REFERENCE");
    const ref = await sharp(images[0]).rotate().resize(496,496,{
      fit:"inside", withoutEnlargement:true
    }).flatten({background:"#ffffff"}).png().toBuffer();
    const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + config.account + "/ai/run/" + cfModel(motion);
    async function generate(text) {
      signal?.throwIfAborted();
      const form = new FormData();
      form.set("input_image_0",new Blob([ref],{type:"image/png"}),"reference.png");
      form.set("width","1024");
      form.set("height","1024");
      form.set("prompt",text.replace(/transparent/gi,"solid magenta") +
        " Use a uniform bright magenta #FF00FF background, no shadows or magenta on the subject. Keep exact markings.");
      const timeout = AbortSignal.timeout(180000);
      const response = await fetcher(endpoint,{
        method:"POST", redirect:"error", signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
        headers:{Authorization:"Bearer " + config.token}, body:form
      });
      if (!response.ok) throw Error("CF_" + response.status);
      const data = await response.json();
      if (data.success === false || typeof data.result?.image !== "string") throw Error("CF_RESPONSE");
      const buffer = await removeChroma(Buffer.from(data.result.image,"base64"));
      const alpha = (await sharp(buffer).stats()).channels[3];
      if (!alpha || alpha.min > 24 || alpha.max < 128) throw Error("CF_BACKGROUND");
      return {buffer};
    }
    return motion ? renderPoses(true,signal,onProgress,generate) : generate(prompt);
  };
}

export function cloudflareError(e) {
  if (e.message === "CF_401" || e.message === "CF_403") return "Cloudflare 계정과 Workers AI 실행 권한을 확인해주세요.";
  if (e.message === "CF_429") return "Cloudflare 요청 한도에 도달했어요. 자동으로 재시도하지 않아요.";
  if (e.message === "CF_BACKGROUND") return "캐릭터와 배경을 분리하지 못했어요. 생성을 중단했어요.";
  return "Cloudflare 생성을 중단했어요. 연결과 무료 한도를 확인해주세요. 다른 서비스로 전환하지 않았어요.";
}
