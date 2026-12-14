// 英会話練習
// 日本語で書いた練習したいことを、Claude に頼んで旅行で使う自然な英語にしてもらい（答えの JSON を貼って取り込む）、
// お手本の声（Azure の声）を聞いて自分で言い、Azure の発音評価で単語・音ごとに測り、
// その点数から決まった説明（苦手な音ごとの直し方）を出す。合格ラインを超えるまで何度でも。
'use strict';

const DEMO = /[?&]demo\b/.test(location.search);   // 確認用：キーなしで流れだけ動かす（点数はでたらめ）
const STORE = 'eikaiwa.v1';
const VERSION = '10（12/14）';   // 直したら index.html の ?v= と一緒に上げる（古い版が残らないように）

// ───────── 保存 ─────────
const S = loadStore();
function loadStore() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STORE)); } catch (e) { /* 壊れていたら作り直す */ }
  s = s || {};
  s.settings = Object.assign({
    azureKey: '', azureRegion: 'japaneast',
    level: 'normal', kind: 'sentence', voice: 'en-US-JennyNeural', partner: 'en-US-GuyNeural',
  }, s.settings || {});
  s.sets = s.sets || [];
  // Gemini は版7で外した。前に入れたキーと記録は残さない
  delete s.settings.geminiKey; delete s.settings.geminiModel; delete s.settings.gStat;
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

