// 英会話練習
// 日本語で書いた練習したいことを、AI（Gemini）が旅行で使う自然な英語にし、
// お手本の声（Azure の声）を聞いて自分で言い、Azure の発音評価で単語・音ごとに測り、
// その点数をもとに Gemini が直し方を説明する。合格ラインを超えるまで何度でも。
'use strict';

const DEMO = /[?&]demo\b/.test(location.search);   // 確認用：キーなしで流れだけ動かす（点数はでたらめ）
const STORE = 'eikaiwa.v1';
const VERSION = '6（12/14）';   // 直したら index.html の ?v= と一緒に上げる（古い版が残らないように）

// ───────── 保存 ─────────
const S = loadStore();
function loadStore() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STORE)); } catch (e) { /* 壊れていたら作り直す */ }
  s = s || {};
  s.settings = Object.assign({
    azureKey: '', azureRegion: 'japaneast', geminiKey: '', geminiModel: '',
    level: 'normal', kind: 'sentence', voice: 'en-US-JennyNeural', partner: 'en-US-GuyNeural',
  }, s.settings || {});
  s.sets = s.sets || [];
  return s;
}
function save() { localStorage.setItem(STORE, JSON.stringify(S)); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ───────── 小さな道具 ─────────
const $ = (q) => document.querySelector(q);
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastTimer = 0;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function busy(msg) {
  let b = $('.busy');
  if (!msg) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.className = 'busy'; document.body.appendChild(b); }
  b.textContent = msg;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 厳しさ：合格の決まり（全体の発音の点・いちばん低い単語の点）
const LEVELS = {
  easy:   { name: 'だいたい通じればOK', pron: 60, word: 35 },
  normal: { name: 'ふつう',             pron: 75, word: 55 },
  strict: { name: '先生レベル',         pron: 88, word: 72 },
};
const KINDS = { word: '単語', sentence: '短い文', convo: '会話' };

// ───────── 音（再生と録音） ─────────
const A = {
  ctx: null, stream: null, nodes: null, chunks: [], rec: false, cur: null,
  unlock() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  stopPlay() { if (this.cur) { try { this.cur.stop(); } catch (e) { /* もう止まっている */ } this.cur = null; } },
  play(buf) {
    const ctx = this.unlock(); this.stopPlay();
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination); s.start(); this.cur = s;
    return new Promise((r) => { s.onended = r; });
  },
  async micReady() {
    if (this.stream && this.stream.active) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  },
  start() {
    const ctx = this.unlock(); this.stopPlay();
    const src = ctx.createMediaStreamSource(this.stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain(); mute.gain.value = 0;
    this.chunks = []; this.rec = true; this.t0 = performance.now();
    proc.onaudioprocess = (e) => { if (this.rec) this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    this.nodes = { src, proc, mute };
  },
  stop() {
    this.rec = false;
    if (this.nodes) { for (const n of Object.values(this.nodes)) { try { n.disconnect(); } catch (e) { /* もう外れている */ } } this.nodes = null; }
    const len = this.chunks.reduce((a, c) => a + c.length, 0);
    const all = new Float32Array(len); let o = 0;
    for (const c of this.chunks) { all.set(c, o); o += c.length; }
    const rate = this.ctx.sampleRate;
    // 16kHz・16bit に直す（区間の平均）
    const ratio = rate / 16000, n = Math.floor(len / ratio), pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio));
      let sum = 0; for (let j = a; j < b; j++) sum += all[j];
      const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    const buf = this.ctx.createBuffer(1, Math.max(1, len), rate); buf.copyToChannel(all.length ? all : new Float32Array(1), 0);
    return { pcm, buf, sec: len / rate };
  },
  release() { if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; } },
};
// 画面が隠れて1分たったらマイクを手放す（すぐ手放すと、ほかの窓から戻って押したとき出だしが録れない）
let releaseTimer = 0;
document.addEventListener('visibilitychange', () => {
  clearTimeout(releaseTimer);
  if (document.hidden) releaseTimer = setTimeout(() => { if (!A.rec) A.release(); }, 60000);
});
document.addEventListener('pointerdown', () => A.unlock(), { capture: true });

// ───────── Azure：声と発音の評価 ─────────
const hasAzure = () => DEMO || (S.settings.azureKey && S.settings.azureRegion);
const hasGemini = () => DEMO || S.settings.geminiKey;
function speechConfig() {
  if (!window.SpeechSDK) throw new Error('音声の部品を読み込めませんでした。ネットにつながっているか確かめてください');
  return SpeechSDK.SpeechConfig.fromSubscription(S.settings.azureKey.trim(), S.settings.azureRegion.trim());
}

const voiceCache = new Map();
async function speak(text, { slow = false, voice } = {}) {
  voice = voice || S.settings.voice;
  if (DEMO) return demoSpeak(text, slow);
  if (!hasAzure()) { toast('お手本の声には Azure のキーが要ります（⚙ 設定）'); return; }
  const key = voice + '|' + (slow ? 1 : 0) + '|' + text;
  let buf = voiceCache.get(key);
  if (!buf) {
    const ab = await synth(text, slow, voice);
    buf = await A.unlock().decodeAudioData(ab.slice(0));
    voiceCache.set(key, buf);
  }
  return A.play(buf);
}
function synth(text, slow, voice) {
  const c = speechConfig();
  c.speechSynthesisOutputFormat = SpeechSDK.SpeechSynthesisOutputFormat.Audio24Khz48KBitRateMonoMp3;
  const syn = new SpeechSDK.SpeechSynthesizer(c, null);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${voice}">` +
    `<prosody rate="${slow ? '-35%' : '-5%'}">${esc(text)}</prosody></voice></speak>`;
  return new Promise((res, rej) => {
    syn.speakSsmlAsync(ssml, (r) => {
      syn.close();
      if (r.reason === SpeechSDK.ResultReason.SynthesizingAudioCompleted) res(r.audioData);
      else rej(new Error(azureErr(r.errorDetails)));
    }, (e) => { syn.close(); rej(new Error(azureErr(e))); });
  });
}
function azureErr(d) {
  d = String(d || '');
  if (/401|1006|authentication|Unauthorized/i.test(d)) return 'Azure のキーか地域が違うようです（⚙ 設定）';
  if (/429|quota|Throttl/i.test(d)) return 'Azure の無料の量を使い切ったか、使いすぎです。少し待ってください';
  return 'Azure につながりませんでした：' + d.slice(0, 120);
}

