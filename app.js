// 英会話練習（版11から作り直し：英語がはじめての小学生も iPhone だけで毎日10分つづけられる形）
// 「📘 言葉の練習」（言葉のステップを順に進む）と「✈ 香港の旅」（場面ごとの会話）を、下のタブで切りかえる（版36）。言葉の練習は、毎日「今日の練習」で
//   おさらい（忘れるころにもう一度）→ 新しい言葉（聞いてまねする）→ 聞いて選ぶ → やりとり
// をする。発音は Azure の発音評価で単語・音ごとに測り、その点から決まった説明を出す。
// 記録は人ごとに分けて、この機器の中（localStorage）に保存する。
'use strict';

const DEMO = /[?&]demo\b/.test(location.search);   // 確認用：キーなしで流れだけ動かす（点数はでたらめ）
const STORE = DEMO ? 'eikaiwa.demo' : 'eikaiwa.v2';   // 試しモードのでたらめな点が、本物の記録に混ざらないように分ける（版29）
const VERSION = '48（12/23）';   // 直したら index.html の ?v=（4つ）と sw.js の CACHE と一緒に上げる

// ───────── 小さな道具 ─────────
const $ = (q) => document.querySelector(q);
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd();
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const daysBetween = (a, b) => { const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 864e5); };
let toastTimer = 0;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
// その知らせがまだ出ていたら消す（ほかの知らせに変わっていたら消さない）
function hideToast(msg) { const t = $('#toast'); if (t.textContent === msg) { clearTimeout(toastTimer); t.classList.remove('show'); } }
function busy(msg) {
  let b = $('.busy');
  if (!msg) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.className = 'busy'; document.body.appendChild(b); }
  b.textContent = msg;
}
const capName = (s) => String(s || '').trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const NUMW = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
// 21〜99 も英語の数にする（版29。前は 20 までで、おとなの年齢は「I'm 45.」と数字のまま出た）
const numWord = (n) => NUMW[n] || (n > 20 && n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? '-' + NUMW[n % 10] : '') : String(n));

// ───────── 保存 ─────────
// S = { settings: {azureKey, azureRegion, voice, depart, cur}, people: [人] }
// 人 = { id, name, icon, en, age, kid, level, stars, road, cards: {カードid: {lv, due, n}}, talks: {ステップid: {lv, due}}, days: {日付: {stars, n}}, snd: 音の練習（下の節） }
//   settings.trip = {days, bags, hotel, addr}（旅の予定・版31）、人の tour = {done, v}（香港の旅で終わった場面と、前に出した言い方）
//   stars は半分（0.5）も入る（版28）。road は、すごろくで「着いた！」をもう見せたマスの番号（子どもだけ。まだなら無い）
const S = loadStore();
function loadStore() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STORE)); } catch (e) { /* 壊れていたら作り直す */ }
  s = s || {};
  s.settings = Object.assign({ azureKey: '', azureRegion: 'japaneast', voice: 'en-US-JennyNeural', depart: '', cur: '' }, s.settings || {});
  s.settings.trip = Object.assign({ days: 4, bags: 2, hotel: '', addr: '' }, s.settings.trip || {});
  s.people = s.people || [];
  if (!DEMO) {
  // 版10までの練習と記録は使わない（12/20 ユーザーが「まっさらで始める」と決めた）。Azure のキーと声だけ引き継ぐ
  try {
    const old = JSON.parse(localStorage.getItem('eikaiwa.v1') || 'null');
    if (old && old.settings) {
      if (!s.settings.azureKey && old.settings.azureKey) { s.settings.azureKey = old.settings.azureKey; s.settings.azureRegion = old.settings.azureRegion || 'japaneast'; }
      if (old.settings.voice) s.settings.voice = old.settings.voice;
    }
    if (old) { localStorage.setItem(STORE, JSON.stringify(s)); localStorage.removeItem('eikaiwa.v1'); }
  } catch (e) { /* 前の記録が読めなくても始められる */ }
  }
  if (DEMO && !s.people.length) s.people.push(newPerson({ name: 'ためし', en: 'Ken', age: 11, kid: true }));
  return s;
}
function save() { localStorage.setItem(STORE, JSON.stringify(S)); }
function newPerson(o) {
  return Object.assign({ id: uid(), name: '', icon: o.kid === false ? '🧑' : '🧒', en: '', age: '', kid: true, level: o.kid === false ? 'normal' : 'easy',
    stars: 0, cards: {}, talks: {}, days: {} }, o);
}
const me = () => S.people.find((p) => p.id === S.settings.cur);
// iPhone で、使わない間に記録が消されないように頼む（ホーム画面のアイコンから使えば、ふつうは消されない）
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* できなくても動く */ }

// 判定の厳しさ：合格の決まり（全体の発音の点・いちばん低い単語の点・アクセント（強弱と上がり下がり）の点）。子どもの声は点が低く出やすいので、やさしいを基本にする
// 12/21（版14）ユーザーの希望で、発音とアクセントの判定を少し厳しくした（前は 50/20・65/40・80/60、アクセントは見ていなかった）
const LEVELS = {
  easy:   { name: 'やさしい', pron: 58, word: 30, pros: 45 },
  normal: { name: 'ふつう',   pron: 72, word: 50, pros: 60 },
  strict: { name: 'きびしい', pron: 85, word: 65, pros: 72 },
};
const VOICES = [
  ['en-US-JennyNeural', 'アメリカの女性'], ['en-US-GuyNeural', 'アメリカの男性'], ['en-US-AnaNeural', 'アメリカの子ども'],
  ['en-HK-YanNeural', '香港の女性'], ['en-HK-SamNeural', '香港の男性'], ['en-GB-SoniaNeural', 'イギリスの女性'],
];
const voiceName = (v) => (VOICES.find((x) => x[0] === v) || [v, v])[1];
// 聞いて選ぶ練習の声：お手本の声と、香港の人の英語の声をまぜる（現地の英語に耳をならす）
const listenVoices = () => [S.settings.voice, 'en-HK-YanNeural', 'en-HK-SamNeural'];

// ───────── 練習の中身（course.js） ─────────
const COURSE = window.COURSE || [];
const CARD = {};
for (const st of COURSE) for (const c of st.cards || []) CARD[c.id] = Object.assign({ step: st.id }, c);
const isTalk = (st) => !!st.lines;
// 旅の予定（日数・荷物の数）を入れたカード（版31）
const NUMK = ['', 'ワン', 'トゥー', 'スリー', 'フォー', 'ファイヴ', 'スィックス', 'セヴン', 'エイト', 'ナイン', 'テン', 'イレヴン', 'トゥエルヴ', 'サーティーン', 'フォーティーン'];
const clampInt = (v, a, b, def) => { const n = parseInt(v, 10); return n ? Math.max(a, Math.min(b, n)) : def; };
function tripCard(c) {
  const t = S.settings.trip, d = clampInt(t.days, 2, 14, 4), b = clampInt(t.bags, 1, 9, 2);
  const bw = `${NUMW[b]} bag${b > 1 ? 's' : ''}`, m = { d, dw: NUMW[d], D: capName(NUMW[d]), dk: NUMK[d], b, bw, B: bw[0].toUpperCase() + bw.slice(1),
    bk: `${NUMK[b]} バッグ${b > 1 ? 'ズ' : ''}`, ba: `${NUMK[b]} [バッ]グ${b > 1 ? 'ズ' : ''}` };
  const f = (x) => (x ? x.replace(/\{(\w+)\}/g, (all, k) => (k in m ? m[k] : all)) : x);
  return Object.assign({}, c, { en: f(c.en), ja: f(c.ja), kana: f(c.kana), acc: f(c.acc), tip: f(c.tip) });
}
// その人に合わせたカード（名前・年齢を入れる）。入れられないカードは null
function cardFor(p, c) {
  if (!c || (c.who && c.who !== (p.kid ? 'kid' : 'ad'))) return null;
  if (/\{(d|dw|D|b|bw|B)\}/.test(c.en + c.ja)) c = tripCard(c);
  let { en, ja, kana } = c;
  if (en.includes('{name}')) { if (!p.en) return null; en = en.replace('{name}', capName(p.en)); kana = kana.replace('{name}', capName(p.en)); }
  if (en.includes('{age}')) { const a = parseInt(p.age, 10); if (!a) return null; en = en.replace('{age}', numWord(a)); ja = ja.replace('{age}', a); kana = kana.replace('{age}', numWord(a)); }
  return Object.assign({}, c, { en, ja, kana });
}
const stepCards = (p, st) => (st.cards || []).filter((c) => cardFor(p, c));
function stepDone(p, st) {
  if (isTalk(st)) return !!p.talks[st.id];
  return stepCards(p, st).every((c) => p.cards[c.id]);
}
const stepOpen = (p, i) => i === 0 || stepDone(p, COURSE[i - 1]);
const currentStepIndex = (p) => { const i = COURSE.findIndex((st) => !stepDone(p, st)); return i < 0 ? COURSE.length : i; };
// やりとりの行を、その人に合わせて読む（自分の番の行は、前のステップのカード）
function talkLines(p, st) {
  return st.lines.map((l) => l[0] === 't' ? { role: 't', en: l[1], ja: l[2] } : { role: 'm', card: cardFor(p, CARD[l[1]]) })
    .filter((l) => l.role === 't' || l.card);
}

// ───────── 出し直し（間をあけて、忘れるころにもう一度） ─────────
// 言えたら 1日 → 3日 → 1週間 → 2週間 → 1か月後。言えなかったら次の日
const GAPS = [1, 3, 7, 14, 30];
function srsPass(rec, soft) {
  // soft：答えを聞いてから言えた。間はのばさず、次の日にもう一度
  if (soft) { rec.lv = Math.max(1, rec.lv || 0); rec.due = addDays(today(), 1); return rec; }
  // まだ日が来ていない物（地図から同じ日に何度もやったとき）は、間をのばさない（版29。前は1日に5回やると1か月後になった）
  if (rec.due > today()) return rec;
  rec.lv = Math.min(GAPS.length, (rec.lv || 0) + 1);
  rec.due = addDays(today(), GAPS[rec.lv - 1]);
  return rec;
}
function srsFail(rec) { rec.lv = 0; rec.due = addDays(today(), 1); return rec; }

// 今日の練習の中身を決める
const MAX_REVIEW = 12, NEW_PER_DAY = 4;
function buildToday(p) {
  const t = today(), q = [];
  const due = Object.entries(p.cards).filter(([id, r]) => r.due <= t && cardFor(p, CARD[id]))
    .sort((a, b) => (a[1].due < b[1].due ? -1 : a[1].due > b[1].due ? 1 : (a[1].lv || 0) - (b[1].lv || 0))).slice(0, MAX_REVIEW);
  for (const [id] of due) q.push({ type: 'review', cid: id });
  // 新しい言葉：いま進めているステップから。おさらいが多い日は少なめ
  let room = due.length > 8 ? 2 : NEW_PER_DAY;
  const fresh = [], talks = [];
  for (let i = currentStepIndex(p); i < COURSE.length && room > 0; i++) {
    const st = COURSE[i];
    if (isTalk(st)) { if (!p.talks[st.id]) talks.push(st.id); break; }   // やりとりまで来たら、今日はそこまで
    for (const c of stepCards(p, st)) if (!p.cards[c.id] && room > 0) { fresh.push(c.id); room--; }
  }
  for (const id of fresh) q.push({ type: 'new', cid: id });
  // 聞いて選ぶ：覚えた言葉（今日の新しい言葉も）から
  const known = Object.keys(p.cards).concat(fresh);
  if (known.length >= 3) {
    const prefer = shuffle(fresh.concat(due.map((d) => d[0])));
    const pool = prefer.concat(shuffle(known.filter((id) => !prefer.includes(id))));
    pool.slice(0, Math.min(4, pool.length)).forEach((id) => q.push(listenItem(p, id, known)));
  }
  // やりとり：おさらいの日が来たものと、新しく来たもの
  for (const st of COURSE) if (isTalk(st) && p.talks[st.id] && p.talks[st.id].due <= t) talks.unshift(st.id);
  for (const id of talks.slice(0, 2)) q.push({ type: 'talk', sid: id });
  return q.filter(Boolean);
}
function listenItem(p, id, known) {
  const c = cardFor(p, CARD[id]); if (!c) return null;
  const sameStep = known.filter((k) => k !== id && CARD[k] && CARD[k].step === c.step);
  const others = shuffle(known.filter((k) => k !== id && !sameStep.includes(k)));
  const same = (a, b) => tokens(a).map(norm).join(' ') === tokens(b).map(norm).join(' ');   // Sorry. と Sorry? は聞き分けられないので、一緒に出さない（版29）
  const wrong = shuffle(sameStep).concat(others).filter((k) => cardFor(p, CARD[k]) && !same(cardFor(p, CARD[k]).en, c.en) && cardFor(p, CARD[k]).ja !== c.ja);
  const opts = [];
  for (const k of wrong) { if (opts.length >= 2) break; if (!opts.some((o) => CARD[o].ja === CARD[k].ja)) opts.push(k); }
  if (opts.length < 2) return null;
  return { type: 'listen', cid: id, opts: shuffle([id].concat(opts)), voice: pick(listenVoices()), wrong: [] };
}
// 1つのステップだけを練習する（地図から選んだとき）
function buildStep(p, st) {
  if (isTalk(st)) return [{ type: 'talk', sid: st.id }];
  return stepCards(p, st).map((c) => ({ type: p.cards[c.id] ? 'review' : 'new', cid: c.id }));
}
function buildListen(p) {
  const known = Object.keys(p.cards).filter((id) => cardFor(p, CARD[id]));
  return shuffle(known).slice(0, 8).map((id) => listenItem(p, id, known)).filter(Boolean);
}
// 続けた日数（今日か昨日から、さかのぼって練習した日が続いている数）
function streak(p) {
  let d = today(), n = 0;
  if (!p.days[d]) d = addDays(d, -1);
  while (p.days[d]) { n++; d = addDays(d, -1); }
  return n;
}
function addStars(p, n) {
  const t = today(); p.days[t] = p.days[t] || { stars: 0, n: 0 };
  p.days[t].stars += n; p.stars = (p.stars || 0) + n;
}
function markDay(p) { const t = today(); p.days[t] = p.days[t] || { stars: 0, n: 0 }; p.days[t].n++; }

// ───────── 音（再生と録音） ─────────
// iPhone でお手本の声が出ないことがあった（12/21 直した）。原因と手当て（マナーモードで鳴らないのは、そのままでよい。12/21 ユーザー）：
//  ・マイクを開いたままだと通話の形になり、声がとても小さくなる → 録り終えたらすぐマイクを手放す
//  ・音の仕組みが interrupted（中断）のまま戻らない → running でなければ、押したときに起こし直す
// 録音は版13から「合図（ピッ）のあと、話し始めを待って、静かになったら自動で止める」形（listen）。マイクのボタンは押さなくてよい
const A = {
  ctx: null, stream: null, micP: null, nodes: null, chunks: [], rec: false, cur: null, fx: null, seq: 0, lsEnd: null,
  unlock() {
    if (!this.ctx || this.ctx.state === 'closed') this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state !== 'running') { try { const r = this.ctx.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* 次に押したとき */ } }
    return this.ctx;
  },
  // 音の仕組みが動き出すのを待つ（マイクを開いた直後の iPhone は、しばらく止まっている）
  // 版19：前は 0.8 秒しか待たず、間に合うかどうかで自動で聞いたり「🎤を押してね」で止まったりした。
  // 3 秒まで、0.25 秒ごとに起こし直しながら、動き出したらすぐ進む
  async wake(ms = 3000) {
    const ctx = this.unlock();
    const t0 = Date.now();
    while (ctx.state !== 'running' && Date.now() - t0 < ms) {
      try { const r = ctx.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* 次でもう一度 */ }
      await new Promise((ok) => {
        const tm = setTimeout(done, 250);
        function done() { clearTimeout(tm); ctx.removeEventListener('statechange', done); ok(); }
        ctx.addEventListener('statechange', done);
      });
    }
    return ctx.state === 'running';
  },
  // seq を進めると、作っている途中の声は鳴らさない（画面を移った・録音を始めた・ほかの声を頼んだ）
  stopPlay() { this.seq++; if (this.fx) { this.fx.disconnect(); this.fx = null; } if (this.cur) { const s = this.cur; this.cur = null; try { s.stop(); } catch (e) { /* もう止まっている */ } } },
  play(buf) {
    const ctx = this.unlock(); this.stopPlay();
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination); this.cur = s;
    return new Promise((r) => {
      let done = false;
      const end = () => { if (done) return; done = true; if (this.cur === s) this.cur = null; r(); };
      s.onended = end;
      setTimeout(end, buf.duration * 1000 + 4000);   // 鳴らなかったときも待ち続けない
      s.start();
      setTimeout(() => { if (this.cur === s && ctx.state !== 'running') toast('音が止まっています。画面をもう一度押してから 🔊 を押してね'); }, 1500);
    });
  },
  async micReady() {
    if (this.stream && this.stream.active) return;
    // 続けて頼まれても、マイクを開くのは1回だけ
    if (!this.micP) {
      this.micP = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .then((st) => { this.stream = st; }).finally(() => { this.micP = null; });
    }
    return this.micP;
  },
  // 「どうぞ」の合図の音（ピッ）
  beep() {
    try {
      const ctx = this.unlock(), o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
      o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.16);
    } catch (e) { /* 鳴らなくても、画面の「どうぞ」で分かる */ }
  },
  // 合図のあと、話し始めるのを wait 秒まで待つ。話し始めたら、静かになって 1.2 秒（長くても 8 秒）で止める
  // 返す物：{how: 'speech'（話した）| 'silent'（話さなかった）| 'cancel'（ほかの操作で止めた）, rec}
  listen({ wait = 7, onSpeech } = {}) {
    if (DEMO) return demoListen(wait, onSpeech);
    const ctx = this.unlock(); this.stopPlay();
    const rate = ctx.sampleRate, src = ctx.createMediaStreamSource(this.stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);   // iPhone のため ScriptProcessor を使う
    const mute = ctx.createGain(); mute.gain.value = 0;
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    this.nodes = { src, proc, mute }; this.chunks = []; this.rec = true;
    let t = 0, floor = 1, noise = 0, run = 0, start = -1, loud = 0;
    return new Promise((res) => {
      const end = (how) => {
        if (!this.rec) return;
        this.rec = false; this.lsEnd = null; clearTimeout(guard);
        if (how === 'stop') how = 'speech';   // ボタンで「言い終わった」と知らせた
        if (how !== 'speech') { this.unhook(); this.chunks = []; res({ how }); return; }
        res({ how, rec: this.take(start < 0 ? 0 : Math.max(0, start - 0.3)) });
      };
      this.lsEnd = end;
      // 音の仕組みが止まっていて音が届かないときも、待ち続けない
      const guard = setTimeout(() => end(start < 0 ? 'silent' : 'speech'), (wait + 12) * 1000);
      proc.onaudioprocess = (e) => {
        if (!this.rec) return;
        const d = new Float32Array(e.inputBuffer.getChannelData(0)); this.chunks.push(d);
        const dt = d.length / rate; t += dt;
        let sq = 0; for (let i = 0; i < d.length; i++) sq += d[i] * d[i];
        const rms = Math.sqrt(sq / d.length);
        // はじめの 0.45 秒（合図の音が鳴っている間）は、まわりの音の大きさを測るだけ
        if (t < 0.45) { if (t > 0.15) floor = Math.min(floor, rms); return; }
        if (!noise) noise = Math.min(Math.max(floor < 1 ? floor : rms, 0.003), 0.05);
        if (start < 0) {
          if (rms > Math.max(0.02, noise * 3)) { if (++run >= 2) { start = t - dt * 2; loud = t; if (onSpeech) onSpeech(); } }
          else { run = 0; noise = noise * 0.9 + rms * 0.1; }
          if (start < 0 && t > wait) end('silent');
        } else {
          if (rms > Math.max(0.015, noise * 2)) loud = t;
          if (t - loud > 1.2 || t - start > 8) end('speech');
        }
      };
    });
  },
  // 聞いている途中で止める：'stop'（言い終わった。録れた分で採点する）／'cancel'（やめる）
  endListen(how) { if (this.lsEnd) this.lsEnd(how); },
  unhook() { if (this.nodes) { for (const n of Object.values(this.nodes)) { try { n.disconnect(); } catch (e) { /* もう外れている */ } } this.nodes = null; } },
  // 録った音を、from 秒のところから 16kHz・16bit に直して渡す（話し始める前の長い静けさは送らない）
  take(from = 0) {
    this.unhook();
    const rate = this.ctx.sampleRate, skip = Math.floor(from * rate);
    const total = this.chunks.reduce((a, c) => a + c.length, 0), len = Math.max(0, total - skip);
    const all = new Float32Array(len); let o = -skip;
    for (const c of this.chunks) {
      if (o + c.length > 0) { const a = Math.max(0, -o); all.set(a ? c.subarray(a) : c, Math.max(0, o)); }
      o += c.length;
    }
    this.chunks = [];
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
// ───────── 正解・不正解の音（12/22 ユーザーの希望・版32。音のファイルは使わず、その場で作る） ─────────
// ok：オルゴールのように上がる「ピロリロリン♪」／ng：下がりながらゆれる「ぽよよ〜ん」（こわい音・きつい音にしない）。返す物：長さ（秒）
function chime(ctx, out, kind, t) {
  const note = (type, at, len, vol, f0, f1, wob) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), s = t + at;
    o.type = type; o.frequency.setValueAtTime(f0, s);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, s + len * 0.7);
    if (wob) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = wob; lg.gain.value = f0 * 0.04; l.connect(lg); lg.connect(o.frequency); l.start(s); l.stop(s + len); }
    g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(vol, s + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, s + len);
    o.connect(g); g.connect(out); o.start(s); o.stop(s + len + 0.02);
  };
  if (kind === 'ok') {
    [1047, 1319, 1568, 2093].forEach((f, i) => { const len = i === 3 ? 0.5 : 0.24; note('sine', i * 0.085, len, 0.2, f); note('sine', i * 0.085, len * 0.6, 0.05, f * 2); });
    return 0.76;
  }
  if (kind === 'party') {   // クラッカー：「パンッ」を2つ（左・右。POP2 秒あと）＋「キラキラ♪」（版41）
    const pop = (at, f) => {
      const n = Math.floor(ctx.sampleRate * 0.22), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.03));
      const s = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = b; hp.type = 'highpass'; hp.frequency.value = f; g.gain.value = 0.36;
      s.connect(hp); hp.connect(g); g.connect(out); s.start(t + at);
      note('sine', at, 0.12, 0.22, 620, 160);
    };
    pop(0, 700); pop(POP2, 1000);
    [2093, 2637, 3136, 2637, 3520, 4186].forEach((f, i) => note('sine', 0.5 + i * 0.09, 0.35, 0.05, f));
    return 1.4;
  }
  note('triangle', 0, 0.2, 0.26, 740, 587); note('triangle', 0.17, 0.42, 0.26, 622, 440, 11);
  return 0.6;
}
// 鳴らす。then：鳴り終わってからすること（まちがえたときの、お手本の声）。その間にほかの声・画面・マイクへ移っていたら何もしない
async function sfx(kind, then) {
  const seq = A.seq, here = () => seq === A.seq && !LS.phase;
  let len = 0;
  try {
    if (A.unlock().state !== 'running') await A.wake(1500);   // マイクを手放した直後の iPhone は、しばらく止まっている
    if (!here()) return;
    if (A.ctx.state === 'running') { A.fx = A.ctx.createGain(); A.fx.connect(A.ctx.destination); len = chime(A.ctx, A.fx, kind, A.ctx.currentTime + 0.02); }
  } catch (e) { /* 鳴らなくても、画面で分かる */ }
  if (then) { await sleep(len * 1000); if (here()) then(); }
}
// ───────── クラッカー（12/23 ユーザーの希望・版41）：「今日の練習 おわり」の画面が開いたとき1回だけ ─────────
// 紙吹雪は #app の外の canvas に描く（画面を描き直しても消えない・下のボタンは押せる）。画面を移ったら partyOff で消す
const POP2 = 0.25;   // 右のクラッカーが、左より何秒あとに鳴るか（音と動きで同じ数を使う）
function partyOff() { const c = $('#party'); if (c) c.remove(); }
async function party() {
  const v = V;
  try { if (A.unlock().state !== 'running') await A.wake(1500); } catch (e) { /* 鳴らなくても、動きは出す */ }   // 音と動きをそろえるため、先に音の仕組みを起こす
  if (V !== v) return;
  partyOff(); sfx('party');
  const c = document.createElement('canvas'), g = c.getContext('2d'); if (!g) return;
  c.id = 'party'; document.body.appendChild(c);
  const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(3, window.devicePixelRatio || 1), y0 = h - 120, END = 3.2;
  c.width = w * dpr; c.height = h * dpr; g.scale(dpr, dpr);
  const rnd = (a, b) => a + Math.random() * (b - a), COL = ['#ef4444', '#f59e0b', '#facc15', '#22c55e', '#0ea5e9', '#a855f7', '#ec4899'];
  const bits = [];
  for (const side of [0, 1]) for (let i = 0; i < 65; i++) {
    const an = rnd(0.85, 1.5), sp = rnd(0.7, 2.1) * h;   // 真ん中の上へ向けて飛び出す
    bits.push({ at: side * POP2, x: side ? w - 44 : 44, y: y0 - 16, vx: Math.cos(an) * sp * (side ? -1 : 1) * 0.8, vy: -Math.sin(an) * sp, col: pick(COL), rib: i % 6 === 0, s: rnd(6, 11), r: rnd(0, 6.3), vr: rnd(-7, 7), ph: rnd(0, 6.3) });
  }
  let t0 = 0, last = 0;
  const frame = (now) => {
    if (!c.isConnected) return;
    if (!t0) t0 = last = now;
    const t = (now - t0) / 1000, gap = Math.min(1, (now - last) / 1000), steps = Math.max(1, Math.ceil(gap * 60)), dt = gap / steps; last = now;   // 描き直しが遅い機器でも、同じ速さで飛ぶように細かく分けて進める
    if (t > END) { c.remove(); return; }
    g.clearRect(0, 0, w, h);
    const fade = Math.min(1, (END - t) / 0.7);
    // クラッカー本体：はじけた瞬間に少し大きくなって、後ろへ下がる
    g.font = '52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const side of [0, 1]) {
      const k = t - side * POP2, kick = k > 0 ? Math.exp(-k * 9) : 0;
      g.save(); g.globalAlpha = fade; g.translate(side ? w - 42 + kick * 8 : 42 - kick * 8, y0 + kick * 10); g.scale((side ? -1 : 1) * (1 + kick * 0.35), 1 + kick * 0.35); g.fillText('🎉', 0, 0); g.restore();
    }
    for (const b of bits) {
      if (t < b.at) continue;
      const k = Math.exp(-2.6 * dt);
      for (let i = 0; i < steps; i++) { b.vx *= k; b.vy = b.vy * k + h * 0.85 * dt; b.x += (b.vx + Math.sin(t * 4 + b.ph) * 22) * dt; b.y += b.vy * dt; b.r += b.vr * dt; }
      g.save(); g.globalAlpha = fade; g.translate(b.x, b.y); g.rotate(b.r);
      if (b.rib) {   // リボン
        g.strokeStyle = b.col; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath();
        for (let i = 0; i <= 12; i++) g.lineTo(i * 3 - 18, Math.sin(i * 0.9 + t * 8) * 4);
        g.stroke();
      } else { g.fillStyle = b.col; g.scale(1, Math.cos(t * 7 + b.ph)); g.fillRect(-b.s / 2, -b.s * 0.35, b.s, b.s * 0.7); }
      g.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
// 画面が隠れたら、聞くのをやめてマイクを手放す
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopListen(); A.release(); rPause(); } });
// 押したとき（iPhone は指を離したとき）に音の仕組みを起こす。止まっていても、次に押せば戻る
for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) document.addEventListener(ev, () => A.unlock(), { capture: true, passive: true });