// ───────── 先生の説明（Azure が測った音ごとの点から、決まった説明を出す） ─────────
// 音の呼び名（n）と直し方（tip）。Azure の IPA の記号で引く。日本人が苦手な音を中心に
const PH = {
  'ɹ':  { n: 'R', tip: '舌の先をどこにもつけずに少し奥へ丸め、唇を軽くすぼめて「ゥル」と言います。日本語のラ行のように舌で上をはじかないように。' },
  'l':  { n: 'L', tip: '舌の先を上の前歯の裏の歯ぐきにしっかりつけたまま、声を出します。' },
  'θ':  { n: 'th（息だけ）', tip: '舌の先を上下の歯で軽くはさみ、すき間から息だけを出します。「ス」にならないように。' },
  'ð':  { n: 'th（声あり）', tip: '舌の先を上下の歯で軽くはさみ、声を出しながら息を出します。「ズ」や「ダ」にならないように。' },
  'v':  { n: 'V', tip: '上の前歯を下唇に軽く当て、声を出しながら息をこすらせます。唇を閉じる「ブ」にならないように。' },
  'b':  { n: 'B', tip: '唇をしっかり閉じてから、ぱっと開いて声を出します。' },
  'f':  { n: 'F', tip: '上の前歯を下唇に軽く当て、すき間から息をこすらせます。日本語の「フ」（唇だけ）とは違います。' },
  'h':  { n: 'H', tip: 'のどの奥から息をはくだけの音です。「フ」のように唇をすぼめないように。' },
  'w':  { n: 'W', tip: '唇を小さく丸めて前に出してから、ぱっと開きます。would・wood は「ウッド」でなく唇から始めます。' },
  'j':  { n: 'Y', tip: '「イ」の口から始め、舌を上あごに近づけます。year が ear にならないように。' },
  's':  { n: 'S', tip: '舌を歯ぐきに近づけて「スー」と息を出します。後ろが i のときに「シ」にならないように（see は「スィー」）。' },
  'z':  { n: 'Z', tip: '「スー」の口のまま声を出して「ズー」。舌を上につけて「ヅ」にしないように。' },
  'ʃ':  { n: 'SH', tip: '唇を少し丸めて前に出し「シュー」と息を出します。' },
  'ʒ':  { n: 'ZH', tip: '「シュー」の口のまま声を出します（usually の s の音）。' },
  'tʃ': { n: 'CH', tip: '舌を歯ぐきにつけてから「チ」と強く息を出します。' },
  'dʒ': { n: 'J', tip: '舌を歯ぐきにつけてから、声を出して「ヂ」。' },
  'ŋ':  { n: 'NG', tip: '舌の奥を上あごにつけたまま鼻から声を出します。最後に「グ」を足さないように。' },
  'n':  { n: 'N', tip: '舌の先を歯ぐきにつけたまま、鼻から声を出します。' },
  'm':  { n: 'M', tip: '唇を閉じたまま、鼻から声を出します。' },
  'p':  { n: 'P', tip: '唇を閉じて息をため、ぱっと強めに出します。' },
  't':  { n: 'T', tip: '舌の先を歯ぐきにつけて息をため、軽く離します。' },
  'd':  { n: 'D', tip: '舌の先を歯ぐきにつけ、声を出しながら離します。' },
  'k':  { n: 'K', tip: '舌の奥を上あごにつけて息をため、ぱっと離します。' },
  'g':  { n: 'G', tip: '舌の奥を上あごにつけ、声を出しながら離します。' },
  'æ':  { n: 'a（アとエの間）', tip: '口を横に大きく開き、「エ」の口のまま「ア」と言います。cat・thanks・can の a です。' },
  'ʌ':  { n: 'u（短いア）', tip: '口をあまり開けず、力を抜いて短く「ア」。cup・but・much の音です。' },
  'ɑ':  { n: 'o（大きなア）', tip: '口を縦に大きく開けて、のどの奥から「アー」。hot・stop の o はこの音です。' },
  'ɔ':  { n: 'aw（オー）', tip: '口を縦に開き、唇を少し丸めて「オー」。' },
  'ə':  { n: '弱いア', tip: '力を抜いて、あいまいに短く「ァ」。はっきり言いすぎないのがコツです。' },
  'ɚ':  { n: 'er（こもったア）', tip: '舌を奥に丸めたまま「アー」と言います。water・paper の終わりの音です。' },
  'ɝ':  { n: 'er（こもったアー）', tip: '舌を奥に丸めたまま「アー」と言います。bird・first・work の音です。' },
  'i':  { n: 'ee（のばすイー）', tip: '口を横に引いて、はっきり長めに「イー」。seat が sit にならないように。' },
  'ɪ':  { n: 'i（短いイ）', tip: '力を抜いて「イ」と「エ」の間を短く。sit・this・it の音です。' },
  'u':  { n: 'oo（のばすウー）', tip: '唇をしっかり丸めて前に出し「ウー」。' },
  'ʊ':  { n: 'oo（短いウ）', tip: '唇を軽く丸めて、力を抜いて短く「ウ」。good・book の音です。' },
  'ɛ':  { n: 'e（エ）', tip: '日本語の「エ」より少し口を大きく開けます。' },
  'eɪ': { n: 'ay（エイ）', tip: '「エー」とのばさず「エイ」と2つの音ではっきり。' },
  'oʊ': { n: 'o（オウ）', tip: '「オー」とのばさず、唇をすぼめて「オウ」で終わります。go・no・hotel の o です。' },
  'aɪ': { n: 'i（アイ）', tip: '「ア」から「イ」へ、口をはっきり動かします。' },
  'aʊ': { n: 'ow（アウ）', tip: '「ア」から唇を丸めて「ウ」へ動かします。' },
  'ɔɪ': { n: 'oy（オイ）', tip: '「オ」から「イ」へ、口をはっきり動かします。' },
};
const VOWELS = new Set(['æ', 'ʌ', 'ɑ', 'ɔ', 'ə', 'ɚ', 'ɝ', 'i', 'ɪ', 'u', 'ʊ', 'ɛ', 'e', 'o', 'a', 'eɪ', 'oʊ', 'aɪ', 'aʊ', 'ɔɪ']);
// Azure の記号の書き方の違いをそろえる（長音の印・r の書き方・強勢の印）
const phKey = (p) => String(p || '').replace(/[ːˈˌ]/g, '').replace(/^r$/, 'ɹ').replace(/^ɡ$/, 'g').replace(/^ɜ$/, 'ɝ').replace(/^e$/, 'eɪ').replace(/^o$/, 'oʊ');
const phName = (p) => (PH[phKey(p)] ? PH[phKey(p)].n : '/' + p + '/');

