import React, { useState, useEffect, useRef } from "react";
import {
  Heart,
  Sparkles,
  Images,
  ArrowUpRight,
  ArrowRight,
  Check,
  X,
  Download,
  Play,
  Pause,
  ChevronRight,
  Flower2,
  ImagePlus,
  ShieldCheck,
  FolderHeart,
} from "lucide-react";
import { bridge } from "./bridge.js";
import SheetReview, { imageFile, downloadTemplate } from "./SheetReview.jsx";
import PetPreview from "./PetPreview.jsx";
import { version } from "../package.json";
const EMPTY = { photos: [], artworks: [], jobs: [], hasKey: false };
export default function App({ initial = EMPTY }) {
  const [data, setData] = useState(initial),
    [page, setPage] = useState("studio"),
    [selected, setSelected] = useState(initial.artworks[0]?.id || null);
  const [name, setName] = useState("너부리"),
    [features, setFeatures] = useState("");
  const style = "cartoon";
  const [toast, setToast] = useState(""),
    [error, setError] = useState(""),
    [playing, setPlaying] = useState(false),
    [closed, setClosed] = useState(false),
    [pixel, setPixel] = useState(false),
    [view, setView] = useState(null),
    [blinkView, setBlinkView] = useState(null),
    [working, setWorking] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [master, setMaster] = useState(null);
  const [progress, setProgress] = useState("");
  const [localError, setLocalError] = useState("");
  const [jobId, setJobId] = useState(null);
  const [finished, setFinished] = useState(false);
  const [service, setService] = useState("cloudflare");
  const cloud = service !== "local";
  const [account, setAccount] = useState("");
  const [freePlan, setFreePlan] = useState(false);
  const [correction, setCorrection] = useState("");
  const [keyInput, setKeyInput] = useState("");
  function resetMaster() {
    setCorrection("");
    setMaster(null);
    setFinished(false);
    setLocalError("");
  }
  async function choosePhoto(file) {
    if (!file) return;
    resetMaster();
    setPhoto(null);
    setWorking(true);
    try {
      if (!/\.(jpe?g|png|webp)$/i.test(file.name) || file.size > 20 * 1024 * 1024)
        throw Error("20MB 이하의 JPG, PNG, WebP 사진을 선택해주세요.");
      const src = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(Error("사진을 읽을 수 없어요."));
        reader.readAsDataURL(file);
      });
      const image = new Image();
      image.src = src;
      await image.decode();
      setPhoto({ file, src });
    } catch (e) {
      setLocalError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function chooseExample() {
    setWorking(true);
    try {
      const item = await bridge.importPetSheet({demo:"yorkie"});
      const src = await bridge.asset(item.id);
      const bytes = Uint8Array.from(atob(src.split(",")[1]), c => c.charCodeAt(0));
      await refresh();
      resetMaster();
      setPhoto({ file: new File([bytes],"yorkie.png",{type:"image/png"}), src, demo:true });
    } catch (e) { setLocalError(e.message); }
    finally { setWorking(false); }
  }
  async function makePet(animate, approved = master, correct = false) {
    const online = animate || correct ? approved.source === "generated" : cloud;
    const target = animate ? "승인한 기준 그림과 이름으로 동작 시트 생성"
      : correct ? "기준 그림과 이름, 수정 요청으로 외형 수정"
      : "원본 사진과 이름, 특징으로 기준 그림 생성";
    if (working) return;
    const cf = online && service === "cloudflare";
    if (online && (animate || correct) && (approved.provider === "cloudflare") !== cf) {
      setError("기준 그림을 만든 서비스를 위에서 선택해주세요.");
      return;
    }
    if (cf && (!freePlan || !account.trim() || !keyInput.trim())) {
      setError("Cloudflare 설정과 Workers Free 여부를 확인해주세요.");
      return;
    }
    if (cf && !window.confirm(target + "\nCloudflare에 전송합니다. " +
        (animate ? "최대 16회 요청하며 앱의 일일 한도에서 16회를 예약해요." : "1회 요청해요.") +
        " Workers Free 계정에서만 진행해주세요.")) return;
    if (online && !cf && !window.confirm(target + "\n\nOpenAI로 전송하며 고품질 이미지 1회 비용이 발생합니다. 취소해도 처리된 요청은 청구될 수 있습니다. 계속할까요?")) return;
    setWorking(true);
    setLocalError("");
    setError("");
    setProgress(online ? "클라우드 생성을 준비하고 있어요." : "이 PC의 생성 도구를 확인하고 있어요.");
    try {
      if (online && !cf && !data.hasKey) {
        if (!keyInput.trim()) throw Error("위의 클라우드 설정에 API 키를 입력해주세요.");
        if (keyInput.trim().length < 12) throw Error("API 키를 확인해주세요.");
      } else if (!online) {
        const status = await bridge.localStatus();
        if (!status.ready) throw Error(status.message + " 아래에서 직접 만드는 방법도 이용할 수 있어요.");
      }
      let request;
      if (animate || correct) {
        request = { phase: correct ? "correct" : "animate", baseId: approved.id,
          ...(correct ? { instruction: correction.trim() } : {}) };
      } else {
        let id = photo.id;
        if (!id) {
          const [saved] = await bridge.importPhotos([await imageFile(photo.file)]);
          id = saved.id;
          setPhoto({ ...photo, id });
        }
        request = { phase: "portrait", photoIds: [id], name: photo.demo ? "요크셔테리어" : name.trim(), features: photo.demo ? "" : features, style: "storybook" };
      }
      let job = online
        ? await bridge.start({ ...request, consent: true, ...(cf ? {provider:"cloudflare",cloudflare:{account:account.trim(),token:keyInput.trim(),freePlan}} : {provider:"openai",sessionKey: data.hasKey ? undefined : keyInput.trim()}) })
        : await bridge.startLocal(request);
      setJobId(job.id);
      while (job?.status === "running") {
        setProgress(job.stage || "기준 그림을 만들고 있어요. 잠시만 기다려주세요.");
        await new Promise(resolve => setTimeout(resolve, 700));
        job = await bridge.job(job.id);
      }
      if (job?.status !== "complete")
        throw Error(job?.error || "생성이 중단됐어요. 다시 시도해주세요.");
      const next = await refresh();
      const item = next.artworks.find(a => a.id === job.artworkId);
      if (!item) throw Error("보관함에서 결과를 찾을 수 없어요.");
      if (animate) {
        setSelected(item.id);
        setPixel(false);
        setFinished(approved === master);
        setPage("studio");
        requestAnimationFrame(() => document.querySelector(".result-panel")?.scrollIntoView({ block: "center" }));
      } else {
        setMaster({ id: item.id, source: item.source, provider: item.provider, src: await bridge.asset(item.id) });
        setCorrection("");
        setSelected(item.id);
      }
    } catch (e) {
      setLocalError(e.message);
      setError(e.message);
    } finally {
      setWorking(false);
      setProgress("");
      setJobId(null);
    }
  }
  const sheetFile = useRef(),
    artFile = useRef(),
    initialized = useRef(false);
  const sheetFormat = "companion-v1";
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [autoSplit, setAutoSplit] = useState(true);
  const originalSheet = useRef(null);
  const [sheetDraft, setSheetDraft] = useState(null);
  const [chatPrompt, setChatPrompt] = useState("");
  async function copyPrompt(stage) {
    setError("");
    try {
      const request = { name: name.trim(), features, style, sheetFormat, stage };
      setChatPrompt(await bridge.chatPrompt(request));
      await bridge.copyChatPrompt(request);
      notify(
        stage === "portrait" ? "기준 그림 요청을 복사했어요. ChatGPT에 사진 한 장과 함께 붙여넣으세요." :
        stage === "approved" ? "동작 요청을 복사했어요. 기준 그림을 만든 대화에 붙여넣으세요." :
        "프롬프트를 복사했어요. ChatGPT에 우리 아이 사진과 너부리 그림체 참고 이미지를 함께 첨부해주세요.",
      );
    } catch (e) {
      setError(e.message);
    }
  }
  async function reviewSheetFile(file, detect = autoSplit) {
    if (!file) return;
    originalSheet.current = file;
    setWorking(true);
    setError("");
    try {
      setSheetDraft(
        await bridge.reviewPetSheet({
          file: await imageFile(file),
          autoSplit: detect,
        }),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
      if (sheetFile.current) sheetFile.current.value = "";
    }
  }
  async function showDogDemo() {
    setWorking(true);
    setError("");
    try {
      const pet = await bridge.importPetSheet({ demo: "yorkie" });
      await refresh();
      setSelected(pet.id);
      setPixel(false);
      requestAnimationFrame(() => document.querySelector(".result-panel")?.scrollIntoView({ block: "center" }));
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function importSheet(file) {
    if (!file) return;
    setWorking(true);
    setError("");
    try {
      if (file.size > 20 * 1024 * 1024)
        throw Error("동작 시트는 20MB 이하여야 해요.");
      const pet = await bridge.importPetSheet({
        name: name.trim(),
        sheetFormat,
        file: {
          name: file.name,
          bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
        },
      });
      await refresh();
      setSheetDraft(null);
      setSelected(pet.id);
      setPage("studio");
      setPixel(false);
      notify("동작을 가져왔어요. 미리보기 확인 후 바탕화면에 데려오세요.");
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setWorking(false);
      if (sheetFile.current) sheetFile.current.value = "";
    }
  }
  const artwork = data.artworks.find((a) => a.id === selected),
    blink = data.artworks.find(
      (a) => a.parentId === selected && a.mode === "blink",
    );
  async function refresh() {
    const next = await bridge.state();
    setData(next);
    return next;
  }
  function notify(message) {
    setToast(message);
    setTimeout(() => setToast(""), 4000);
  }
  useEffect(() => {
    refresh()
      .then((next) => {
        setSelected((current) => current || next.artworks[0]?.id || null);
        try {
          const saved = JSON.parse(
            localStorage.getItem("pawside-sheet-form-v2") || "null",
          );
          if (saved) {
            setName(saved.name ?? "너부리");
            setFeatures(saved.features ?? "");
          }
        } catch {}
        initialized.current = true;
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (initialized.current)
      try {
        localStorage.setItem(
          "pawside-sheet-form-v2",
          JSON.stringify({ name, features, style }),
        );
      } catch {}
  }, [name, features, style]);
  useEffect(() => {
    let live = true;
    setPlaying(false);
    setClosed(false);
    setView(artwork?.thumbnail || null);
    setBlinkView(null);
    if (selected)
      (pixel ? bridge.pixelPreview(selected) : bridge.asset(selected))
        .then((src) => {
          if (live) setView(src);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    if (blink)
      bridge.asset(blink.id).then((src) => {
        if (live) setBlinkView(src);
      });
    return () => {
      live = false;
    };
  }, [selected, pixel, blink?.id]);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setClosed(!closed), closed ? 180 : 2600);
    return () => clearTimeout(timer);
  }, [playing, closed]);
  async function importFiles(list) {
    const file = list?.[0];
    if (!file) return;
    setWorking(true);
    setError("");
    try {
      if (file.size > 20 * 1024 * 1024)
        throw Error("그림은 20MB 이하여야 해요.");
      const item = await bridge.importArtwork({
        name: file.name,
        bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
      });
      await refresh();
      setSelected(item.id);
      notify("가져온 그림을 보관함에 저장했어요.");
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
      if (artFile.current) artFile.current.value = "";
    }
  }
  async function permanentlyDelete() {
    if (!deleteTarget) return;
    setWorking(true);
    setError("");
    try {
      await bridge.permanentlyDeleteArtwork({
        id: deleteTarget.id,
        confirmed: true,
      });
      await refresh();
      setDeleteTarget(null);
      notify("영구삭제했어요.");
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function changeDeleted(id, deleted) {
    setWorking(true);
    setError("");
    try {
      await bridge.setArtworkDeleted({ id, deleted });
      const next = await refresh();
      if (deleted && selected === id) setSelected(next.artworks[0]?.id || null);
      notify(
        deleted
          ? "휴지통으로 옮겼어요. 휴지통에서 복원할 수 있어요."
          : "보관함으로 복원했어요.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  async function exportImage(format) {
    setWorking(true);
    try {
      const result = await bridge.export({
        id: selected,
        format,
        blinkId: blink?.id,
      });
      if (result.saved) notify("파일을 저장했어요.");
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand" aria-label="내새꾸, 내곁에">
          <div className="brand-mark">
            <Heart size={24} strokeWidth={1.7} />
          </div>
          <div>
            내새꾸,<span>내곁에</span>
          </div>
        </div>
        <div className="nav-label">OUR LITTLE WORLD</div>
        <nav>
          <button
            className={page === "studio" ? "nav active" : "nav"}
            onClick={() => setPage("studio")}
          >
            <Sparkles size={18} />
            내새꾸 등록하기
            <span className="nav-dot" />
          </button>
          <button
            className={page === "library" ? "nav active" : "nav"}
            onClick={() => setPage("library")}
          >
            <Images size={18} />
            기억 보관함<span className="count">{data.artworks.length}</span>
          </button>
        </nav>
        <div className="side-poem">
          <Flower2 size={30} strokeWidth={1} />
          <p>
            함께하는 모든 순간이
            <br />
            조금 더 포근하도록.
          </p>
          <span>ALWAYS, BY YOUR SIDE.</span>
        </div>
        <div className="version">
          내새꾸, 내곁에 <span>v{version}</span>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <span>
            나의 작은 작업실 <ChevronRight size={13} />{" "}
            {page === "studio" ? "캐릭터 만들기" : "기억 보관함"}
          </span>
          <div>
            <ShieldCheck size={14} />
            추억은 내 PC에 보관돼요
          </div>
        </header>
        <section className="page-head">
          <div className="eyebrow">
            <span /> A LITTLE CLOSER, ALWAYS
          </div>
          <div className="head-row">
            <div>
              <h1>
                {page === "studio" ? (
                  <>
                    사진 속 내새꾸, <em>내 화면에.</em>
                  </>
                ) : (
                  "우리의 모습을 모아두는 곳."
                )}
              </h1>
              <p>
                {page === "studio"
                  ? "좋아하는 사진으로, 우리 아이만의 캐릭터를 만들어보세요."
                  : "선택한 순간과 새로운 모습을 이곳에 간직해요."}
              </p>
            </div>
            <button
              className="outline-button"
              onClick={() => artFile.current.click()}
            >
              <ImagePlus size={16} />
              그림 가져오기
              <ArrowUpRight size={15} />
            </button>
          </div>
        </section>
        {page === "studio" && (
          <section
            id="sheet-workflow"
            className="panel"
            style={{ margin: "0 0 24px", padding: 24 }}
          >
            <button className="outline-button" disabled={working} onClick={showDogDemo}>
              요크셔테리어 데모 만나기
            </button>
            <p className="hint">사진 없이 동작을 체험해 보세요. 처음 열면 기억 보관함에 저장돼요.</p>
            <h2>① 우리 아이 소개</h2>
            <label className="field-label" htmlFor="sheet-pet-name">
              아이의 이름
            </label>
            <input
              id="sheet-pet-name"
              value={name}
              maxLength={40}
              disabled={working} onChange={(e) => { resetMaster(); setName(e.target.value); }}
              placeholder="예: 너부리"
            />
            <label className="field-label" htmlFor="sheet-features">
              꼭 닮았으면 하는 특징
            </label>
            <textarea
              id="sheet-features"
              value={features}
              maxLength={2000}
              disabled={working} onChange={(e) => { resetMaster(); setFeatures(e.target.value); }}
              placeholder="선택 사항 · 예: 왼쪽 귀 끝에 흰 점"
            />
            <section aria-label="사진 한 장으로 시작" style={{background:"#f0f5eb",borderRadius:20,padding:22,margin:"20px 0"}}>
              <h2>사진 한 장으로 시작</h2>
              <p>얼굴과 몸이 잘 보이는 사진을 골라주세요. 기준 그림을 확인한 뒤 동작을 만들어요.</p>
              <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12}}>
                {["cloudflare","openai","local"].map(value => <button key={String(value)} aria-pressed={service === value}
                  className={service === value ? "primary" : "outline-button"} disabled={working}
                  onClick={() => { if (service !== value) { setService(value); setFreePlan(false); setKeyInput(""); resetMaster(); } }}>
                  {value === "cloudflare" ? "Cloudflare · 무료 한도" : value === "openai" ? "클라우드 · 유료" : "이 PC에서 생성"}
                </button>)}
              </div>
              {service === "cloudflare" ? <>
                <p>기준 그림은 Klein 9B로, 동작은 Klein 4B로 만들어요. 무료 잔량은 자동 확인되지 않아요. 유료 계정은 사용하지 마세요.</p>
                <label>Cloudflare 계정 ID
                  <input autoComplete="off" value={account} maxLength={32} disabled={working}
                    onChange={e => { setAccount(e.target.value); setFreePlan(false); }} />
                </label>
                <label>Workers AI 토큰 · 이 창에서만 사용
                  <input type="password" autoComplete="off" value={keyInput} maxLength={512} disabled={working}
                    onChange={e => { setKeyInput(e.target.value); setFreePlan(false); }} />
                </label>
                <p><label><input type="checkbox" checked={freePlan} disabled={working}
                  onChange={e => setFreePlan(e.target.checked)} /> Workers Free 계정임을 확인했습니다.</label></p>
                <button disabled={working} onClick={chooseExample}>요크셔테리어 예제로 시작</button>
                <p className="hint">예제는 보관함에 추가돼요. 생성 시 예제 그림과 품종명만 사용해요.</p>
              </> : cloud ? <>
                <p className="hint">OpenAI · {data.model || "이미지 생성"} · 고품질 1024×1024</p>
                <p>기준 그림과 동작 시트를 각각 한 번씩 요청해요. 수정과 재시도는 별도 과금되며, 전송 전에 매번 확인해요. ChatGPT 구독료와 별도로 청구돼요.</p>
                {data.hasKey ? <p className="hint">API 키 연결됨</p> :
                  <label>OpenAI API 키 · 이 창에서만 사용
                    <input type="password" autoComplete="off" value={keyInput} maxLength={512}
                      disabled={working} onChange={e => setKeyInput(e.target.value)} />
                  </label>}
              </> : <p className="hint">이 PC에서 Ollama와 ComfyUI를 실행해주세요.</p>}
              <input type="file" aria-label="반려동물 사진 선택" accept="image/jpeg,image/png,image/webp"
                disabled={working} onChange={e => { choosePhoto(e.target.files[0]); e.target.value = ""; }} />
              <p className="hint">사진 선택만으로는 전송되지 않아요. 생성할 때 이 PC에 사진이 저장돼요.</p>
              {photo && <div style={{display:"flex",flexWrap:"wrap",gap:12}}>
                {[photo, master].map((item,i) => item && <figure key={i} style={{flex:"1 1 160px",background:"#fffdf8",borderRadius:16,margin:0,padding:12,textAlign:"center"}}>
                  <img src={item.src} alt={i ? "기준 그림" : "원본 사진"} style={{width:"100%",height:208,objectFit:"contain"}} />
                  <figcaption>{i ? "기준 그림" : "원본 사진"}</figcaption>
                </figure>)}
              </div>}
              {master && !finished && <p>눈매와 귀, 털 무늬가 닮았나요? 이 그림을 모든 동작의 기준으로 사용해요.</p>}
              {master && cloud && !finished && <label>수정할 부분
                <input disabled={working} value={correction} maxLength={1000}
                  placeholder="예: 왼쪽 귀의 흰 점을 조금 작게" onChange={e => setCorrection(e.target.value)} />
                <button disabled={working || !correction.trim()} onClick={() => makePet(false, master, true)}>기준 그림 수정{service === "openai" ? " · 유료" : " · 1회"}</button>
              </label>}
              {photo && !finished && <div style={{display:"flex",flexWrap:"wrap",gap:10,marginTop:14}}>
                {master && <button className="primary" disabled={working} onClick={() => makePet(true)}>이 모습으로 동작 만들기</button>}
                <button className={master ? "outline-button" : "primary"} disabled={working || (!photo.demo && !name.trim()) || (service === "cloudflare" ? !freePlan || !account.trim() || !keyInput.trim() : cloud && !data.hasKey && !keyInput.trim())} onClick={() => makePet(false)}>
                  {master ? "다시 그리기" : "기준 그림 만들기"}
                </button>
              </div>}
              {finished && <p role="status">기억 보관함에 저장했어요. 아래 미리보기에서 바탕화면으로 데려갈 수 있어요.</p>}
              {progress && <p role="status">{progress}</p>}
              {jobId && <button onClick={() => bridge.cancel(jobId).catch(e => setLocalError(e.message))}>생성 취소</button>}
              {localError && <p role="alert">{localError}</p>}
            </section>
            <h2>다른 방법 · ChatGPT에서 직접 만들기</h2>
            <p className="hint">그림체는 기본 너부리처럼 따뜻한 2D 캐릭터로 통일해요. 우리 아이의 얼굴·귀·꼬리·무늬는 원본 사진 그대로 살려요.</p>
            <div role="img" aria-label="기본 너부리 그림체 참고" style={{width:150,height:200,backgroundImage:'url("./neoburie/neoburie-pixel-walk-v3.png")',backgroundSize:"1000% 100%",backgroundRepeat:"no-repeat"}} />
            <a className="outline-button" href="./neoburie/neoburie-pixel-walk-v3.png" download="너부리-그림체-참고.png">너부리 그림체 참고 이미지 저장</a>
            <p className="hint">너부리 그림은 선택 사항이에요. 그림체만 참고할 때 함께 첨부하세요.</p>
            <h2>② 기준 그림부터 확인하기</h2>
            <p>ChatGPT에 얼굴과 몸이 잘 보이는 사진 한 장을 직접 첨부하고 기준 그림 요청을 붙여넣으세요.</p>
            <button disabled={!name.trim() || working} onClick={() => copyPrompt("portrait")}>기준 그림 요청 복사</button>
            <p>눈·귀·털 무늬와 꼬리를 비교하고 다른 곳은 수정을 요청하세요. 마음에 들면 같은 대화에 동작 요청을 붙여넣으세요.</p>
            <button disabled={!name.trim() || working} onClick={() => copyPrompt("approved")}>이 그림으로 동작 요청 복사</button>
            <p className="hint">기준 그림을 생략하려면 아래 ‘프롬프트 복사’를 눌러 원본 사진으로 바로 시트를 요청하세요.</p>
            <p className="hint">
              기본 동작은 걷기·대기/눈 깜빡임·수면·반겨주기예요. 드래그용 들기·착지까지 포함한 4×4 시트 한 장을 만들어요.
              사진은 자동 전송되지 않으며 ChatGPT 이용 한도가 적용돼요. 가능한
              최대 해상도로 요청하지만 실제 출력 크기는 생성 서비스에 따라
              달라요.
            </p>
            <div
              style={{
                display: "flex",
                gap: 10,
                flexWrap: "wrap",
                marginTop: 16,
              }}
            >
              <button
                className="primary"
                disabled={!name.trim() || working}
                onClick={() => copyPrompt("direct")}
              >
                프롬프트 복사
              </button>
              <button
                className="outline-button"
                onClick={() =>
                  bridge.openChatGPT().catch((e) => setError(e.message))
                }
              >
                ChatGPT 열기
              </button>
            </div>
            <button onClick={() => downloadTemplate(sheetFormat)}>
              4×4 배치 참고 이미지 저장
            </button>
            <p className="hint">
              배치 참고 이미지는 선택 사항이에요. 원본 사진과 프롬프트만으로도
              요청할 수 있어요. 배치가 반복해서 틀릴 때 함께 첨부하세요. 참고
              이미지의 글자와 선은 완성본에서 빼도록 프롬프트에 안내되어 있어요.
            </p>
            <h2>③ 완성된 이미지를 저장하고 가져오기</h2>
            <ol className="import-guide">
              <li>
                ChatGPT가 <strong>16칸 동작 시트 이미지</strong>를 완성할 때까지
                기다려 주세요.
              </li>
              <li>
                이미지를 열어 <strong>다운로드</strong>를 누르거나, 마우스
                오른쪽 버튼 → <strong>다른 이름으로 저장</strong>으로 PC에
                저장해 주세요. 예: 다운로드 폴더의 ‘너부리-동작시트.png’
              </li>
              <li>
                아래 <strong>동작 시트 가져오기</strong>를 누르고 방금 저장한
                PNG 파일을 선택하세요.
              </li>
              <li>
                16칸을 확인하고 저장한 뒤, 아래 미리보기에서 움직임을 확인하고{" "}
                <strong>바탕화면에 데려오기</strong>를 누르면 완료예요.
              </li>
            </ol>
            <p className="hint">
              화면 캡처 대신 원본 PNG를 저장하세요. 확장자만 PNG로 바꿔도 투명
              배경이 생기지는 않아요. 마지막 두 칸은 들린 자세와 착지여야 해요.
            </p>
            <button
              className="primary"
              disabled={!name.trim() || working}
              onClick={() => sheetFile.current.click()}
            >
              {working ? "가져오는 중…" : "동작 시트 가져오기"}
            </button>
            <label className="hint" style={{ display: "block", marginTop: 12 }}>
              <input
                type="checkbox"
                checked={autoSplit}
                disabled={working}
                onChange={(e) => {
                  setAutoSplit(e.target.checked);
                  if (originalSheet.current)
                    reviewSheetFile(originalSheet.current, e.target.checked);
                }}
              />{" "}
              그림 사이 빈 공간으로 자르는 경계 자동 조정 (변경하면 칸별 수정은
              초기화돼요)
            </label>
            {sheetDraft && (
              <SheetReview
                draft={sheetDraft}
                sheetFormat={sheetFormat}
                key={String(autoSplit) + sheetDraft.cells[0].image}
                onCancel={() => setSheetDraft(null)}
                onSave={importSheet}
              />
            )}
            {!name.trim() && (
              <p className="hint">
                위 ‘아이 이름’을 입력하면 복사·가져오기 버튼이 활성화돼요.
              </p>
            )}
            {chatPrompt && (
              <details style={{ marginTop: 12 }}>
                <summary>프롬프트 보기 / 직접 복사</summary>
                <textarea
                  aria-label="ChatGPT용 프롬프트"
                  readOnly
                  value={chatPrompt}
                  onFocus={(e) => e.target.select()}
                  style={{ width: "100%", minHeight: 170, marginTop: 10 }}
                />
              </details>
            )}
            <p className="hint">
              4×4칸 PNG를 선택하면 칸별 확인·교체 화면이 열려요. 단색 배경은
              제거를 시도할 수 있어요. 일반 사진 한 장은 동작 시트로 사용할 수
              없어요.
            </p>
          </section>
        )}
        <input
          ref={sheetFile}
          type="file"
          accept="image/png"
          hidden
          onChange={(e) => reviewSheetFile(e.target.files?.[0])}
        />
        <input
          ref={artFile}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => importFiles(e.target.files)}
        />
        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError("")} aria-label="알림 닫기">
              <X size={16} />
            </button>
          </div>
        )}
        {page === "library" ? (
          <section className="library">
            <div className="section-heading">
              <h2>기억 보관함</h2>
              <span>{data.artworks.length}개의 모습</span>
            </div>
            {!data.artworks.length ? (
              <div className="library-empty">
                <FolderHeart size={44} />
                <h3>첫 번째 모습을 기다리고 있어요</h3>
                <p>캐릭터를 만들거나, 이미 가지고 있는 그림을 가져와주세요.</p>
                <button className="primary" onClick={() => setPage("studio")}>
                  캐릭터 만들기
                  <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <div className="library-grid">
                {data.artworks.map((a) => (
                  <div key={a.id}>
                    <button
                      className="art-card"
                      key={a.id}
                      onClick={() => {
                        setSelected(a.id);
                        setPage("studio");
                        setPixel(false);
                      }}
                    >
                      <div className="checker">
                        <img src={a.thumbnail} alt={a.name} />
                      </div>
                      <span className="art-kind">
                        {a.source === "imported"
                          ? "가져온 그림"
                          : a.mode === "blink"
                            ? "눈 깜빡임"
                            : "AI로 만든 모습"}
                      </span>
                      <strong>{a.name}</strong>
                      <small>
                        {new Date(a.createdAt || Date.now()).toLocaleDateString(
                          "ko-KR",
                        )}
                      </small>
                    </button>
                    <button
                      className="text-button"
                      disabled={working}
                      aria-label={`${a.name} 삭제`}
                      onClick={() => changeDeleted(a.id, true)}
                    >
                      삭제 · 휴지통으로
                    </button>
                  </div>
                ))}
              </div>
            )}
            <p className="hint">
              삭제한 항목은 휴지통에서 복원할 수 있어요. 현재 바탕화면에서 실행
              중인 아이는 그대로 유지돼요.
            </p>
            <details className="panel" style={{ padding: 16, marginTop: 16 }}>
              <summary>휴지통 ({data.trash?.length || 0})</summary>
              <p className="hint">
                영구삭제하면 이 앱에 저장된 그림과 동작 파일을 복구할 수 없어요.
                원본 사진·다운로드 파일은 유지돼요. 실행 중인 아이는 기본
                너부리로 전환돼요.
              </p>
              {deleteTarget && (
                <div
                  role="alertdialog"
                  aria-label="영구삭제 확인"
                  className="panel"
                  style={{ padding: 16, marginTop: 12 }}
                >
                  <p>
                    <strong>{deleteTarget.name}</strong>을(를) 영구삭제할까요?
                    삭제 후 복원할 수 없어요.
                  </p>
                  <button
                    className="outline-button"
                    disabled={working}
                    onClick={() => setDeleteTarget(null)}
                  >
                    취소
                  </button>{" "}
                  <button
                    className="outline-button"
                    disabled={working}
                    onClick={permanentlyDelete}
                  >
                    영구삭제 확인
                  </button>
                </div>
              )}
              {(data.trash || []).map((a) => (
                <div
                  key={a.id}
                  style={{
                    display: "flex",
                    gap: 12,
                    alignItems: "center",
                    marginTop: 12,
                  }}
                >
                  <img src={a.thumbnail} alt="" width={48} />
                  <span>{a.name}</span>
                  <button
                    className="outline-button"
                    disabled={working}
                    onClick={() => {
                      setDeleteTarget(null);
                      changeDeleted(a.id, false);
                    }}
                  >
                    복원
                  </button>
                  <button
                    className="outline-button"
                    disabled={working || Boolean(deleteTarget)}
                    onClick={() => setDeleteTarget(a)}
                  >
                    영구삭제
                  </button>
                </div>
              ))}
            </details>
          </section>
        ) : (
          <div className="workspace" style={{ gridTemplateColumns: "1fr" }}>
            <section className="result-panel">
              <div className="panel canvas-panel">
                <div className="section-heading">
                  <h2>
                    <span className="step-number">02</span>만나볼까요?
                  </h2>
                  <div className="segmented">
                    <button
                      className={!pixel ? "on" : ""}
                      onClick={() => setPixel(false)}
                    >
                      원본
                    </button>
                    <button
                      className={pixel ? "on" : ""}
                      disabled={!selected || playing}
                      onClick={() => setPixel(true)}
                    >
                      128px
                    </button>
                  </div>
                </div>
                <div className={"art-stage " + (pixel ? "pixel-view" : "")}>
                  <div className="stage-orbit orbit-one" />
                  <div className="stage-orbit orbit-two" />
                  <span className="stage-spark spark-one">✧</span>
                  <span className="stage-spark spark-two">✧</span>
                  {artwork?.hasMotion ? (
                    <PetPreview
                      id={selected}
                      liftEnabled={["lift-v2", "companion-v1"].includes(artwork.sheetFormat)}
                      greetingEnabled={artwork.sheetFormat === "companion-v1"}
                    />
                  ) : view ? (
                    <img
                      className="pet-art"
                      src={playing && closed && blinkView ? blinkView : view}
                      alt={artwork?.name || "캐릭터 미리보기"}
                    />
                  ) : (
                    <div className="empty-art">
                      <div className="empty-paw">
                        <Heart size={66} strokeWidth={1} />
                      </div>
                      <h3>어떤 모습으로 만나게 될까요?</h3>
                      <p>
                        사진 속 작은 특징까지 담아
                        <br />
                        사진 한 장으로 시작하거나 동작 시트를 가져와주세요.
                      </p>
                      <span>YOUR FRIEND, IN A NEW LITTLE WORLD</span>
                    </div>
                  )}
                  <div className="stage-floor" />
                </div>
                <div className="canvas-caption">
                  <span>
                    <span className="tiny-dot" />
                    {artwork
                      ? artwork.source === "imported"
                        ? "가져온 그림"
                        : "AI로 만든 모습"
                      : "아직 생성된 그림이 없어요"}
                  </span>
                  <span>
                    {artwork?.name || "동작 시트를 가져와 시작하세요"}
                    {artwork && <Heart size={13} />}
                  </span>
                </div>
                <div className="canvas-actions">
                  {artwork?.portrait && (
                    <button className="primary" disabled={working} onClick={() => makePet(true, artwork)}>
                      이 기준 그림으로 동작 만들기{artwork.provider === "cloudflare" ? " · Cloudflare" : artwork.source === "generated" ? " · 클라우드 유료" : " · 이 PC"}
                    </button>
                  )}
                  {artwork?.hasMotion && (
                    <button
                      className="primary"
                      disabled={working}
                      onClick={async () => {
                        setWorking(true);
                        try {
                          await bridge.activatePet(selected);
                          notify(
                            "바탕화면에 데려왔어요. 등록 창을 닫아도 함께 있어요.",
                          );
                        } catch (e) {
                          setError(e.message);
                        } finally {
                          setWorking(false);
                        }
                      }}
                    >
                      바탕화면에 데려오기
                    </button>
                  )}
                  <button
                    className="outline-button"
                    disabled={!blink || pixel}
                    onClick={() => setPlaying((p) => !p)}
                  >
                    {playing ? <Pause size={15} /> : <Play size={15} />}눈
                    깜빡임 {playing ? "멈추기" : "재생"}
                  </button>
                  <div>
                    <button
                      className="text-button"
                      disabled={!artwork || working}
                      onClick={() => exportImage(pixel ? "pixel" : "png")}
                    >
                      <Download size={15} />
                      PNG 저장
                    </button>
                    <button
                      className="text-button"
                      disabled={!blink || working}
                      onClick={() => exportImage("gif")}
                    >
                      <Download size={15} />
                      GIF 저장
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
        <footer>
          <Heart size={12} /> 모습은 작아져도, 함께한 마음은 그대로.
          <span>MADE TO REMEMBER</span>
        </footer>
      </main>
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
        </div>
      )}
    </div>
  );
}