// ───────── 作った声を機器にしまう（IndexedDB。Azure の量の節約と、電波がないときの旅行中モードのため） ─────────
const VDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res) => {
      try {
        const r = indexedDB.open('eikaiwa-voice', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('mp3');
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  },
  async get(k) {
    const db = await this.open(); if (!db) return null;
    return new Promise((res) => { try { const q = db.transaction('mp3').objectStore('mp3').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch (e) { res(null); } });
  },
  async put(k, v) {
    const db = await this.open(); if (!db) return;
    return new Promise((res) => { try { const tx = db.transaction('mp3', 'readwrite'); tx.objectStore('mp3').put(v, k); tx.oncomplete = res; tx.onerror = res; } catch (e) { res(); } });
  },
  async del(k) {
    const db = await this.open(); if (!db) return;
    return new Promise((res) => { try { const tx = db.transaction('mp3', 'readwrite'); tx.objectStore('mp3').delete(k); tx.oncomplete = res; tx.onerror = res; } catch (e) { res(); } });
  },
};

// ───────── Azure：声と発音の評価 ─────────
const hasAzure = () => DEMO || (S.settings.azureKey && S.settings.azureRegion);
function speechConfig() {
  if (!window.SpeechSDK) throw new Error('音声の部品を読み込めませんでした。ネットにつながっているか確かめてください');
  return SpeechSDK.SpeechConfig.fromSubscription(S.settings.azureKey.trim(), S.settings.azureRegion.trim());
}
const voiceCache = new Map();   // 鳴らせる形に直した声（開いている間だけ）
const voiceWork = new Map();    // 作っている途中の声（同じ声を二重に頼まない）
// 声の速さ（sp）：0＝お手本、1＝ゆっくり、2＝普通の速さ（ふだんの会話の速さ。12/22 ユーザー・版33）。番号はしまった声の名前に入るので、変えない
const RATE = ['-8%', '-35%', '+10%'];
const voiceKey = (text, sp, voice) => voice + '|' + sp + '|' + text;
// 声のデータ（mp3）を、しまった物から、なければ Azure で作ってしまう。patient：混んでいても長めに待って作る（まとめて保存するとき）
async function voiceData(text, sp, voice, patient) {
  const key = voiceKey(text, sp, voice);
  let ab = await VDB.get(key);
  if (!ab || !ab.byteLength) {
    if (!hasAzure()) throw new Error('お手本の声には Azure のキーが要ります（おとなの設定）');
    ab = await synth(text, sp, voice, patient);
    await VDB.put(key, ab);
  }
  return ab;
}
const decode = (ab) => new Promise((res, rej) => {
  try { const r = A.unlock().decodeAudioData(ab.slice(0), res, rej); if (r && r.catch) r.catch(rej); } catch (e) { rej(e); }
});
// 鳴らせる形の声を用意する（壊れた声がしまってあったら、消して作り直す）
function voiceBuf(text, sp, voice) {
  const key = voiceKey(text, sp, voice);
  if (voiceCache.has(key)) return Promise.resolve(voiceCache.get(key));
  if (!voiceWork.has(key)) {
    voiceWork.set(key, (async () => {
      let buf;
      try { buf = await decode(await voiceData(text, sp, voice)); }
      catch (e) {
        if (/Azure|キー|部品/.test(e.message || '')) throw e;
        await VDB.del(key);
        try { buf = await decode(await voiceData(text, sp, voice)); }
        catch (e2) { if (/Azure|キー|部品/.test(e2.message || '')) throw e2; throw new Error('声のデータが読めませんでした。もう一度押してください'); }
      }
      voiceCache.set(key, buf);
      return buf;
    })().finally(() => voiceWork.delete(key)));
  }
  return voiceWork.get(key);
}
const WAIT_MSG = '🔊 声を用意しています…';
async function speak(text, { sp = 0, voice } = {}) {
  voice = voice || S.settings.voice;
  A.unlock();   // 押した直後（まだ「押した」扱いのうち）に音の仕組みを起こしておく。声の用意を待ったあとでは、iPhone は起こせない
  const seq = ++A.seq;
  if (DEMO) return demoSpeak(text, sp);
  const key = voiceKey(text, sp, voice);
  const tm = voiceCache.has(key) ? 0 : setTimeout(() => toast(WAIT_MSG, 20000), 600);
  let buf;
  try { buf = await voiceBuf(text, sp, voice); } finally { clearTimeout(tm); hideToast(WAIT_MSG); }
  if (seq !== A.seq) return;   // 待っている間に、ほかの声を頼んだか、画面を移った
  // マイクを手放した直後の iPhone は、音の仕組みがしばらく止まっている。動き出すのを少し待ってから鳴らす（版23）
  if (A.ctx && A.ctx.state !== 'running') { await A.wake(1500); if (seq !== A.seq) return; }
  return A.play(buf);
}
const say = (text, opt) => speak(text, opt).catch((e) => toast(e.message || String(e), 6000));
// 次に鳴らす声を先に作っておく（待ち時間を減らす）。失敗しても何も言わない
function prefetch(text, voice) { if (!DEMO && hasAzure() && text) voiceBuf(text, 0, voice || S.settings.voice).catch(() => {}); }

// 声を作る道具は使い回す（毎回つなぎ直すと1〜2秒かかる）。キーが変わったり失敗したりしたら作り直す
let synObj = null, synSig = '';
function synthesizer() {
  const sig = S.settings.azureKey.trim() + '|' + S.settings.azureRegion.trim();
  if (synObj && synSig === sig) return synObj;
  dropSynth();
  const c = speechConfig();
  c.speechSynthesisOutputFormat = SpeechSDK.SpeechSynthesisOutputFormat.Audio24Khz48KBitRateMonoMp3;
  synObj = new SpeechSDK.SpeechSynthesizer(c, null); synSig = sig;
  return synObj;
}
function dropSynth() { if (synObj) { const s = synObj; synObj = null; try { s.close(); } catch (e) { /* もう閉じている */ } } }
function synthOnce(text, sp, voice) {
  const syn = synthesizer();
  const lang = voice.split('-').slice(0, 2).join('-');
  // abc:（文字）＝文字の名前（音の練習・版42）
  const inner = text.startsWith('abc:') ? `<say-as interpret-as="characters">${esc(text.slice(4))}</say-as>` : esc(text);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${voice}">` +
    `<prosody rate="${RATE[sp]}">${inner}</prosody></voice></speak>`;
  return new Promise((res, rej) => {
    let done = false;
    const fin = (err, ab) => { if (done) return; done = true; clearTimeout(t); if (err) { if (synObj === syn) dropSynth(); rej(err); } else res(ab); };
    const t = setTimeout(() => fin(new Error('Azure から返事がありませんでした。ネットにつながっているか確かめてください')), 20000);
    try {
      syn.speakSsmlAsync(ssml, (r) => {
        if (r.reason === SpeechSDK.ResultReason.SynthesizingAudioCompleted && r.audioData && r.audioData.byteLength) fin(null, r.audioData);
        else fin(new Error(azureErr(r.errorDetails || '声のデータが空でした')));
      }, (e) => fin(new Error(azureErr(e))));
    } catch (e) { fin(new Error(azureErr(e && e.message))); }
  });
}
// 頼むのは1つずつ順に（重ねて頼んだまま道具を作り直すと、後ろの頼みが返ってこないことがある）
let synChain = Promise.resolve();
function synthQueued(text, sp, voice) { const r = synChain.then(() => synthOnce(text, sp, voice)); synChain = r.catch(() => {}); return r; }
// 失敗したら作り直す。Azure の無料の量（F0）は1分に20回ほどまでなので、混んでいたら少し待ってからもう一度
async function synth(text, sp, voice, patient) {
  let last;
  for (let i = 0; i < (patient ? 8 : 4); i++) {
    try { return await synthQueued(text, sp, voice); } catch (e) {
      last = e;
      if (/キーか地域|ネットにつながっていない/.test(e.message)) throw e;   // キーの間違い・電波なしは何度やっても同じ
      if (/使いすぎ/.test(e.message)) {
        if (!patient) toast('Azure が混んでいます。少し待ってから鳴らします…', 8000);
        await sleep(patient ? 15000 : 3000 * (i + 1));
      } else await sleep(400);
    }
  }
  throw last;
}
function azureErr(d) {
  d = String(d || '');
  if (navigator.onLine === false) return 'ネットにつながっていないので、Azure が使えません。電波を確かめてください';   // 電波がないときも 1006 で返り、キーの間違いと出ていた（版29）
  if (/401|1006|authentication|Unauthorized/i.test(d)) return 'Azure のキーか地域が違うようです（おとなの設定）';
  if (/429|quota|Throttl|too many/i.test(d)) return 'Azure の無料の量を使い切ったか、使いすぎです。少し待ってください';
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
    setTimeout(() => fin(segs.length ? null : new Error('Azure から返事がありませんでした。ネットにつながっているか確かめてください')), 20000);
  });
}
// 区切りごとの結果を1つにまとめる
function mergeAssess(segs, ref) {
  const words = []; const heard = []; const sc = { acc: 0, flu: 0, pros: 0, n: 0, prosN: 0 };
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
      // アクセントの細かい結果（版16）：変な所で切れた・切るべき所で切れていない・声が平ら
      const fb = (p.Feedback || {}).Prosody || {};
      const be = (fb.Break || {}).ErrorTypes || [], ie = (fb.Intonation || {}).ErrorTypes || [];
      words.push({
        w: w.Word, acc: Math.round(p.AccuracyScore || 0), err: p.ErrorType || 'None',
        brk: be.includes('UnexpectedBreak') ? 'unexpected' : be.includes('MissingBreak') ? 'missing' : '',
        mono: ie.includes('Monotone'),
        sy: (w.Syllables || []).map((s) => ({ g: s.Grapheme || '', s: s.Syllable || '', acc: Math.round((s.PronunciationAssessment || {}).AccuracyScore || 0) })),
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
  const pros = sc.prosN ? sc.pros / sc.prosN : null;
  // 発音の点：音の正確さを重く、アクセントの点があればそれも入れる（版14。前は 正確さ0.6・流れ0.2・言えた割合0.2）
  const pron = Math.round(!segs.length ? 0 : pros != null ? acc * 0.55 + pros * 0.15 + flu * 0.1 + completeness * 0.2
    : acc * 0.65 + flu * 0.15 + completeness * 0.2);
  return {
    words, heard: heard.join(' ').trim(), acc: Math.round(acc), flu: Math.round(flu), completeness,
    pros: pros != null ? Math.round(pros) : null, pron, empty: !segs.length,
  };
}
// お手本の単語の順に、聞こえた単語を当てはめる（見つからない単語は Omission）。画面の色づけ（alignWords）と同じ当てはめ方
function fillOmissions(en, words) {
  // Azure の Omission は使わず、ここで決め直す。間をあけて2つの区切りになると、あとの区切りで言えた単語にも、前の区切りの Omission が当たっていた（版29）
  const ref = tokens(en), ws = words.filter((w) => w.err !== 'Insertion' && w.err !== 'Omission');
  const out = [], used = new Set(); let k = 0;
  for (const t of ref) {
    let m = null;
    for (let s = k; s < Math.min(ws.length, k + 3); s++) if (norm(ws[s].w) === norm(t)) { m = ws[s]; k = s + 1; break; }
    if (!m && ws[k] && !ref.some((x) => norm(x) === norm(ws[k].w))) { m = ws[k]; k++; }
    if (m) { used.add(m); out.push(m); } else out.push({ w: t.replace(/[^A-Za-z0-9']/g, ''), acc: 0, err: 'Omission', ph: [] });
  }
  for (const w of words) if (!used.has(w) && w.err !== 'Omission') out.push(Object.assign({}, w, { err: 'Insertion' }));
  return out;
}
const tokens = (t) => String(t).split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']/g, '');

// 合格か（人ごとの厳しさで変わる）
function judge(r, p) {
  const L = LEVELS[p.level] || LEVELS.easy;
  if (r.empty) return { pass: false, min: 0, L, stars: 0, s5: 0 };
  const ws = r.words.filter((w) => w.err !== 'Insertion');
  const min = ws.length ? Math.min(...ws.map((w) => (w.err === 'Omission' ? 0 : w.acc))) : 0;
  const prosLow = r.pros != null && r.pros < L.pros;   // アクセントの点が取れなかったとき（古い部品などで無いときは見ない）
  const pass = r.pron >= L.pron && min >= L.word && !prosLow;
  const stars = !pass ? 0 : (r.pron >= Math.min(90, L.pron + 30) ? 3 : r.pron >= L.pron + 15 ? 2 : 1);
  // 見せる星：5つが満点。発音の点を 20点で星1つ・10点で星半分に（いちばん少なくても半分。12/21 ユーザー・版27）
  // stars（1〜3）は、ほめる言葉を選ぶのに使う。星の合計には、合格したとき s5（見えている星）を足す（12/21 ユーザー・版28）
  const s5 = Math.min(5, Math.max(0.5, Math.round(r.pron / 10) / 2));
  return { pass, min, L, stars, s5, prosLow };
}
// 星5つの列。v（0.5きざみ）の分だけ塗る。半分は左半分だけ塗る
function starRow(v) {
  let h = '';
  for (let i = 0; i < 5; i++) {
    const f = Math.max(0, Math.min(1, v - i));
    h += `<span class="sr"><span class="bg">⭐</span>${f > 0 ? `<span class="fg" style="width:${f * 100}%">⭐</span>` : ''}</span>`;
  }
  return `<div class="stars" aria-label="星${v}つ">${h}</div>`;
}

// ───────── 先生の説明（Azure が測った音ごとの点から、決まった説明を出す） ─────────
// 音の呼び名（n）と直し方（tip：おとな向け、kid：子ども向け）。Azure の IPA の記号で引く。日本人が苦手な音を中心に
const PH = {
  'ɹ':  { n: 'R', tip: '舌の先をどこにもつけずに少し奥へ丸め、唇を軽くすぼめて「ゥル」と言います。日本語のラ行のように舌で上をはじかないように。', kid: '舌の先をどこにもつけないで、唇を少し丸めて「ゥル」と言ってみよう。' },
  'l':  { n: 'L', tip: '舌の先を上の前歯の裏の歯ぐきにしっかりつけたまま、声を出します。', kid: '舌の先を上の歯の裏にくっつけたまま、声を出してみよう。' },
  'θ':  { n: 'th', tip: '舌の先を上下の歯で軽くはさみ、すき間から息だけを出します。「ス」にならないように。', kid: '舌の先を歯で軽くはさんで、息を出してみよう。「ス」にならないようにね。' },
  'ð':  { n: 'th', tip: '舌の先を上下の歯で軽くはさみ、声を出しながら息を出します。「ズ」や「ダ」にならないように。', kid: '舌の先を歯で軽くはさんで、声を出してみよう。' },
  'v':  { n: 'V', tip: '上の前歯を下唇に軽く当て、声を出しながら息をこすらせます。唇を閉じる「ブ」にならないように。', kid: '上の歯を下の唇に軽く当てて、声を出してみよう。「ブ」にならないようにね。' },
  'b':  { n: 'B', tip: '唇をしっかり閉じてから、ぱっと開いて声を出します。', kid: '唇をしっかり閉じてから、ぱっと開こう。' },
  'f':  { n: 'F', tip: '上の前歯を下唇に軽く当て、すき間から息をこすらせます。日本語の「フ」（唇だけ）とは違います。', kid: '上の歯を下の唇に軽く当てて、息を出してみよう。' },
  'h':  { n: 'H', tip: 'のどの奥から息をはくだけの音です。「フ」のように唇をすぼめないように。', kid: 'のどから「ハーッ」と息を出すだけの音だよ。' },
  'w':  { n: 'W', tip: '唇を小さく丸めて前に出してから、ぱっと開きます。', kid: '唇を小さく丸めて前に出してから、ぱっと開こう。' },
  'j':  { n: 'Y', tip: '「イ」の口から始め、舌を上あごに近づけます。', kid: '「イ」の口から始めてみよう。' },
  's':  { n: 'S', tip: '舌を歯ぐきに近づけて「スー」と息を出します。後ろが i のときに「シ」にならないように（see は「スィー」）。', kid: '「スー」と息を出す音。「シ」にならないようにね。' },
  'z':  { n: 'Z', tip: '「スー」の口のまま声を出して「ズー」。舌を上につけて「ヅ」にしないように。', kid: '「スー」の口のまま、声を出して「ズー」。' },
  'ʃ':  { n: 'SH', tip: '唇を少し丸めて前に出し「シュー」と息を出します。', kid: '唇を少し前に出して「シュー」。' },
  'ʒ':  { n: 'ZH', tip: '「シュー」の口のまま声を出します。', kid: '「シュー」の口のまま、声を出してみよう。' },
  'tʃ': { n: 'CH', tip: '舌を歯ぐきにつけてから「チ」と強く息を出します。', kid: '「チ」と強く息を出そう。' },
  'dʒ': { n: 'J', tip: '舌を歯ぐきにつけてから、声を出して「ヂ」。', kid: '舌を上につけてから「ヂ」。' },
  'ŋ':  { n: 'NG', tip: '舌の奥を上あごにつけたまま鼻から声を出します。最後に「グ」を足さないように。', kid: '最後に「グ」をはっきり言わないで、鼻から声を出そう。' },
  'n':  { n: 'N', tip: '舌の先を歯ぐきにつけたまま、鼻から声を出します。', kid: '舌の先を上につけたまま、鼻から声を出そう。' },
  'm':  { n: 'M', tip: '唇を閉じたまま、鼻から声を出します。', kid: '唇を閉じたまま「ンー」。' },
  'p':  { n: 'P', tip: '唇を閉じて息をため、ぱっと強めに出します。', kid: '唇を閉じて、ぱっと強く息を出そう。' },
  't':  { n: 'T', tip: '舌の先を歯ぐきにつけて息をため、軽く離します。', kid: '舌の先を上につけて、軽く離そう。' },
  'd':  { n: 'D', tip: '舌の先を歯ぐきにつけ、声を出しながら離します。', kid: '舌の先を上につけて、声を出しながら離そう。' },
  'k':  { n: 'K', tip: '舌の奥を上あごにつけて息をため、ぱっと離します。', kid: '「ク」と息だけで、短く言おう。' },
  'g':  { n: 'G', tip: '舌の奥を上あごにつけ、声を出しながら離します。', kid: '「グ」と短く言おう。' },
  'æ':  { n: 'a（アとエの間）', tip: '口を横に大きく開き、「エ」の口のまま「ア」と言います。', kid: '口を横に大きく開いて、「エ」の口のまま「ア」と言ってみよう。' },
  'ʌ':  { n: '短いア', tip: '口をあまり開けず、力を抜いて短く「ア」。', kid: '力を抜いて、短く「ア」。' },
  'ɑ':  { n: '大きなア', tip: '口を縦に大きく開けて、のどの奥から「アー」。', kid: '口を縦に大きく開けて「アー」。' },
  'ɔ':  { n: 'オー', tip: '口を縦に開き、唇を少し丸めて「オー」。', kid: '口を縦に開けて「オー」。' },
  'ə':  { n: '弱いア', tip: '力を抜いて、あいまいに短く「ァ」。はっきり言いすぎないのがコツです。', kid: '力を抜いて、小さく「ァ」。' },
  'ɚ':  { n: 'こもったア', tip: '舌を奥に丸めたまま「アー」と言います。', kid: '舌を奥に丸めたまま「アー」。' },
  'ɝ':  { n: 'こもったアー', tip: '舌を奥に丸めたまま「アー」と言います。', kid: '舌を奥に丸めたまま「アー」。' },
  'i':  { n: 'のばすイー', tip: '口を横に引いて、はっきり長めに「イー」。', kid: '口を横に引いて「イー」。' },
  'ɪ':  { n: '短いイ', tip: '力を抜いて「イ」と「エ」の間を短く。', kid: '力を抜いて、短く「イ」。' },
  'u':  { n: 'のばすウー', tip: '唇をしっかり丸めて前に出し「ウー」。', kid: '唇を丸めて前に出して「ウー」。' },
  'ʊ':  { n: '短いウ', tip: '唇を軽く丸めて、力を抜いて短く「ウ」。', kid: '唇を軽く丸めて、短く「ウ」。' },
  'ɛ':  { n: 'エ', tip: '日本語の「エ」より少し口を大きく開けます。', kid: '口を少し大きく開けて「エ」。' },
  'eɪ': { n: 'エイ', tip: '「エー」とのばさず「エイ」と2つの音ではっきり。', kid: '「エー」とのばさないで「エイ」。' },
  'oʊ': { n: 'オウ', tip: '「オー」とのばさず、唇をすぼめて「オウ」で終わります。', kid: '「オー」とのばさないで、口をすぼめて「オウ」。' },
  'aɪ': { n: 'アイ', tip: '「ア」から「イ」へ、口をはっきり動かします。', kid: '「ア」から「イ」へ、口を大きく動かそう。' },
  'aʊ': { n: 'アウ', tip: '「ア」から唇を丸めて「ウ」へ動かします。', kid: '「ア」から口を丸めて「ウ」。' },
  'ɔɪ': { n: 'オイ', tip: '「オ」から「イ」へ、口をはっきり動かします。', kid: '「オ」から「イ」へ、口を動かそう。' },
};
const VOWELS = new Set(['æ', 'ʌ', 'ɑ', 'ɔ', 'ə', 'ɚ', 'ɝ', 'i', 'ɪ', 'u', 'ʊ', 'ɛ', 'e', 'o', 'a', 'eɪ', 'oʊ', 'aɪ', 'aʊ', 'ɔɪ']);
// Azure の記号の書き方の違いをそろえる（長音の印・r の書き方・強勢の印）
const phKey = (p) => String(p || '').replace(/[ːˈˌ]/g, '').replace(/^r$/, 'ɹ').replace(/^ɡ$/, 'g').replace(/^ɜ$/, 'ɝ').replace(/^e$/, 'eɪ').replace(/^o$/, 'oʊ');
const phName = (p) => (PH[phKey(p)] ? PH[phKey(p)].n : '/' + p + '/');

// 直すとよい所を、点の低い順に（同じ音は1つにまとめる）
function problems(r) {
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
      w: w.w, score: w.acc, kind: p ? 'ph' : 'word', p, part: sylOf(w, p),
      heard: top && phKey(top) !== phKey(p.p) ? top : '',
      last: p && wi === ph.length - 1 && !VOWELS.has(phKey(p.p)),
    });
  }
  probs.sort((a, b) => a.score - b.score);
  const seen = new Set(), out = [];
  for (const x of probs) {
    const k = x.kind === 'ph' ? phKey(x.p.p) : x.w;
    if (seen.has(k)) continue; seen.add(k); out.push(x);
  }
  return out;
}
// 2つ以上の部分（音節）がある単語で、弱い音がどの部分か（「water」の「ter」）。分からなければ空
function sylOf(w, p) {
  const sy = (w.sy || []).filter((s) => s.g);
  if (sy.length < 2) return '';
  let best = null;
  const key = p ? String(p.p).replace(/[ːˈˌ]/g, '') : '';
  for (const s of sy) {
    if (key && !String(s.s).replace(/[ːˈˌ]/g, '').includes(key)) continue;
    if (!best || s.acc < best.acc) best = s;
  }
  return best && best.g.toLowerCase() !== String(w.w).toLowerCase() ? best.g : '';
}
// アクセントの説明（版16）。強く言う単語は「最後の大事な単語」（英語は文の最後の中身のある単語をいちばん強く言う）
const FUNC = new Set(('a an the to of in on at for from with by and or but so i you he she it we they me him her us them my your his its our their ' +
  'is am are was were be been do does did have has had can could will would shall should may might must this that these those please').split(' '));
const WH = new Set(['what', 'where', 'when', 'who', 'why', 'how', 'which', 'whose']);
// 文の最後を上げるか：「?」で終わり、疑問詞で始まらない（Where's・What's も疑問詞として見る）
// 文が2つあるとき（Hi! Where to?）は、最後の文の始めで見る（版31）
const riseEnd = (en) => /\?\s*$/.test(en) && !WH.has(norm(tokens(en.trim().split(/[.!?]\s+/).pop())[0] || '').replace(/'.*$/, ''));
// カードの acc（'ノウ、[サン]クス'）を分ける：s＝強く言う所、b・a＝その前・あと、pause＝区切る所の前、lo＝軽く言う前の所、
// u＝強く言う所の最初の音（「サ」）、v＝その母音（「ア」。「ア」など母音だけの音なら空）
const KV = [['アカサタナハマヤラワガザダバパァャヮ', 'ア'], ['イキシチニヒミリギジヂビピィ', 'イ'], ['ウクスツヌフムユルグズヅブプゥュヴ', 'ウ'],
  ['エケセテネヘメレゲゼデベペェ', 'エ'], ['オコソトノホモヨロヲゴゾドボポォョ', 'オ']];
const kanaVowel = (ch) => { for (const [cs, v] of KV) if (cs.includes(ch)) return v; return ''; };
function accParts(acc) {
  const m = /^(.*)\[(.+?)\](.*)$/.exec(String(acc || '').replace(/[？?（(].*$/, ''));
  if (!m) return null;
  const b = m[1], s = m[2], a = m[3].trim().replace(/、$/, '');
  const k = b.lastIndexOf('、'), pause = k >= 0 ? b.slice(0, k).trim() : '', lo = (k >= 0 ? b.slice(k + 1) : b).trim();
  const u = s.slice(0, /^.[ァィゥェォャュョヮ]/.test(s) ? 2 : 1), v = kanaVowel(u.slice(-1));
  return { b, s, a, pause, lo, u, v: 'アイウエオ'.includes(u) ? '' : v };
}
function prosodyTips(r, c, kid, j) {
  const en = c.en, acc = c.acc;
  const out = [], ref = tokens(en), ws = r.words.slice(0, ref.length);   // words は、お手本の単語の順に並んでいる
  let tone = '';   // 上がり下がりの説明は、いちばん大事なので先頭に置く
  const clean = (t) => t.replace(/[^A-Za-z0-9']/g, '');
  // 変な所で切れた（最初の単語の前は数えない）
  const ub = ws.findIndex((w, i) => i > 0 && w.brk === 'unexpected');
  if (ub > 0) out.push(kid ? `「${clean(ref[ub - 1])}」と「${clean(ref[ub])}」の間で止まらずに、つなげて言ってみよう。`
    : `「${clean(ref[ub - 1])}」と「${clean(ref[ub])}」の間で切れています。止まらずに、ひと息でつなげて言いましょう。`);
  // 「,」や「.」の所で間がない
  const mb = ws.findIndex((w, i) => w.brk === 'missing' && i < ref.length - 1 && /[,.;:!?]$/.test(ref[i]));
  if (mb >= 0) out.push(kid ? `「${clean(ref[mb])}」のあとで、ちょっとだけ休んでから続けよう。`
    : `「${clean(ref[mb])}」のあと（「${ref[mb].slice(-1)}」の所）で、ほんの少し間をあけると自然です。`);
  // 声の上がり下がり・強く言う所
  const mono = ws.filter((w) => w.mono).length;
  const prosWeak = r.pros != null && (r.pros < 60 || (j && j.prosLow));
  if (mono || prosWeak || (r.pros == null && j && !j.pass && r.flu < 70)) {
    const cw = ref.map(clean).filter((t) => t && !FUNC.has(t.toLowerCase()));
    const key = cw.length ? cw[cw.length - 1] : clean(ref[ref.length - 1] || '');
    const q = /\?\s*$/.test(en), up = riseEnd(en);
    const small = ref.some((t) => FUNC.has(clean(t).toLowerCase()) && clean(t).toLowerCase() !== key.toLowerCase());
    const ac = accParts(acc);
    if (ac) {
      // 版18：カードの acc（強く言う所）から、カタカナのどこを強く・高く言うか、母音のどれを強く出すか、上げるか下げるかを言う
      const arrow = up ? '↗' : '↘', vis = `${ac.b}【${ac.s}】${ac.a}${arrow}`;
      const pre = ac.pause ? `「${ac.pause}」のあとで少し区切ってから、` : '';
      if (kid) {
        tone = (mono ? '声が平らに聞こえたよ。' : '') + `${pre}「${ac.s}」を強く${up ? '' : '・高く'}言って、` +
          (up ? (ac.a ? `「${ac.a}」に向かって声を上げよう` : '最後に声を上げよう') : (ac.a ? `「${ac.a}」で声を下げよう` : '「' + ac.s + '」の中で声を下げよう')) +
          `（${vis}）。` + (ac.v ? `「${ac.u}」は、「${ac.v}」の音を強く出すのがコツだよ。` : '');
      } else {
        tone = (mono ? 'お手本より声の高さの変化が少なく、平らに聞こえます。' : '') +
          `強く言うのは「${ac.s}」の所です（${vis}）。${pre}「${ac.s}」を` +
          (up ? `強く・はっきり言い、${ac.a ? `そこから「${ac.a}」に向かって声をだんだん上げて、最後がいちばん高くなるように言います（聞き返すときや、「はい・いいえ」で答える質問の形）`
              : 'その音の中で、低い所から声を上げて終わります（聞き返すときや、「はい・いいえ」で答える質問の形）'}`
            : `強く・高く・少し長めに言い、${ac.a ? `そのあとの「${ac.a}」は声を下げて弱く言います` : `「${ac.s}」の中で、高い所から声を下げて終わります`}`) + '。' +
          (ac.v ? `「${ac.u}」は、はじめの子音は短くして、そのあとの「${ac.v}」の音を強く出します（強さは子音でなく母音にかかります）。` : '') +
          (ac.lo ? `前の「${ac.lo}」は低めに軽く言います。` : '') +
          (q && !up ? '疑問詞（What・Where など）で始まる質問は、最後を下げます。' : '');
      }
    } else if (kid) {
      tone = ((mono ? '声が平らに聞こえたよ。' : '') + `「${key}」を強く、高く言って、最後は${up ? '上げて「？」の感じで' : '下げて'}言ってみよう。`);
    } else {
      tone = ((mono ? 'お手本より声の高さの変化が少なく、平らに聞こえます。' : '') +
        `いちばん強く言うのは「${key}」です。そこを強く・高く・少し長く言い、${up ? '質問なので文の最後は上げます' : q ? '疑問詞（What・Where など）で始まる質問は、最後を下げます' : '文の最後は下げて終わります'}。` +
        (small ? 'to・a・the・you などの小さな単語は、弱く短く言うと英語らしくなります。' : ''));
    }
  }
  return tone ? [tone, ...out] : out;
}
// おとな向け：いちばん弱い1〜2か所を吹き出しで説明し、ほかは「くわしく」にまとめる
function teacherComment(r, j, card) {
  const all = problems(r), pr = prosodyTips(r, card, false, j);
  const pickd = all.slice(0, j.pass ? 1 : 2);
  const where = (x) => `「${x.w}」${x.part ? `の「${x.part}」の所` : ''}`;
  const sayP = (x, withTip) => {
    if (x.kind === 'omit') return `「${x.w}」が聞こえませんでした。短い単語も飛ばさずに、ゆっくり言ってみましょう。`;
    if (x.kind === 'word') return `${where(x)}が少しずれています（${x.score}点）。単語を押して、ゆっくりのお手本をまねしてみましょう。`;
    const t = PH[phKey(x.p.p)];
    let s = x.heard ? `${where(x)}の ${phName(x.p.p)} の音が、${phName(x.heard)} に近く聞こえました（${x.p.acc}点）。`
      : `${where(x)}の ${phName(x.p.p)} の音が弱いです（${x.p.acc}点）。`;
    if (withTip) s += t ? t.tip : 'お手本をゆっくり聞いて、口の形をまねしましょう。';
    if (x.last) s += '語尾の子音のあとに「ウ」「オ」を足さず、そこで止めます。';
    return s;
  };
  let c, usedPr = 0;
  const more = [];
  if (j.prosLow && !j.pass && r.pron >= j.L.pron && j.min >= j.L.word) {
    c = `音は言えていますが、アクセント（${r.pros}点）がお手本と違います。` + (pr[0] || '強く言う所と上がり下がりを、お手本のとおりにまねしてみましょう。');
    usedPr = 1;
  } else if (!pickd.length) {
    c = j.pass ? 'よくできました！ ' : '一つ一つの音は言えています。';
    if (pr.length && !j.pass) { c += pr[0]; usedPr = 1; }
    else if (r.flu < 70) c += '単語ごとに区切らず、ひと息で続けて言うと、もっと自然になります。';
    else if (pr.length) { c += pr[0]; usedPr = 1; }
    else if (!j.pass) c += 'お手本と同じ速さで、はっきり言ってみましょう。';
  } else if (j.pass) {
    c = 'よくできました！ もっと良くするなら：' + sayP(pickd[0], true);
  } else {
    const tipAt = pickd.findIndex((x) => x.kind === 'ph');
    c = sayP(pickd[0], tipAt === 0) + (pickd[1] ? ' もう1つ：' + sayP(pickd[1], tipAt === 1) : '');
    pickd.forEach((x, i) => {   // 吹き出しで出し方を言わなかった音は、「くわしく」で出し方を言う
      const t = x.kind === 'ph' && i !== tipAt && PH[phKey(x.p.p)];
      if (t) more.push(`${phName(x.p.p)} の音の出し方：${t.tip}`);
    });
    if (j.prosLow && pr.length) { c += ' アクセント：' + pr[0]; usedPr = 1; }
  }
  more.push(...all.slice(pickd.length).map((x) => sayP(x, true)), ...pr.slice(usedPr));
  return { comment: c, words: pickd.map((x) => x.w).filter(Boolean), more: more.slice(0, 6) };
}
// 子ども向け：吹き出しで直す所は1つだけ。点の数字は言わない。ほかは「もっと教えて」を押したときだけ見せる
function kidComment(r, j, card) {
  const all = problems(r), x = all[0], pr = prosodyTips(r, card, true, j);
  const sayK = (x) => {
    const where = `「${x.w}」${x.part ? `の「${x.part}」の所` : ''}`;
    if (x.kind === 'omit') return `「${x.w}」が聞こえなかったよ。飛ばさずに言ってみよう。`;
    if (x.kind === 'word') return `${where}を、もう少しお手本に近づけよう。言葉を押すと、ゆっくり聞けるよ。`;
    const t = PH[phKey(x.p.p)];
    let s = x.heard ? `${where}の ${phName(x.p.p)} の音が、${phName(x.heard)} に近く聞こえたよ。` : `${where}の ${phName(x.p.p)} の音をがんばろう。`;
    s += t ? t.kid : 'お手本をゆっくり聞いて、口の形をまねしよう。';
    if (x.last) s += '最後に「ウ」や「オ」を付けないで止めよう。';
    return s;
  };
  let c, usedPr = 0;
  if (j.prosLow && !j.pass && r.pron >= j.L.pron && j.min >= j.L.word) {
    c = '音はよく言えているよ。' + (pr[0] || 'お手本の声の、強く言う所と上がり下がりをまねしてみよう。'); usedPr = 1;
  } else if (!x) {
    if (j.pass) c = pick(['とても上手に言えたよ！', 'お手本にそっくりだったよ！', 'はっきり聞こえたよ！']);
    else if (pr.length) { c = pr[0]; usedPr = 1; }
    else if (r.completeness < 100) c = '全部の言葉を、飛ばさずに言えるかな？ もう一度言ってみよう。';
    else c = 'もう少し大きな声で、お手本と同じように言ってみよう。';
  } else {
    c = j.pass ? '上手！ もっと良くするなら：' + sayK(x) : sayK(x);
  }
  const more = [...all.slice(1).map(sayK), ...pr.slice(usedPr)].slice(0, 4);
  return { comment: c, words: x ? [x.w] : [], more };
}
const PRAISE = { 3: ['かんぺき！', 'すごすぎる！', 'ネイティブみたい！'], 2: ['すごい！', '上手！', 'ばっちり！'], 1: ['言えたね！', 'いいね！', 'その調子！'] };

// ───────── 画面 ─────────
let V = { name: 'who' };   // いまの画面
let seen = { v: null, key: '', top: 0 };   // 同じ画面を描き直したとき、見ていた所へ戻すため（版29。すごろくの下のほうのマスを押すと、一番上へ戻っていた）
function go(v) {
  stopListen(); A.stopPlay(); partyOff(); rStop();
  if (newVer && (v.name === 'home' || v.name === 'who') && loadNew()) return;   // 新しい版が出ていたら、ここで読み直す（版21）
  if (v.name === 'home' || v.name === 'end') { const p = me(); v.arr = p ? takeArrivals(p) : []; }
  V = v; render();
  if (v.name === 'end') party();
}
function render() {
  const p = me();
  if (!p && !['who', 'settings', 'person'].includes(V.name)) V = { name: 'who' };
  const html = { who: whoView, home: homeView, run: runView, end: endView, trip: tripView, settings: settingsView, person: personView, road: roadView, tour: tourView, scene: sceneView, tourEnd: tourEndView,
    sound: soundView, lesson: lessonView, sndEnd: sndEndView, rset: rsetView, rhythm: rhythmView, rend: rendView, sndWord: sndWordView }[V.name]();
  const it = V.name === 'run' ? curItem() : null, old = $('.body');
  const key = [V.name, V.scene || '', V.i || 0, it ? it.stage + (it.res ? 1 : 0) + (it.type === 'tour' ? it.pos + it.phase : '') : ''].join('|');
  if (seen.v !== V || seen.key !== key) seen = { v: V, key, top: 0 }; else if (old) seen.top = old.scrollTop;
  $('#app').innerHTML = (DEMO ? '<div class="demo">試しモード（キーなし・点数と説明はでたらめです）</div>' : '') + html + (V.pop ? popView() : '');
  bind(); paintMic();
  // 知らせ（toast）は、下の段のボタンに重ならないよう、その上に出す（版32）
  const dk = $('.dock, .tabbar'), rs = document.documentElement.style;
  if (dk) rs.setProperty('--dock', dk.offsetHeight + 'px'); else rs.removeProperty('--dock');
  if (seen.top && $('.body')) $('.body').scrollTop = seen.top;
  // やりとりは、いまの番の所が見えるように下まで送る（上の会話はさかのぼって見られる）。長くて入りきらないときは、その始めから見せる（版32）
  const t = $('.body.talk'), pn = $('.body.talk .panel');
  if (t) t.scrollTop = pn && pn.offsetHeight > t.clientHeight - 14 ? pn.offsetTop - t.offsetTop : t.scrollHeight;
  // すごろくの地図は、開いたとき今いるマスが見える所まで送る
  if (V.name === 'road' && !V.scrolled) { V.scrolled = true; const m = $('.rd-spot.now'); if (m) m.scrollIntoView({ block: 'center' }); }
}
const bar = (title, right = '', left = '', cls = '') => `<div class="bar ${cls}">${left}<div class="t">${title}</div>${right}</div>`;
const backBtn = (act = 'home', label = '＜') => `<button data-act="${act}">${label}</button>`;
// 中身（main）と、いつも見えている下の段（dock：マイク・次へ など）。中身が長いときは、中身だけが下の段の上で動く。
// 版27〜31 は「次へ」を中身の上に浮かせて止めていたので、マイクなどにかぶさって見えにくかった（12/22 ユーザー・版32）
const page = (main, dock = '', cls = '') => `<div class="body ${cls}${dock ? ' wd' : ''}">${main}</div>${dock ? `<div class="dock">${dock}</div>` : ''}`;
// 下のタブ（12/22 ユーザーが選んだ案B・版36。前は1つのホームに両方の練習が並び、「香港への道」がどちらの練習か分からなかった）
// 色も分ける：言葉の練習＝青、音の練習＝ピンク（帯の sd・版42）、香港の旅＝緑（帯の tr）、旅行中に使う＝黄（帯の us）。練習中・終わりの画面の帯も同じ色にする
const TABS = [['home', 'w', '📘', '言葉の練習'], ['sound', 's', '🔤', '音の練習'], ['tour', 't', '✈️', '香港の旅'], ['trip', 'u', '🧳', '旅行中に使う']];
const tabbar = (on) => `<div class="tabbar">${TABS.map(([a, c, e, n]) => `<button class="${c} ${a === on ? 'on' : ''}" data-act="${a}" ${a === on ? 'aria-current="page"' : ''}><span>${e}</span>${n}</button>`).join('')}</div>`;
const whoName = (p) => `<small class="pn">${esc(p.icon)} ${esc(p.name)}さん</small>`;
const progress = (i, n) => `<div class="prog"><i style="width:${Math.round(100 * i / Math.max(1, n))}%"></i></div>`;

// 「▾」を押すと下から出る別枠（12/22 ユーザー「メニューが増えて見えにくいなら、折り畳みのマークで別枠が出るように」・版33）
//   map：言葉のステップの全部、speed：お手本の速さ。枠の外か ✕ を押すと閉じる
function popView() {
  const [title, inner] = V.pop === 'map' ? ['📘 言葉のステップ', `<div class="map">${COURSE.map((st, i) => stepBtn(me(), i)).join('')}</div>`]
    : ['お手本の速さ', '<button class="btn sub" data-act="slow">🐢 ゆっくり</button><button class="btn sub" data-act="play">🔊 お手本</button><button class="btn sub" data-act="fast">🐇 普通の速さ<small>ふだんの会話の速さ</small></button>'];
  return `<div class="pop" data-act="popOff"><div class="popin" data-act="popIn"><div class="popt"><span>${title}</span><button data-act="popOff">✕ 閉じる</button></div><div class="popb">${inner}</div></div></div>`;
}

// ── だれが練習する？ ──
function whoView() {
  return bar('英会話の練習') + `<div class="body">
    <div class="q">だれが練習する？</div>
    <div class="who">${S.people.map((p) => `<button class="whob" data-who="${p.id}"><span>${esc(p.icon)}</span>${esc(p.name || '（名前なし）')}</button>`).join('')}</div>
    ${S.people.length ? '' : '<div class="note">はじめに、練習する人を作ります。</div>'}
    <button class="btn sub" data-act="addPerson">＋ 練習する人を増やす</button>
    <div class="spacer"></div>
    <button class="link" data-act="settings">⚙ おとなの設定</button>
  </div>`;
}

// ── ホーム（📘 言葉の練習のタブ） ──
function departText() {
  const d = S.settings.depart; if (!d) return '';
  const n = daysBetween(today(), d);
  if (n > 0) return `<span>✈ 香港まで<b>${n}日</b></span>`;
  if (n > -14) return '<span>✈ 香港<b>楽しんで！</b></span>';
  return '';
}
// ステップの番号（①②…。COURSE の順。12/22 ユーザー「何番のステップの言葉か書かないと意味が分からない」・版38）
const stepNo = (id) => { const n = COURSE.findIndex((s) => s.id === id) + 1; return 'ステップ' + (n <= 20 ? String.fromCharCode(0x245F + n) : n); };
function stepBtn(p, i) {
  const st = COURSE[i], open = stepOpen(p, i), done = stepDone(p, st);
  const cnt = isTalk(st) ? (done ? '✅' : '') : (() => { const cs = stepCards(p, st); const k = cs.filter((c) => p.cards[c.id]).length; return `${done ? '✅ ' : ''}${k}/${cs.length}`; })();
  return `<button class="st ${i === currentStepIndex(p) ? 'now' : ''} ${open ? '' : 'lock'}" data-step="${i}"><span class="e">${st.icon}</span><span class="n"><span class="no">${stepNo(st.id)}</span> <span class="nb">${esc(st.title)}</span></span><small>${open ? cnt : '🔒'}</small></button>`;
}
// 始めるボタンの名前は、下のタブと同じにする（12/22 ユーザー「もっと練習する」では分かりにくい・版37。香港の旅の go2 も同じ）
function homeView() {
  const p = me(), t = today(), q = buildToday(p);
  const rv = q.filter((x) => x.type === 'review').length;
  const nw = {}; for (const x of q) if (x.type === 'new') { const s = CARD[x.cid].step; nw[s] = (nw[s] || 0) + 1; }   // 新しい言葉は、2つのステップにまたがることがある
  const doneToday = p.days[t] && p.days[t].n > 0;
  const cur = currentStepIndex(p);
  const sub = [rv ? `おさらい ${rv}つ` : '', ...Object.keys(nw).map((s) => `${stepNo(s)} 新しい言葉 ${nw[s]}つ`), ...q.filter((x) => x.type === 'talk').map((x) => `${stepNo(x.sid)} やりとり`)]
    .filter(Boolean).map((s) => `<span class="nb">${s}</span>`).join('・') || '聞いて選ぶ';
  return bar('📘 言葉の練習', whoName(p), backBtn('who', '交代')) + `<div class="body">
    ${hasAzure() ? '' : '<div class="hint">おとなの方へ：「⚙ おとなの設定」で Azure のキーを入れると、お手本の声と発音の判定が使えます。</div>'}
    <div class="mini">${departText()}<span>🔥 続けて<b>${streak(p)}日</b></span><span>⭐<b>${starNum(p.stars)}</b></span></div>
    ${p.kid ? (V.arr && V.arr.length ? arrBox(p, V.arr) : '') + roadCard(p) : ''}
    ${doneToday ? `<div class="done">✅ 今日の練習はできたよ！（⭐ ${starNum(p.days[t].stars)}）</div>` : ''}
    <button class="btn main" data-act="today">▶ 言葉の練習<small>${sub}</small></button>
    <div class="lbl">いま進めている言葉</div>
    <div class="map">${cur < COURSE.length ? stepBtn(p, cur) : '<div class="note">ここまで全部できたよ！ 次の言葉は、これから増えます。</div>'}
      <button class="fold" data-act="popMap">言葉のステップを全部見る（${COURSE.filter((st) => stepDone(p, st)).length}/${COURSE.length}）▾</button></div>
    <button class="btn sub" data-act="listenOnly">🎧 聞くだけの練習</button>
  </div>` + tabbar('home');
}

// ── 練習（今日の練習・ステップ・聞くだけ） ──
function startRun(q, title) {
  if (!q.length) { toast('いまは練習することがありません'); return; }
  go({ name: 'run', q, i: 0, title, stats: { stars: 0, newOk: 0, revOk: 0, again: [], did: 0 } });
  arrive();
}
const curItem = () => V.q && V.q[V.i];
function freshState(o) { return Object.assign({ stage: 'think', hint: 0, kana: false, res: null, judge: null, comment: '', focus: null, tries: 0, passed: false, stars: 0, mine: null, revealed: false, ask: null, miss: 0 }, o || {}); }
// いま発音する対象：{st: 状態をしまう所, c: カード}
function target() {
  if (V.sub) return { st: V.sub, c: V.card, snd: true, voice: usVoice() };   // 音の練習（版42）
  const it = curItem(); if (!it) return null;
  const p = me();
  if (it.type === 'tour') {
    const l = tourCur(it);
    if (it.phase === 'listen') return it.sorry ? { st: it.sorry, c: CARD.sorryq, soft: true } : null;   // 「Sorry?」と聞き返す所
    if (it.phase === 'reply') return { st: it.sub, c: tourMe(p, l) };
    return it.phase === 'swap' ? { st: it.sub, c: { pic: '', en: l.en[0], ja: l.ja, kana: l.kana, acc: l.acc } } : null;
  }
  if (it.type === 'talk') {
    const ls = talkLines(p, COURSE.find((s) => s.id === it.sid));
    const l = ls[it.pos];
    return l && l.role === 'm' ? { st: it.sub, c: l.card } : null;
  }
  if (it.type === 'new' || it.type === 'review') return { st: it, c: cardFor(p, CARD[it.cid]) };
  return null;
}
// 次の練習へ来たとき：おさらいは合図を出す（お手本の声は、押したときだけ鳴らす）
function arrive() {
  const it = curItem(); if (!it) return;
  const p = me();
  if (it.type === 'new' || it.type === 'review') {
    Object.assign(it, freshState(it.stage ? {} : { stage: it.type === 'new' ? 'model' : 'think' }));
    render();
    // 版20：マイクは自動で入れない。発音は自分のタイミングで 🎤 を押してから（12/21 ユーザー「せかされているよう。説明をゆっくり見られない」）
  } else if (it.type === 'listen') {
    render(); say(cardFor(p, CARD[it.cid]).en, { voice: it.voice });
  } else if (it.type === 'talk') {
    if (it.pos == null) { it.pos = 0; it.showJa = {}; it.sub = freshState(); }
    render(); talkArrive();
  } else if (it.type === 'tour') tourArrive();
  prefetchNext();
}
// 次の練習で最初に鳴る声を、先に作っておく
function prefetchNext() {
  const nx = V.q && V.q[V.i + 1], p = me(); if (!nx) return;
  if (nx.type === 'new') { const c = cardFor(p, CARD[nx.cid]); if (c) prefetch(c.en); }
  else if (nx.type === 'listen') { const c = cardFor(p, CARD[nx.cid]); if (c) prefetch(c.en, nx.voice); }
  else if (nx.type === 'talk') {
    const st = COURSE.find((s) => s.id === nx.sid), l = st && talkLines(p, st)[0];
    if (l && l.role === 't') prefetch(l.en, st.partner);
  }
}
function runView() {
  const it = curItem(), p = me();
  if (it.type === 'tour') {
    const n = it.vs.length;
    const sc = TOUR.scenes[it.sid];
    return bar(`✈ 香港の旅：${sc.icon} ${esc(sc.title)}`, `<small>${it.pos + 1} / ${n}</small>`, backBtn('quit', '✕'), 'tr') + progress(V.i * n + it.pos, V.q.length * n) + tourBody(it, p);
  }
  // おさらいか初めてかを、色の帯で分かるようにする（12/21 ユーザー「違いが分かりにくい」・版22）
  const kind = it.type === 'new' ? '<div class="kind new">🆕 初めての言葉：見て・聞いて・まねしよう</div>'
    : it.type === 'review' ? '<div class="kind rev">🔁 おさらい：前に覚えた言葉。思い出して言おう</div>' : '';
  const top = bar('📘 言葉の練習', `<small>${V.i + 1} / ${V.q.length}</small>`, backBtn('quit', '✕')) + progress(V.i, V.q.length);
  if (it.type === 'listen') return top + listenBody(it, p);
  if (it.type === 'talk') return top + talkBody(it, p);
  const cb = cardBody(it, cardFor(p, CARD[it.cid]), p, false);
  return top + page(kind + cb.main, cb.dock);
}
// 英語の最初の文字だけ見せるヒント（Thank you. → T____ y__.）
const maskEn = (en) => en.replace(/[A-Za-z']+/g, (w) => w[0] + w.slice(1).replace(/[A-Za-z']/g, '_'));
const micBtn = (label) => `<button class="mic" data-mic data-label="${esc(label)}">🎤</button><div class="note">${label}</div>`;
// 合格したあとの 🎤：下の字は「もう一回言ってみる」の1行だけ（12/22 ユーザー・版40。2行あると、その分「自分の声」が下の段に隠れた）。聞いている間は、同じ行に合図を出す
const micAgain = '<button class="mic" data-mic data-label="もう一回言ってみる">🎤</button><button class="link" data-act="again">もう一回言ってみる</button>';
// 聞き取れなかったときなどの、ふくろうの促し
const ASK = {
  sorry: '聞き取れなかったよ。🎤を押して、合図（ピッ）のあとで、もう一度言ってね。',
  silent: '声が聞こえなかったよ。🎤を押して、合図（ピッ）のあとで言ってね。',
  stop: '聞き取れなかったよ。マイクの近くで、少し大きな声で言ってみてね。🎤を押すと、もう一度聞くよ。',
  think: '思い出せたら、🎤を押して言ってね。💡ヒントや🔊答えを聞いてもいいよ。',
  tap: 'マイクの準備ができなかったよ。もう一度🎤を押してね。',
  ready: 'マイクが使えるようになったよ。言うときに、もう一度🎤を押してね。',
};
const askBub = (st) => (st.ask && ASK[st.ask] ? `<div class="bub"><span class="f">🦉</span><span>${ASK[st.ask]}</span></div>` : '');

// 考える → お手本 → 判定（やりとりの自分の番でも使う。compact はやりとりのとき）。返す物：{main：中身, dock：下の段}
function cardBody(st, c, p, compact) {
  const pic = `<div class="pic ${compact ? 'sm' : ''}">${c.pic}</div>`;
  if (st.stage === 'think') {
    return { main: `${compact ? '' : pic}
      <div class="ja">「${esc(c.ja)}」は<br>英語で何て言う？</div>
      <div class="note">じっくり考えていいよ。時間は気にしないで。</div>
      ${st.hint ? `<div class="hintbox">${esc(maskEn(c.en))}</div>` : ''}
      <div class="row">${st.hint ? '' : '<button class="btn sub" data-act="hint">💡 ヒント</button>'}<button class="btn sub" data-act="reveal">🔊 答えを聞く</button></div>`,
      dock: askBub(st) + micBtn('思い出せたら、🎤を押して言ってね') + nextBtn(st, null, compact) };
  }
  const tools = `<div class="row sp3"><button class="btn sub" data-act="play">🔊 聞く</button><button class="btn sub" data-act="slow">🐢 ゆっくり</button><button class="btn sub" data-act="fast">🐇 普通の速さ</button></div>`;
  if (st.stage === 'model') {
    return { main: `${pic}<div class="ja">${esc(c.ja)}</div>
      <div class="en">${esc(c.en)}</div>
      ${st.kana ? `<div class="kana">読み方：${esc(c.kana)}</div>${accLine(c)}` : '<button class="link" data-act="kana">読み方を見る</button>'}
      ${tools}
      ${c.tip ? `<div class="tip">💡 ${esc(c.tip)}</div>` : ''}`,
      dock: askBub(st) + micBtn('言えそうなら、🎤を押して言ってね') + nextBtn(st, null, compact) };
  }
  // 判定
  const r = st.res, j = st.judge;
  if (!r) return { main: '<div class="spacer"></div><div class="note big">採点しているよ…</div><div class="spacer"></div>', dock: nextBtn(st, null, compact) };
  const words = alignWords(c.en, r.words);
  const worst = (st.focus && st.focus.length ? st.focus : worstWords(r)).slice(0, 1);
  const score = p.kid ? '' : `<div class="score"><span class="${j.pass ? 'pass' : 'fail'}">発音 <b>${r.pron}</b></span><span>流れ <b>${r.flu}</b></span>${r.pros != null ? `<span class="${j.prosLow ? 'fail' : ''}">アクセント <b>${r.pros}</b></span>` : ''}<span>合格 <b>${j.L.pron}</b></span></div>`;
  // お手本と自分の声は、英文のすぐ下に並べる（12/22 ユーザー「採点の画面にお手本を聞くボタンが無い」・版39。前は説明の下にあり、長いと下の段に隠れた。自分の声も同じ。版40）
  return { main: `<div class="words">${words}</div>
    <div class="row"><span class="split"><button class="btn sub" data-act="play">🔊 お手本</button><button class="btn sub car" data-act="popSpeed" aria-label="お手本の速さを選ぶ">▾</button></span><button class="btn sub" data-act="mine">▶ 自分の声</button></div>
    ${j.s5 ? starRow(j.s5) : ''}
    ${j.pass ? `<div class="praise">${esc(st.praise || '')}</div>`
      : `<div class="praise oshii">${st.tries >= 2 ? 'もう少し！' : 'おしい！'}</div>`}
    ${score}
    <div class="bub"><span class="f">🦉</span><span>${st.comment ? esc(st.comment) : '…'}</span></div>
    ${st.more && st.more.length ? `<details class="more"><summary>${p.kid ? 'もっと教えて' : 'くわしく'}（あと${st.more.length}つ）</summary><ul>${st.more.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></details>` : ''}
    ${worst.length ? `<div class="row">${worst.map((w) => `<button class="btn sub" data-say="${esc(w)}" data-slow="1">🐢 ${esc(w)} だけ</button>`).join('')}</div>` : ''}`,
    dock: askBub(st) + (j.pass ? micAgain : micBtn('🎤を押すと、もう一度聞くよ')) + nextBtn(st, j, compact) };
}
// 「次へ」：合格したかどうかに関係なく、どの画面にも同じ大きさで出す（12/21 ユーザー・版22。前は採点のあとだけ、合格しないと小さい文字）
// 合格していれば緑で「合格！」、まだなら「明日もう一度出るよ」と添える（やりとりの中では添えない）
function nextBtn(st, j, compact) {
  if (j && j.pass) return '<button class="btn green" data-act="next">⭕ 合格！ 次へ ▶</button>';
  if (st.passed) return '<button class="btn green" data-act="next">⭕ さっき合格したので次へ ▶</button>';
  return `<button class="btn sub" data-act="next">次へ ▶${compact ? '' : '<small>（言えていない言葉は、明日もう一度出るよ）</small>'}</button>`;
}
// 強く言う所（版18）：カタカナの強く・高く言う所を太字で、最後に上げる↗・下げる↘
function accLine(c) {
  const ac = accParts(c.acc); if (!ac) return '';
  const up = riseEnd(c.en);
  return `<div class="kana acc">強く言う所：${esc(ac.b)}<b>${esc(ac.s)}</b>${esc(ac.a)} ${up ? '↗' : '↘'}</div>`;
}
// お手本の英文の単語に、測った点で色をつける
function alignWords(en, words) {
  const ref = tokens(en), ws = words.filter((w) => w.err !== 'Insertion');
  const out = []; let k = 0;
  for (const t of ref) {
    let m = null;
    for (let s = k; s < Math.min(ws.length, k + 3); s++) if (norm(ws[s].w) === norm(t)) { m = ws[s]; k = s + 1; break; }
    if (!m && ws[k] && !ref.some((x) => norm(x) === norm(ws[k].w))) { m = ws[k]; k++; }
    const cls = !m || m.err === 'Omission' ? 'om' : m.acc >= 75 ? 'ok' : m.acc >= 55 ? 'mid' : 'ng';
    out.push(`<span class="w ${cls}" data-say="${esc(t.replace(/[^A-Za-z0-9']/g, ''))}" data-slow="1">${esc(t)}</span>`);
  }
  return out.join(' ');
}
function worstWords(r) {
  return r.words.filter((w) => w.err !== 'Insertion' && (w.err === 'Omission' || w.acc < 75))
    .sort((a, b) => (a.err === 'Omission' ? 0 : a.acc) - (b.err === 'Omission' ? 0 : b.acc)).slice(0, 1).map((w) => w.w);
}

// ── 聞いて選ぶ ──
function listenBody(it, p) {
  const c = cardFor(p, CARD[it.cid]);
  const hk = /en-HK/.test(it.voice);
  // 何の練習で、何をすればよいかを先に見せる（12/21 ユーザー「何て言ったかな？だけでは分からない」・版26）
  return page(`<div class="kind lis">👂 聞き取り：英語を聞いて、意味を当てよう</div>
    <button class="btn main play" data-act="lplay">🔊</button>
    <div class="note">${hk ? '香港の人の英語' : voiceName(it.voice) + 'の声'}・<button class="link inline" data-act="lslow">🐢 ゆっくり</button>・<button class="link inline" data-act="lfast">🐇 普通の速さ</button></div>
    <div class="ja">🔊で英語を聞いて、<br>合う意味を下の3つから選んでね</div>
    <div class="choices">${it.opts.map((id) => {
      const o = cardFor(p, CARD[id]);
      const cls = it.done && id === it.cid ? 'right' : it.wrong.includes(id) ? 'wrong' : '';
      return `<button class="choice ${cls}" data-pick="${id}" ${it.done ? 'disabled' : ''}><span>${o.pic}</span>${esc(o.ja)}</button>`;
    }).join('')}</div>`, it.done ? `<div class="praise">${it.wrong.length ? '正解はこれ！' : 'せいかい！ ⭐'}</div><div class="en">${esc(c.en)}</div>
      <button class="btn green" data-act="next">次へ ▶</button>`
      : `${it.wrong.length ? '<div class="note">ざんねん。もう一度聞いてみよう。</div>' : ''}${skipBtn('next')}`);
}
// 答えなくても先へ進める「次へ」（12/22 ユーザー「全てに答えないと、やりたい箇所まで進めない」・版36）。星は付かず、練習した数にも入れない
const skipBtn = (a) => `<button class="btn sub" data-act="${a}">次へ ▶<small>（答えずに進んでもいいよ）</small></button>`;

// ── やりとり ──
function talkBody(it, p) {
  const step = COURSE.find((s) => s.id === it.sid);
  const ls = talkLines(p, step), cur = ls[it.pos];
  const chat = ls.slice(0, it.pos + (cur && cur.role === 't' ? 1 : 0)).map((l, i) => l.role === 't'
    ? `<div class="them" data-say="${esc(l.en)}" data-voice="${step.partner}"><span class="face">${step.face}</span>${esc(l.en)}${it.showJa[i] ? `<i>${esc(l.ja)}</i>` : ''}</div>`
    : `<div class="me" data-say="${esc(l.card.en)}">${esc(l.card.en)}<i>${esc(l.card.ja)}</i></div>`).join('')
    + (cur && cur.role === 'm' ? `<div class="me todo">あなたの番：「${esc(cur.card.ja)}」</div>` : '');
  const tools = `<div class="tools t4"><button data-act="tagain">🔁 もう一度</button><button data-act="tslow">🐢 ゆっくり</button><button data-act="tfast">🐇 普通</button><button data-act="tja">🇯🇵 日本語だと？</button></div>`;
  let panel, dock;
  if (!cur) {
    panel = '<div class="praise">最後まで話せたね！</div>'; dock = '<button class="btn green" data-act="next">次へ ▶</button>';
  } else if (cur.role === 't') {
    panel = tools; dock = '<button class="btn" data-act="tnext">聞けたら次へ ▶</button>';
  } else {
    const cb = cardBody(it.sub, cur.card, p, true);
    panel = (it.sub.stage === 'result' ? '' : tools) + cb.main; dock = cb.dock;
  }
  return page(`<div class="talkt">💬 ${esc(step.title)}</div><div class="chat">${chat}</div><div class="spacer"></div><div class="panel">${panel}</div>`, dock, 'talk');
}
function lastThem(it, p) {
  const ls = talkLines(p, COURSE.find((s) => s.id === it.sid));
  for (let i = Math.min(it.pos, ls.length - 1); i >= 0; i--) if (ls[i].role === 't') return { i, l: ls[i] };
  return null;
}
function talkArrive() {
  const it = curItem(), p = me();
  const step = COURSE.find((s) => s.id === it.sid);
  const l = talkLines(p, step)[it.pos];
  if (l && l.role === 't') say(l.en, { voice: step.partner });
  // 自分の番：🎤 を押すのを待つ（版20。自動では聞かない）
}

// ───────── 香港の旅（12/22 ユーザーが決めた・版31） ─────────
// 到着から帰りの飛行機まで、場面の順に話す練習。中身は course.js の TOUR。見本：見本/香港の旅の見本.html
//   話してみる（talk）：聞く番（英語の文字を隠し、意味を3つから選ぶ）→ 返事の番（今のやりとりと同じ）
//   役を交代（swap）：相手の言葉を自分が言う。返事はソフトが言う（子どもは短い言葉（sw）だけ。長い言葉はソフトが言う）
//   通しで話す（through）：章の場面を続けて。途中で採点を出さず、最後にまとめて見せる
// 練習の1つ = { type:'tour', sid, mode, pos, vs（どちらの言い方を出すか）, phase:'listen'|'reply'|'swap'|'auto', opts, wrong, got, sorry, asked, chat, sub }
const TOUR = window.TOUR || { chapters: [], scenes: {} };
const tourRec = (p) => p.tour || (p.tour = { done: {}, v: {} });   // done：終わった練習（'imm.talk' など）、v：前に出した言い方
const tourMe = (p, l) => cardFor(p, CARD[typeof l.me === 'string' ? l.me : l.me[p.kid ? 'kid' : 'ad']]);
// その人に出す会話（名前が入っていないなどで返事が作れない行は飛ばす）
function tourLines(p, sid) {
  const who = p.kid ? 'kid' : 'ad';
  return TOUR.scenes[sid].lines.map((l, i) => Object.assign({ key: sid + '.' + i }, l)).filter((l) => (!l.only || l.only === who) && tourMe(p, l));
}
// どちらの言い方を出すか：ランダム。ただし、同じ言い方は3回続けない
function tourPickVar(p, l) {
  const v = tourRec(p).v, h = v[l.key] || [-1, 0];
  let c = l.en.map((_, i) => i);
  if (h[1] >= 2 && c.length > 1) c = c.filter((i) => i !== h[0]);
  const n = pick(c);
  v[l.key] = [n, n === h[0] ? h[1] + 1 : 1];
  return n;
}
function startTour(sids, mode, ch) {
  const p = me();
  const q = sids.map((sid) => ({ type: 'tour', sid, mode, pos: 0, vs: tourLines(p, sid).map((l) => (mode === 'swap' ? 0 : tourPickVar(p, l))), chat: [] })).filter((it) => it.vs.length);
  save();
  if (!q.length) return;
  go({ name: 'run', q, i: 0, ch: ch || null, title: '香港の旅', stats: { stars: 0, newOk: 0, revOk: 0, again: [], did: 0, log: [] } });
  arrive();
}
const tourCur = (it) => tourLines(me(), it.sid)[it.pos];
const tourEn = (it) => tourCur(it).en[it.vs[it.pos]];
// まだその場面のその行・その段階にいるか（声を鳴らし終わったあとに進めてよいか）
function tourStill(it, pos, phase) { return V.name === 'run' && curItem() === it && it.pos === pos && it.phase === phase; }
function tourArrive() {
  const it = curItem(), p = me(), ls = tourLines(p, it.sid), l = ls[it.pos], sc = TOUR.scenes[it.sid], pos = it.pos;
  Object.assign(it, { opts: shuffle([l.ja].concat(l.no)), wrong: [], got: false, sorry: null, asked: false, sub: freshState() });
  if (it.mode === 'swap') {
    if (p.kid && !l.sw) {
      it.phase = 'auto'; it.chat.push({ w: 'them', en: l.en[0], ja: l.ja, voice: sc.voice }); render();
      say(l.en[0], { voice: sc.voice }).then(() => { if (tourStill(it, pos, 'auto')) tourAnswer(it); });
    } else { it.phase = 'swap'; it.sub.stage = 'model'; render(); }
    prefetch(tourMe(p, l).en);
    return;
  }
  it.phase = 'listen'; render();
  say(l.en[it.vs[pos]], { voice: sc.voice }).then(() => { if (it.mode === 'through' && tourStill(it, pos, 'listen')) { it.phase = 'reply'; render(); } });
  if (ls[pos + 1]) prefetch(ls[pos + 1].en[it.vs[pos + 1]], sc.voice);
}
// 役を交代：自分の言葉に、ソフトが返事をする。鳴り終わったら次の行へ
function tourAnswer(it) {
  const c = tourMe(me(), tourCur(it)), pos = it.pos, n = it.chat.length + 1;
  it.phase = 'auto'; it.chat.push({ w: 'them', en: c.en, ja: c.ja, tr: 1 }); render();
  say(c.en).then(() => { if (tourStill(it, pos, 'auto') && it.chat.length === n) tourStep(it); });
}
// 「次へ」（通しで話すときは、採点が終わったときも）
function tourNext(it) {
  const p = me(), l = tourCur(it), sc = TOUR.scenes[it.sid];
  if (it.phase === 'auto') { if (it.chat[it.chat.length - 1].tr) tourStep(it); else tourAnswer(it); return; }
  tourSettle(it);
  if (it.phase === 'swap') { it.chat.push({ w: 'me', en: l.en[0], ja: l.ja }); tourAnswer(it); return; }
  const c = tourMe(p, l);
  if (it.mode === 'through') it.chat.push({ w: 'them', en: tourEn(it), ja: l.ja, voice: sc.voice });
  it.chat.push({ w: 'me', en: c.en, ja: c.ja });
  tourStep(it);
}
// いまの行の結果をしまう。返事が言えなかった言葉は、次の日の「今日の練習」でもう一度出す（言わずに次へ進んだときは、記録を変えない）
function tourSettle(it) {
  const st = it.sub; if (!st || st.settled || (it.phase !== 'reply' && it.phase !== 'swap')) return;
  st.settled = true;
  const p = me(), l = tourCur(it), c = it.phase === 'swap' ? { en: l.en[0], ja: l.ja } : tourMe(p, l);
  const how = st.passed ? 'ok' : st.tries ? 'ng' : 'skip';
  V.stats.log.push({ en: c.en, ja: c.ja, how, card: !!c.id });
  if (how === 'ng' && c.id) { const rec = p.cards[c.id] || { lv: 0, due: today(), n: 0 }; rec.n = (rec.n || 0) + st.tries; p.cards[c.id] = srsFail(rec); save(); }
}
function tourStep(it) {
  const p = me();
  if (it.pos + 1 < it.vs.length) { it.pos++; tourArrive(); return; }
  tourRec(p).done[it.sid + (it.mode === 'swap' ? '.swap' : '.talk')] = 1;
  V.stats.did++; markDay(p);
  if (V.i + 1 < V.q.length) { save(); V.i++; arrive(); return; }
  if (V.ch) tourRec(p).done[V.ch] = 1;
  save();
  go({ name: 'tourEnd', stats: V.stats, sid: it.sid, mode: it.mode, ch: V.ch });
}
function tourPick(it, i) {
  if (it.got || it.phase !== 'listen') return;
  stopListen();
  const p = me(), l = tourCur(it), x = it.opts[i];
  if (x === l.ja) {
    it.got = true; it.sorry = null;
    if (!it.wrong.length) { addStars(p, 1); V.stats.stars++; save(); }
    render(); sfx('ok');
  } else {
    if (!it.wrong.includes(x)) it.wrong.push(x);
    A.stopPlay(); render(); sfx('ng', () => say(tourEn(it), { voice: TOUR.scenes[it.sid].voice }));
  }
}
// 「Sorry?」と聞き返した声が Sorry? に聞こえたら、相手が別の言い方で、ゆっくり言い直す（星や記録は付けない）
async function tourSorry(rec, st, c) {
  const it = curItem();
  const here = () => target() && target().st === st;
  st.wait = true; render();
  let r;
  try { r = await assess(rec.pcm, c.en); } catch (e) { toast(e.message, 6000); st.wait = false; if (here()) render(); return; }
  st.wait = false;
  if (!here()) return;
  if (r.empty || r.pron < 40) { st.miss = (st.miss || 0) + 1; st.ask = st.miss > 2 ? 'stop' : 'sorry'; render(); return; }
  it.sorry = null; it.asked = true; it.vs[it.pos] = (it.vs[it.pos] + 1) % tourCur(it).en.length;
  render(); say(tourEn(it), { voice: TOUR.scenes[it.sid].voice, sp: 1 });
}

// ── 香港の旅の画面 ──
// 章は1つずつ開く（版33）。はじめは、いま来た場面の章か、まだ終わっていない最初の章を開いておく
const tourChapOf = (sid) => (TOUR.chapters.find((c) => c.scenes && c.scenes.includes(sid)) || {}).id;
function tourView() {
  const p = me(), d = tourRec(p).done, n = (c) => c.scenes.filter((sid) => d[sid + '.talk']).length;
  if (V.open == null) V.open = tourChapOf(V.from) || (TOUR.chapters.find((c) => c.scenes && n(c) < c.scenes.length) || TOUR.chapters[0]).id;
  const inner = (c) => (c.scenes ? `<div class="map">${c.scenes.map((sid) => {
      const s = TOUR.scenes[sid];
      return `<button class="st" data-tour="${sid}"><span class="e">${s.icon}</span><span class="n">${esc(s.title)}</span><span class="marks">💬${d[sid + '.talk'] ? '✅' : '―'}　🔄${d[sid + '.swap'] ? '✅' : '―'}</span></button>`;
    }).join('')}</div><button class="through" data-through="${c.id}">▶ ${esc(c.title.split('　')[0])}を通しで話す${d[c.id] ? ' ✅' : ''}</button>`
    : `<div class="soon">これから増えます：${esc(c.soon)}</div>`);
  // つづき：まだ「話してみる」が終わっていない最初の場面（版36）
  const nc = TOUR.chapters.find((c) => c.scenes && n(c) < c.scenes.length), nx = nc && nc.scenes.find((sid) => !d[sid + '.talk']);
  return bar('✈ 香港の旅', whoName(p), backBtn('who', '交代'), 'tr') + `<div class="body">
    <div class="note">到着から帰りの飛行機まで、場面ごとに会話する練習</div>
    ${nx ? `<button class="btn go2" data-tour="${nx}">▶ 香港の旅<small>${Object.keys(d).length ? 'つづき' : 'はじめ'}から：${esc(nc.title.split('　')[0])}　${TOUR.scenes[nx].icon} ${esc(TOUR.scenes[nx].title)}</small></button>`
      : '<div class="done">✅ 全部の場面で話せたよ！ 好きな場面をもう一度やってみよう</div>'}
    <div class="lbl">場面を選ぶ（どこからでもできるよ）</div>
    ${TOUR.chapters.map((c) => {
      const on = V.open === c.id;
      return `<div class="chapbox ${on ? 'on' : ''}"><button class="chap" data-chap="${c.id}" aria-expanded="${on}"><span class="car">${on ? '▾' : '▸'}</span><span class="n">${esc(c.title)}</span><small>${c.scenes ? `${n(c)}/${c.scenes.length}${n(c) === c.scenes.length ? ' ✅' : ''}` : 'これから'}</small></button>${on ? `<div class="chapin">${inner(c)}</div>` : ''}</div>`;
    }).join('')}
    <div class="spacer"></div>
    <div class="small center">💬 話してみる　🔄 役を交代　✅ 最後までできた</div></div>` + tabbar('tour');
}
const addrBtn = '<button class="btn yellow" data-act="addr">📍 運転手さんに見せる画面</button>';
function sceneView() {
  const s = TOUR.scenes[V.sid];
  return bar(`✈ 香港の旅：${s.icon} ${esc(s.title)}`, '', backBtn('tour'), 'tr') + `<div class="body">
    <div class="pic">${s.icon}</div><div class="tip">💡 ${esc(s.set)}</div>${s.addr ? addrBtn : ''}
    <div class="spacer"></div>
    <button class="btn main" data-act="tourTalk">💬 話してみる<small>${esc(s.who)}の英語を聞いて、返事をする</small></button>
    <button class="btn sub" data-act="tourSwap">🔄 役を交代<small>自分が${esc(s.who)}になって、話しかける</small></button></div>${V.addr ? addrView() : ''}`;
}
// タクシーの運転手さんに見せる画面（ホテル名と住所は設定の「旅の予定」から。公開しているので、ここには書かない）
function addrView() {
  const t = S.settings.trip, on = t.hotel || t.addr;
  return `<div class="showaddr" data-act="addrOff">${on ? `<div lang="zh-HK"><div class="zh">請去這間酒店，唔該。</div><div class="nm">${esc(t.hotel)}</div><div class="ad">${esc(t.addr)}</div></div>
    <div class="note">（このホテルまでお願いします）<br>画面を押すと戻ります</div>`
    : '<div class="ja">ホテルの名前と住所が、まだ入っていません</div><div class="note">「⚙ おとなの設定」の「旅の予定」に入れると、ここに大きく出ます。<br>画面を押すと戻ります</div>'}</div>`;
}
function tourBody(it, p) {
  const s = TOUR.scenes[it.sid], l = tourCur(it), st = it.sub, th = it.mode === 'through';
  const bub = (m) => `<div class="${m.w}" data-say="${esc(m.en)}" ${m.voice ? `data-voice="${m.voice}"` : ''}>${m.w === 'them' ? `<span class="face">${m.tr ? '🧳' : s.face}</span>` : ''}${esc(m.en)}<i>${esc(m.ja)}</i></div>`;
  let chat = it.chat.map(bub).join(''), panel, dock;
  if (it.phase === 'listen' || it.phase === 'reply') {
    if (it.asked) chat += '<div class="me">Sorry?<i>もう一回言って？</i></div>';
    chat += it.got || (it.phase === 'reply' && !th) ? bub({ w: 'them', en: tourEn(it), ja: l.ja, voice: s.voice })
      : `<div class="them hid" data-act="tagain"><span class="face">${s.face}</span>🔊 ……（よく聞いてね）</div>`;
  }
  const tools = '<div class="tools"><button data-act="tagain">🔁 もう一度</button><button data-act="tslow">🐢 ゆっくり</button><button data-act="tfast">🐇 普通の速さ</button></div>';
  const addr = l.addr ? addrBtn : '';
  if (it.phase === 'listen' && th) {
    panel = '<div class="kind lis">👂 聞く番</div><div class="note">相手が話しているよ…</div>'; dock = '<button class="btn sub" data-act="treply">返事をする ▶</button>';
  } else if (it.phase === 'listen') {
    panel = `<div class="kind lis">👂 聞く番：何と言われたかな？</div>${tools}
      <div class="choices">${it.opts.map((x, i) => `<button class="choice ${it.got && x === l.ja ? 'right' : it.wrong.includes(x) ? 'wrong' : ''}" data-pick="${i}" ${it.got ? 'disabled' : ''}>${esc(x)}</button>`).join('')}</div>`;
    dock = `${it.got ? `<div class="praise">${it.wrong.length ? '正解はこれ！' : 'せいかい！ ⭐'}</div><button class="btn green" data-act="treply">返事をする ▶</button>`
        : `${it.wrong.length ? '<div class="note">ざんねん。もう一度聞いてみよう。</div>' : ''}${it.sorry ? (it.sorry.wait ? '<div class="note big">聞き取っているよ…</div>' : askBub(it.sorry) + micBtn('🎤を押して「Sorry?」と言ってね'))
          : '<button class="btn sub" data-act="tsorry">🎤 「Sorry?」と聞き返す<small>相手が、別の言い方でゆっくり言い直すよ</small></button>'}${skipBtn('treply')}`}`;
  } else if (it.phase === 'reply' && th) {
    const c = tourMe(p, l);
    const wait = st.stage === 'result';
    dock = wait ? '' : askBub(st) + micBtn('🎤を押して返事をしてね') + nextBtn(st, null, true);
    panel = '<div class="kind rep">💬 返事の番</div>' + (wait ? '<div class="note big">聞き取っているよ…</div>'
      : `${tools}${addr}${st.hint ? `<div class="ja">「${esc(c.ja)}」</div>${st.hint > 1 ? `<div class="hintbox">${esc(maskEn(c.en))}</div>` : '<button class="link" data-act="hint2">💡 ヒント（英語の最初の文字）</button>'}`
        : '<button class="link" data-act="hint">何と言えばいい？</button>'}`);
  } else if (it.phase === 'reply') {
    const cb = cardBody(st, tourMe(p, l), p, true);
    panel = `<div class="kind rep">💬 返事の番</div>${st.stage === 'result' ? '' : addr}${cb.main}`; dock = cb.dock;
  } else if (it.phase === 'swap') {
    const cb = cardBody(st, target().c, p, true);
    panel = `<div class="kind swp">🔄 あなたが${esc(s.who)}：話しかけよう</div>${cb.main}`; dock = cb.dock;
  } else { panel = '<div class="note">相手が話しているよ…</div>'; dock = '<button class="btn sub" data-act="next">次へ ▶</button>'; }
  return page(`<div class="talkt tr">${{ talk: '💬 話してみる', swap: '🔄 役を交代', through: '▶ 通しで話す' }[it.mode]}</div><div class="chat">${chat}</div><div class="spacer"></div><div class="panel">${panel}</div>`, dock, 'talk') + (V.addr ? addrView() : '');
}
function tourEndView() {
  const st = V.stats, ok = st.log.filter((x) => x.how === 'ok').length, s = TOUR.scenes[V.sid], ch = V.ch && TOUR.chapters.find((c) => c.id === V.ch);
  const again = st.log.some((x) => x.how === 'ng' && x.card), swap = !ch && V.mode === 'talk';
  return bar(ch ? `${esc(ch.title.split('　')[0])}を通しで おわり` : `${s.icon} ${esc(s.title)} おわり`, '', '', 'tr') + `<div class="body">
    <div class="pic">${ch ? '🎉' : s.icon}</div><div class="praise">${ch ? esc(ch.end) : '最後まで話せたね！'}</div>
    <div class="stat"><div>言えた言葉<b>${ok} / ${st.log.length}</b></div><div>もらった星<b>⭐ ${starNum(st.stars)}</b></div></div>
    ${st.log.map((x) => `<div class="res" data-say="${esc(x.en)}"><span>${{ ok: '⭕', ng: '🔁', skip: '―' }[x.how]}</span><span><b>${esc(x.en)}</b><small>${esc(x.ja)}</small></span><span>🔊</span></div>`).join('')}
    ${again ? '<div class="tip">🔁 の言葉は、明日の「📘 言葉の練習」でもう一度出るよ。</div>' : ''}
    <div class="spacer"></div>
    ${swap ? '<button class="btn main" data-act="tourSwap">🔄 次は、役を交代してみよう</button>' : ''}
    <button class="btn ${swap ? 'sub' : 'main'}" data-act="tour">香港の旅へもどる</button></div>`;
}

// ── 終わり ──
function endView() {
  const p = me(), s = V.stats;
  return bar('今日の練習 おわり') + `<div class="body">
    <div class="pic">🎉</div>
    <div class="praise">${pick(['今日もがんばったね！', 'よくがんばりました！', 'すばらしい！'])}</div>
    <div class="stat"><div>今日の星<b>⭐ ${starNum((p.days[today()] || {}).stars)}</b></div><div>続けて<b>🔥 ${streak(p)}日</b></div></div>
    ${p.kid && V.arr && V.arr.length ? arrBox(p, V.arr) + '<button class="btn yellow" data-act="road">🎲 すごろくを見る</button>' : ''}
    <div class="tip">${s.newOk ? `新しく覚えた言葉：${s.newOk}個<br>` : ''}${s.revOk ? `おさらいできた言葉：${s.revOk}個<br>` : ''}
      ${s.again.length ? `明日もう一度：<b>${esc(s.again.slice(0, 3).join(' / '))}</b>${s.again.length > 3 ? ` ほか${s.again.length - 3}個` : ''}` : 'みんな言えたね！'}</div>
    <div class="spacer"></div>
    <button class="btn main" data-act="home">ホームへ</button>
  </div>`;
}

// ── 香港めぐりすごろく（子どもだけ。12/21 ユーザーが選んだ・版28） ──
// 星の合計が ROAD_STEP の倍数に届くたびに1マス進む。星は使ってもへらない。今までの星も数える
const ROAD = window.ROAD || [], ROAD_STEP = 120;
const starNum = (n) => { n = Math.round((n || 0) * 2) / 2; const w = Math.floor(n); return n % 1 ? `${w || ''}½` : String(w); };
const roadPos = (p) => Math.min(ROAD.length - 1, Math.floor((p.stars || 0) / ROAD_STEP));
// 「着いた！」をまだ見せていないマス（ホームか、練習おわりの画面に来たとき1回だけ）
function takeArrivals(p) {
  if (!p.kid || !ROAD.length) return [];
  const pos = roadPos(p), from = p.road == null ? -1 : p.road;
  if (pos <= from) return [];
  p.road = pos; save();
  const r = []; for (let i = from + 1; i <= pos; i++) r.push(i);
  return r;
}
function spotSay(p, i) {
  const c = cardFor(p, CARD[ROAD[i].say]);
  return c ? `<div class="rd-say">🗣 ここで使える英語：<b>${esc(c.en)}</b>（${esc(c.ja)}）<button data-say="${esc(c.en)}">🔊</button></div>` : '';
}
function spotInfo(p, i) {
  const s = ROAD[i];
  return `<div class="rd-gift"><span class="e">${s.gift.e}</span><span>おみやげ：<b>${esc(s.gift.n)}</b></span></div>
    <div class="rd-fact">💡 ${esc(s.fact)}</div>${spotSay(p, i)}`;
}
// 着いたマスのお知らせ（いちばん新しいマスをくわしく、ほかは名前だけ）
function arrBox(p, list) {
  const i = list[list.length - 1], s = ROAD[i];
  const tt = i === ROAD.length - 1 ? '🎉 ゴール！<br>出発の準備OK！' : `${i === 0 ? '香港めぐり スタート！<br>' : ''}${esc(s.name)}に着いた！`;
  const others = list.slice(0, -1).map((k) => `${ROAD[k].icon} ${esc(ROAD[k].name)}`).join('・');
  return `<div class="rd-arr"><div class="rd-pic">${s.icon}</div><div class="rd-tt">${tt}</div>
    ${spotInfo(p, i)}${others ? `<div class="note">ほかにも着いたよ：${others}</div>` : ''}</div>`;
}
// ホームの「すごろく」（押すと地図）
function roadCard(p) {
  if (!ROAD.length) return '';
  const pos = roadPos(p), goal = pos >= ROAD.length - 1;
  const a = Math.max(0, Math.min(pos - 1, ROAD.length - 5));
  let strip = '';
  for (let i = a; i < Math.min(ROAD.length, a + 5); i++) {
    strip += `${i > a ? '<i></i>' : ''}<span class="${i < pos ? 'd' : i === pos ? 'd now' : 'l'}">${ROAD[i].icon}</span>`;
  }
  const left = starNum((pos + 1) * ROAD_STEP - (p.stars || 0));
  return `<button class="rd-card" data-act="road"><div>🎲 すごろく　<b>いま：${ROAD[pos].icon} ${esc(ROAD[pos].name)}</b></div>
    <div class="rd-strip">${strip}</div>
    <small>${goal ? '🏅 ゴールしたよ！ 地図を押すと、おみやげを見られるよ' : `次の ${ROAD[pos + 1].icon} ${esc(ROAD[pos + 1].name)}まで、あと <b>${left}⭐</b>`}</small></button>`;
}
function roadView() {
  const p = me(), pos = roadPos(p);
  return bar(`🎲 香港めぐりすごろく　${pos + 1}/${ROAD.length}`, '', backBtn()) + `<div class="body rd-body">
    <div class="note">⭐が${ROAD_STEP}こたまるたびに、1マス進むよ。着いたマスを押すと、おみやげと豆知識が見られるよ。</div>
    ${ROAD.map((s, i) => {
      const done = i <= pos, open = done && V.open === i;
      const right = i === pos ? '🧒 いまここ' : i === pos + 1 ? `あと${starNum((pos + 1) * ROAD_STEP - (p.stars || 0))}⭐` : done ? s.gift.e : '';
      return `${i ? `<div class="rd-line ${done ? '' : 'l'}"></div>` : ''}<div class="rd-spot ${done ? '' : 'l'} ${i === pos ? 'now' : ''}" ${done ? `data-spot="${i}"` : ''}>
        <span class="c">${s.icon}</span><span class="n">${esc(s.name)}</span><small>${right}</small></div>
        ${open ? `<div class="rd-open">${spotInfo(p, i)}</div>` : ''}`;
    }).join('')}
  </div>`;
}

// ── 旅行中に使う ──
function tripView() {
  const p = me(), sc = V.scene || 'eat';
  const cards = Object.values(CARD).filter((c) => c.trip === sc).map((c) => cardFor(p, c)).filter(Boolean);
  if (V.big) {
    const c = cardFor(p, CARD[V.big]);
    return `<div class="bigshow" data-act="closeBig"><div class="bigen">${esc(c.en)}</div><div class="bigja">${esc(c.ja)}</div>
      <div class="row"><button class="btn main" data-say="${esc(c.en)}">🔊 鳴らす</button></div><div class="note">画面を押すと戻ります</div></div>`;
  }
  return bar('🧳 旅行中に使う', '', backBtn('who', '交代'), 'us') + `<div class="body">
    <div class="note">練習ではなく、香港で本当に使うときの画面</div>
    <div class="tabs">${Object.entries(window.TRIP).map(([k, n]) => `<button data-scene="${k}" class="${k === sc ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="note">🔊 で声を鳴らして、相手に聞かせられます。英語を押すと大きな字で見せられます。</div>
    ${cards.map((c) => `<div class="phrase"><button class="x" data-big="${c.id}"><b>${esc(c.en)}</b><span>${c.pic} ${esc(c.ja)}</span></button><button class="s" data-say="${esc(c.en)}">🔊</button></div>`).join('')}
    <div class="spacer"></div>
    <button class="btn sub" data-act="saveVoices">📥 声をこの機器に保存する（電波がないときのため）</button>
  </div>` + tabbar('trip');
}

// ── おとなの設定 ──
function settingsView() {
  const s = S.settings;
  return bar('⚙ おとなの設定', '', backBtn(me() ? 'home' : 'who')) + `<div class="body">
    <div class="card"><h3>👥 練習する人</h3>
      ${S.people.map((p) => `<button class="it" data-edit="${p.id}"><span>${esc(p.icon)} ${esc(p.name)}</span><small>${p.kid ? '子ども' : 'おとな'}・判定：${(LEVELS[p.level] || LEVELS.easy).name}・⭐${starNum(p.stars)}</small></button>`).join('')}
      <button class="btn sub" data-act="addPerson">＋ 練習する人を増やす</button>
    </div>
    <div class="card"><h3>✈ 出発の日</h3><input type="date" id="depart" value="${esc(s.depart)}"></div>
    <div class="card"><h3>🧳 旅の予定</h3>
      <div class="small">「香港の旅」の会話と、「言葉の練習」の旅の言葉に入ります。この機器の中だけに保存します。</div>
      <div class="row"><div><div class="lbl">香港にいる日数（2〜14）</div><input type="number" id="tdays" value="${esc(s.trip.days)}" min="2" max="14" inputmode="numeric"></div>
        <div><div class="lbl">荷物の数（1〜9）</div><input type="number" id="tbags" value="${esc(s.trip.bags)}" min="1" max="9" inputmode="numeric"></div></div>
      <div class="lbl">ホテルの名前（香港での漢字の名前。タクシーで見せます）</div><input type="text" id="thotel" value="${esc(s.trip.hotel)}" autocomplete="off">
      <div class="lbl">ホテルの住所（漢字で）</div><input type="text" id="taddr" value="${esc(s.trip.addr)}" autocomplete="off">
    </div>
    <div class="card"><h3>🔊 Azure（お手本の声と発音の判定）</h3>
      <div class="lbl">キー</div><input type="password" id="azureKey" value="${esc(s.azureKey)}" autocomplete="off">
      <div class="lbl">地域（例：japaneast）</div><input type="text" id="azureRegion" value="${esc(s.azureRegion)}" autocomplete="off">
      <div class="lbl">お手本の声</div>
      <select id="voice">${VOICES.map(([v, n]) => `<option value="${v}" ${s.voice === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="btn sub" data-act="testAzure">声を試す</button>
      <div class="small">聞いて選ぶ練習では、香港の人の英語の声もまぜます。お店の人とのやりとりの相手も香港の人の声です。</div>
    </div>
    <div class="card"><h3>📱 ほかの機器へ移す</h3>
      <div class="small">記録は機器ごと（ホーム画面のアイコンと Safari でも別）に保存されます。「写す」→ もう1台の同じ所に貼りつけて「取り込む」。取り込むと、その機器の記録は置きかわります。</div>
      <label class="small"><input type="checkbox" id="withKeys"> キーも一緒に写す（自分の機器どうしのときだけ）</label>
      <div class="row"><button class="btn sub" data-act="export">写す</button><button class="btn sub" data-act="import">取り込む</button></div>
      <textarea id="xfer" placeholder="ここに貼りつけて「取り込む」"></textarea>
    </div>
    <button class="btn" data-act="saveSettings">保存して戻る</button>
    <div class="small center">「音の練習」の1つの音だけの声の一部：<a href="https://freesound.org/people/margo_heston/packs/12249/" target="_blank" rel="noopener">English Phonemes</a>（margo_heston さん）・<a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noopener">CC BY-NC 4.0</a>・雑音と長さを整えて使用</div>
    <div class="small center">版：${VERSION}</div>
  </div>`;
}
const ICONS = ['🧒', '👦', '👧', '🧑', '👩', '👨', '🐼', '🐯', '🐶', '🐱'];
function personView() {
  const p = S.people.find((x) => x.id === V.pid) || newPerson({ kid: V.kid != null ? V.kid : true });   // 新しい人は、保存される厳しさ・アイコンを見せる（版29）
  const kid = V.kid != null ? V.kid : p.kid;
  return bar(V.pid ? '練習する人を直す' : '練習する人を作る', '', backBtn(V.from || 'settings')) + `<div class="body">
    <div class="lbl">呼び名（画面に出る名前）</div><input type="text" id="pname" value="${esc(p.name)}" placeholder="例：はなこ">
    <div class="lbl">アイコン</div>
    <div class="icons">${ICONS.map((i) => `<button data-icon="${i}" class="${(V.icon || p.icon) === i ? 'on' : ''}">${i}</button>`).join('')}</div>
    <div class="lbl">英語での名前（ローマ字。「I'm 〜.」の文に入ります）</div><input type="text" id="pen" value="${esc(p.en)}" placeholder="例：Hanako" autocapitalize="words">
    <div class="lbl">年齢（「I'm 〜.」の文に入ります）</div><input type="number" id="page" value="${esc(p.age)}" min="1" max="99" inputmode="numeric">
    <div class="lbl">画面の説明</div>
    <div class="seg"><button data-kid="1" class="${kid ? 'on' : ''}">子ども向け</button><button data-kid="0" class="${kid ? '' : 'on'}">おとな向け（点数も出す）</button></div>
    <div class="lbl">判定の厳しさ</div>
    <div class="seg">${Object.entries(LEVELS).map(([k, L]) => `<button data-level="${k}" class="${(V.level || p.level) === k ? 'on' : ''}">${L.name}</button>`).join('')}</div>
    <button class="btn" data-act="savePerson">保存</button>
    ${V.pid ? `<button class="btn sub" data-act="resetStars" data-sure="0">⭐ 星の数を0に戻す（いま ⭐${starNum(p.stars)}）</button>
      <div class="small">${p.kid ? '「香港めぐりすごろく」も最初のマスに戻ります。' : ''}覚えた言葉・続けた日数・「香港の旅」の✅は残ります。</div>
      <button class="btn sub" data-act="resetPerson" data-sure="0">記録を消して最初から</button><button class="btn sub red" data-act="delPerson" data-sure="0">この人を消す</button>` : ''}
  </div>`;
}

// ───────── 🔤 音の練習（フォニックス・12/23 ユーザー・版42。中身は sounds.js） ─────────
// 香港・旅行とは切り離した、純粋な英語の発音練習（アメリカ英語）。2つある：
//  ・🎵 A〜Zのリズム練習：リズムに合わせて聞く番・言う番をくり返す（rset → rhythm → rend → sndWord）。リズム中はマイクも採点も使わず、星も付けない
//  ・🔤 2文字の音など：1つの音を7画面で（lesson。音を知る・聞き分け3問・つなげて読む・言ってみる・文の中で言う → sndEnd）
// 人の記録 snd = {az: {まとまりの番号: 日付}, ls: {音のid: {d: 日付, ok: 言えた, due: もう一度出す日}}}
const PHONES = window.PHONES || {}, LETTERS = window.LETTERS || {}, LETTER_SETS = window.LETTER_SETS || [], LESSONS = window.LESSONS || [], MOUTHS = window.MOUTHS || {};
const LESSON = {}; for (const g of LESSONS) for (const l of g.items) LESSON[l.id] = l;
const sndRec = (p) => { p.snd = p.snd || {}; p.snd.az = p.snd.az || {}; p.snd.ls = p.snd.ls || {}; return p.snd; };
const usVoice = () => (/^en-US/.test(S.settings.voice) ? S.settings.voice : 'en-US-JennyNeural');   // 発音記号の指定と採点はアメリカ英語なので、お手本もそろえる
const HEAR_V = [['en-US-JennyNeural', '女性'], ['en-US-GuyNeural', '男性'], ['en-US-AnaNeural', '子ども']];   // 聞き分けは、1問ごとに違う人の声
const plain = (w) => w.replace(/[[\]]/g, '');
const hlw = (w) => esc(w).replace(/\[(.+?)\]/g, '<span class="hl">$1</span>');
const sayAt = (w, slow) => `data-say="${esc(plain(w))}" data-voice="${usVoice()}"${slow ? ' data-slow="1"' : ''}`;

// ── 1つの音だけの声 ──
// Azure の声の、前後の静かな所を切り、大きさをそろえる（拍にぴったり合わせるため）。max（秒）より長い分は切る
// 単語の終わりの、息だけの音（hiss）か鼻の音（nasal）の始まる所。声のある所は波がなめらか（r が小さい）、息の音は細かい（r が大きい）。鼻の音は母音よりなめらか
function tailAt(d, sr, cut) {
  const w = Math.floor(sr * 0.01), k = sr / 24000, f = [];
  for (let i = 1; i + w <= d.length; i += w) { let q = 0, u = 0; for (let j = 0; j < w; j++) { q += d[i + j] ** 2; u += (d[i + j] - d[i + j - 1]) ** 2; } f.push({ i, e: Math.sqrt(q / w), r: k * Math.sqrt(u / (q + 1e-12)) }); }
  const pk = Math.max(...f.filter((x) => x.r < 0.4).map((x) => x.e)), v = f.filter((x) => x.r < 0.4 && x.e > pk * 0.02); if (!v.length) return -1;
  if (cut === 'hiss') {   // 母音のあとの、いちばん大きい息の音から前へさかのぼり、声が残っている所の次から
    const p = f.findIndex((x) => x.e === pk), h = f.slice(p).filter((x) => x.r > 0.6); if (!h.length) return -1;
    let k = f.indexOf(h.reduce((m, x) => (x.e > m.e ? x : m))); while (k > p && !(f[k].r < 0.4 && f[k].e > pk * 0.004)) k--;
    return f[k].i + w;
  }
  const loud = v.filter((x) => x.e > pk * 0.1), top = Math.max(...loud.map((x) => x.r)) * 0.6, last = loud.filter((x) => x.r >= top).pop();
  return last.i + w;
}
// cut：'vowel'＝始めの母音だけにする（いちばん大きい所のあと、次の子音で息が止まって静かになる所で切る）、'hiss'・'nasal'＝終わりの音だけにする
function trimBuf(buf, max, cut) {
  let d = buf.getChannelData(0); const sr = buf.sampleRate;
  if (cut === 'hiss' || cut === 'nasal') { const t = tailAt(d, sr, cut); if (t < 0 || t > d.length - sr * 0.08) return null; d = d.subarray(t); } let pk = 0;
  for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
  if (pk < 0.004) return null;   // ほとんど鳴っていない
  let a = 0, z = d.length - 1; while (Math.abs(d[a]) < pk * 0.04) a++; while (Math.abs(d[z]) < pk * 0.03) z--;
  a = Math.max(0, a - Math.floor(sr * 0.004));
  if (cut === 'vowel') {
    const w = Math.floor(sr * 0.01), e = []; for (let i = a; i + w <= z; i += w) { let q = 0; for (let k = 0; k < w; k++) q += d[i + k] * d[i + k]; e.push(Math.sqrt(q / w)); }
    let k = e.indexOf(Math.max(...e.slice(0, 40))); const top = e[k]; while (k < e.length && e[k] > top * 0.18) k++;
    z = Math.min(z, a + k * w);
  }
  const n = Math.min(z - a + 1, Math.floor(sr * (max || 9))); if (n < sr * (cut ? 0.08 : 0.02)) return null;
  const out = A.unlock().createBuffer(1, n, sr), o = out.getChannelData(0), f = Math.min(Math.floor(sr * 0.03), n >> 1), g = Math.min(8, 0.95 / pk);
  for (let i = 0; i < n; i++) o[i] = d[a + i] * g * Math.min(1, (n - i) / f, cut === 'nasal' ? i / f : 1);
  return out;
}
const sndBufs = new Map();
function demoBuf(f) { const c = A.unlock(), b = c.createBuffer(1, Math.floor(c.sampleRate * 0.2), c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(i / c.sampleRate * 6.283 * f); return b; }
async function cutBuf(text, max, sp, cut) {
  const v = usVoice(), key = [v, sp || 0, cut || '', text].join('|');
  if (sndBufs.has(key)) return sndBufs.get(key);
  const b = DEMO ? demoBuf(440) : trimBuf(await voiceBuf(text, sp || 0, v), max, cut);
  if (b) sndBufs.set(key, b);
  return b;
}
// 1つの音だけの声：Azure に短い言葉を読ませて、必要な所だけを使う（sounds.js の PHONES）
async function phoneBuf(name) {
  const ph = PHONES[name];
  if (ph.say) { const b = await cutBuf(ph.say, ph.max, ph.sp, ph.cut); if (b || !ph.file) return b; }   // うまく取り出せなければ、録音で
  if (!sndBufs.has(ph.file)) {
    let ab; try { const res = await fetch(`${ph.file}?v=${MY_V}`); if (!res.ok) throw 0; ab = await res.arrayBuffer(); } catch (e) { throw new Error('音を読み込めませんでした。ネットにつながっているか確かめてください'); }
    sndBufs.set(ph.file, await decode(ab));
  }
  return sndBufs.get(ph.file);
}
async function playPhone(name) {
  A.unlock(); const seq = ++A.seq, b = await phoneBuf(name);
  if (seq !== A.seq || !b) return;
  if (A.ctx.state !== 'running') { await A.wake(1500); if (seq !== A.seq) return; }
  A.play(b);
}

// ── 採点：今日の音を中心に見る ──
// 印（[ ]）の付いた単語の中から、今日の音の点を探す。返す物：単語ごとの {t: 印つきの文字, w: 測った単語, s: 今日の音の点（無ければ null）, bad: いちばん弱い音, rest: ほかの音の点}
function soundWords(r, c) {
  return tokens(c.w).map((t, i) => {
    const w = r.words[i] || { acc: 0, err: 'Omission', ph: [] }, ph = w.ph || [];
    if (!t.includes('[') || w.err === 'Omission') return { t, w, s: t.includes('[') ? 0 : null, rest: w.acc };
    const at = []; for (let k = 0; k + c.ph.length <= ph.length; k++) if (c.ph.every((x, n) => phKey(ph[k + n].p) === phKey(x))) at.push(k);
    if (!at.length) return { t, w, s: w.acc, rest: w.acc };   // 音の分け方が違ったときは、単語の点で見る
    const k = /\]\W*$/.test(t) && t[0] !== '[' ? at[at.length - 1] : at[0], hit = ph.slice(k, k + c.ph.length), others = ph.filter((x) => !hit.includes(x));
    const bad = hit.reduce((a, b) => (b.acc < a.acc ? b : a));
    return { t, w, s: bad.acc, bad, rest: others.length ? Math.round(others.reduce((a, x) => a + x.acc, 0) / others.length) : bad.acc };
  });
}
function soundJudge(r, p, c) {
  const L = LEVELS[p.level] || LEVELS.easy, ws = soundWords(r, c), hit = ws.filter((x) => x.s != null);
  const snd = Math.round(hit.reduce((a, x) => a + x.s, 0) / hit.length), low = hit.reduce((a, b) => (b.s < a.s ? b : a));
  const min = Math.min(...ws.map((x) => (x.w.err === 'Omission' ? 0 : x.w.acc))), pt = snd * 0.6 + r.acc * 0.4;
  const pass = snd >= L.pron && min >= L.word;
  return { pass, min, L, ws, snd, low, stars: !pass ? 0 : pt >= 88 ? 3 : pt >= L.pron + 15 ? 2 : 1, s5: Math.min(5, Math.max(0.5, Math.round(pt / 10) / 2)) };
}
// 直す所は、今日の音の1つだけを言う（おとなの「くわしく」には、ほかの音も出す）
function soundComment(r, j, c, kid) {
  const om = j.ws.find((x) => x.w.err === 'Omission'), x = j.low, b = x.bad, name = `「${c.name}」`;
  let s;
  if (om) s = kid ? `「${plain(om.t).replace(/[^A-Za-z']/g, '')}」が聞こえなかったよ。飛ばさずに言ってみよう。` : `「${plain(om.t).replace(/[^A-Za-z']/g, '')}」が聞こえませんでした。飛ばさずに言ってみましょう。`;
  else if (j.snd < 75 || j.snd < j.L.pron) {
    const top = b && b.alt && b.alt[0] ? b.alt[0].split(':')[0] : '', heard = top && phKey(top) !== phKey(b.p) ? phName(top) : '', t = b && PH[phKey(b.p)];
    const how = t ? (kid ? t.kid : t.tip) : (kid ? 'お手本をよく聞いて、口の形をまねしよう。' : 'お手本をよく聞いて、口の形をまねしましょう。');
    s = kid ? (j.pass ? '上手！ もっと良くするなら：' : '') + (heard ? `${name}の音が、${heard} に近く聞こえたよ。` : `${name}の音をがんばろう。`) + how
      : (j.pass ? 'よくできました！ もっと良くするなら：' : '') + (heard ? `${name}の音が、${heard} に近く聞こえました（${x.s}点）。` : `${name}の音が弱いです（${x.s}点）。`) + how;
  } else if (!j.pass) s = kid ? `${name}の音は言えているよ。今度は、言葉ぜんぶをお手本に近づけよう。` : `${name}の音は言えています。単語全体を、お手本に近づけましょう。`;
  else s = kid ? `${name}の音が、きれいに出ていたよ！` : `${name}の音が、きれいに出ていました。`;
  const more = kid ? [] : problems(r).filter((q) => q.kind === 'ph' && !c.ph.some((y) => phKey(y) === phKey(q.p.p))).slice(0, 4).map((q) => `「${q.w}」の ${phName(q.p.p)} の音（${q.p.acc}点）：${(PH[phKey(q.p.p)] || {}).tip || 'お手本をゆっくり聞いて、まねしましょう。'}`);
  return { comment: s, words: [], more };
}
const markCls = (n) => (n >= 75 ? 'ok' : n >= 55 ? 'mid' : 'ng');
const soundMarks = (ws) => ws.map((x) => `<span class="w" ${sayAt(x.t.replace(/[^A-Za-z'[\]]/g, ''), true)}>${x.w.err === 'Omission' ? `<span class="om">${esc(plain(x.t))}</span>`
  : x.t.split(/(\[.+?\])/).filter(Boolean).map((s) => (s[0] === '[' ? `<span class="${markCls(x.s)}">${esc(plain(s))}</span>` : `<span class="${markCls(x.rest)}">${esc(s)}</span>`)).join('')}</span>`).join(' ');

// ── ホーム（🔤 音の練習のタブ） ──
// 「▶ 音の練習」で始める物：言えなくて日が来た音 → まだの A〜Z → まだの音 → いちばん前にやった音
function sndNextUp(p) {
  const rc = sndRec(p), t = today(), ids = Object.keys(LESSON);
  const due = ids.find((id) => rc.ls[id] && rc.ls[id].due && rc.ls[id].due <= t); if (due) return { id: due, again: true };
  const i = LETTER_SETS.findIndex((x, k) => !rc.az[k]); if (i >= 0) return { az: i };
  const nw = ids.find((id) => !rc.ls[id] || (!rc.ls[id].ok && !rc.ls[id].due));
  return { id: nw || ids.slice().sort((a, b) => ((rc.ls[a].d || '') < (rc.ls[b].d || '') ? -1 : 1))[0] };
}
function soundView() {
  const p = me(), rc = sndRec(p), up = sndNextUp(p), l = up.id && LESSON[up.id];
  if (V.open == null) V.open = l ? LESSONS.findIndex((g) => g.items.includes(l)) : 0;
  const sub = l ? `${up.again ? '🔁 もう一度' : '今日の音'}：${l.t}「${l.k.replace(/[「」]/g, '')}」` : `今日の音：🎵 ${LETTER_SETS[up.az][0]} のリズム練習・約${rMin(LETTER_SETS[up.az][1].split(''))}`;
  const mark = (id) => { const x = rc.ls[id]; return x && x.due ? '🔁 ' : x && x.ok ? '✅ ' : ''; };
  return bar('🔤 音の練習', whoName(p), backBtn('who', '交代'), 'sd') + `<div class="body">
    ${hasAzure() ? '' : '<div class="hint">おとなの方へ：「⚙ おとなの設定」で Azure のキーを入れると、お手本の声と発音の判定が使えます。</div>'}
    <button class="btn main" data-s="up">▶ 音の練習<small>${esc(sub)}</small></button>
    <div class="lbl">🎵 A〜Zをリズムで練習</div>
    <div class="snds">${LETTER_SETS.map(([t], i) => `<button class="${up.az === i ? 'now' : ''}" data-s="az:${i}">${t}<small>${rc.az[i] ? '✅' : '―'}</small></button>`).join('')}</div>
    <div class="lbl">🔤 2文字の音など（どこからでもできるよ）</div>
    ${LESSONS.map((g, i) => `<div class="chapbox"><button class="chap" data-s="open:${i}" aria-expanded="${V.open === i}"><span class="car">${V.open === i ? '▾' : '▸'}</span><span class="n">${i + 1}　${g.title}</span><small>${g.items.filter((x) => (rc.ls[x.id] || {}).ok).length}/${g.items.length}</small></button>
      ${V.open === i ? `<div class="chapin"><div class="snds">${g.items.map((x) => `<button class="${up.id === x.id ? 'now' : ''}" data-s="lesson:${x.id}">${x.t}<small>${mark(x.id)}${esc(i === 2 ? x.pairs[0].map((q) => q[0]).join(' / ') : i === 1 ? plain(x.ex[0][0]) : x.short || x.k.replace(/（.*/, ''))}</small></button>`).join('')}</div></div>` : ''}</div>`).join('')}
  </div>` + tabbar('sound');
}

// ── 🔤 2文字の音など：1つの音を7画面で ──
const lsCard = (l, x) => ({ w: x.w, en: plain(x.w), pic: x.pic, ja: x.ja, tip: x.tip, name: l.m[0][1], snd: l.snd, ph: l.ph, m: l.m });
const azCard = (L) => { const z = LETTERS[L]; return { w: z.w, en: plain(z.w), pic: z.pic, ja: z.ja, tip: z.tip, name: L.toLowerCase(), snd: z.snd, ph: z.ph }; };
function startLesson(id) {
  const l = LESSON[id];
  go({ name: 'lesson', id, i: 0, on: {}, join: false, hq: l.pairs.map((o, i) => ({ o, a: Math.random() < 0.5 ? 0 : 1, v: i, wrong: false, done: false })), sub: null, card: null, stats: { stars: 0, did: 0 } });
}
function lessonStep(i) {
  const l = LESSON[V.id]; A.stopPlay(); V.i = i;
  V.sub = i >= 5 ? freshState({ stage: 'model' }) : null; V.card = i === 5 ? lsCard(l, l.w) : i === 6 ? lsCard(l, l.s) : null;
  render();
  if (i >= 1 && i <= 3) hearSay();   // 聞き分けは、来たとき1回だけ鳴らす（「言葉の練習」の聞いて選ぶと同じ）
}
const hearSay = (sp) => { const q = V.hq[V.i - 1]; if (hasAzure()) say(q.o[q.a][0], { voice: HEAR_V[q.v][0], sp: sp || 0 }); };
// 練習した分を記録する。leave：言えないまま先へ進んだ（この音は、明日もう一度出す）
function settleSnd(leave) {
  const st = V.sub, p = me(); if (!st || st.saved || (!leave && !st.tries)) return;
  st.saved = true;
  if (st.tries) { V.stats.did++; markDay(p); }
  if (V.name === 'lesson' && V.i === 5) { const x = sndRec(p).ls[V.id] = sndRec(p).ls[V.id] || {}; x.d = today(); if (st.passed) { x.ok = true; x.due = ''; } else x.due = addDays(today(), 1); }
  save();
}
const lips = (k) => `<svg viewBox="0 0 120 62" aria-hidden="true">${MOUTHS[k] || ''}</svg>`;
const mouths = (m, short) => `<div class="mouths">${m.map(([k, t, r, a, b], i) => `<div class="${i ? '' : 'on'}">${lips(k)}<b class="${i ? '' : 'hl'}">${esc(t)}</b>：${esc(r)}${short ? '' : `<br>唇：${esc(a)}<br>舌：${esc(b)}`}</div>`).join('')}</div>`;
const phoneAt = (c) => `data-s="phone:${c.snd}"`;
// 「言ってみる」の画面（音の回の⑤⑥と、リズム練習のあとの単語）。kind：上の帯、nxt：下の段のいちばん下のボタン
function soundCard(st, c, p, kind, nxt) {
  const r = st.res, j = st.judge;
  if (st.stage !== 'result') return page(`${kind}<div class="pic">${c.pic}</div><div class="ja">${esc(c.ja)}</div><div class="en">${hlw(c.w)}</div>
    <div class="row sp3"><button class="btn sub" data-act="play">🔊 聞く</button><button class="btn sub" data-act="slow">🐢 ゆっくり</button><button class="btn sub" ${phoneAt(c)}>${esc(c.name)} だけ</button></div>
    <div class="tip">💡 ${esc(c.tip)}</div>`, askBub(st) + micBtn('言えそうなら、🎤を押して言ってね') + nxt);
  if (!r) return page('<div class="spacer"></div><div class="note big">採点しているよ…</div><div class="spacer"></div>', nxt);
  return page(`<div class="words">${soundMarks(j.ws)}</div>
    <div class="row"><button class="btn sub" data-act="play">🔊 お手本</button><button class="btn sub" data-act="mine">▶ 自分の声</button></div>
    ${starRow(j.s5)}
    <div class="praise ${j.pass ? '' : 'oshii'}">${j.pass ? esc(st.praise || '') : st.tries >= 2 ? 'もう少し！' : 'おしい！'}</div>
    ${p.kid ? '' : `<div class="score"><span class="${j.snd >= j.L.pron ? 'pass' : 'fail'}">${esc(c.name)} の音 <b>${j.snd}</b></span><span>全体 <b>${r.acc}</b></span><span>合格 <b>${j.L.pron}</b></span></div>`}
    <div class="bub"><span class="f">🦉</span><span>${esc(st.comment || '…')}</span></div>
    ${st.more && st.more.length ? `<details class="more"><summary>くわしく（あと${st.more.length}つ）</summary><ul>${st.more.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></details>` : ''}
    ${j.pass ? '' : `<button class="btn sub" ${phoneAt(c)}>🔊 ${esc(c.name)} の音だけ</button>${c.m ? mouths(c.m, true) : `<div class="tip">💡 ${esc(c.tip)}</div>`}`}`,
    askBub(st) + (j.pass ? micAgain : micBtn('🎤を押すと、もう一度聞くよ')) + nxt);
}
const sNext = (note) => `<button class="btn sub" data-s="next">次へ ▶${note ? `<small>（${note}）</small>` : ''}</button>`;
const sNextP = (st, note) => (st.passed ? `<button class="btn green" data-s="next">⭕ ${st.judge && !st.judge.pass ? 'さっき合格したので' : '合格！'} 次へ ▶</button>` : sNext(note));
function lessonView() {
  const p = me(), l = LESSON[V.id], i = V.i, st = V.sub, n0 = l.m[0][1];
  const head = bar(`🔤 音の練習：${esc(l.t)}`, `<small>${i + 1} / 7</small>`, '<button data-s="quit">✕</button>', 'sd') + progress(i, 7);
  if (i === 0) return head + page(`<div class="kind snd">🔤 今日の音：${esc(l.intro)}</div>
    <div class="bigs">${esc(l.t)}<small>${/「/.test(l.k) ? esc(l.k) : `「${esc(l.k)}」`}</small></div>
    <button class="btn sub" ${phoneAt(l)}>🔊 ${esc(n0)} の音を聞く</button>
    ${mouths(l.m)}
    <div class="tip">💡 ${esc(l.tip)}</div>
    <div class="lbl">${esc(n0)} が入った言葉（押すと声が鳴るよ）</div>
    <div class="exs">${l.ex.map(([w, pic, ja]) => `<button ${sayAt(w)}><span>${pic}</span>${hlw(w)}<small>${esc(ja)}</small></button>`).join('')}</div>`, sNext());
  if (i <= 3) {
    const q = V.hq[i - 1];
    return head + page(`<div class="kind lis">👂 聞き分け：どちらの言葉かな？</div>
      <button class="btn main play" data-s="hear:0" aria-label="声を聞く">🔊</button>
      <div class="note">${HEAR_V[q.v][1]}の声・<button class="link inline" data-s="hear:1">🐢 ゆっくり</button></div>
      <div class="ja">🔊で聞いて、<br>聞こえたほうを選んでね</div>
      <div class="two">${q.o.map(([w, pic, ja], k) => `<button class="choice ${q.done && k === q.a ? 'right' : q.wrong && k !== q.a ? 'wrong' : ''}" data-s="pick:${k}" ${q.done ? 'disabled' : ''}><span>${pic}</span>${esc(w)}<small>${esc(ja)}</small></button>`).join('')}</div>`,
      q.done ? `<div class="praise">${q.wrong ? '正解はこれ！' : 'せいかい！ ⭐'}</div><div class="row">${q.o.map(([w]) => `<button class="btn sub" data-say="${esc(w)}" data-voice="${HEAR_V[q.v][0]}">🔊 ${esc(w)}</button>`).join('')}</div><button class="btn green" data-s="next">次へ ▶</button>`
        : `${q.wrong ? '<div class="note">ざんねん。もう一度聞いてみよう。</div>' : ''}${sNext('答えずに進んでもいいよ')}`);
  }
  if (i === 4) return head + page(`<div class="kind snd">🧩 つなげて読む：何という言葉かな？</div>
    <div class="ja">音を1つずつ押してから、<br>つなげてみよう</div>
    <div class="tiles ${V.join ? 'join' : ''} ${l.w.parts.length > 3 ? 'n4' : ''}">${l.w.parts.map(([a, , k], x) => `<button class="${V.on[x] ? 'on' : ''}" data-s="tile:${x}">${esc(a)}<small>${V.on[x] ? esc(k) : '？'}</small></button>`).join('')}</div>
    <button class="btn main" data-s="join">${V.join ? '🔊 もう一度聞く' : '🧩 つなげる'}</button>
    ${V.join ? `<div class="pic">${l.w.pic}</div><div class="en">${hlw(l.w.w)}</div><div class="ja">${esc(l.w.ja)}</div><div class="tip">💡 ${esc(l.w.tip)}</div>` : ''}`, sNext());
  if (i === 5) return head + soundCard(st, V.card, p, `<div class="kind snd">🎤 言ってみる：${esc(n0)} の音に気をつけて</div>`, sNextP(st, '言えていない音は、明日もう一度出るよ'));
  return head + soundCard(st, V.card, p, '<div class="kind snd">💬 文の中で言ってみよう</div>', sNextP(st));
}
function sndEndView() {
  const l = LESSON[V.id], n0 = l.m[0][1];
  return bar('🔤 音の練習 おわり', '', '', 'sd') + `<div class="body"><div class="pic">🎉</div><div class="praise">${V.ok ? `「${esc(n0)}」の音を覚えたね！` : '最後までできたね！'}</div>
    <div class="stat"><div>今回の星<b>⭐ ${starNum(V.stats.stars)}</b></div><div>${V.ok ? '覚えた音' : '明日もう一度'}<b>🔤 ${esc(n0)}</b></div></div>
    <div class="lbl">もう読める言葉（押すと声が鳴るよ）</div>
    ${l.end.map(([w, pic, ja]) => `<div class="phrase"><button class="x" ${sayAt(w)}><b>${hlw(w)}</b><span>${pic} ${esc(ja)}</span></button><button class="s" ${sayAt(w)} aria-label="${esc(plain(w))} を聞く">🔊</button></div>`).join('')}
    <div class="tip">💡 知らない英語でも、${esc(l.found)}${/」$/.test(l.found) ? 'と' : ''}読んでみよう。</div>
    <div class="spacer"></div><button class="btn main" data-act="sound">音の練習へもどる</button></div>`;
}

// ── 🎵 A〜Zのリズム練習 ──
// リズムの速さ（1分の拍の数）。90〜130 を5ずつ変えられ、機器に覚えておく（12/23 ユーザー。版44で40〜120、版46で90〜130に）
const TEMPO = { min: 90, max: 130, step: 5, def: 90 };
const tempo = () => clampInt(S.settings.tempo, TEMPO.min, TEMPO.max, TEMPO.def);
const tempoBox = () => `<div class="tempo"><button data-s="tempo:-1" aria-label="テンポを遅くする" ${tempo() <= TEMPO.min ? 'disabled' : ''}>🐢 −</button><span>テンポ<b>${tempo()}</b></span><button data-s="tempo:1" aria-label="テンポを速くする" ${tempo() >= TEMPO.max ? 'disabled' : ''}>＋ 🐇</button></div>`;
const SLOT = { name: [[0, 'name'], [2, 'snd'], [3, 'snd']], word: [[0, 'snd'], [1, 'snd'], [2, 'word']], snd: [[0, 'snd'], [1, 'snd'], [2, 'snd'], [3, 'snd']] };   // 4拍の、どこで何を鳴らすか
const SLOT_N = { name: '文字と音', word: '音と単語', snd: '音だけ続けて' };
let R = null, SR = { ls: [], got: {} };   // R：鳴らしている間の様子、SR：いま練習しているまとまり（got：単語でもらった星）
const letterBufs = new Map();   // 文字ごとの声 {name, snd, word}
// 1つの音＝「文字と音・音と単語×2・音だけ・音と単語」を、聞く番（l）と言う番（s）で。最後におさらい（re）
function makeBars(ls) {
  const b = [{ k: 'count' }];
  for (const L of ls) for (const k of ['name', 'word', 'word', 'snd', 'word']) b.push({ L, k, t: 'l' }, { L, k, t: 's' });
  if (ls.length > 1) for (const L of ls) b.push({ L, k: 'word', t: 'l', re: 1 }, { L, k: 'word', t: 's', re: 1 });
  return b;
}
const rMin = (ls) => { const s = makeBars(ls).length * 240 / tempo(); return `${Math.floor(s / 60)}分${s % 60 >= 30 ? '半' : ''}`; };
const lbKey = (L) => usVoice() + L;
async function loadLetter(L) {
  if (letterBufs.has(lbKey(L))) return;
  const z = LETTERS[L], k = lbKey(L);
  const snd = await phoneBuf(z.snd), word = await cutBuf(plain(z.w), 1.2), name = await cutBuf('abc:' + L, 0.8);
  letterBufs.set(k, { name, snd, word });
}
// 声は、鳴らしながら先の文字の分を作っていく（一度にたくさん頼むと、Azure の1分に20回の量を越える）
async function rLoad(r) {
  if (r.loading) return; r.loading = true;
  try {
    while (R === r) {
      const at = Math.max(0, r.ls.indexOf((r.bars[r.i] || {}).L)), L = r.ls.slice(at).concat(r.ls).find((x) => !letterBufs.has(lbKey(x)));
      if (!L) break;
      await loadLetter(L);
    }
  } catch (e) { if (R === r) { rPause(); toast(e.message || String(e), 6000); } } finally { r.loading = false; }
}
let noiseBuf = null;
function rHiss(o, t, type, f, q, len, vol) {
  const a = A.ctx; if (!noiseBuf) { noiseBuf = a.createBuffer(1, a.sampleRate, a.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain(); s.buffer = noiseBuf; fl.type = type; fl.frequency.value = f; fl.Q.value = q;
  g.gain.setValueAtTime(vol, t); g.gain.setValueAtTime(vol, t + len * 0.6); g.gain.linearRampToValueAtTime(0.0001, t + len);
  s.connect(fl); fl.connect(g); g.connect(o); s.start(t, Math.random() * 0.4, len + 0.02);
}
// 拍の音：小さな「コツ」（1拍目だけ少し高い）。鳴らすのは、始めの合図と言う番だけ。
// 版42は太鼓・低い音・シャカシャカをお手本と同じ拍で鳴らしたので、短い音（b・k など）が隠れた（12/23 ユーザー「電子音が強く、発音がわかりにくい」・版43）
const rTick1 = (o, t, beat) => rHiss(o, t, 'bandpass', beat ? 1100 : 1700, 5, 0.03, 0.5);
function rStart(ls, from = 0) {
  if (!hasAzure()) { toast('お手本の声には Azure のキーが要ります（おとなの設定）'); return; }
  go({ name: 'rhythm', ls });
  R = { ls, bars: makeBars(ls), i: from, beat: 0, shown: from, said: new Set(), paused: true, q: [], id: 0, out: null, next: 0 };
  rBar(from); rPlay();
}
async function rPlay() {
  const r = R; if (!r || !r.paused) return;
  r.paused = false; rDock(); rLoad(r);
  if (!(await A.wake(1500)) && R === r) { r.paused = true; rDock(); toast('音が止まっています。もう一度「つづける」を押してね'); return; }
  if (R !== r || r.paused || r.out) return;
  Object.assign(r, { beat: 0, q: [], out: A.ctx.createGain() }); r.out.gain.value = 1; r.out.connect(A.ctx.destination);
  r.next = A.ctx.currentTime + 0.25; clearInterval(r.id); r.id = setInterval(rTick, 25);
}
function rHush() { if (!R) return; clearInterval(R.id); if (R.out) { R.out.disconnect(); R.out = null; } R.q = []; }
function rStop() { if (R) { rHush(); R = null; } }
function rPause() {
  if (!R || R.paused) return;
  rHush(); R.paused = true; R.i = R.shown;
  if (R.bars[R.i].t === 's') R.i--;   // つづきは、聞く番から
  rBar(R.i); rDock();
}
function rJumpTo(i) { if (i < 0) return; rHush(); R.paused = true; R.i = i; rBar(i); rPlay(); }
// 1つの音だけの練習のとき、アルファベットの前（-1）・次（1）の文字へ移る。まとまりをまたぐときは、まとまりも移す（N の次は O）。A の前と Z の次は無い（版48）
function rOther(d) {
  const all = LETTER_SETS.map((x) => x[1]).join(''), L = all[all.indexOf(R.ls[0]) + d]; if (!L) return false;
  if (R.said.size) { markDay(me()); save(); }
  const i = LETTER_SETS.findIndex((x) => x[1].includes(L)); if (i !== SR.i) SR = { i, ls: LETTER_SETS[i][1].split(''), got: {} };
  rStart([L], 1); return true;   // 「3・2・1」の合図は、はじめだけ
}
// 前の音（文字）の始めへ。最初の文字のときは、その始めから
function rPrevSnd() {
  if (R.ls.length === 1 && rOther(-1)) return;
  const same = (x, y) => x.L === y.L && !!x.re === !!y.re, b = R.bars[R.shown], at = R.bars.findIndex((x) => x.L && (!b.L || same(x, b))), pv = R.bars[at - 1];
  rJumpTo(pv && pv.L ? R.bars.findIndex((x) => same(x, pv)) : at);
}
function rNextSnd() {
  if (R.ls.length === 1 && rOther(1)) return;
  const b = R.bars[R.shown], j = R.bars.findIndex((x, i) => i > R.shown && x.L && (x.L !== b.L || !!x.re !== !!b.re));
  if (j < 0) rDone(); else rJumpTo(j);
}
// 終わり。声に出した番が全体の6割を越えていたら、そのまとまりは「できた」にする（1つでも言う番があれば、練習した日に数える）
function rDone() {
  const r = R, p = me(); if (!r) return;
  if (r.said.size) { markDay(p); if (SR.i != null && r.ls.length === SR.ls.length && r.said.size >= r.bars.filter((b) => b.t === 's').length * 0.6) sndRec(p).az[SR.i] = today(); save(); }
  go({ name: 'rend' });
}
// 音の時計で、0.7秒先までの音を予約する（画面の動きがおくれても、リズムはずれない）
function rTick() {
  if (!R || R.paused || !R.out) return;
  const now = A.ctx.currentTime, d = 60 / tempo();
  while (R.i < R.bars.length && R.next < now + 0.7) {
    const b = R.bars[R.i], i = R.i, n = R.beat, t = R.next, z = b.t === 'l' ? letterBufs.get(lbKey(b.L)) : null;
    if (b.t === 'l' && n === 0 && !z) { R.next = Math.max(R.next, now + 0.3); if (!R.q.length) rNote('🔊 声を用意しているよ…'); break; }   // まだ声ができていなければ、できるまで待つ
    if (b.t !== 'l') rTick1(R.out, t, n);   // 聞く番は、お手本の声だけにする
    R.q.push([t, () => rBeat(i, n)]);
    const s = z && SLOT[b.k].find((x) => x[0] === n);
    if (s && z[s[1]]) { const src = A.ctx.createBufferSource(), g = A.ctx.createGain(), len = d * (s[1] === 'snd' ? 1 : 2); src.buffer = z[s[1]]; src.connect(g); g.connect(R.out); src.start(t);
      if (src.buffer.duration > len) { g.gain.setValueAtTime(1, t + len - 0.06); g.gain.linearRampToValueAtTime(0, t + len); src.stop(t + len); } }   // 速いテンポで、次の拍の音に重ならないように
    R.next += d; if (++R.beat > 3) { R.beat = 0; R.i++; }
    if (R.i === R.bars.length) R.q.push([R.next, rDone]);
  }
  const due = R.q.filter((x) => x[0] <= now); R.q = R.q.filter((x) => x[0] > now);
  for (const x of due) { x[1](); if (!R) return; }
}
function rNote(t) { const e = $('#rnote'); if (e && e.textContent !== t) e.textContent = t; }
function rBar(i) {
  const b = R.bars[i], e = $('#rb'); if (!e) return; R.shown = i;
  document.querySelectorAll('.lts button').forEach((x) => x.classList.toggle('on', b.re ? x.dataset.lt === '*' : x.dataset.lt === b.L));
  $('.prog i').style.width = Math.round(100 * i / R.bars.length) + '%';
  if (b.k === 'count') { e.innerHTML = '<div class="spacer"></div><div class="ja">🎧 のときは聞いて、<br>🗣 のときは声に出してね</div><div class="cnt" id="cnt">・</div><div class="note" id="rnote"></div><div class="spacer"></div>'; return; }
  const z = LETTERS[b.L], lo = b.L.toLowerCase(), sayT = b.t === 's';
  e.innerHTML = `<div class="turn ${sayT ? 'say' : ''}">${sayT ? '🗣 言ってみよう' : '🎧 よく聞いてね'}<small>${b.re ? '🔁 おさらい' : SLOT_N[b.k]}</small></div>
    <div class="ltr"><b>${b.L}</b> <b>${lo}</b><small>${/「/.test(z.k) ? esc(z.k) : `「${esc(z.k)}」`}</small></div>
    <div class="slots ${sayT ? 'say' : ''}">${SLOT[b.k].map(([n, k]) => `<span data-n="${n}" class="${k}">${k === 'word' ? `${z.pic} ${esc(plain(z.w))}` : k === 'name' ? b.L : lo}</span>`).join('')}</div>
    <div class="wd2"><span>${z.pic}</span><div><b>${hlw(z.w)}</b>${esc(z.ja)}</div></div>
    <div class="note" id="rnote"></div><div class="tip">💡 ${esc(z.tip)}</div>`;
}
function rBeat(i, n) {
  if (R.shown !== i) rBar(i);
  const b = R.bars[i]; rNote('');
  if (b.k === 'count') { const c = $('#cnt'); if (c) c.textContent = ['・', '3', '2', '1'][n]; return; }
  if (b.t === 's' && n === 3) R.said.add(i);
  document.querySelectorAll('.slots span').forEach((s) => s.classList.toggle('on', +s.dataset.n === n || (s.classList.contains('word') && n === 3) || (s.classList.contains('name') && n === 1)));
}
function rDock() {
  const d = $('.dock'); if (!d) return;
  d.innerHTML = tempoBox() + (R.paused
    ? '<div class="note">止めているよ。コツをゆっくり読んでいいよ。</div><button class="btn main sdm" data-s="rplay">▶ つづける</button><button class="btn sub" data-s="rdone">ここで終わる</button>'
    : '<div class="row sp3"><button class="btn sub" data-s="rprev">◀ 前の音へ</button><button class="btn sub" data-s="rpause">⏸ 止める</button><button class="btn sub" data-s="rnext">次の音へ ▶</button></div>');
  bindS(d); document.documentElement.style.setProperty('--dock', d.offsetHeight + 'px');
}
function rsetView() {
  const [t] = LETTER_SETS[SR.i];
  return bar(`🎵 ${t} のリズム練習`, '', backBtn('sound', '← もどる'), 'sd') + page(`<div class="ja">リズムに合わせて、<br>聞いて・まねしよう</div>
    <div class="how"><div><b>🎧</b>よく聞く</div><span>→</span><div class="say"><b>🗣</b>声に出す</div><span>→</span><div><b>🔁</b>くり返す</div></div>
    <div class="lbl">速さ（練習の途中でも変えられるよ）</div>
    ${tempoBox()}
    <div class="lbl">1つの音だけ練習する（押すと始まるよ）</div>
    <div class="snds">${SR.ls.map((L) => `<button data-s="one:${L}">${L}${L.toLowerCase()}<small>${LETTERS[L].pic} ${esc(plain(LETTERS[L].w))}</small></button>`).join('')}</div>
    <div class="note">マイクは使わないよ。途中で止めてもだいじょうぶ。</div>`,
    `<button class="btn main sdm" data-s="rgo">▶ はじめる<small>${t} 全部・約${rMin(SR.ls)}</small></button>`);
}
const rhythmView = () => bar(`🎵 ${V.ls.length > 1 ? LETTER_SETS[SR.i][0] : V.ls[0] + ' だけ'}`, '<small>リズム練習</small>', '<button data-s="rset">✕</button>', 'sd') + progress(0, 1)
  + `<div class="lts">${V.ls.map((L) => `<button data-lt="${L}" data-s="lt:${L}">${L}</button>`).join('')}${V.ls.length > 1 ? '<button data-lt="*" data-s="lt:*" aria-label="おさらい">🔁</button>' : ''}</div>` + page('<div id="rb"></div>', ' ');
function rendView() {
  return bar('🎵 リズム練習 おわり', '', '', 'sd') + `<div class="body"><div class="pic">🎉</div><div class="praise">たくさん声が出せたね！</div>
    <div class="lbl">単語を言って、発音をみてもらう（やりたい人だけ）</div>
    ${SR.ls.map((L) => { const z = LETTERS[L]; return `<div class="phrase sm"><button class="x" ${sayAt(z.w)}><b>${hlw(z.w)}</b></button><span class="gst">${SR.got[L] ? '⭐ ' + starNum(SR.got[L]) : ''}</span><button class="s" ${sayAt(z.w)} aria-label="${esc(plain(z.w))} を聞く">🔊</button><button class="s m" data-s="word:${L}" aria-label="${esc(plain(z.w))} を言う">🎤</button></div>`; }).join('')}
    <div class="spacer"></div><button class="btn main" data-act="sound">音の練習へもどる</button></div>`;
}
const sndWordView = () => bar('🎤 単語を言ってみる', '', '<button data-s="rend">← もどる</button>', 'sd')
  + soundCard(V.sub, V.card, me(), '', `<button class="btn ${V.sub.passed ? 'green' : 'sub'}" data-s="rend">${V.sub.passed ? '⭕ 合格！ ' : ''}ほかの単語へ ▶</button>`);

// ── 音の練習のボタン（data-s="名前:中身"） ──
function bindS(root) { root.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const k = b.dataset.s.indexOf(':'); sAct(k < 0 ? b.dataset.s : b.dataset.s.slice(0, k), k < 0 ? '' : b.dataset.s.slice(k + 1)); })); }
async function sAct(a, x) {
  try {
    const p = me(); stopListen();
    switch (a) {
      case 'up': { const u = sndNextUp(p); if (u.id) startLesson(u.id); else sAct('az', u.az); break; }
      case 'az': SR = { i: +x, ls: LETTER_SETS[+x][1].split(''), got: {} }; go({ name: 'rset' }); break;
      case 'open': V.open = V.open === +x ? -1 : +x; render(); break;
      case 'lesson': startLesson(x); break;
      case 'phone': await playPhone(x); break;
      case 'hear': if (!hasAzure()) throw new Error('お手本の声には Azure のキーが要ります（おとなの設定）'); hearSay(+x); break;
      case 'pick': {
        const q = V.hq[V.i - 1]; if (q.done) break;
        if (+x === q.a) { q.done = true; if (!q.wrong) { addStars(p, 1); V.stats.stars++; save(); } A.stopPlay(); render(); sfx('ok'); }
        else { q.wrong = true; A.stopPlay(); render(); sfx('ng', () => hearSay()); }
        break;
      }
      case 'tile': { const l = LESSON[V.id], q = l.w.parts[+x]; V.on[+x] = true; render(); if (q[1]) await playPhone(q[1]); else A.stopPlay(); break; }
      case 'join': { const l = LESSON[V.id]; l.w.parts.forEach((q, i) => { V.on[i] = true; }); V.join = true; render(); say(plain(l.w.w), { sp: 1, voice: usVoice() }); break; }
      case 'next': {
        const q = V.hq[V.i - 1]; if (V.i >= 1 && V.i <= 3 && (q.done || q.wrong)) { V.stats.did++; markDay(p); save(); }
        settleSnd(true);
        if (V.i < 6) { lessonStep(V.i + 1); break; }
        if (!V.stats.did) { go({ name: 'sound' }); break; }   // 何もせずに最後まで進んだら、「おわり」は出さない
        go({ name: 'sndEnd', id: V.id, stats: V.stats, ok: !(sndRec(p).ls[V.id] || {}).due }); break;
      }
      case 'quit': { const q = V.hq[V.i - 1]; if (V.i >= 1 && V.i <= 3 && (q.done || q.wrong)) { markDay(p); save(); } settleSnd(false); go({ name: 'sound' }); break; }
      case 'rset': go({ name: 'rset' }); break;
      case 'tempo': S.settings.tempo = Math.max(TEMPO.min, Math.min(TEMPO.max, tempo() + TEMPO.step * x)); save(); if (V.name === 'rhythm') rDock(); else render(); break;   // 鳴っている途中でも、すぐ次の拍から変わる
      case 'rgo': rStart(SR.ls); break;
      case 'one': rStart([x]); break;
      case 'rplay': rPlay(); break;
      case 'rpause': rPause(); break;
      case 'rprev': rPrevSnd(); break;
      case 'rnext': rNextSnd(); break;
      case 'rdone': rDone(); break;
      case 'lt': rJumpTo(R.bars.findIndex((b) => (x === '*' ? b.re : b.L === x))); break;
      case 'rend': settleSnd(false); go({ name: 'rend' }); break;
      case 'word': go({ name: 'sndWord', L: x, card: azCard(x), sub: freshState({ stage: 'model', passed: !!SR.got[x] }), stats: { stars: 0, did: 0 } }); break;
    }
  } catch (e) { toast(e.message || String(e), 6000); }
}

// ───────── 操作 ─────────
function bind() {
  document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); act(b.dataset.act, b); }));
  document.querySelectorAll('[data-who]').forEach((b) => b.addEventListener('click', () => { S.settings.cur = b.dataset.who; save(); go({ name: 'home' }); }));
  document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    const p = me(), i = +b.dataset.step;
    if (!stepOpen(p, i)) { toast('前のステップが終わると開くよ'); return; }
    startRun(buildStep(p, COURSE[i]), COURSE[i].title);
  }));
  document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => pickChoice(b.dataset.pick)));
  document.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation(); stopListen();
    const t = V.name === 'run' ? target() : null;   // 1語だけの言葉は、単語を聞くのもお手本を聞くのと同じ（版30）
    if (t && !t.st.passed && norm(b.dataset.say) === tokens(t.c.en).map(norm).join(' ')) t.st.revealed = true;
    say(b.dataset.say, { sp: b.dataset.slow ? 1 : 0, voice: b.dataset.voice || undefined });
  }));
  document.querySelectorAll('[data-tour]').forEach((b) => b.addEventListener('click', () => go({ name: 'scene', sid: b.dataset.tour })));
  document.querySelectorAll('[data-through]').forEach((b) => b.addEventListener('click', () => startTour(TOUR.chapters.find((c) => c.id === b.dataset.through).scenes, 'through', b.dataset.through)));
  document.querySelectorAll('[data-chap]').forEach((b) => b.addEventListener('click', () => { V.open = V.open === b.dataset.chap ? '' : b.dataset.chap; render(); }));
  document.querySelectorAll('[data-spot]').forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.spot; V.open = V.open === i ? -1 : i; render(); }));
  document.querySelectorAll('[data-scene]').forEach((b) => b.addEventListener('click', () => { V.scene = b.dataset.scene; render(); }));
  document.querySelectorAll('[data-big]').forEach((b) => b.addEventListener('click', () => { V.big = b.dataset.big; render(); }));
  document.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { keepSettings(); go({ name: 'person', pid: b.dataset.edit, from: 'settings' }); }));
  document.querySelectorAll('[data-icon]').forEach((b) => b.addEventListener('click', () => { keepPerson(); V.icon = b.dataset.icon; render(); }));
  document.querySelectorAll('[data-kid]').forEach((b) => b.addEventListener('click', () => { keepPerson(); V.kid = b.dataset.kid === '1'; render(); }));
  document.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => { keepPerson(); V.level = b.dataset.level; render(); }));
  document.querySelectorAll('[data-mic]').forEach(bindMic);
  bindS(document);
  if (V.name === 'person' && V.draft) { for (const [k, v] of Object.entries(V.draft)) { const el = $('#' + k); if (el) el.value = v; } }
}
// 選んでいる間に、入れかけた文字が消えないように
function keepPerson() { if (V.name !== 'person') return; V.draft = { pname: $('#pname').value, pen: $('#pen').value, page: $('#page').value }; }
function keepSettings() {
  if (V.name !== 'settings') return;
  const s = S.settings;
  Object.assign(s, { azureKey: $('#azureKey').value.trim(), azureRegion: $('#azureRegion').value.trim().toLowerCase().replace(/\s+/g, ''), voice: $('#voice').value, depart: $('#depart').value });
  s.trip = { days: clampInt($('#tdays').value, 2, 14, 4), bags: clampInt($('#tbags').value, 1, 9, 2), hotel: $('#thotel').value.trim(), addr: $('#taddr').value.trim() };
  voiceCache.clear(); save();
}