// 録った声を、お手本の英文と比べて測る
async function assess(pcm, ref) {
  if (DEMO) return demoAssess(ref);
  const c = speechConfig(); c.speechRecognitionLanguage = 'en-US';
  const fmt = SpeechSDK.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1);
  const ps = SpeechSDK.AudioInputStream.createPushStream(fmt);
  ps.write(pcm.buffer.slice(0)); ps.close();
  const rec = new SpeechSDK.SpeechRecognizer(c, SpeechSDK.AudioConfig.fromStreamInput(ps));
  const pa = new SpeechSDK.PronunciationAssessmentConfig(ref, SpeechSDK.PronunciationAssessmentGradingSystem.HundredMark,
    SpeechSDK.PronunciationAssessmentGranularity.Phoneme, true);
  try { pa.phonemeAlphabet = 'IPA'; pa.nbestPhonemeCount = 5; pa.enableProsodyAssessment = true; } catch (e) { /* 古い部品では無い */ }
  pa.applyTo(rec);
  const segs = [];
  return new Promise((res, rej) => {
    let done = false;
    const fin = (err) => {
      if (done) return; done = true;
      rec.stopContinuousRecognitionAsync(() => rec.close(), () => rec.close());
      if (err) rej(err); else res(mergeAssess(segs, ref));
    };
    rec.recognized = (s, e) => {
      if (e.result.reason === SpeechSDK.ResultReason.RecognizedSpeech) {
        try { segs.push(JSON.parse(e.result.properties.getProperty(SpeechSDK.PropertyId.SpeechServiceResponse_JsonResult))); } catch (er) { /* 読めない区切りは捨てる */ }
      }
    };
    rec.canceled = (s, e) => { if (e.reason === SpeechSDK.CancellationReason.Error) fin(new Error(azureErr(e.errorDetails))); else fin(); };
    rec.sessionStopped = () => fin();
    rec.startContinuousRecognitionAsync(() => {}, (e) => fin(new Error(azureErr(e))));
    setTimeout(() => fin(), 20000);
  });
}
// 区切りごとの結果を1つにまとめる
function mergeAssess(segs, ref) {
  const words = []; let heard = []; const sc = { acc: 0, flu: 0, pros: 0, n: 0, prosN: 0 };
  for (const j of segs) {
    const nb = j.NBest && j.NBest[0]; if (!nb) continue;
    heard.push(nb.Display || j.DisplayText || '');
    const ws = nb.Words || [];
    const pa = nb.PronunciationAssessment || {};
    const k = Math.max(1, ws.filter((w) => (w.PronunciationAssessment || {}).ErrorType !== 'Insertion').length);
    sc.acc += (pa.AccuracyScore || 0) * k; sc.flu += (pa.FluencyScore || 0) * k; sc.n += k;
    if (pa.ProsodyScore != null) { sc.pros += pa.ProsodyScore * k; sc.prosN += k; }
    for (const w of ws) {
      const p = w.PronunciationAssessment || {};
      words.push({
        w: w.Word, acc: Math.round(p.AccuracyScore || 0), err: p.ErrorType || 'None',
        ph: (w.Phonemes || []).map((q) => ({
          p: q.Phoneme, acc: Math.round((q.PronunciationAssessment || {}).AccuracyScore || 0),
          alt: ((q.PronunciationAssessment || {}).NBestPhonemes || []).map((x) => x.Phoneme + ':' + x.Score).slice(0, 3),
        })),
      });
    }
  }
  // 続けて聞き取る形では、言わなかった単語が返ってこないことがある。お手本と突き合わせて「言えていない」を足す
  const all = fillOmissions(ref, words);
  words.length = 0; words.push(...all);
  const refN = tokens(ref).length;
  const okN = words.filter((w) => w.err !== 'Insertion' && w.err !== 'Omission').length;
  const completeness = refN ? Math.round(100 * Math.min(refN, okN) / refN) : 0;
  const acc = sc.n ? sc.acc / sc.n : 0, flu = sc.n ? sc.flu / sc.n : 0;
  const pron = Math.round(segs.length ? acc * 0.6 + flu * 0.2 + completeness * 0.2 : 0);
  return {
    words, heard: heard.join(' ').trim(), acc: Math.round(acc), flu: Math.round(flu), completeness,
    pros: sc.prosN ? Math.round(sc.pros / sc.prosN) : null, pron, empty: !segs.length,
  };
}
// お手本の単語の順に、聞こえた単語を当てはめる（見つからない単語は Omission）。画面の色づけ（alignWords）と同じ当てはめ方
function fillOmissions(en, words) {
  const ref = tokens(en), ws = words.filter((w) => w.err !== 'Insertion');
  const out = [], used = new Set(); let k = 0;
  for (const t of ref) {
    let m = null;
    for (let s = k; s < Math.min(ws.length, k + 3); s++) if (norm(ws[s].w) === norm(t)) { m = ws[s]; k = s + 1; break; }
    if (!m && ws[k] && !ref.some((x) => norm(x) === norm(ws[k].w))) { m = ws[k]; k++; }
    if (m) { used.add(m); out.push(m); } else out.push({ w: t.replace(/[^A-Za-z0-9']/g, ''), acc: 0, err: 'Omission', ph: [] });
  }
  // 当てはまらなかった聞こえた単語は「余分」として残す（点には入れない）
  for (const w of words) if (!used.has(w) && w.err !== 'Omission') out.push(Object.assign({}, w, { err: 'Insertion' }));
  return out;
}
const tokens = (t) => String(t).split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']/g, '');

// 合格か（厳しさで変わる）
function judge(r) {
  const L = LEVELS[S.settings.level] || LEVELS.normal;
  if (r.empty) return { pass: false, min: 0, L };
  const ws = r.words.filter((w) => w.err !== 'Insertion');
  const min = ws.length ? Math.min(...ws.map((w) => (w.err === 'Omission' ? 0 : w.acc))) : 0;
  return { pass: r.pron >= L.pron && min >= L.word, min, L };
}

// ───────── Gemini：英文づくりと先生の説明 ─────────
let modelPromise = null;
// 型ごとの記録（速さの平均 ms・休ませる時刻 rest）。機器に保存して、読み込み直しても覚えておく
const gStat = (m) => ((S.settings.gStat = S.settings.gStat || {})[m] = S.settings.gStat[m] || {});
// 使える型の一覧（新しい Flash の順、そのあと軽い Flash-Lite）。無料の回数は型ごとに数えるので、切り替えながら使う
// 無料の上限（2026-12 の AI Studio）：Flash は1分5回・1日20回、Flash-Lite は1分15回・1日500回
async function geminiModels() {
  if (!modelPromise) modelPromise = (async () => {
    let list = [];
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': S.settings.geminiKey.trim() } });
      if (r.ok) {
        const ms = ((await r.json()).models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
          .map((m) => m.name.replace(/^models\//, ''));
        const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
        const by = (re) => ms.filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a));
        list = by(/^gemini-[\d.]+-flash$/).slice(0, 3).concat(by(/^gemini-[\d.]+-flash-lite$/).slice(0, 2));
      } else if (r.status === 400 || r.status === 403) {
        modelPromise = null; throw new Error('Gemini のキーが違うようです（⚙ 設定）');
      }
    } catch (e) { if (/キー/.test(e.message)) throw e; }
    if (!list.length) list = ['gemini-flash-latest', 'gemini-2.5-flash'];
    return list;
  })();
  return modelPromise;
}
// 休ませていない型を先に。lite のときは Flash-Lite を先に。その中では速かった型から（まだ使っていない型は新しい順のまま）
async function geminiOrder(lite = false) {
  const list = await geminiModels(), now = Date.now();
  const key = (m, i) => [(gStat(m).rest || 0) > now ? 1 : 0, /-lite$/.test(m) === lite ? 0 : 1, gStat(m).ms || 4000 + i];
  return list.map((m, i) => [m, key(m, i)]).sort((x, y) => x[1][0] - y[1][0] || x[1][1] - y[1][1] || x[1][2] - y[1][2]).map((x) => x[0]);
}
// 次の太平洋時間の0時（Gemini の1日の回数が戻る時刻。日本では夕方5時、夏は4時）
function nextPacificMidnight() {
  const now = new Date();
  const pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const next = new Date(pt); next.setHours(24, 0, 0, 0);
  return now.getTime() + (next - pt) + 60000;
}
// まえの版の呼び名（設定の画面などで使う）
async function geminiModel() { return (await geminiOrder())[0]; }

// いちばん良さそうな型に聞き、2.5秒で返事がなければ次の型にも同時に聞く。先に返ってきた答えを使う
async function gemini(prompt, { temp = 0.5, lite = false } = {}) {
  if (!hasGemini()) throw new Error('AI の先生には Gemini のキーが要ります（⚙ 設定）');
  const order = await geminiOrder(lite);
  const send = (model, think, signal) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': S.settings.geminiKey.trim() },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: Object.assign({ temperature: temp, responseMimeType: 'application/json' }, think ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    }),
  });
  const note = (m, ms) => { const g = gStat(m); g.ms = Math.round(g.ms ? g.ms * 0.6 + ms * 0.4 : ms); };
  const r = await new Promise((resolve) => {
    const ctrls = [], started = {}; let next = 0, running = 0, done = false, lastErr = '', timer = 0;
    const finish = (v) => {
      if (done) return; done = true; clearTimeout(timer);
      // 答えを待たずに打ち切った型は、そこまでの時間を遅さとして覚える
      for (const m in started) if (started[m]) note(m, Date.now() - started[m]);
      ctrls.forEach((c) => c.abort()); save(); resolve(v); };
    const launch = () => {
      clearTimeout(timer);
      if (done) return;
      if (next >= order.length) { if (!running) finish({ err: lastErr }); return; }
      const model = order[next++], ac = new AbortController(), t0 = Date.now(); started[model] = t0; ctrls.push(ac); running++;
      timer = setTimeout(launch, 2500);   // 返事が遅ければ、次の型にも聞く
      (async () => {
        let res = await send(model, true, ac.signal);
        if (res.status === 400) {   // 考える量の指定に対応していない型
          const t = await res.text();
          if (/API key/i.test(t)) return finish({ err: 'key' });
          res = await send(model, false, ac.signal);
        }
        if (res.ok) {
          const j = await res.json();   // 中身を読み終えてから、ほかの型を打ち切る
          started[model] = 0; note(model, Date.now() - t0); gStat(model).rest = 0; S.settings.geminiModel = model; return finish({ j });
        }
        started[model] = 0;
        if (res.status === 403) return finish({ err: 'key' });
        if (res.status === 404) modelPromise = null;
        // 1日の上限なら、回数が戻る時刻（太平洋時間の0時）まで休ませる。1分の上限なら1分、混んでいるなら2分
        const body = res.status === 429 ? await res.text().catch(() => '') : '';
        gStat(model).rest = /PerDay/i.test(body) ? nextPacificMidnight() : Date.now() + (res.status === 429 ? 1 : 2) * 60000;
        lastErr = res.status === 429 ? '無料の回数の上限' : String(res.status);
        throw 0;
      })().catch(() => {
        if (!ac.signal.aborted) { running--; if (!done) launch(); }
      }).finally(() => { if (ac.signal.aborted && !done) running--; });
    };
    launch();
    setTimeout(() => finish({ err: '返事がない' }), 40000);
  });
  if (r.err === 'key') throw new Error('Gemini のキーが違うようです（⚙ 設定）');
  if (r.err !== undefined) {
    if (/上限/.test(r.err)) throw new Error('Gemini の無料の回数を使い切りました。少し待ってからもう一度（1日の分は夕方5時に戻ります）');
    throw new Error('Gemini が混み合っているようです。少し待ってからもう一度（' + r.err + '）');
  }
  const j = r.j;
  const text = ((j.candidates || [])[0] || {}).content?.parts?.map((p) => p.text || '').join('') || '';
  try { return JSON.parse(text.replace(/^```(json)?|```$/g, '').trim()); } catch (e) { throw new Error('AI の答えを読めませんでした。もう一度ためしてください'); }
}

const STYLE = `
- Natural, casual everyday English that real people use while traveling (American English). Not textbook English.
- Keep it short and easy to say for a Japanese beginner. Prefer common words.
- Japanese explanations must be plain and friendly, for someone who is not good at grammar. Avoid grammar jargon (主語・助動詞・関係代名詞 etc). Explain when/where to use it, and simple swaps.`;

async function makeSet(lines, kind) {
  let out;
  if (DEMO) out = demoMake(lines, kind);
  else if (kind === 'convo') {
    out = await gemini(`You are an English conversation coach for a Japanese traveler (trip abroad in April).
The user described a travel scene and/or things they want to say, in Japanese:
"""${lines.join('\n')}"""
Create a short realistic dialogue (6 to 10 lines total) between "me" (the Japanese traveler) and "them" (a local: staff, clerk, etc).
Use the user's sentences as the traveler's lines where natural. Traveler lines must be short.
${STYLE}
Return JSON:
{"title": "短い日本語の題（例：ホテルのチェックイン）",
 "items": [
  {"role":"them","en":"...","ja":"日本語訳"},
  {"role":"me","ja":"自然な日本語","en":"...","alt":"another natural way to say it","grammar":["日本語で1〜2文の説明。英語の部分は **で囲む**", "..."],"hints":["日本語のヒント","英語の出だし（例：Can I ...）"]}
 ]}
grammar: 2 or 3 short points.`, { temp: 0.7 });
  } else {
    out = await gemini(`You are an English conversation coach for a Japanese traveler (trip abroad in April).
The user wrote things they want to say, in Japanese, one per line (kind: ${kind === 'word' ? 'single words or short phrases' : 'short sentences'}):
"""${lines.join('\n')}"""
For each line, give the English the traveler should say.
${STYLE}
${kind === 'word' ? '- For words, "en" is the word or a very short phrase. In grammar, show a tiny example sentence for using it.' : ''}
Return JSON:
{"title": "短い日本語の題（例：空港・機内）",
 "items": [{"ja":"元の日本語","en":"...","alt":"another natural way (or empty)","grammar":["日本語で1〜2文の説明。英語の部分は **で囲む**","..."],"hints":["日本語のヒント","英語の出だし（例：Can I ...）"]}]}
Keep the same order as the input. grammar: 2 or 3 short points.`, { temp: 0.5 });
  }
  const items = (out.items || []).filter((x) => x && x.en).map((x) => ({
    id: uid(), role: kind === 'convo' ? (x.role === 'them' ? 'them' : 'me') : 'me',
    ja: String(x.ja || ''), en: String(x.en).trim(), alt: String(x.alt || ''),
    grammar: Array.isArray(x.grammar) ? x.grammar.map(String) : [], hints: Array.isArray(x.hints) ? x.hints.map(String) : [],
    tries: 0, passed: false, best: null,
  }));
  if (!items.length) throw new Error('英文を作れませんでした。書き方を変えてもう一度ためしてください');
  return { id: uid(), title: String(out.title || lines[0].slice(0, 12)), kind, created: Date.now(), items, src: lines };
}

async function teacherComment(item, r, j) {
  if (DEMO) return demoComment(r, j);
  const weak = r.words.filter((w) => w.err !== 'Insertion').map((w) => ({
    word: w.w, score: w.acc, error: w.err,
    sounds: w.ph.filter((p) => p.acc < 80).map((p) => ({ ipa: p.p, score: p.acc, heard_as: p.alt })),
  }));
  const out = await gemini(`You are a kind, encouraging English pronunciation teacher for a Japanese traveler. Reply in Japanese.
Target sentence: "${item.en}"
Strictness: ${j.L.name}. Result: ${j.pass ? 'PASSED' : 'NOT PASSED yet'}.
Overall: pronunciation ${r.pron}, accuracy ${r.acc}, fluency ${r.flu}, completeness ${r.completeness}${r.pros != null ? ', prosody ' + r.pros : ''}.
What the recognizer heard: "${r.heard}"
Per word (score 0-100, error type; sounds lists weak phonemes in IPA with what they sounded like, "heard_as" = top guesses "phoneme:score"):
${JSON.stringify(weak)}
Rules:
- Base everything ONLY on these measured scores. Do not invent problems. If everything is good, just praise briefly and give at most one tip.
- Focus on the 1 or 2 worst points only. Say which word, what it sounded like (e.g. "seat が sheet に聞こえます"), and how to move the mouth/tongue/lips, using simple katakana approximations.
- Japanese speakers' typical issues: L/R, TH, V/B, F/H, adding extra vowels at word ends (グッド→good), si/shi. Use them only if the data supports it.
- Max 3 short sentences. Friendly tone like a teacher next to them.
Return JSON: {"comment":"...","words":["the 1-2 English words to practice alone (exact words from the sentence)"]}`, { temp: 0.4, lite: true });
  return { comment: String(out.comment || ''), words: Array.isArray(out.words) ? out.words.map(String).slice(0, 2) : [] };
}

// ───────── 画面 ─────────
let V = { name: 'home' };   // いまの画面
function go(v) { A.stopPlay(); V = v; render(); }
function render() {
  const app = $('#app');
  const html = { home: homeView, settings: settingsView, drill: drillView, convo: convoView, summary: summaryView }[V.name]();
  app.innerHTML = (DEMO ? '<div class="demo">試しモード（キーなし・点数と先生の言葉はでたらめです）</div>' : '') + html;
  bind();
  const c = $('.chat'); if (c) c.lastElementChild?.scrollIntoView({ block: 'end' });
}
const bar = (title, right = '', back = true) =>
  `<div class="bar">${back ? '<button data-act="home">＜</button>' : ''}<div class="t">${title}</div>${right}</div>`;

// 文法の説明（**英語** を太字に）
const gramHTML = (g) => g.map((t) => `<div>${esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</div>`).join('');

function homeView() {
  const s = S.settings;
  const sets = S.sets.slice().sort((a, b) => b.created - a.created);
  const ready = hasAzure() && hasGemini();
  return bar('練習を作る', '<button data-act="settings">⚙ 設定</button>', false) + `<div class="body">
    ${ready ? '' : `<div class="hint">はじめに <b>⚙ 設定</b> で、Azure と Gemini のキーを入れてください。</div>`}
    <div class="lbl">練習したいことを日本語で（1行に1つ）${s.kind === 'convo' ? '。会話は場面と言いたいことを書きます' : ''}</div>
    <textarea id="src" placeholder="${s.kind === 'convo' ? 'ホテルのチェックイン\n予約しています\n朝食は何時からですか' : '窓側の席がいいです\nこれはいくらですか\nおすすめは何ですか'}">${esc(V.draft || '')}</textarea>
    <div class="lbl">種類</div>
    <div class="seg">${Object.entries(KINDS).map(([k, n]) => `<button data-kind="${k}" class="${s.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="lbl">厳しさ</div>
    <div class="seg">${Object.entries(LEVELS).map(([k, L]) => `<button data-level="${k}" class="${s.level === k ? 'on' : ''}">${L.name.replace('通じればOK', '<br>通じればOK').replace('レベル', '<br>レベル')}</button>`).join('')}</div>
    <button class="btn" data-act="make">英語にして練習を始める</button>
    <div class="lbl">作った練習</div>
    <div class="list">${sets.length ? sets.map((x) => {
      const mine = x.items.filter((i) => i.role === 'me');
      return `<div class="it" data-open="${x.id}"><div class="n">${x.kind === 'convo' ? '💬 ' : ''}${esc(x.title)}</div>
        <span>${mine.length}${x.kind === 'convo' ? '文（自分）' : '文'}・合格 ${mine.filter((i) => i.passed).length}</span>
        <button class="x" data-del="${x.id}">✕</button></div>`;
    }).join('') : '<div class="small">まだありません</div>'}</div>
  </div>`;
}

function settingsView() {
  const s = S.settings;
  return bar('設定') + `<div class="body">
    <div class="card"><h3>🔊 Azure（お手本の声と発音の採点）</h3>
      <div class="lbl">キー</div><input type="password" id="azureKey" value="${esc(s.azureKey)}" autocomplete="off">
      <div class="lbl">地域（例：japaneast）</div><input type="text" id="azureRegion" value="${esc(s.azureRegion)}" autocomplete="off">
      <div class="lbl">お手本の声</div>
      <select id="voice">${[['en-US-JennyNeural', '女性（アメリカ）'], ['en-US-GuyNeural', '男性（アメリカ）'], ['en-US-AriaNeural', '女性2（アメリカ）'], ['en-GB-SoniaNeural', '女性（イギリス）'], ['en-AU-NatashaNeural', '女性（オーストラリア）']]
        .map(([v, n]) => `<option value="${v}" ${s.voice === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="btn sub small" data-act="testAzure">声を試す</button>
    </div>
    <div class="card"><h3>🧑‍🏫 Gemini（英文づくりと先生の説明）</h3>
      <div class="lbl">キー</div><input type="password" id="geminiKey" value="${esc(s.geminiKey)}" autocomplete="off">
      <div class="small">使う型：${esc(s.geminiModel || '（はじめて使うときに自動で選びます）')}</div>
      ${s.gStat ? `<div class="small">型ごとの速さ：${Object.entries(s.gStat).filter(([, g]) => g.ms).sort((x, y) => x[1].ms - y[1].ms)
        .map(([m, g]) => `${esc(m.replace('gemini-', ''))} ${(g.ms / 1000).toFixed(1)}秒${(g.rest || 0) > Date.now() ? '（休み中）' : ''}`).join('・')}</div>` : ''}
      <button class="btn sub small" data-act="testGemini">つながるか確かめる</button>
    </div>
    <div class="card"><h3>📱 ほかの機器へ練習を移す</h3>
      <div class="small">練習は機器ごとに保存されます。PC で作った練習を iPhone で使うときは、ここで「写す」→ iPhone の同じ所に貼りつけて「取り込む」。</div>
      <label class="small"><input type="checkbox" id="withKeys"> キーも一緒に写す（自分の機器どうしのときだけ）</label>
      <div class="row"><button class="btn sub small" data-act="export">写す</button><button class="btn sub small" data-act="import">取り込む</button></div>
      <textarea id="xfer" style="height:80px" placeholder="ここに貼りつけて「取り込む」"></textarea>
    </div>
    <button class="btn" data-act="saveSettings">保存して戻る</button>
    <div class="small" style="text-align:center;margin-top:8px">版：${VERSION}</div>
  </div>`;
}

// ── 1文ずつの練習 ──
function curSet() { return S.sets.find((x) => x.id === V.setId); }
function openSet(id, onlyFailed) {
  const set = S.sets.find((x) => x.id === id); if (!set) return;
  if (set.kind === 'convo') { A.stopPlay(); V = { name: 'convo', setId: id, pos: 0, showJa: {} }; convoArrive(); return; }
  let order = set.items.map((_, i) => i);
  if (onlyFailed) order = order.filter((i) => !set.items[i].passed);
  else { const first = order.findIndex((i) => !set.items[i].passed); if (first > 0) order = order.slice(first).concat(order.slice(0, first)); }
  if (!order.length) order = set.items.map((_, i) => i);
  go({ name: 'drill', setId: id, order, pos: 0, stage: 'think', hint: 0 });
}
function drillItem() { const s = curSet(); return s && s.items[V.order[V.pos]]; }

function drillView() {
  const set = curSet(), it = drillItem();
  if (!it) return bar('練習') + '<div class="body">見つかりません</div>';
  return bar(esc(set.title), `<small>${V.pos + 1} / ${V.order.length}</small>`) + `<div class="body">${stageHTML(it, false)}</div>`;
}

// 考える → お手本 → 判定 の中身（会話の練習の下の欄でも使う）
function stageHTML(it, compact) {
  if (V.stage === 'think') {
    const hints = it.hints.slice(0, V.hint).map((h) => `<div class="hint">💡 ${esc(h)}</div>`).join('');
    return `<div class="ja" ${compact ? 'style="margin:4px 0 0;font-size:19px"' : ''}>${esc(it.ja)}</div>
      <div class="note">英語で何と言うか、考えてみましょう。時間制限はありません。</div>
      ${compact ? '' : '<div class="spacer"></div>'}${hints}
      <div class="row">${V.hint < it.hints.length ? '<button class="btn sub" data-act="hint">💡 ヒント</button>' : ''}
      <button class="btn" data-act="reveal">答えを見る</button></div>
      ${compact ? '' : '<button class="btn sub small" data-act="skip">この文はあとで</button>'}`;
  }
  const mic = (wide) => wide ? `<button class="micwide" data-mic>🎤 押している間、話す</button>`
    : `<button class="mic" data-mic>🎤</button><div class="note">押している間だけ録音します</div>`;
  if (V.stage === 'model') {
    const g = it.grammar.length ? (compact ? `<details class="gram"><summary>📘 ことばのしくみ</summary>${gramHTML(it.grammar)}</details>`
      : `<div class="gram"><div class="gt">📘 ことばのしくみ</div>${gramHTML(it.grammar)}</div>`) : '';
    return `<div class="note">${esc(it.ja)}</div>
      <div class="en">${esc(it.en)}</div>
      ${it.alt ? `<div class="note">ほかの言い方：${esc(it.alt)} <a href="#" data-say="${esc(it.alt)}">🔊</a></div>` : ''}
      <div class="row"><button class="btn sub" data-act="play">🔊 ふつう</button><button class="btn sub" data-act="slow">🐢 ゆっくり</button></div>
      ${g}<div class="spacer"></div>
      <div class="note">お手本を聞いたら、まねして言ってみましょう</div>${mic(compact)}`;
  }
  // 判定
  const r = V.res, j = V.judge;
  const dots = (V.hist || []).slice(-8).map((p) => `<span class="d ${p ? 'g' : 'r'}"></span>`).join('');
  if (!r) return `<div class="spacer"></div><div class="note">聞いています…</div><div class="spacer"></div>`;
  if (r.empty) {
    return `<div class="en">${esc(it.en)}</div>
      <div class="teacher"><div class="face">🧑‍🏫</div><div class="bubble">声が聞き取れませんでした。マイクのボタンを<b>押したまま</b>話して、言い終わってから離してください。</div></div>
      <div class="row"><button class="btn sub" data-act="play">🔊 お手本</button><button class="btn sub" data-act="slow">🐢 ゆっくり</button></div>
      <div class="spacer"></div>${mic(true)}`;
  }
  const show = alignWords(it.en, r.words);
  const worst = V.focus && V.focus.length ? V.focus : worstWords(r);
  return `<div class="words">${show}</div>
    ${r.heard ? `<div class="heard">聞こえた英語：${esc(r.heard)}</div>` : ''}
    <div class="score"><span class="${j.pass ? 'pass' : 'fail'}">発音 <b>${r.pron}</b></span><span>流れ <b>${r.flu}</b></span>${r.pros != null ? `<span>抑揚 <b>${r.pros}</b></span>` : ''}<span>合格 <b>${j.L.pron}</b></span></div>
    ${j.pass ? '<div class="passed">🎉 合格！</div>' : ''}
    <div class="teacher"><div class="face">🧑‍🏫</div><div class="bubble ${V.comment ? '' : 'wait'}">${V.comment ? esc(V.comment) : '先生が考えています…'}</div></div>
    <div class="row">${worst.map((w) => `<button class="btn sub small" data-say="${esc(w)}" data-slow="1">🔊 ${esc(w)} だけ</button>`).join('')}
      <button class="btn sub small" data-act="slow">🐢 全体をゆっくり</button></div>
    <div class="row"><button class="btn sub small" data-act="play">🔊 お手本</button><button class="btn sub small" data-act="mine">▶ 自分の声</button></div>
    ${compact ? '' : '<div class="spacer"></div>'}
    <div class="tries">ここまで：${dots}（${(V.hist || []).length}回目）</div>
    ${j.pass ? `<button class="btn green" data-act="next">${compact ? '次へ進む' : '次の文へ'}</button>${mic(true).replace('🎤 押している間、話す', '🎤 もう一度言う（押している間）')}`
      : mic(true).replace('🎤 押している間、話す', '🎤 もう一度言う（押している間）') + (compact ? '' : '<button class="btn sub small" data-act="skip">この文はあとで</button>')}`;
}
// お手本の英文の単語に、測った点で色をつける
function alignWords(en, words) {
  const ref = tokens(en), ws = words.filter((w) => w.err !== 'Insertion');
  const out = []; let k = 0;
  for (const t of ref) {
    let m = null;
    for (let s = k; s < Math.min(ws.length, k + 3); s++) if (norm(ws[s].w) === norm(t)) { m = ws[s]; k = s + 1; break; }
    if (!m && ws[k] && !ref.some((x) => norm(x) === norm(ws[k].w))) { m = ws[k]; k++; }
    const cls = !m || m.err === 'Omission' ? 'om' : m.acc >= 80 ? 'ok' : m.acc >= 60 ? 'mid' : 'ng';
    out.push(`<span class="w ${cls}" data-say="${esc(t.replace(/[^A-Za-z0-9']/g, ''))}" data-slow="1" title="${m && m.err !== 'Omission' ? m.acc + '点' : '言えていない'}">${esc(t)}</span>`);
  }
  return out.join(' ');
}
function worstWords(r) {
  return r.words.filter((w) => w.err !== 'Insertion' && (w.err === 'Omission' || w.acc < 80))
    .sort((a, b) => (a.err === 'Omission' ? 0 : a.acc) - (b.err === 'Omission' ? 0 : b.acc)).slice(0, 2).map((w) => w.w);
}

// ── 会話の練習 ──
function convoView() {
  const set = curSet();
  const its = set.items;
  const cur = its[V.pos];
  const chat = its.slice(0, V.pos + (cur && cur.role === 'them' ? 1 : 0)).map((x, i) => x.role === 'them'
    ? `<div class="them" data-say="${esc(x.en)}" data-voice="p">${esc(x.en)}${V.showJa && V.showJa[i] ? `<i>${esc(x.ja)}</i>` : '<i>（押すともう一度・訳は下のボタン）</i>'}</div>`
    : `<div class="me" data-say="${esc(x.en)}">${esc(x.en)}<i>${esc(x.ja)}</i></div>`).join('')
    + (cur && cur.role === 'me' ? `<div class="me todo">あなたの番：${esc(cur.ja)}</div>` : '');
  const mine = its.filter((x) => x.role === 'me');
  let panel;
  if (!cur) {
    panel = `<div class="passed">会話のおわりまで来ました！</div>
      <div class="note">自分の文 ${mine.length}・合格 ${mine.filter((x) => x.passed).length}</div>
      <div class="row"><button class="btn sub" data-act="restart">はじめから</button><button class="btn" data-act="home">練習の一覧へ</button></div>`;
  } else if (cur.role === 'them') {
    panel = `<div class="waitbox">相手が話しました。聞けたら「次へ」</div>
      <div class="tools"><button data-act="again">🔁 もう一度<br>言って</button><button data-act="jaThem">🇯🇵 日本語で<br>言うと？</button><button data-act="slowThem">🐢 ゆっくり<br>言って</button></div>
      <button class="btn" data-act="nextLine">次へ</button>`;
  } else {
    panel = `<div class="waitbox">あなたの番です。準備ができたら進めてください（待っています）</div>
      <div class="tools"><button data-act="again">🔁 もう一度<br>言って</button><button data-act="jaThem">🇯🇵 日本語で<br>言うと？</button><button data-act="slowThem">🐢 ゆっくり<br>言って</button></div>
      ${stageHTML(cur, true)}`;
  }
  return bar('💬 ' + esc(set.title), `<small>${Math.min(V.pos + 1, its.length)} / ${its.length}</small>`) +
    `<div class="body"><div class="chat">${chat}</div><div class="spacer"></div><div class="panel">${panel}</div></div>`;
}
function lastThem() { const its = curSet().items; for (let i = Math.min(V.pos, its.length - 1); i >= 0; i--) if (its[i].role === 'them') return i; return -1; }
async function sayThem(i, slow) {
  const x = curSet().items[i]; if (!x) return;
  try { await speak(x.en, { slow, voice: S.settings.partner }); } catch (e) { toast(e.message); }
}

// ── 終わりのまとめ ──
function summaryView() {
  const set = curSet(); const its = V.order.map((i) => set.items[i]);
  const ng = its.filter((x) => !x.passed);
  return bar(esc(set.title)) + `<div class="body">
    <div class="passed">${ng.length ? 'ひととおり終わりました' : '🎉 全部合格！'}</div>
    <div class="note">${its.length}文のうち、合格 ${its.length - ng.length}</div>
    <div class="list sum">${its.map((x) => `<div class="it"><div class="n">${x.passed ? '✅' : '⬜'} ${esc(x.en)}<br><span>${esc(x.ja)}</span></div></div>`).join('')}</div>
    ${ng.length ? `<button class="btn" data-act="redoFailed">できなかった文だけもう一度</button>` : ''}
    <button class="btn sub" data-act="redoAll">全部もう一度</button>
    <button class="btn sub" data-act="home">練習の一覧へ</button></div>`;
}

// ───────── 操作 ─────────
function bind() {
  document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); act(b.dataset.act, b); }));
  document.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { keepDraft(); S.settings.kind = b.dataset.kind; save(); render(); }));
  document.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => { keepDraft(); S.settings.level = b.dataset.level; save(); render(); }));
  document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', (e) => { if (!e.target.closest('[data-del]')) openSet(b.dataset.open); }));
  document.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'もう一度押すと消す'; return; }
    S.sets = S.sets.filter((x) => x.id !== b.dataset.del); save(); render();
  }));
  document.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    speak(b.dataset.say, { slow: !!b.dataset.slow, voice: b.dataset.voice === 'p' ? S.settings.partner : undefined }).catch((er) => toast(er.message));
  }));
  document.querySelectorAll('[data-mic]').forEach(bindMic);
}
function keepDraft() { const t = $('#src'); if (t) V.draft = t.value; }

