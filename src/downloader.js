// yt-dlp'yi çalıştırır, seçilen parçaları geçici klasöre indirir ve tek bir ZIP yapar.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const archiver = require('archiver');

const isWin = process.platform === 'win32';

function safeName(s, fallback = 'video') {
  const cleaned = String(s || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  return cleaned || fallback;
}

function uniquePath(file) {
  if (!fs.existsSync(file)) return file;
  const { dir, name, ext } = path.parse(file);
  for (let i = 2; ; i++) {
    const candidate = path.join(dir, `${name} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

function cancelError() {
  const e = new Error('İptal edildi');
  e.cancelled = true;
  return e;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (isWin) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
  else child.kill('SIGTERM');
}

// YouTube'un json3 altyazısı: her olay tek bir satır metin ve başlangıç süresi taşır
function json3Cues(raw) {
  const cues = [];
  for (const e of JSON.parse(raw).events || []) {
    if (!e.segs) continue;
    const text = e.segs.map((s) => s.utf8 || '').join('').replace(/\s*\n\s*/g, ' ').trim();
    if (!text) continue;
    const start = e.tStartMs || 0;
    cues.push({ start, end: start + (e.dDurationMs || 0), text });
  }
  // Bir satır sonraki başlamadan bitsin, örtüşme olmasın
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
  }
  return cues;
}

function stamp(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// YouTube'daki "Konuşma metni" paneli gibi: "0:05  metin", yaklaşık 5 saniyelik bloklar
function cuesToTimestamped(cues, windowMs = 5000) {
  const blocks = [];
  let cur = null;
  for (const c of cues) {
    if (!cur || c.start - cur.start >= windowMs) {
      cur = { start: c.start, text: c.text };
      blocks.push(cur);
    } else {
      cur.text += ` ${c.text}`;
    }
  }
  return blocks.map((b) => `${stamp(b.start)}  ${b.text}`).join('\n');
}

function srtTime(ms) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

function cuesToSrt(cues) {
  return cues
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(Math.max(c.end, c.start + 1))}\n${c.text}\n`)
    .join('\n');
}

// Videonun kendi dili: önce elle girilmiş altyazı, yoksa otomatik "-orig" altyazı
function pickSubtitle(info) {
  const manual = Object.keys(info.subtitles || {}).filter((k) => k !== 'live_chat');
  const auto = Object.keys(info.automatic_captions || {});
  const lang = info.language;
  const origs = auto.filter((k) => k.endsWith('-orig'));
  if (lang) {
    const base = lang.split('-')[0];
    const m = manual.find((k) => k === lang || k.split('-')[0] === base);
    if (m) return { lang: m, auto: false };
    // Birden çok "-orig" olabilir (tr-orig, en-US-orig); videonun diline uyanı seç
    const o = origs.find((k) => k === `${lang}-orig`) || origs.find((k) => k.split('-')[0] === base);
    if (o) return { lang: o, auto: true };
    if (auto.includes(lang)) return { lang, auto: true };
  }
  if (origs.length === 1) return { lang: origs[0], auto: true };
  if (!lang && manual.length === 1) return { lang: manual[0], auto: false };
  return null;
}

class Downloader {
  constructor(tools) {
    this.tools = tools;
    this.child = null;
    this.cancelled = false;
    this.running = false; // run() sürerken true
  }

  // track=false (getInfo): süreç iş takibine girmez; cancel() ona dokunmaz, iptal bayrağı onu etkilemez
  _run(args, { onLine, cwd, track = true } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(this.tools.ytdlp, args, {
        cwd,
        env: this.tools.env(),
        windowsHide: true,
      });
      if (track) this.child = child;
      let out = '';
      let err = '';
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        if (onLine) {
          buf += d;
          const lines = buf.split(/\r?\n/);
          buf = lines.pop();
          lines.forEach(onLine);
        } else {
          out += d;
        }
      });
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (track) this.child = null;
        if (track && this.cancelled) return reject(cancelError());
        if (code === 0) return resolve(out);
        const msg = err.split('\n').filter((l) => /ERROR/.test(l)).pop() || err.trim().split('\n').pop();
        const e = new Error(msg || `yt-dlp ${code} koduyla çıktı`);
        e.ytdlp = true; // yt-dlp sıfırdan farklı kodla çıktı
        reject(e);
      });
    });
  }

  async getInfo(url) {
    const out = await this._run(['--dump-single-json', '--no-playlist', '--no-warnings', url], { track: false });
    const info = JSON.parse(out);
    const heights = [...new Set((info.formats || [])
      .filter((f) => f.vcodec && f.vcodec !== 'none' && f.height)
      .map((f) => f.height))].sort((a, b) => b - a);
    const sub = pickSubtitle(info);
    return {
      raw: info,
      view: {
        id: info.id,
        title: info.title,
        uploader: info.uploader || info.channel || '',
        duration: info.duration || 0,
        thumbnail: info.thumbnail || '',
        heights,
        subtitle: sub ? { lang: sub.lang, auto: sub.auto } : null,
        hasDescription: Boolean(info.description),
      },
    };
  }

  cancel() {
    // Çalışan iş yoksa bayrak kalıcı olarak takılmasın
    if (!this.running) return;
    this.cancelled = true;
    killTree(this.child);
  }

  // options: { video, audio, transcript, thumbnail, description, quality }
  async run({ url, info, options, outDir, onProgress = () => {} }) {
    this.cancelled = false;
    const steps = [];
    if (options.video) steps.push('video');
    if (options.audio) steps.push('audio');
    if (options.transcript) steps.push('transcript');
    if (options.thumbnail) steps.push('thumbnail');
    if (options.description) steps.push('description');
    if (!steps.length) throw new Error('Hiçbir şey seçilmedi');

    const label = {
      video: 'Video indiriliyor', audio: 'Ses indiriliyor',
      transcript: 'Transkript alınıyor', thumbnail: 'Kapak alınıyor',
      description: 'Açıklama kaydediliyor',
    };
    const title = safeName(info.title);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yttk-'));
    this.running = true;
    const files = []; // { src, name }
    const notes = [];
    const common = ['--no-playlist', '--no-warnings', '--newline', '--ffmpeg-location', this.tools.ffmpegDir];

    try {
      for (let i = 0; i < steps.length; i++) {
        if (this.cancelled) throw cancelError();
        const step = steps[i];
        const report = (frac, extra = '') =>
          onProgress({ percent: (i + frac) / steps.length, text: `${label[step]}${extra}` });
        report(0);
        const onLine = (line) => {
          const m = /\[download\]\s+([\d.]+)%/.exec(line);
          if (m) report(Math.min(Number(m[1]) / 100, 1), ` (%${Math.round(Number(m[1]))})`);
        };

        if (step === 'video') {
          const q = Number(options.quality) || 0;
          const cap = q ? `[height<=${q}]` : '';
          await this._run([...common,
            '-f', `bv*${cap}+ba/b${cap}/bv*+ba/b`,
            '--merge-output-format', 'mp4',
            '-o', path.join(work, 'video.%(ext)s'), url], { onLine });
          const f = fs.readdirSync(work).find((n) => n.startsWith('video.') && !n.endsWith('.part'));
          if (!f) throw new Error('Video dosyası bulunamadı');
          files.push({ src: path.join(work, f), name: `${title}${path.extname(f)}` });
        }

        if (step === 'audio') {
          await this._run([...common, '-x', '--audio-format', 'mp3', '--audio-quality', '0',
            '-o', path.join(work, 'audio.%(ext)s'), url], { onLine });
          const f = fs.readdirSync(work).find((n) => n === 'audio.mp3');
          if (!f) throw new Error('Ses dosyası bulunamadı');
          files.push({ src: path.join(work, f), name: `${title}.mp3` });
        }

        if (step === 'transcript') {
          const sub = pickSubtitle(info);
          if (!sub) {
            notes.push('Bu videoda transkript bulunamadı.');
          } else try {
            await this._run([...common, '--skip-download',
              sub.auto ? '--write-auto-subs' : '--write-subs',
              '--sub-langs', sub.lang, '--sub-format', 'json3',
              '-o', path.join(work, 'sub.%(ext)s'), url], { onLine });
            const f = fs.readdirSync(work).find((n) => /^sub\..+\.json3$/.test(n));
            const cues = f ? json3Cues(fs.readFileSync(path.join(work, f), 'utf8')) : [];
            if (!cues.length) {
              notes.push('Transkript indirilemedi.');
            } else {
              const txtPath = path.join(work, 'transcript.txt');
              const srtPath = path.join(work, 'transcript.srt');
              fs.writeFileSync(txtPath, cuesToTimestamped(cues), 'utf8');
              fs.writeFileSync(srtPath, cuesToSrt(cues), 'utf8');
              files.push({ src: txtPath, name: `${title} - transkript.txt` });
              files.push({ src: srtPath, name: `${title} - transkript.${sub.lang}.srt` });
            }
          } catch (err) {
            if (this.cancelled) throw cancelError();
            notes.push(`Transkript alınamadı: ${err.message}`);
          }
        }

        if (step === 'thumbnail') {
          try {
            const base = `https://i.ytimg.com/vi/${info.id}`;
            let res = await fetch(`${base}/maxresdefault.jpg`);
            if (!res.ok) res = await fetch(`${base}/hqdefault.jpg`);
            if (!res.ok) throw new Error('Kapak fotoğrafı alınamadı');
            const p = path.join(work, 'thumb.jpg');
            fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
            files.push({ src: p, name: `${title}.jpg` });
          } catch (err) {
            if (this.cancelled) throw cancelError();
            notes.push(`Kapak fotoğrafı alınamadı: ${err.message}`);
          }
        }

        if (step === 'description') {
          const p = path.join(work, 'description.txt');
          fs.writeFileSync(p, `${info.title}\n${info.uploader || ''}\n${url}\n\n${info.description || ''}`, 'utf8');
          files.push({ src: p, name: `${title} - açıklama.txt` });
        }
      }

      if (!files.length) throw new Error(notes.join(' ') || 'İndirilecek dosya yok');
      onProgress({ percent: 1, text: 'ZIP hazırlanıyor' });

      fs.mkdirSync(outDir, { recursive: true });
      const zipPath = uniquePath(path.join(outDir, `${title} [${info.id}].zip`));
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(zipPath);
        const zip = archiver('zip', { zlib: { level: 6 } });
        out.on('close', resolve);
        out.on('error', reject);
        zip.on('error', reject);
        zip.pipe(out);
        for (const f of files) zip.file(f.src, { name: f.name });
        zip.finalize();
      });
      return { file: zipPath, notes, count: files.length };
    } finally {
      this.running = false;
      this.cancelled = false;
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
}

module.exports = { Downloader, cancelError, json3Cues, cuesToTimestamped, cuesToSrt, pickSubtitle, safeName };