async function act(a, el) {
  try {
    const p = me(), it = curItem();
    stopListen();
    switch (a) {
      case 'home': go({ name: 'home' }); break;
      case 'who': go({ name: 'who' }); break;
      case 'settings': go({ name: 'settings' }); break;
      case 'addPerson': keepSettings(); go({ name: 'person', pid: null, from: V.name === 'settings' ? 'settings' : 'who' }); break;
      case 'saveSettings': keepSettings(); toast('保存しました'); go({ name: me() ? 'home' : 'who' }); break;
      case 'testAzure': keepSettings(); busy('声を作っています…'); try { await speak("Hi! I'm from Japan. Nice to meet you."); } finally { busy(); } break;
      case 'savePerson': {
        keepPerson();
        const d = V.draft;
        if (!d.pname.trim()) { toast('呼び名を入れてください'); break; }
        let x = S.people.find((q) => q.id === V.pid);
        if (!x) { x = newPerson({ kid: V.kid != null ? V.kid : true }); S.people.push(x); }
        Object.assign(x, { name: d.pname.trim(), en: d.pen.trim(), age: d.page ? parseInt(d.page, 10) || '' : '' });
        if (V.icon) x.icon = V.icon;
        if (V.kid != null) x.kid = V.kid;
        x.level = V.level || x.level || (x.kid ? 'easy' : 'normal');
        save(); toast('保存しました');
        if (V.from === 'who') { S.settings.cur = x.id; save(); go({ name: 'home' }); } else go({ name: 'settings' });
        break;
      }
      case 'resetPerson': case 'delPerson': {
        if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'もう一度押すと消えます'; break; }
        if (a === 'resetPerson') { Object.assign(S.people.find((q) => q.id === V.pid), { stars: 0, road: -1, cards: {}, talks: {}, days: {}, tour: { done: {}, v: {} }, snd: { az: {}, ls: {} } }); toast('記録を消しました'); }
        else { S.people = S.people.filter((q) => q.id !== V.pid); if (S.settings.cur === V.pid) S.settings.cur = ''; toast('消しました'); }
        save(); go({ name: 'settings' }); break;
      }
      // 星だけを0に戻す（12/22 ユーザー・版33）。すごろくは最初のマスから（road: -1 で、また「着いた！」を見せる）。言葉の記録・練習した日・香港の旅は残す
      case 'resetStars': {
        if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'もう一度押すと、星が0になります'; break; }
        const x = S.people.find((q) => q.id === V.pid);
        x.stars = 0; x.road = -1; for (const k in x.days) x.days[k].stars = 0;
        save(); keepPerson(); render(); toast('星の数を0に戻しました'); break;
      }
      case 'export': {
        keepSettings();
        const data = { v: 2, people: S.people, depart: S.settings.depart, trip: S.settings.trip };
        if ($('#withKeys').checked) data.keys = { azureKey: S.settings.azureKey, azureRegion: S.settings.azureRegion };
        const t = JSON.stringify(data); $('#xfer').value = t;
        try { await navigator.clipboard.writeText(t); toast('写しました（クリップボードにも入れました）。もう1台の同じ所に貼りつけて「取り込む」'); }
        catch (e) { $('#xfer').select(); toast('下の欄の文字を全部コピーしてください'); }
        break;
      }
      case 'import': {
        let d; try { d = JSON.parse($('#xfer').value); } catch (e) { toast('貼りつけた文字が読めません'); break; }
        if (!d || d.v !== 2 || !Array.isArray(d.people)) { toast('この版の「写す」で作った文字を貼ってください'); break; }
        S.people = d.people.filter((q) => q && q.id).map((q) => newPerson(q)); if (d.depart) S.settings.depart = d.depart; if (d.trip) Object.assign(S.settings.trip, d.trip);
        if (d.keys) Object.assign(S.settings, { azureKey: d.keys.azureKey || S.settings.azureKey, azureRegion: d.keys.azureRegion || S.settings.azureRegion });
        if (!S.people.some((q) => q.id === S.settings.cur)) S.settings.cur = '';
        save(); toast(`${S.people.length}人分の記録を取り込みました${d.keys ? '（キーも）' : ''}`); go({ name: 'who' }); break;
      }
      // ホーム
      case 'today': startRun(buildToday(p), '今日の練習'); break;
      case 'listenOnly': { const q = buildListen(p); if (q.length < 1) { toast('もう少し言葉を覚えてからできるよ'); break; } startRun(q, '聞くだけ'); break; }
      case 'sound': go({ name: 'sound' }); break;
      case 'trip': go({ name: 'trip', scene: 'eat' }); break;
      case 'popMap': V.pop = 'map'; render(); { const n = $('.pop .st.now'); if (n) n.scrollIntoView({ block: 'center' }); } break;
      case 'popSpeed': V.pop = 'speed'; render(); break;
      case 'popOff': V.pop = null; render(); break;
      case 'popIn': break;   // 別枠の中の、ボタンでない所を押しても閉じない
      case 'road': go({ name: 'road', open: roadPos(p) }); break;
      case 'closeBig': V.big = null; render(); break;
      case 'saveVoices': await saveVoices(p); break;
      // 練習
      case 'quit': if (it.type === 'tour') { tourSettle(it); go({ name: 'tour', from: it.sid }); break; }
        settleCard(curItem()); if (V.stats.did) go({ name: 'end', stats: V.stats }); else go({ name: 'home' }); break;
      case 'hint': { const t = target(); t.st.hint = 1; t.st.ask = null; render(); break; }
      case 'reveal': { const t = target(); Object.assign(t.st, { stage: 'model', revealed: true, ask: null, miss: 0 }); render(); say(t.c.en); break; }
      case 'kana': target().st.kana = true; render(); break;
      case 'play': case 'slow': case 'fast': {
        const t = target();
        if (V.pop) { V.pop = null; render(); }
        if (!t.st.passed) t.st.revealed = true;   // 言えなかったあと、お手本を聞いてから言えたときも、答えを聞いたのと同じ（次の日にもう一度。12/22 ユーザー・版30）
        say(t.c.en, { sp: { play: 0, slow: 1, fast: 2 }[a], voice: t.voice });   // 版20：聞くだけ。言うときは 🎤 を押す
        break;
      }
      case 'mine': { const t = target(); if (t && t.st.mine) A.play(t.st.mine); break; }
      // 版25（12/21 ユーザー）：前は前の画面に戻ってから 🎤 を待ったので、もう一度 🎤 を押す二度手間だった。この画面のまま、すぐ聞く
      case 'again': { const t = target(); if (!t) break; if (!hasAzure()) { toast('発音の判定には Azure のキーが要ります（おとなの設定）'); break; } t.st.ask = null; render(); autoListen(); break; }
      case 'next': A.stopPlay(); nextStep(); break;   // 前の言葉の声が、次の画面で鳴らないように（版29）
      case 'lplay': say(cardFor(p, CARD[it.cid]).en, { voice: it.voice }); break;
      case 'lslow': case 'lfast': say(cardFor(p, CARD[it.cid]).en, { voice: it.voice, sp: a === 'lslow' ? 1 : 2 }); break;
      // 香港の旅（版31）
      case 'tour': go({ name: 'tour', from: V.sid }); break;
      case 'tourTalk': startTour([V.sid], 'talk'); break;
      case 'tourSwap': startTour([V.sid], 'swap'); break;
      case 'addr': V.addr = true; render(); break;
      case 'addrOff': V.addr = false; render(); break;
      case 'treply': A.stopPlay(); it.phase = 'reply'; render(); break;
      case 'hint2': target().st.hint = 2; render(); break;
      case 'tsorry': if (!hasAzure()) { toast('聞き返すには Azure のキーが要ります（おとなの設定）'); break; } it.sorry = freshState({ stage: 'model' }); render(); autoListen(); break;
      case 'tagain': case 'tslow': case 'tfast': {
        const sp = { tagain: 0, tslow: 1, tfast: 2 }[a];
        if (it.type === 'tour') { say(tourEn(it), { voice: TOUR.scenes[it.sid].voice, sp }); break; }
        const x = lastThem(it, p); if (x) say(x.l.en, { voice: COURSE.find((s) => s.id === it.sid).partner, sp }); break;
      }
      case 'tja': { const x = lastThem(it, p); if (x) { it.showJa[x.i] = true; render(); } break; }
      case 'tnext': A.stopPlay(); it.pos++; it.sub = freshState(); render(); talkArrive(); break;
    }
  } catch (e) { busy(); toast(e.message || String(e), 6000); }
}

