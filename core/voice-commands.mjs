// Speech is matched only on finalized utterances, never on interim fragments.
export const VOICE_ACTIONS = Object.freeze({
  wag: "꼬리 흔들기 / 반겨주기",
  pet: "반겨주기",
  walk: "걷기",
  sleep: "잠자기",
  wake: "깨우기",
});
export const DEFAULT_VOICE_COMMANDS = Object.freeze([
  Object.freeze({ phrase: "산책 갈까?", action: "wag" }),
  Object.freeze({ phrase: "산책 가자", action: "wag" }),
  Object.freeze({ phrase: "이리 와", action: "pet" }),
  Object.freeze({ phrase: "잘 자", action: "sleep" }),
  Object.freeze({ phrase: "일어나", action: "wake" }),
]);
export function normalizePhrase(text) {
  return typeof text === "string"
    ? text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
    : "";
}
export function validateCommands(input) {
  if (!Array.isArray(input) || input.length > 30) throw Error("명령어는 최대 30개까지 등록할 수 있어요.");
  const seen = new Set();
  return input.map((row) => {
    const phrase = typeof row?.phrase === "string" ? row.phrase.trim() : "";
    const key = normalizePhrase(phrase);
    if (phrase.length > 80 || key.length < 2) throw Error("명령어는 2~80자 사이로 입력해 주세요.");
    if (!Object.hasOwn(VOICE_ACTIONS, row.action)) throw Error("동작을 선택해 주세요.");
    if (seen.has(key)) throw Error("같은 명령어를 두 번 등록할 수 없어요.");
    seen.add(key);
    return { phrase, action: row.action };
  });
}
export class VoiceCommandGate {
  constructor(commands = DEFAULT_VOICE_COMMANDS, now = Date.now) {
    this.now = now;
    this.enabled = false;
    this.setCommands(commands);
    this.lastAt = -Infinity;
    this.lastAction = new Map();
  }
  setCommands(commands) {
    this.commands = validateCommands(commands);
    this.lookup = new Map(this.commands.map(row => [normalizePhrase(row.phrase), row.action]));
  }
  setEnabled(value) {
    this.enabled = value === true;
    // A new listening session begins without retaining prior transcript history.
    this.lastAt = -Infinity;
    this.lastAction.clear();
  }
  accept(text) {
    if (!this.enabled || typeof text !== "string" || text.length > 240) return null;
    const action = this.lookup.get(normalizePhrase(text));
    if (!action) return null;
    const now = this.now();
    if (now - this.lastAt < 2500 || now - (this.lastAction.get(action) ?? -Infinity) < 5000) return null;
    this.lastAt = now;
    this.lastAction.set(action, now);
    return action;
  }
}