// いちばん弱い1〜2か所にしぼって、短く説明する。words は、ひとりで練習するとよい単語
function teacherComment(item, r, j) {
  const probs = [];
  for (const w of r.words.filter((x) => x.err !== 'Insertion')) {
    if (w.err === 'Omission') { probs.push({ w: w.w, score: 0, kind: 'omit' }); continue; }
    if (w.acc >= 80) continue;
    const ph = w.ph || [];
    let wi = -1;
    ph.forEach((p, i) => { if (p.acc < 75 && (wi < 0 || p.acc < ph[wi].acc)) wi = i; });
    const p = wi >= 0 ? ph[wi] : null;
    if (!p && w.acc >= 70) continue;   // 音ごとには目立つ問題がない小さなずれは言わない
    // 「何の音に聞こえたか」は、Azure の候補の1番目がお手本と違う音のとき
    const top = p && p.alt && p.alt[0] ? p.alt[0].split(':')[0] : '';
    probs.push({
      w: w.w, score: w.acc, kind: p ? 'ph' : 'word', p,
      heard: top && phKey(top) !== phKey(p.p) ? top : '',
      last: p && wi === ph.length - 1 && !VOWELS.has(phKey(p.p)),
    });
  }
  probs.sort((a, b) => a.score - b.score);
  // 同じ音の問題は1つにまとめる
  const seen = new Set(), pick = [];
  for (const x of probs) {
    const k = x.kind === 'ph' ? phKey(x.p.p) : x.w;
    if (seen.has(k)) continue; seen.add(k); pick.push(x);
    if (pick.length >= (j.pass ? 1 : 2)) break;
  }
  const say = (x, withTip) => {
    if (x.kind === 'omit') return `「${x.w}」が聞こえませんでした。短い単語も飛ばさずに、ゆっくり言ってみましょう。`;
    if (x.kind === 'word') return `「${x.w}」が少しずれています（${x.score}点）。単語を押して、ゆっくりのお手本をまねしてみましょう。`;
    const k = phKey(x.p.p), t = PH[k];
    let s = x.heard ? `「${x.w}」の ${phName(x.p.p)} の音が、${phName(x.heard)} に近く聞こえました（${x.p.acc}点）。`
      : `「${x.w}」の ${phName(x.p.p)} の音が弱いです（${x.p.acc}点）。`;
    if (withTip) s += t ? t.tip : 'お手本をゆっくり聞いて、口の形をまねしましょう。';
    if (x.last) s += '語尾の子音のあとに「ウ」「オ」を足さず、そこで止めます。';
    return s;
  };
  let c;
  if (!pick.length) {
    c = j.pass ? 'よくできました！ ' : '一つ一つの音は言えています。';
    if (r.flu < 70) c += '単語ごとに区切らず、ひと息で続けて言うと、もっと自然になります。';
    else if (r.pros != null && r.pros < 60) c += 'お手本の上がり下がりをまねすると、もっと自然になります。';
    else if (!j.pass) c += 'お手本と同じ速さで、はっきり言ってみましょう。';
  } else if (j.pass) {
    c = 'よくできました！ もっと良くするなら：' + say(pick[0], true);
  } else {
    // 直し方は、音の問題の1つ目だけに付ける（説明が長くならないように）
    const tipAt = pick.findIndex((x) => x.kind === 'ph');
    c = say(pick[0], tipAt === 0) + (pick[1] ? ' もう1つ：' + say(pick[1], tipAt === 1) : '');
  }
  return { comment: c, words: pick.map((x) => x.w).filter(Boolean) };
}