// 言葉の記録をしまう（1枚に1回だけ）。版22：前は「次へ」を押したときだけしまったので、合格したあと ✕ でやめたり
// アプリを閉じたりすると記録が残らず、何度やっても「初めての言葉」のままだった（12/21 ユーザー「Thanks! は何度もやっているのに」）。
// 合格したらその場で、合格しないまま次へ・✕ のときはそこで（言った回数が0なら、まだやっていないのでしまわない）
function settleCard(it, force) {
  if (!it || it.saved || (it.type !== 'new' && it.type !== 'review')) return;
  if (!force && !it.passed && !it.tries) return;
  it.saved = true;
  const p = me(), c = cardFor(p, CARD[it.cid]);
  const rec = p.cards[it.cid] || { lv: 0, due: today(), n: 0 };
  rec.n = (rec.n || 0) + it.tries;
  if (it.passed) { srsPass(rec, it.type === 'new' || it.revealed); if (it.type === 'new') V.stats.newOk++; else V.stats.revOk++; }
  else { srsFail(rec); V.stats.again.push(c.en); }
  p.cards[it.cid] = rec;
  V.stats.did++; markDay(p); save();
}
// 「次へ」：いまの練習の結果をしまって進む
function nextStep() {
  const it = curItem(), p = me();
  if (it.type === 'tour') { tourNext(it); return; }
  if (it.type === 'talk') {
    const ls = talkLines(p, COURSE.find((s) => s.id === it.sid));
    if (it.pos < ls.length) { it.pos++; it.sub = freshState(); render(); talkArrive(); return; }
    p.talks[it.sid] = srsPass(p.talks[it.sid] || {}, false);
    V.stats.did++; markDay(p); save();
  } else if (it.type === 'new' || it.type === 'review') {
    settleCard(it, true);
  } else if (it.type === 'listen') {
    if (it.done || it.wrong.length) { V.stats.did++; markDay(p); save(); }   // 答えずに進んだ物は数えない（版36）
  }
  if (V.i + 1 >= V.q.length) { go(V.stats.did ? { name: 'end', stats: V.stats } : { name: 'home' }); return; }
  V.i++; arrive();
}
function pickChoice(id) {
  const it = curItem(), p = me();
  if (it.type === 'tour') { tourPick(it, +id); return; }
  if (it.done) return;
  if (id === it.cid) {
    it.done = true;
    if (!it.wrong.length) { addStars(p, 1); V.stats.stars++; save(); }
    render(); sfx('ok');
  } else {
    if (!it.wrong.includes(id)) it.wrong.push(id);
    A.stopPlay(); render(); sfx('ng', () => say(cardFor(p, CARD[it.cid]).en, { voice: it.voice }));
  }
}
// 旅行中モードの声を、前もって全部作ってしまう
async function saveVoices(p) {
  if (!hasAzure()) { toast('声を作るには Azure のキーが要ります（おとなの設定）'); return; }
  const list = Object.values(CARD).filter((c) => c.trip).map((c) => cardFor(p, c)).filter(Boolean);
  let n = 0, bad = 0;
  try {
    for (const c of list) { busy(`声を保存しています… ${++n} / ${list.length}`); if (!DEMO) { try { await voiceData(c.en, 0, S.settings.voice, true); } catch (e) { if (/キーか地域|部品|ネットにつながっていない/.test(e.message)) throw e; bad++; } } }
  } finally { busy(); }
  // Azure の無料の量（1分に20回ほど）を越えると待ちながら作るので、全部で数分かかることがある
  toast(bad ? `${list.length - bad}個の声を保存しました。${bad}個は作れなかったので、あとでもう一度押してください` : `${list.length}個の声を保存しました。電波がなくても鳴らせます`, 6000);
}

