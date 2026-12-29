import { test, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import App from "../src/App.jsx";
test("registration defaults to one full sheet instead of per-action uploads", () => {
  const html = renderToStaticMarkup(React.createElement(App));
  expect(html).toContain('id="sheet-workflow"');
  expect(html).toContain("다른 이름으로 저장");
  expect(html).not.toContain('id="sheet-format"');
  expect(html.indexOf("우리 아이 소개")).toBeLessThan(
    html.indexOf("프롬프트 복사"),
  );
  expect(html).toContain('aria-label="기본 너부리 그림체 참고"');
  expect(html).not.toContain("실제와 비슷하게");
  expect(html).toContain("반겨주기");
  expect(html).not.toContain("동작 만들기 · GPT 그림을 앱에서 정리");
});
test("empty studio explains photo workflow and never pretends an image is generated", () => {
  const html = renderToStaticMarkup(
    React.createElement(App, {
      initial: { photos: [], artworks: [], jobs: [], hasKey: false },
    }),
  );
  expect(html).toContain('value="너부리"');
  expect(html).not.toContain("꼬리가 보노보노의 너부리 같음");
  expect(html).toContain("기준 그림 요청 복사");
  expect(html).toContain("이 그림으로 동작 요청 복사");
  expect(html).toContain("우리 아이 소개");
  expect(html).toContain("클라우드 · 유료");
  expect(html).toContain("이 PC에서 생성");
  expect(html).toContain("ChatGPT에서 직접 만들기 · API 키 없이");
  expect(html.indexOf("동작 시트 가져오기")).toBeLessThan(html.indexOf("선택 사항 · 이 PC 또는 유료 API에서 생성"));
  expect(html).not.toContain("Cloudflare");
  expect(html).not.toContain("Workers AI 토큰");
  for (const removed of [
    "로컬 AI",
    "사진 추가",
    "생성 품질",
    "다듬기",
  ]) {
    expect(html).not.toContain(removed);
  }
  expect(html).toContain("disabled");
  expect(html).not.toContain("생성이 완료");
});
test("imported artwork remains explicitly marked as imported", () => {
  const html = renderToStaticMarkup(
    React.createElement(App, {
      initial: {
        photos: [],
        artworks: [
          {
            id: "sample",
            name: "이전 시안",
            source: "imported",
            thumbnail: "data:image/png;base64,AA==",
          },
        ],
        jobs: [],
        hasKey: false,
      },
    }),
  );
  expect(html).toContain("가져온 그림");
  expect(html).toContain("이전 시안");
});