async function act(a, el) {
  try {
    switch (a) {
      case 'home': go({ name: 'home' }); break;
      case 'settings': keepDraft(); go({ name: 'settings', back: V }); break;
      case 'saveSettings': readSettings(); toast('保存しました'); go({ name: 'home' }); break;
      case 'testAzure': readSettings(); busy('声を作っています…'); await speak('Hi! Can I get a window seat, please?'); busy(); break;
      case 'testGemini': {
        readSettings(); busy('Gemini につないでいます…');
        const r = await gemini('Return JSON {"ok":"はい、つながりました"}'); busy();
        toast((r.ok || 'つながりました') + '（型：' + S.settings.geminiModel + '）'); render(); break;
      }
      case 'export': {
        const data = { v: 1, sets: S.sets };
        if ($('#withKeys').checked) data.keys = { azureKey: S.settings.azureKey, azureRegion: S.settings.azureRegion, geminiKey: S.settings.geminiKey };
        const t = JSON.stringify(data); $('#xfer').value = t;
        try { await navigator.clipboard.writeText(t); toast('写しました（クリップボードにも入れました）。もう1台の同じ所に貼りつけて「取り込む」'); }
        catch (e) { $('#xfer').select(); toast('下の欄の文字を全部コピーしてください'); }
        break;
      }
      case 'import': {
        let d; try { d = JSON.parse($('#xfer').value); } catch (e) { toast('貼りつけた文字が読めません'); break; }
        const have = new Set(S.sets.map((x) => x.id)); let n = 0;
        for (const s of d.sets || []) if (!have.has(s.id)) { S.sets.push(s); n++; }
        if (d.keys) Object.assign(S.settings, d.keys, { geminiModel: '' });
        save(); toast(`練習を ${n} 件取り込みました${d.keys ? '（キーも）' : ''}`); go({ name: 'home' }); break;
      }
      case 'make': {
        const lines = $('#src').value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (!lines.length) { toast('練習したいことを日本語で書いてください'); break; }
        if (!hasGemini()) { toast('英語にするには Gemini のキーが要ります（⚙ 設定）'); break; }
        if (lines.length > 30) { toast('一度に30行までにしてください'); break; }
        busy('AI が英語にしています…（10〜30秒）');
        const set = await makeSet(lines, S.settings.kind);
        busy(); S.sets.push(set); save(); V.draft = ''; openSet(set.id); break;
      }
      case 'hint': V.hint++; render(); break;
      case 'reveal': V.stage = 'model'; render(); playModel(); break;
      case 'play': speak(curItem().en).catch((e) => toast(e.message)); break;
      case 'slow': speak(curItem().en, { slow: true }).catch((e) => toast(e.message)); break;
      case 'mine': if (V.mine) A.play(V.mine); break;
      case 'skip': case 'next': nextItem(); break;
      case 'redoFailed': openSet(V.setId, true); break;
      case 'redoAll': go({ name: 'drill', setId: V.setId, order: curSet().items.map((_, i) => i), pos: 0, stage: 'think', hint: 0 }); break;
      // 会話
      case 'again': { const i = lastThem(); if (i >= 0) sayThem(i); break; }
      case 'slowThem': { const i = lastThem(); if (i >= 0) sayThem(i, true); break; }
      case 'jaThem': { const i = lastThem(); if (i >= 0) { V.showJa = V.showJa || {}; V.showJa[i] = true; render(); } break; }
      case 'nextLine': V.pos++; convoArrive(); break;
      case 'restart': V.pos = 0; V.showJa = {}; convoArrive(); break;
    }
  } catch (e) { busy(); toast(e.message || String(e), 6000); }
}
function curItem() { return V.name === 'convo' ? curSet().items[V.pos] : drillItem(); }
function playModel() { speak(curItem().en).catch((e) => toast(e.message)); }
function readSettings() {
  const s = S.settings;
  const k = $('#geminiKey').value.trim();
  if (k !== s.geminiKey) { s.geminiModel = ''; modelPromise = null; }
  Object.assign(s, { azureKey: $('#azureKey').value.trim(), azureRegion: $('#azureRegion').value.trim().toLowerCase().replace(/\s+/g, ''), geminiKey: k, voice: $('#voice').value });
  voiceCache.clear(); save();
}
function nextItem() {
  if (V.name === 'convo') { V.pos++; convoArrive(); return; }
  if (V.pos + 1 >= V.order.length) { go({ name: 'summary', setId: V.setId, order: V.order }); return; }
  Object.assign(V, { pos: V.pos + 1, stage: 'think', hint: 0, res: null, judge: null, comment: '', focus: null, hist: [], mine: null });
  render();
}
// 会話で次の行へ来たとき：相手の行なら読み上げる
function convoArrive() {
  Object.assign(V, { stage: 'think', hint: 0, res: null, judge: null, comment: '', focus: null, hist: [], mine: null });
  render();
  const x = curSet().items[V.pos];
  if (x && x.role === 'them') sayThem(V.pos);
}