// ───────── 練習づくり（Claude に頼む文を作り、答えの JSON を取り込む） ─────────
function claudeRequest(lines, kind) {
  const what = kind === 'convo' ? '会話（場面と、自分が言いたいこと）' : kind === 'word' ? '単語・短い言い回し（1行に1つ）' : '短い文（1行に1つ）';
  const shape = kind === 'convo'
    ? `{"kind":"convo","title":"短い日本語の題（例：ホテルのチェックイン）",
 "items":[
  {"role":"them","en":"相手（店員など）のセリフ","ja":"その日本語訳"},
  {"role":"me","ja":"自然な日本語","en":"自分が言う英語","alt":"ほかの自然な言い方","grammar":["説明1","説明2"],"hints":["日本語のヒント","英語の出だし（例：Can I ...）"]}
 ]}`
    : `{"kind":"${kind}","title":"短い日本語の題（例：空港・機内）",
 "items":[
  {"ja":"元の日本語","en":"言う英語","alt":"ほかの自然な言い方（なければ空）","grammar":["説明1","説明2"],"hints":["日本語のヒント","英語の出だし（例：Can I ...）"]}
 ]}`;
  return `あなたは英会話の先生です。4月に海外旅行へ行く日本人が、旅行で使う英語を練習ソフトで練習します。
下の「練習したいこと」を、ソフトに取り込むための JSON にしてください。

【種類】${what}
【練習したいこと】
${lines.join('\n')}

【英語の決まり】
- 旅行先で実際に使う、日常の自然な英語（アメリカ英語）。教科書っぽい言い方にしない。
- 日本人の初心者が言いやすいように短く、よく使う単語で。
${kind === 'convo' ? `- 自分（me）と相手（them：店員・係の人など）の、ありそうな会話を全部で6〜10行。自分のセリフは短く。
- 練習したいことに書いた文は、なるべく自分のセリフに入れる。` : `- 1行ずつ、同じ順で英語にする。`}
${kind === 'word' ? '- en は単語かごく短い言い回し。grammar に、それを使った短い例文を1つ入れる。\n' : ''}
【説明の決まり】
- grammar は日本語で2〜3個、それぞれ1〜2文。文法の用語（主語・助動詞・関係代名詞など）は使わず、いつ・どこで使うか、入れ替えの例をやさしく。英語の部分は **で囲む**（例：**Can I get 〜?** ＝「〜をもらえますか？」）。
- hints は2つ：1つ目は日本語のヒント、2つ目は英語の出だし。

【返す形】
次の形の JSON を、コード枠に1つだけ返してください。ほかの説明は要りません。
${shape}`;
}

