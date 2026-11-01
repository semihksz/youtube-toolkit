// Electron olmadan çekirdeği dener: araç kurulumu, bilgi alma, indirme, ZIP.
const path = require('path');
const os = require('os');
const fs = require('fs');
const AdmZip = require('adm-zip');
const { Tools } = require('../src/tools');
const { Downloader, json3Cues, cuesToTimestamped, cuesToSrt } = require('../src/downloader');
const { parseYoutubeUrl } = require('../src/youtube');

const assert = require('assert');
assert.deepStrictEqual(parseYoutubeUrl('https://youtu.be/jNQXAC9IVRw?t=3'), { id: 'jNQXAC9IVRw', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' });
assert.strictEqual(parseYoutubeUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PLx&index=2').url, 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
assert.strictEqual(parseYoutubeUrl('https://www.youtube.com/shorts/jNQXAC9IVRw').id, 'jNQXAC9IVRw');
assert.strictEqual(parseYoutubeUrl('https://evil.com/watch?v=jNQXAC9IVRw'), null);
assert.strictEqual(parseYoutubeUrl('merhaba dünya'), null);
const j3 = JSON.stringify({ events: [
  { tStartMs: 0, dDurationMs: 999440 },
  { tStartMs: 0, dDurationMs: 3640, segs: [{ utf8: 'merhaba' }] },
  { tStartMs: 1990, dDurationMs: 1650, aAppend: 1, segs: [{ utf8: '\n' }] },
  { tStartMs: 2000, dDurationMs: 4000, segs: [{ utf8: 'dünya' }] },
  { tStartMs: 6000, dDurationMs: 2000, segs: [{ utf8: 'ikinci' }, { utf8: ' blok' }] },
  { tStartMs: 3725000, dDurationMs: 2000, segs: [{ utf8: 'saatlik' }] },
] });
const cues = json3Cues(j3);
assert.strictEqual(cues.length, 4);
assert.strictEqual(cuesToTimestamped(cues), '0:00  merhaba dünya\n0:06  ikinci blok\n1:02:05  saatlik');
assert.ok(cuesToSrt(cues).startsWith('1\n00:00:00,000 --> 00:00:02,000\nmerhaba\n\n2\n00:00:02,000'));
const { pickSubtitle } = require('../src/downloader');
const auto = { 'en-US-orig': [], 'tr-orig': [], tr: [], en: [] };
assert.deepStrictEqual(pickSubtitle({ language: 'tr', subtitles: {}, automatic_captions: auto }), { lang: 'tr-orig', auto: true });
assert.deepStrictEqual(pickSubtitle({ language: 'en', subtitles: {}, automatic_captions: auto }), { lang: 'en-US-orig', auto: true });
assert.deepStrictEqual(pickSubtitle({ language: 'tr', subtitles: { tr: [], en: [] }, automatic_captions: auto }), { lang: 'tr', auto: false });
assert.deepStrictEqual(pickSubtitle({ subtitles: {}, automatic_captions: { 'de-orig': [], de: [] } }), { lang: 'de-orig', auto: true });
assert.strictEqual(pickSubtitle({ language: 'tr', subtitles: {}, automatic_captions: {} }), null);
const { History } = require('../src/history');
const hFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yttk-hist-')), 'history.json');
const h = new History(hFile);
assert.deepStrictEqual(h.list(), []);
h.add({ id: 'jNQXAC9IVRw', title: 'A' });
h.add({ id: 'dQw4w9WgXcQ', title: 'B' });
h.add({ id: 'jNQXAC9IVRw', title: 'A2' }); // tekrar: en üste çıkar, kopya olmaz
assert.deepStrictEqual(new History(hFile).list().map((x) => x.title), ['A2', 'B']);
fs.writeFileSync(hFile, '{bozuk');
const h2 = new History(hFile);
assert.deepStrictEqual(h2.list(), []); // bozuk dosya uygulamayı çökertmez
h2.add({ id: 'dQw4w9WgXcQ', title: 'B' });
h2.remove('dQw4w9WgXcQ');
assert.strictEqual(h2.list().length, 0);
console.log('birim testleri tamam');

// Ağ gerektirmeyen asenkron birim testleri: yt-dlp süreci sahte spawn ile taklit edilir.
async function asyncUnitTests() {
  const cp = require('child_process');
  const { EventEmitter } = require('events');
  const { PassThrough } = require('stream');
  const realSpawn = cp.spawn;
  const realExecFile = cp.execFile;
  let behavior = null; // (args, child) => void ; child.finish(code, stdout, stderr)
  const children = [];
  cp.spawn = (_exe, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = children.length + 1;
    child.exitCode = null;
    child.killed = false; // iptal ile öldürüldü mü
    child.finish = (code, out = '', err = '') => {
      if (child.exitCode !== null) return;
      child.exitCode = code;
      if (out) child.stdout.write(out);
      if (err) child.stderr.write(err);
      setImmediate(() => child.emit('close', code));
    };
    child.kill = () => { child.killed = true; child.finish(1); };
    child.args = args;
    children.push(child);
    setImmediate(() => behavior(args, child, child));
    return child;
  };
  // taskkill yerine, PID'si verilen sahte süreci öldürür
  cp.execFile = (_cmd, args, cb) => {
    const target = children.find((c) => String(c.pid) === args[1]);
    if (target) target.kill();
    if (cb) cb();
  };
  delete require.cache[require.resolve('../src/downloader')];
  const { Downloader: FakeDl } = require('../src/downloader');

  const fakeTools = { ytdlp: 'yt-dlp', ffmpegDir: os.tmpdir(), env: () => ({}) };
  const infoJson = JSON.stringify({ id: 'jNQXAC9IVRw', title: 'Deneme', formats: [] });
  const json3 = JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: 'merhaba' }] }] });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yttk-unit-'));
  const info = { id: 'jNQXAC9IVRw', title: 'Deneme', subtitles: { tr: [] }, language: 'tr' };
  const zipNames = (f) => new AdmZip(f).getEntries().map((e) => e.entryName);
  const origFetch = global.fetch;
  const tick = () => new Promise((r) => setImmediate(r));

  // Videoyu sahte olarak "indirir"; transkript adımında sub dosyası ya da hata verir
  const ytdlp = (subMode) => (args, child) => {
    const o = args[args.indexOf('-o') + 1];
    if (args.includes('--dump-single-json')) return child.finish(0, infoJson);
    if (args.includes('--skip-download')) {
      if (subMode === 'fail') return child.finish(1, '', 'ERROR: HTTP Error 429');
      fs.writeFileSync(o.replace('%(ext)s', 'tr.json3'), subMode === 'badjson' ? '{bozuk' : json3);
      return child.finish(0);
    }
    fs.writeFileSync(o.replace('%(ext)s', 'mp4'), 'video');
    return child.finish(0);
  };

  try {
    // Belirli bir yt-dlp sürecinin başladığı anı söz ile bekler (süre tahmini yok)
    let onStart = null;
    const waitFor = (match) => new Promise((resolve) => { onStart = (child) => { if (match(child.args)) resolve(child); return match(child.args); }; });
    // waitFor ile beklenen süreç asılı kalır (iptal bekler); diğerleri verilen davranışla sonuçlanır
    const hangOn = (_match, rest) => (args, child) => {
      if (onStart && onStart(child)) return undefined;
      return rest(args, child);
    };

    // 1) İş sürerken gelen iptalden sonra getInfo çalışır; iş yokken cancel() sonrakini bozmaz
    const dl = new FakeDl(fakeTools);
    const isVideo = (a) => !a.includes('--dump-single-json') && !a.includes('--skip-download');
    let started = waitFor(isVideo);
    behavior = hangOn(isVideo, ytdlp('ok'));
    const job1 = dl.run({ url: 'u', info, options: { video: true }, outDir });
    const c1 = await started;
    dl.cancel();
    await assert.rejects(job1, /İptal edildi/);
    assert.ok(c1.killed, 'video süreci iptalde öldürülmedi');
    onStart = null;
    behavior = ytdlp('ok');
    assert.strictEqual((await dl.getInfo('u')).view.id, 'jNQXAC9IVRw');
    dl.cancel(); // çalışan iş yok
    assert.strictEqual((await dl.getInfo('u')).view.id, 'jNQXAC9IVRw');
    assert.strictEqual(dl.cancelled, false);

    // 2) run bittikten sonra gelen cancel() takılı kalmaz
    const opts = { video: true, transcript: true, quality: 0 };
    const r0 = await dl.run({ url: 'u', info, options: { video: true }, outDir });
    dl.cancel();
    assert.strictEqual(dl.cancelled, false);
    assert.ok(r0.file);

    // 3) Transkript hatası (yt-dlp hatası, bozuk JSON): video ZIP'e girer, not eklenir
    for (const mode of ['fail', 'badjson']) {
      behavior = ytdlp(mode);
      const r = await dl.run({ url: 'u', info, options: opts, outDir });
      assert.deepStrictEqual(zipNames(r.file), ['Deneme.mp4']);
      assert.strictEqual(r.notes.length, 1);
      assert.ok(r.notes[0].startsWith('Transkript alınamadı'), r.notes[0]);
    }

    // 4) Kapak hatası: video ZIP'e girer, not eklenir
    global.fetch = async () => { throw new Error('ağ yok'); };
    behavior = ytdlp('ok');
    const rt = await dl.run({ url: 'u', info, options: { video: true, thumbnail: true }, outDir });
    assert.deepStrictEqual(zipNames(rt.file), ['Deneme.mp4']);
    assert.ok(rt.notes[0].startsWith('Kapak fotoğrafı alınamadı'), rt.notes[0]);
    global.fetch = origFetch;

    // 5) Video hatası işi durdurur; hiç dosya yoksa mevcut hata davranışı korunur
    behavior = (args, child) => child.finish(1, '', 'ERROR: video yok');
    await assert.rejects(dl.run({ url: 'u', info, options: { video: true }, outDir }), /video yok/);
    behavior = ytdlp('fail');
    await assert.rejects(dl.run({ url: 'u', info, options: { transcript: true }, outDir }), /Transkript alınamadı/);

    // 6) Kullanıcı iptali not'a dönüşmez, iş 'İptal edildi' ile durur; sonra yeni iş çalışır
    // İptal tam transkript süreci başladığında yapılır; video süreci o ana kadar bitmiş olmalı
    const isTranscript = (a) => a.includes('--skip-download');
    started = waitFor(isTranscript);
    behavior = hangOn(isTranscript, ytdlp('ok'));
    const before = fs.readdirSync(outDir).length;
    const pr = dl.run({ url: 'u', info, options: opts, outDir });
    const tChild = await started;
    assert.strictEqual(dl.child, tChild, 'iptal yanlış aşamada: aktif süreç transkript değil');
    assert.ok(children.some((c) => isVideo(c.args) && c.exitCode === 0), 'video adımı bitmemiş');
    dl.cancel();
    const e6 = await pr.catch((e) => e);
    assert.ok(tChild.killed, 'transkript süreci öldürülmedi');
    assert.ok(e6 instanceof Error && e6.cancelled && /İptal edildi/.test(e6.message), 'iptal not\'a döndü ya da başarıyla bitti');
    assert.strictEqual(fs.readdirSync(outDir).length, before, 'iptalde ZIP üretilmemeli');
    onStart = null;
    assert.strictEqual(dl.cancelled, false);
    assert.strictEqual(dl.running, false);
    behavior = ytdlp('ok');
    assert.ok((await dl.run({ url: 'u', info, options: { video: true }, outDir })).file);

    // 7) Hata işareti: yt-dlp çıkış hatası err.ytdlp taşır; yerel hata (bozuk JSON) ve iptal taşımaz
    behavior = (args, child) => child.finish(1, '', 'ERROR: Video unavailable');
    const e1 = await dl.getInfo('u').catch((e) => e);
    assert.strictEqual(e1.ytdlp, true);
    assert.match(e1.message, /Video unavailable/);
    behavior = (args, child) => child.finish(0, '{bozuk');
    const e2 = await dl.getInfo('u').catch((e) => e);
    assert.ok(e2 instanceof Error && !e2.ytdlp, 'JSON hatası ytdlp işareti taşımamalı');
    started = waitFor(isVideo);
    behavior = hangOn(isVideo, ytdlp('ok'));
    const job7 = dl.run({ url: 'u', info, options: { video: true }, outDir });
    await started;
    dl.cancel();
    const e3 = await job7.catch((e) => e);
    assert.ok(e3.cancelled && !e3.ytdlp, 'iptal ytdlp işareti taşımamalı');
    onStart = null;

    // 8) İndirme sürerken getInfo çalışır; cancel() indirme sürecini öldürür, getInfo'yu etkilemez
    started = waitFor(isVideo);
    behavior = hangOn(isVideo, ytdlp('ok'));
    const job8 = dl.run({ url: 'u', info, options: { video: true }, outDir });
    const dlChild = await started;
    assert.strictEqual(dl.child, dlChild);
    assert.strictEqual((await dl.getInfo('u')).view.id, 'jNQXAC9IVRw');
    assert.strictEqual(dl.child, dlChild, 'getInfo indirme sürecini ezdi');
    assert.strictEqual(dlChild.exitCode, null);
    dl.cancel();
    await assert.rejects(job8, /İptal edildi/);
    assert.ok(dlChild.killed, 'indirme süreci öldürülmedi');
    assert.ok(children.filter((c) => c.args.includes('--dump-single-json')).every((c) => !c.killed));
    onStart = null;
    // getInfo çalışırken (iş yokken) gelen cancel() hiçbir şeyi öldürmez ve bayrak bırakmaz
    behavior = ytdlp('ok');
    dl.cancel();
    assert.strictEqual(dl.cancelled, false);

    // 9) Gerçek main.js işleyicileri (sahte electron + sahte spawn): info:get -> job:start -> job:cancel -> info:get
    const handlers = new Map();
    const noop = () => {};
    const win = {
      webContents: { send: noop, isLoading: () => false, once: noop, on: noop, setWindowOpenHandler: noop },
      loadFile: noop, on: noop, setMenu: noop, show: noop, hide: noop, focus: noop,
      isMinimized: () => false, isDestroyed: () => false, isVisible: () => true,
    };
    let ready = null;
    const fakeElectron = {
      app: {
        requestSingleInstanceLock: () => true, on: noop, quit: noop, isPackaged: false,
        getPath: () => os.tmpdir(), setLoginItemSettings: noop,
        whenReady: () => ({ then: (f) => { ready = f; } }),
      },
      BrowserWindow: function BrowserWindow() { return win; },
      Tray: function Tray() { return { setToolTip: noop, setContextMenu: noop, on: noop }; },
      Menu: { buildFromTemplate: () => ({}) },
      globalShortcut: { register: () => true, unregisterAll: noop },
      clipboard: { readText: () => '' },
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: (ch, fn) => handlers.set(ch, fn) },
      shell: {},
      nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
      Notification: function Notification() { return { show: noop }; },
    };
    let toolsEnsure = () => Promise.resolve();
    let toolsUpdate = () => Promise.resolve(false);
    let updateCalls = 0;
    class FakeTools {
      constructor() { Object.assign(this, fakeTools); }
      ensure() { return toolsEnsure(); }
      updateYtdlp() { updateCalls++; return toolsUpdate(); }
    }
    const Module = require('module');
    // main.js'i her çağrıda sıfırdan yükler (modül durumu: busy, toolsReady, updating...)
    const bootMain = () => {
      const realLoad = Module._load;
      Module._load = function load(request, parent, ...rest) {
        if (request === 'electron') return fakeElectron;
        if (request === './tools' && parent && /main\.js$/.test(parent.filename)) return { Tools: FakeTools };
        return realLoad.call(this, request, parent, ...rest);
      };
      handlers.clear();
      delete require.cache[require.resolve('../src/main')];
      try { require('../src/main'); } finally { Module._load = realLoad; }
      ready();
      return (ch, ...a) => handlers.get(ch)({}, ...a);
    };
    const deferred = () => { const d = {}; d.promise = new Promise((res) => { d.resolve = res; }); return d; };
    let ipc = bootMain();
    const urlA = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
    const urlB = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const hangVideo = (args) => !args.includes('--dump-single-json') && !args.includes('--skip-download');
    behavior = ytdlp('ok');
    assert.strictEqual((await ipc('info:get', urlA)).ok, true);
    started = waitFor(hangVideo);
    behavior = hangOn(hangVideo, ytdlp('ok'));
    const jobP = ipc('job:start', { url: urlA, options: { video: true, quality: 0 } });
    await started;
    handlers.get('job:cancel')({}); // arayüzdeki İptal düğmesi
    const jobRes = await jobP;
    assert.deepStrictEqual(jobRes, { ok: false, error: 'İptal edildi' }); // arayüz bunu "İndirme iptal edildi." yapar
    onStart = null;
    behavior = ytdlp('ok');
    const again = await ipc('info:get', urlB); // "Başka link"
    assert.strictEqual(again.ok, true, `iptalden sonra info:get hata verdi: ${again.error}`);
    assert.strictEqual((await ipc('info:get', urlA)).ok, true);

    // Sonraki iş iptalden etkilenmez; iş yokken gelen iptal etkisizdir
    handlers.get('job:cancel')({});
    behavior = ytdlp('ok');
    const okJob = await ipc('job:start', { url: urlA, options: { video: true, quality: 0 } });
    assert.strictEqual(okJob.ok, true, `iş yokken gelen iptal sonraki işi bozdu: ${okJob.error}`);

    // 10) İptal, run() başlamadan önceki beklemelerde kaybolmaz
    const spawned = () => children.length;
    const neverStarted = (before) => assert.strictEqual(spawned(), before, 'iptalden sonra yeni yt-dlp süreci başladı');
    const afterCancelWorks = async (label) => {
      behavior = ytdlp('ok');
      const info2 = await ipc('info:get', urlB);
      assert.strictEqual(info2.ok, true, `${label}: iptalden sonra info:get hata verdi: ${info2.error}`);
      assert.strictEqual((await ipc('info:get', urlA)).ok, true);
      const j = await ipc('job:start', { url: urlA, options: { video: true, quality: 0 } });
      assert.strictEqual(j.ok, true, `${label}: iptalden sonra yeni iş başlamadı: ${j.error}`);
    };

    // 10a) Güncelleme beklerken iptal: job:start, run() öncesi `while (updating)` içinde bekliyor
    // (araç kurulumu beklemesi de aynı pencere: job:start ancak araçlar hazırken çalışabilir)
    {
      ipc = bootMain();
      assert.strictEqual((await ipc('info:get', urlA)).ok, true);
      const upd = deferred();
      toolsUpdate = () => upd.promise;
      // B için yt-dlp hatası: info:get güncelleme kontrolünü başlatır ve bekler
      behavior = (args, child) => {
        if (args.includes(urlB)) return child.finish(1, '', 'ERROR: Sign in to confirm');
        return ytdlp('ok')(args, child);
      };
      const failingInfo = ipc('info:get', urlB);
      for (let i = 0; i < 20 && updateCalls === 0; i++) await tick();
      assert.ok(updateCalls > 0, 'güncelleme kontrolü başlamadı');
      const before = spawned();
      const jobP2 = ipc('job:start', { url: urlA, options: { video: true, quality: 0 } });
      await tick();
      handlers.get('job:cancel')({});
      upd.resolve(false);
      assert.strictEqual((await failingInfo).ok, false);
      assert.deepStrictEqual(await jobP2, { ok: false, error: 'İptal edildi' });
      neverStarted(before);
      toolsUpdate = () => Promise.resolve(false);
      await afterCancelWorks('10a');
    }

    // 10b) yt-dlp hatası sonrası güncelleme sırasında iptal: yeniden deneme başlamaz
    {
      ipc = bootMain();
      assert.strictEqual((await ipc('info:get', urlA)).ok, true);
      const upd = deferred();
      toolsUpdate = () => upd.promise;
      behavior = (args, child) => {
        if (hangVideo(args)) return child.finish(1, '', 'ERROR: Requested format is not available');
        return ytdlp('ok')(args, child);
      };
      updateCalls = 0;
      const jobP3 = ipc('job:start', { url: urlA, options: { video: true, quality: 0 } });
      for (let i = 0; i < 50 && updateCalls === 0; i++) await tick();
      assert.ok(updateCalls > 0, 'hata sonrası güncelleme kontrolü başlamadı');
      const before = spawned();
      handlers.get('job:cancel')({});
      upd.resolve(true); // yt-dlp güncellendi: iptal yoksa yeniden denenirdi
      assert.deepStrictEqual(await jobP3, { ok: false, error: 'İptal edildi' });
      neverStarted(before);
      toolsUpdate = () => Promise.resolve(false);
      await afterCancelWorks('10b');
    }
  } finally {
    global.fetch = origFetch;
    cp.spawn = realSpawn;
    cp.execFile = realExecFile;
    delete require.cache[require.resolve('../src/downloader')];
  }
  console.log('asenkron birim testleri tamam');
}

(async () => {
  await asyncUnitTests();
  const toolsDir = process.env.TOOLS_DIR || path.join(os.tmpdir(), 'yttk-test-tools');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yttk-out-'));
  const tools = new Tools(toolsDir);
  let last = '';
  await tools.ensure((p) => {
    if (p.text !== last) { last = p.text; console.log(`[araç] ${Math.round(p.percent * 100)}% ${p.text}`); }
  });
  const dl = new Downloader(tools);
  const url = process.argv[2] || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
  const { raw, view } = await dl.getInfo(url);
  console.log('bilgi:', JSON.stringify({ ...view, thumbnail: undefined }));
  const res = await dl.run({
    url, info: raw, outDir,
    options: { video: true, audio: true, transcript: true, thumbnail: true, description: true, quality: 360 },
    onProgress: (p) => process.stdout.write(`\r${Math.round(p.percent * 100)}% ${p.text}        `),
  });
  console.log('\nsonuç:', res);
  for (const e of new AdmZip(res.file).getEntries()) console.log(' -', e.entryName, e.header.size);
  console.log('ZIP:', res.file);
})().catch((e) => { console.error('\nHATA:', e); process.exit(1); });
