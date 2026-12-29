import { test, expect, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Studio } from "../core/studio.mjs";

test("removed provider and stale credentials never fall back to paid renderer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "removed-provider-"));
  try {
    const render = vi.fn(), getKey = vi.fn();
    const studio = await Studio.open({dir, render, getKey});
    await expect(studio.start({provider:"cloudflare", consent:true})).rejects.toThrow("지원이 종료된");
    await expect(studio.start({provider:"openai", cloudflare:{}, consent:true})).rejects.toThrow("지원이 종료된");
    studio.data.artworks.push({id:"legacy-cf", provider:"cloudflare", source:"generated", portrait:true});
    await expect(studio.start({provider:"openai", phase:"animate", baseId:"legacy-cf", consent:true})).rejects.toThrow("이전 생성 그림");
    expect(render).not.toHaveBeenCalled();
    expect(getKey).not.toHaveBeenCalled();
    expect(studio.data.attempts).toHaveLength(0);
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
});
