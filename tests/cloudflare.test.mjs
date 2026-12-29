import { test, expect, vi } from "vitest";
import sharp from "sharp";
import { cloudflareRenderer } from "../core/cloudflare.mjs";
import { preparePetSheet } from "../core/pet-pack.mjs";

const config = { account: "a".repeat(32), token:"mock-token-only", freePlan:true };

test("Workers Free confirmation is required and quota errors stop immediately", async () => {
  const fetcher = vi.fn(async () => new Response(null,{status:429}));
  expect(() => cloudflareRenderer({...config,freePlan:false},fetcher)).toThrow();
  const ref = await sharp({create:{width:32,height:32,channels:3,background:"#ffffff"}}).png().toBuffer();
  await expect(cloudflareRenderer(config,fetcher)({images:[ref],motion:true})).rejects.toThrow("CF_429");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("Klein uses one downscaled reference per pose and returns an importable sheet", async () => {
  const ref = await sharp({create:{width:768,height:768,channels:3,background:"#ffffff"}}).png().toBuffer();
  const sprite = await sharp(ref).extend({top:80,left:80,bottom:80,right:80,background:"#ff00ff"}).png().toBuffer();
  const fetcher = vi.fn(async (url,options) => {
    const bytes = await options.body.get("input_image_0").arrayBuffer();
    expect((await sharp(Buffer.from(bytes)).metadata()).width).toBeLessThan(512);
    expect(options.redirect).toBe("error");
    return Response.json({success:true,result:{image:sprite.toString("base64")}});
  });
  const render = cloudflareRenderer(config,fetcher);
  const first = await render({images:[ref],prompt:"portrait"});
  expect(fetcher.mock.calls[0][0]).toContain("klein-9b");
  const sheet = await render({images:[first.buffer],motion:true});
  expect(fetcher).toHaveBeenCalledTimes(17);
  expect(fetcher.mock.calls.slice(1).every(([url]) => url.endsWith("klein-4b"))).toBe(true);
  expect((await preparePetSheet(sheet.buffer)).frames).toHaveLength(20);
},30000);