// ───────── 🎤 をワンタップで聞く ─────────
// 版20（12/21 ユーザー）：マイクは自動では入れない。「せかされているよう。説明をゆっくり見られない。こちらのタイミングで発音したい」。
// 押しっぱなしでなく、🎤 を1回押すと聞き始める。
// 流れ：🎤 を押す → ⏳ 準備中（マイクを開く）→ ピッ・🔴 どうぞ → 話し始めると 👂 → 静かになったら自動で止めて採点（もう一度押しても止まる）
// 聞き取れないとき：「Sorry? One more time, please.」と言って、🎤 を押すのを待つ（自動でもう一度は聞かない）
const LS = { tok: 0, st: null, phase: null };   // phase：'prep' 準備中／'go' どうぞ／'hear' 聞いている／null
// いまの「聞く」をやめる。新しい番号を返す（その番号のまま進んだ流れだけが続けてよい）
function stopListen() {
  LS.tok++;
  // 版23：マイクもすぐ手放す。準備中（音の仕組みを待つ3秒）に 🔊 を押すと、マイクが開いたままお手本が鳴り、
  // iPhone では声がほとんど聞こえなかった（12/21「おさらいの一発目で聞く・ゆっくりを押しても反応しない」）
  if (LS.phase) { LS.phase = null; LS.st = null; A.endListen('cancel'); A.release(); paintMic(); }
  return LS.tok;
}
async function autoListen(tok = stopListen()) {
  const t = target(); if (!t || !hasAzure()) return;
  const st = t.st;
  const live = () => tok === LS.tok && target() && target().st === st;
  LS.st = st; LS.phase = 'prep'; paintMic();
  // 版23：🎤 を押して許可の窓が出たときは、許可したあと、すぐには聞かない（12/21 ユーザー「許可を求めると、いきなり発音の待機状態になる」）
  const first = !DEMO && !(await micGranted());
  if (!live()) return;   // 調べている間に、ほかの操作をした
  try {
    if (!DEMO) {
      await A.micReady(); micOk = true;
      // マイクを開いている間に 🔊 などを押していたら、ここでやめる（開いたまま3秒待つと、その間のお手本の声がほとんど聞こえない）
      if (!live()) { if (!LS.phase) A.release(); return; }
      if (first) { LS.phase = null; LS.st = null; A.release(); st.ask = 'ready'; render(); return; }
      await A.wake();
    }
  } catch (er) {
    if (live()) { LS.phase = null; LS.st = null; paintMic(); toast('マイクが使えません。設定でマイクを許可してください'); }
    if (!LS.phase) A.release();
    return;
  }
  if (!live()) { if (!LS.phase) A.release(); return; }
  // iPhone で音の仕組みが止まったままのときは、もう一度 🎤 を押してもらう（押せば動く）
  if (!DEMO && A.ctx.state !== 'running') { LS.phase = null; LS.st = null; A.release(); st.ask = 'tap'; render(); return; }
  LS.phase = 'go'; paintMic(); A.beep();
  let r;
  try { r = await A.listen({ wait: st.stage === 'think' ? 15 : 7, onSpeech: () => { if (live()) { LS.phase = 'hear'; paintMic(); } } }); }
  catch (e) { A.rec = false; if (live()) { LS.phase = null; LS.st = null; st.ask = 'tap'; render(); } if (!LS.phase) A.release(); return; }   // 録音を始められないとき、「どうぞ」のまま固まらない（版29）
  const ok = live();
  if (ok) { LS.phase = null; LS.st = null; }
  if (!LS.phase) A.release();   // マイクを開いたままだと、iPhone ではお手本の声がとても小さくなる
  if (!ok || r.how === 'cancel') return;
  if (r.how === 'silent' || r.rec.sec < 0.4) { missed('silent'); return; }
  st.ask = null;
  await scoreIt(r.rec);
}
// 聞き取れなかったとき：知らせて、🎤 を押すのを待つ（版20。自動でもう一度は聞かない）
function missed(kind) {
  const t = target(); if (!t) return;
  const st = t.st;
  st.miss = (st.miss || 0) + 1;
  st.ask = st.miss > 2 ? 'stop' : kind === 'empty' ? 'sorry' : 'silent'; render();
  if (kind === 'empty' && st.miss <= 2) say('Sorry? One more time, please.');
}
// マイクのボタンの見た目を、いまの「聞く」の様子に合わせる
function paintMic() {
  const b = $('[data-mic]'); if (!b) return;
  const t = target(), ph = t && LS.st === t.st ? LS.phase : null, note = b.nextElementSibling;
  b.classList.toggle('on', ph === 'go' || ph === 'hear');
  b.classList.toggle('go', ph === 'go');
  b.textContent = ph === 'prep' ? '⏳' : ph === 'hear' ? '👂' : '🎤';
  if (note) note.disabled = !!ph;   // 合図を出している間は「もう一回言ってみる」を押せなくする
  if (note) note.textContent = ph === 'prep' ? '準備中…' : ph === 'go' ? '🔴 どうぞ、言ってね' : ph === 'hear' ? '聞いているよ…（言い終わったら押してもいいよ）' : b.dataset.label;
}
// マイクのボタン：押すと合図を出して聞く。聞いている途中に押すと「言い終わった」
function bindMic(b) {
  b.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!hasAzure()) { toast('発音の判定には Azure のキーが要ります（おとなの設定）'); return; }
    const t = target(); if (!t) return;
    if (LS.phase && LS.st === t.st) { if (LS.phase !== 'prep') A.endListen('stop'); return; }
    t.st.ask = null;   // miss は消さない（版29。押すたびに 0 に戻していたので、3回目の「マイクの近くで」が出なかった）
    const note = b.nextElementSibling; if (note) note.textContent = b.dataset.label;
    autoListen();
  });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
