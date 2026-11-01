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

(async () => {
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