// マイクのボタン：押している間だけ録る
function bindMic(b) {
  let on = false, ready = false;
  b.dataset.label = b.textContent;
  const down = async (e) => {
    e.preventDefault(); if (on) return;
    if (!hasAzure()) { toast('発音の採点には Azure のキーが要ります（⚙ 設定）'); return; }
    on = true; ready = false;
    const label = b.dataset.label;
    const waiting = !(A.stream && A.stream.active);
    if (waiting) b.textContent = b.classList.contains('mic') ? '⏳' : '⏳ 準備中…まだ話さないで';
    try {
      await A.micReady();
      b.textContent = label;
      // 許可を聞かれている間に指を離したときは録らない
      if (!on) { toast('マイクが使えるようになりました。もう一度押したまま話してください'); return; }
      A.start(); ready = true; b.classList.add('on');
      if (waiting && b.classList.contains('micwide')) b.textContent = '🔴 どうぞ、話してください';
    } catch (er) { b.textContent = label; on = false; toast('マイクが使えません。ブラウザの設定でマイクを許可してください'); }
  };
  const up = async (e) => {
    if (!on) return; on = false; b.classList.remove('on');
    if (b.dataset.label) b.textContent = b.dataset.label;
    if (!ready) return;
    const rec = A.stop();
    if (rec.sec < 0.4) { toast('短すぎました。押したまま話して、言い終わってから離してください'); return; }
    await scoreIt(rec);
  };
  b.addEventListener('pointerdown', (e) => { b.setPointerCapture?.(e.pointerId); down(e); });
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
async function scoreIt(rec) {
  const it = curItem(); const setId = V.setId, pos = V.pos;
  Object.assign(V, { stage: 'result', res: null, judge: null, comment: '', focus: null, mine: rec.buf });
  render();
  let r;
  try { r = await assess(rec.pcm, it.en); } catch (e) { toast(e.message, 6000); V.stage = 'model'; render(); return; }
  if (V.setId !== setId || V.pos !== pos) return;   // その間にほかの画面へ行った
  const j = judge(r);
  V.res = r; V.judge = j;
  if (!r.empty) {
    V.hist = (V.hist || []).concat(j.pass); it.tries++;
    if (j.pass) it.passed = true;
    if (!it.best || r.pron > it.best) it.best = r.pron;
    save();
  }
  render();
  if (r.empty) return;
  try {
    const c = await teacherComment(it, r, j);
    if (V.setId !== setId || V.pos !== pos || V.res !== r) return;
    V.comment = c.comment || (j.pass ? 'よくできました！' : '色のついた単語を、お手本をよく聞いてもう一度。');
    V.focus = c.words.filter((w) => tokens(it.en).some((t) => norm(t) === norm(w)));
  } catch (e) {
    if (V.res !== r) return;
    V.comment = (j.pass ? 'よくできました！' : '赤い単語を押すと、その単語だけのお手本が聞けます。') + '（先生につながりませんでした：' + e.message + '）';
  }
  render();
}

// ───────── 試しモード（確認用） ─────────
function demoSpeak(text, slow) {
  return new Promise((r) => {
    if (!window.speechSynthesis) return r();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = slow ? 0.7 : 1; u.volume = 0; u.onend = r; u.onerror = r;
    speechSynthesis.cancel(); speechSynthesis.speak(u); setTimeout(r, 1500);
  });
}
async function demoAssess(ref) {
  await sleep(500);
  const words = tokens(ref).map((t, i) => ({ w: t.replace(/[^A-Za-z0-9']/g, ''), acc: i === tokens(ref).length - 1 ? 45 + Math.round(Math.random() * 50) : 70 + Math.round(Math.random() * 30), err: 'None', ph: [] }));
  const acc = words.reduce((a, w) => a + w.acc, 0) / words.length;
  return { words, heard: ref, acc: Math.round(acc), flu: 85, completeness: 100, pros: 80, pron: Math.round(acc * 0.6 + 85 * 0.2 + 20), empty: false };
}
async function demoComment(r, j) { await sleep(400); return { comment: j.pass ? 'よくできました！ 最後の単語をもう少しはっきり言うと、もっと自然です。' : `${r.words[r.words.length - 1].w} の音が弱いです。口を大きめに開けて、はっきり言ってみましょう。`, words: [r.words[r.words.length - 1].w] }; }
function demoMake(lines, kind) {
  const ex = [['Can I get a window seat?', 'I\'d like a window seat, please.'], ['How much is this?', 'How much does this cost?'], ['What do you recommend?', 'What\'s good here?']];
  if (kind === 'convo') return { title: lines[0].slice(0, 12), items: [
    { role: 'them', en: 'Hi, welcome! Do you have a reservation?', ja: 'こんにちは。ご予約はありますか？' },
    { role: 'me', ja: '予約しています。佐藤です', en: 'Yes, under Sato.', alt: 'Yes, I have a reservation under Sato.', grammar: ['**under 〜** ＝「〜の名前で」。予約の名前を言うときの決まった言い方。'], hints: ['「はい、佐藤の名前で」', 'Yes, under ...'] },
    { role: 'them', en: 'Great. Can I see your passport, please?', ja: 'パスポートを見せていただけますか？' },
    { role: 'me', ja: 'はい、どうぞ', en: 'Sure, here you go.', alt: 'Here it is.', grammar: ['**Here you go.** ＝ 物を渡すときの「どうぞ」。'], hints: ['物を渡すときの決まり文句', 'Here you ...'] },
  ] };
  return { title: '試し', items: lines.map((l, i) => ({ ja: l, en: ex[i % 3][0], alt: ex[i % 3][1], grammar: ['**Can I get 〜?** ＝「〜をもらえますか？」お店や機内で頼むときの形。', 'ていねいにしたいときは、最後に **please** を足すだけでOK。'], hints: ['「〜をもらえますか？」の形で', 'Can I get ...'] })) };
}

render();