async function scoreIt(rec) {
  const t = target(); if (!t) return;
  const st = t.st, c = t.c, p = me();
  if (t.soft) { await tourSorry(rec, st, c); return; }
  const back = st.stage === 'think' ? 'think' : 'model';   // 測れなかったときに戻す所（おさらいで答えを見せてしまわない）
  // 結果の画面から言い直して測れなかったときは、前の結果の画面のまま知らせる（版25。前の画面へ切りかえない）
  const prev = st.stage === 'result' && st.res ? { res: st.res, judge: st.judge, comment: st.comment, more: st.more, focus: st.focus, mine: st.mine, praise: st.praise } : null;
  const undo = () => { if (prev) Object.assign(st, { stage: 'result' }, prev); else Object.assign(st, { stage: back, res: null }); };
  Object.assign(st, { stage: 'result', res: null, judge: null, comment: '', more: [], focus: null, mine: rec.buf });
  render();
  let r;
  try { r = await assess(rec.pcm, c.en); } catch (e) { toast(e.message, 6000); if (target() && target().st === st) { undo(); render(); } return; }
  if (!target() || target().st !== st) return;   // その間にほかの画面へ行った
  if (r.empty) { undo(); missed('empty'); return; }   // 声はしたが、英語として聞き取れなかった
  const j = t.snd ? soundJudge(r, p, c) : judge(r, p);
  st.res = r; st.judge = j; st.miss = 0;
  {
    st.tries++;
    if (j.pass) {
      st.praise = pick(PRAISE[j.stars]);
      // 版28（12/21 ユーザー）：合計には見えている星（★3½ なら 3½）を足す。前は 1〜3 を足したので、★4½ でも 2 しか増えなかった
      if (!st.passed) { st.passed = true; st.stars = j.stars; addStars(p, j.s5); V.stats.stars += j.s5; save(); settleCard(curItem()); if (V.name === 'sndWord') SR.got[V.L] = j.s5; }
    }
    if (!t.snd && curItem().mode === 'through') { tourNext(curItem()); return; }   // 通しで話すときは、途中で採点を見せずに進む
    const cm = t.snd ? soundComment(r, j, c, p.kid) : p.kid ? kidComment(r, j, c) : teacherComment(r, j, c);
    st.comment = cm.comment; st.more = cm.more || [];
    st.focus = cm.words.filter((w) => tokens(c.en).some((x) => norm(x) === norm(w)));
  }
  render(); sfx(j.pass ? 'ok' : 'ng');
  // 言えなかったとき：説明を読めるよう、自動では鳴らさない。🔊（お手本のあとで合図）か 🎤 を押してもらう
}

