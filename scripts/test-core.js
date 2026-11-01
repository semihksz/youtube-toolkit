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
    child.pid = 1;
    child.exitCode = null;
    child.finish = (code, out = '', err = '') => {
      if (child.exitCode !== null) return;
      child.exitCode = code;
      if (out) child.stdout.write(out);
      if (err) child.stderr.write(err);
      setImmediate(() => child.emit('close', code));
    };
    child.kill = () => child.finish(1);
    children.push(child);
    setImmediate(() => behavior(args, child));
    return child;
  };
  // taskkill yerine sahte süreci bitirir
  cp.execFile = (_cmd, _args, cb) => { children[children.length - 1].finish(1); if (cb) cb(); };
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
    // 1) İptalden sonra getInfo çalışır; iş yokken cancel() sonrakini bozmaz
    const dl = new FakeDl(fakeTools);
    behavior = () => {}; // asılı kalır, iptal bekler
    const p = dl.getInfo('u');
    await tick();
    await tick();
    dl.cancel();
    await assert.rejects(p, /İptal edildi/);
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
    behavior = (args, child) => { if (!args.includes('--skip-download')) ytdlp('ok')(args, child); };
    const pr = dl.run({ url: 'u', info, options: opts, outDir });
    for (let i = 0; i < 100 && !dl.child; i++) await new Promise((r) => setTimeout(r, 10));
    while (dl.child && !dl.child.stdout.listenerCount('data')) await tick();
    // video adımı bitip transkript (asılı) adımına geçene kadar bekle
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 10));
      if (dl.child && children.length >= 2 && dl.child === children[children.length - 1] && dl.child.exitCode === null) break;
    }
    dl.cancel();
    await assert.rejects(pr, /İptal edildi/);
    assert.strictEqual(dl.cancelled, false);
    assert.strictEqual(dl.running, false);
    behavior = ytdlp('ok');
    assert.ok((await dl.run({ url: 'u', info, options: { video: true }, outDir })).file);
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