// 貼りつけた答えを読む。前後の文やコード枠があってもよい。1組でも、何組かの並び（[...]）でもよい
function parseAnswer(text, kind) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/); if (fence) t = fence[1].trim();
  const a = t.search(/[[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (a < 0 || b < a) throw new Error('貼りつけた中に、Claude の答え（{ で始まる部分）が見つかりません');
  let d;
  try { d = JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('答えの形が読めません。Claude の答えのコード枠の中を、全部そのまま貼ってください'); }
  const list = Array.isArray(d) ? d : Array.isArray(d.sets) ? d.sets : [d];
  return list.map((o) => buildSet(o, kind));
}
// 答え（または場面の練習）を、保存する練習の形にする
function buildSet(out, kind, extra) {
  kind = KINDS[out.kind] ? out.kind : (out.items || []).some((x) => x && x.role === 'them') ? 'convo' : kind;
  const items = (out.items || []).filter((x) => x && x.en).map((x) => ({
    id: uid(), role: kind === 'convo' ? (x.role === 'them' ? 'them' : 'me') : 'me',
    ja: String(x.ja || ''), en: String(x.en).trim(), alt: String(x.alt || ''),
    grammar: Array.isArray(x.grammar) ? x.grammar.map(String) : [], hints: Array.isArray(x.hints) ? x.hints.map(String) : [],
    tries: 0, passed: false, best: null,
  }));
  if (!items.length) throw new Error('答えの中に英文が見つかりません');
  const title = String(out.title || items[0].ja || items[0].en).slice(0, 24);
  return Object.assign({ id: uid(), title, kind, created: Date.now(), items, src: Array.isArray(out.src) ? out.src : [] }, extra || {});
}

// 旅行の場面の練習（packs.js）。まだ入っていない場面だけ
const missingPacks = () => (window.PACKS || []).filter((p) => !S.sets.some((x) => x.pack === p.pack));
function addPacks() {
  const add = missingPacks(); let t = Date.now();
  for (const p of add) {
    const items = p.items.map((x) => x[0] === 't' ? { role: 'them', en: x[1], ja: x[2] }
      : x[0] === 'm' ? { role: 'me', ja: x[1], en: x[2], alt: x[3], grammar: x[4], hints: x[5] }
        : { ja: x[0], en: x[1], alt: x[2], grammar: x[3], hints: x[4] });
    S.sets.push(buildSet({ kind: p.kind, title: p.title, items }, p.kind, { pack: p.pack, created: t -= 1000 }));
  }
  save(); return add.length;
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
  const packs = missingPacks();
  return bar('練習を作る', '<button data-act="settings">⚙ 設定</button>', false) + `<div class="body">
    ${hasAzure() ? '' : `<div class="hint">はじめに <b>⚙ 設定</b> で、Azure のキーを入れてください（お手本の声と採点に使います）。</div>`}
    <div class="lbl">① 練習したいことを日本語で（1行に1つ）${s.kind === 'convo' ? '。会話は場面と言いたいことを書きます' : ''}</div>
    <textarea id="src" placeholder="${s.kind === 'convo' ? 'ホテルのチェックイン\n予約しています\n朝食は何時からですか' : '窓側の席がいいです\nこれはいくらですか\nおすすめは何ですか'}">${esc(V.draft || '')}</textarea>
    <div class="lbl">種類</div>
    <div class="seg">${Object.entries(KINDS).map(([k, n]) => `<button data-kind="${k}" class="${s.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <button class="btn" data-act="copyReq">② Claude への頼みの文をコピー</button>
    <div class="small">コピーしたら Claude（claude.ai やアプリ）に貼りつけて送ります。返ってきた答えを、まるごとコピーして下に貼ります。</div>
    ${V.req ? `<details class="gram" open><summary>頼みの文（自動でコピーできなかったときは、ここを全部選んでコピー）</summary><textarea id="req" readonly style="height:120px">${esc(V.req)}</textarea></details>` : ''}
    <textarea id="ans" style="height:90px" placeholder="③ Claude の答えをここに貼る">${esc(V.ans || '')}</textarea>
    <button class="btn" data-act="make">④ 取り込んで練習を始める</button>
    <div class="lbl">厳しさ</div>
    <div class="seg">${Object.entries(LEVELS).map(([k, L]) => `<button data-level="${k}" class="${s.level === k ? 'on' : ''}">${L.name.replace('通じればOK', '<br>通じればOK').replace('レベル', '<br>レベル')}</button>`).join('')}</div>
    ${packs.length ? `<button class="btn sub" data-act="addPacks">✈ 旅行の場面の練習を入れる（${packs.length}組）</button>` : ''}
    <div class="lbl">作った練習</div>
    <div class="list">${sets.length ? groupSets(sets).map(([g, name, xs]) => {
      const open = (s.open || {})[g] != null ? s.open[g] : g === 'own';
      return `<details class="grp" data-grp="${g}" ${open ? 'open' : ''}><summary>${esc(name)}<span>（${xs.length}組）</span></summary>${xs.map(setRow).join('')}</details>`;
    }).join('') : '<div class="small">まだありません</div>'}</div>
  </div>`;
}

// 作った練習を場面ごとにまとめる（場面の順は packs.js の順。自分で作った練習は最後）
function groupSets(sets) {
  const scene = (x) => (x.pack ? x.pack.split('-')[0] : 'own');
  const order = (window.PACKS || []).map((p) => p.pack.split('-')[0]).filter((g, i, a) => a.indexOf(g) === i).concat('own');
  const groups = [];
  for (const g of order) {
    const xs = sets.filter((x) => scene(x) === g || (g === 'own' && !order.includes(scene(x))));
    // 場面の中は 短い文 → 会話 の順
    if (g !== 'own') xs.sort((a, b) => (a.kind === 'convo') - (b.kind === 'convo'));
    if (xs.length) groups.push([g, (window.SCENES || {})[g] || '✏ 自分で作った練習', xs]);
  }
  return groups;
}
function setRow(x) {
  const mine = x.items.filter((i) => i.role === 'me');
  return `<div class="it" data-open="${x.id}"><div class="n">${x.kind === 'convo' ? '💬 ' : ''}${esc(x.title)}</div>
    <span>${mine.length}${x.kind === 'convo' ? '文（自分）' : '文'}・合格 ${mine.filter((i) => i.passed).length}</span>
    <button class="x" data-del="${x.id}">✕</button></div>`;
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
    <div class="teacher"><div class="face">🧑‍🏫</div><div class="bubble ${V.comment ? '' : 'wait'}">${V.comment ? esc(V.comment) : '…'}</div></div>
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
  // 場面のまとまりを開いたか閉じたかを覚える
  document.querySelectorAll('[data-grp]').forEach((d) => d.addEventListener('toggle', () => { (S.settings.open = S.settings.open || {})[d.dataset.grp] = d.open; save(); }));
}
function keepDraft() { const t = $('#src'); if (t) V.draft = t.value; const n = $('#ans'); if (n) V.ans = n.value; }

async function act(a, el) {
  try {
    switch (a) {
      case 'home': go({ name: 'home' }); break;
      case 'settings': keepDraft(); go({ name: 'settings', back: V }); break;
      case 'saveSettings': readSettings(); toast('保存しました'); go({ name: 'home' }); break;
      case 'testAzure': readSettings(); busy('声を作っています…'); await speak('Hi! Can I get a window seat, please?'); busy(); break;
      case 'export': {
        const data = { v: 1, sets: S.sets };
        if ($('#withKeys').checked) data.keys = { azureKey: S.settings.azureKey, azureRegion: S.settings.azureRegion };
        const t = JSON.stringify(data); $('#xfer').value = t;
        try { await navigator.clipboard.writeText(t); toast('写しました（クリップボードにも入れました）。もう1台の同じ所に貼りつけて「取り込む」'); }
        catch (e) { $('#xfer').select(); toast('下の欄の文字を全部コピーしてください'); }
        break;
      }
      case 'import': {
        let d; try { d = JSON.parse($('#xfer').value); } catch (e) { toast('貼りつけた文字が読めません'); break; }
        const have = new Set(S.sets.map((x) => x.id)); let n = 0;
        for (const s of d.sets || []) if (!have.has(s.id)) { S.sets.push(s); n++; }
        if (d.keys) Object.assign(S.settings, { azureKey: d.keys.azureKey || S.settings.azureKey, azureRegion: d.keys.azureRegion || S.settings.azureRegion });
        save(); toast(`練習を ${n} 件取り込みました${d.keys ? '（キーも）' : ''}`); go({ name: 'home' }); break;
      }
      case 'copyReq': {
        keepDraft();
        const lines = (V.draft || '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (!lines.length) { toast('練習したいことを日本語で書いてください'); break; }
        if (lines.length > 30) { toast('一度に30行までにしてください'); break; }
        V.req = claudeRequest(lines, S.settings.kind);
        if (DEMO) V.ans = JSON.stringify(demoMake(lines, S.settings.kind));   // 試しモードでは答えも入れておく
        let ok = true; try { await navigator.clipboard.writeText(V.req); } catch (e) { ok = false; }
        render();
        if (ok) toast('コピーしました。Claude に貼りつけて送ってください'); else { $('#req').select(); toast('自動でコピーできませんでした。下の欄の文字を全部コピーしてください', 6000); }
        break;
      }
      case 'make': {
        keepDraft();
        if (!(V.ans || '').trim()) { toast('Claude の答えを③の欄に貼りつけてください'); break; }
        const got = parseAnswer(V.ans, S.settings.kind);
        for (const x of got) x.src = x.src.length ? x.src : (V.draft || '').split('\n').map((t) => t.trim()).filter(Boolean);
        S.sets.push(...got); save();
        Object.assign(V, { draft: '', ans: '', req: '' });
        if (got.length === 1) openSet(got[0].id); else { toast(`練習を ${got.length} 組取り込みました`); render(); }
        break;
      }
      case 'addPacks': keepDraft(); toast(`旅行の場面の練習を ${addPacks()} 組入れました`); render(); break;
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
  Object.assign(s, { azureKey: $('#azureKey').value.trim(), azureRegion: $('#azureRegion').value.trim().toLowerCase().replace(/\s+/g, ''), voice: $('#voice').value });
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
    V.comment = (j.pass ? 'よくできました！' : '赤い単語を押すと、その単語だけのお手本が聞けます。') + '（説明を作れませんでした：' + e.message + '）';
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
  // 最後の単語だけ点を低めにし、音ごとの点（R が L に聞こえた）も付けて、先生の説明の流れを試せるようにする
  const n = tokens(ref).length;
  const words = tokens(ref).map((t, i) => {
    const last = i === n - 1, acc = last ? 45 + Math.round(Math.random() * 50) : 70 + Math.round(Math.random() * 30);
    return { w: t.replace(/[^A-Za-z0-9']/g, ''), acc, err: 'None', ph: last ? [{ p: 'ɹ', acc: acc - 10, alt: ['l:70', 'ɹ:' + (acc - 10)] }, { p: 'z', acc: 90, alt: [] }] : [] };
  });
  const acc = words.reduce((a, w) => a + w.acc, 0) / words.length;
  return { words, heard: ref, acc: Math.round(acc), flu: 85, completeness: 100, pros: 80, pron: Math.round(acc * 0.6 + 85 * 0.2 + 20), empty: false };
}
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