// ───────── 試しモード（確認用） ─────────
function demoSpeak(text, sp) {
  return new Promise((r) => {
    if (!window.speechSynthesis) return r();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = [0.9, 0.7, 1.1][sp]; u.volume = 0; u.onend = r; u.onerror = r;
    speechSynthesis.cancel(); speechSynthesis.speak(u); setTimeout(r, 1500);
  });
}
// 合図で聞く流れの試し：4回に1回は「声が聞こえなかった」、4回に1回は「聞き取れなかった」にして、促しを試せるようにする
let demoN = 0, demoEmpty = false;
function demoListen(wait, onSpeech) {
  const n = ++demoN;
  return new Promise((res) => {
    const tm = [];
    const end = (how) => { if (!A.rec) return; A.rec = false; A.lsEnd = null; tm.forEach(clearTimeout); res(how === 'cancel' ? { how } : how === 'silent' ? { how } : { how: 'speech', rec: { pcm: new Int16Array(16000), buf: null, sec: 1 } }); };
    A.rec = true; A.lsEnd = end; demoEmpty = n % 4 === 3;
    if (n % 4 === 1) tm.push(setTimeout(() => end('silent'), Math.min(wait, 2) * 1000));
    else { tm.push(setTimeout(() => onSpeech && onSpeech(), 700)); tm.push(setTimeout(() => end('speech'), 1600)); }
  });
}
async function demoAssess(ref) {
  await sleep(500);
  if (demoEmpty) return { words: [], heard: '', acc: 0, flu: 0, completeness: 0, pros: 0, pron: 0, empty: true };
  // 最後の単語だけ点を低めにし、音ごとの点（R が L に聞こえた）も付けて、説明の流れを試せるようにする
  // アクセントも半分の回は低くし、声が平ら・2つ目の単語の前で切れた、を付ける（版16）
  const n = tokens(ref).length, flat = Math.random() < 0.5, pros = flat ? 40 + Math.round(Math.random() * 20) : 80;
  const words = tokens(ref).map((t, i) => {
    const last = i === n - 1, acc = last ? 35 + Math.round(Math.random() * 60) : 75 + Math.round(Math.random() * 25);
    const w = t.replace(/[^A-Za-z0-9']/g, '');
    const sy = last && w.length > 3 ? [{ g: w.slice(0, 2), s: 'x', acc: 90 }, { g: w.slice(2), s: 'ɹz', acc: acc - 10 }] : [];
    return { w, acc, err: 'None', brk: flat && i === 1 ? 'unexpected' : '', mono: flat, sy, ph: last ? [{ p: 'ɹ', acc: acc - 10, alt: ['l:70', 'ɹ:' + (acc - 10)] }, { p: 'z', acc: 90, alt: [] }] : [] };
  });
  const acc = words.reduce((a, w) => a + w.acc, 0) / words.length;
  return { words, heard: ref, acc: Math.round(acc), flu: 85, completeness: 100, pros, pron: Math.round(acc * 0.55 + pros * 0.15 + 85 * 0.1 + 20), empty: false };
}

// ───────── 電波がなくても開けるように（サービスワーカー） ─────────
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !DEMO) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* なくても動く */ });
}

// ───────── 新しい版に自動で切りかえる（版21） ─────────
// iPhone のホーム画面のアイコンは、前に開いた画面をそのまま続けて読み直さないことがある。公開先も index.html を
// 10分まで手元に残す。そのため直した版が届かず、古い版のまま動いた（12/21「おさらいでまだ勝手にマイクが入る」）。
// 開いたとき・画面に戻ったときに、公開中の index.html を手元に残った物を使わずに見て、版が新しければ読み直す。
// 練習や設定の途中では読み直さず（版29。設定でキーを入れかけて、ほかのアプリから戻ると消えていた）、ホームか「だれが練習する？」に戻ったときに読み直す
const MY_V = ((/app\.js\?v=(\d+)/.exec(Array.from(document.scripts).map((s) => s.src).join(' ')) || [])[1]) || '';
let newVer = '', reloading = false;
async function checkUpdate() {
  if (DEMO || !MY_V || newVer) return;
  try {
    const t = await (await fetch('index.html?check=' + Date.now(), { cache: 'no-store' })).text();
    const m = /app\.js\?v=(\d+)/.exec(t);
    if (m && m[1] !== MY_V) { newVer = m[1]; if (V.name === 'who' || V.name === 'home') loadNew(); }
  } catch (e) { /* 電波がないときは、いまの版のまま */ }
}
function loadNew() {
  // 同じ版へ何度も読み直さない（公開がまだ途中のときなど）
  if (sessionStorage.getItem('eikaiwa.reload') === newVer) return false;
  sessionStorage.setItem('eikaiwa.reload', newVer);
  reloading = true;
  location.replace(location.pathname + '?u=' + newVer);   // 名前を変えて、手元に残った古い index.html を使わせない
  return true;
}
window.addEventListener('pageshow', () => checkUpdate());

// ───────── 開いたときにマイクの許可を求める（版23） ─────────
// 12/21 ユーザー「マイクが許可されないと全体の動きがおかしくなる。開いた時点で許可させて」。
// 練習の途中（🎤 を初めて押したとき）に許可の窓が出ると、iPhone は音の仕組みが止まり、お手本の声が鳴らなくなることがあった。
// そこで、音の仕組みを作る前（開いた直後）に一度だけ許可を求め、すぐマイクを手放す（開いたままだと声が小さくなる）。
// 許可の窓は機器が出すもので、アプリから「許可」を押すことはできない。もう許可・拒否が決まっていれば何も出さない
let micOk = false;   // この画面を開いてから、マイクを一度でも使えたか
async function micGranted() {
  if (micOk) return true;
  try { if (navigator.permissions && navigator.permissions.query) return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch (e) { /* 調べられない */ }
  return false;
}
async function askMic(back) {
  if (DEMO || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  try {
    if (navigator.permissions && navigator.permissions.query) {
      const q = await navigator.permissions.query({ name: 'microphone' });
      if (q.state === 'granted') { micOk = true; return; }
      if (q.state === 'denied') { if (!back) toast('マイクが許可されていません。発音を判定するには、機器の設定でマイクを許可してください', 8000); return; }
    }
  } catch (e) { /* 調べられない機器では、そのまま求める */ }
  if (A.stream || LS.phase) return;   // もう 🎤 を押して開いている
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true });
    st.getTracks().forEach((t) => t.stop());
    micOk = true;
  } catch (e) {
    // 戻った直後は、iPhone が一時的にマイクを断ることがある。そのときは知らせない（🎤 を押したときに、もう一度求める）
    if (!back) toast('マイクが許可されていません。発音を判定するには、機器の設定でマイクを許可してください', 8000);
  }
}

if (me()) V = { name: 'who' };
render();
// 新しい版へ読み直すときは、読み直したあとで求める（許可の窓が2回出ないように）
checkUpdate().finally(() => { if (!reloading) askMic(); });
// ほかのアプリから戻ったとき（iPhone ではホーム画面のアイコンを押し直したときもこれ）も、開いたときと同じにする。
// iPhone は離れている間に許可を忘れることがあり、そのままだと練習の途中で 🎤 を押したときに許可の窓が出るため
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkUpdate().finally(() => { if (!reloading && !LS.phase) { micOk = false; askMic(true); } });
});
