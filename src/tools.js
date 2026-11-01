// yt-dlp, ffmpeg ve deno'yu uygulamanın kendi klasörüne indirir.
// Her indirme, aynı release'in yayınladığı SHA-256 dosyasıyla doğrulanır;
// doğrulanmayan dosya yerine konmaz.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const yauzl = require('yauzl');

const isWin = process.platform === 'win32';
const MAX_BYTES = 600 * 1024 * 1024;
const STALL_MS = 60_000;

const YT = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const FF = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download';
const DENO = 'https://github.com/denoland/deno/releases/latest/download';

function packages() {
  if (!isWin) {
    throw new Error('Bu platform için araç kurulumu henüz yazılmadı (şimdilik yalnızca Windows).');
  }
  return [
    {
      name: 'yt-dlp',
      files: ['yt-dlp.exe'],
      url: `${YT}/yt-dlp.exe`,
      sumsUrl: `${YT}/SHA2-256SUMS`,
      sumName: 'yt-dlp.exe',
      zip: false,
      refresh: true, // YouTube sık değiştiği için her açılışta güncel mi diye bakılır
    },
    {
      name: 'ffmpeg',
      files: ['ffmpeg.exe', 'ffprobe.exe'],
      url: `${FF}/ffmpeg-master-latest-win64-gpl.zip`,
      sumsUrl: `${FF}/checksums.sha256`,
      sumName: 'ffmpeg-master-latest-win64-gpl.zip',
      zip: true,
    },
    {
      name: 'deno',
      files: ['deno.exe'],
      url: `${DENO}/deno-x86_64-pc-windows-msvc.zip`,
      sumsUrl: `${DENO}/deno-x86_64-pc-windows-msvc.zip.sha256sum`,
      sumName: 'deno-x86_64-pc-windows-msvc.zip',
      zip: true,
    },
  ];
}

function parseSum(text, name) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (m && path.basename(m[2]) === name) return m[1].toLowerCase();
  }
  // PowerShell Get-FileHash çıktısı (deno): "Hash      : ABC..."
  const ps = /^Hash\s*:\s*([0-9a-f]{64})\s*$/im.exec(text);
  if (ps) return ps[1].toLowerCase();
  // Tek satırlık, sadece hash içeren dosyalar
  if (lines.length === 1) {
    const m = /^([0-9a-f]{64})\b/i.exec(lines[0]);
    if (m) return m[1].toLowerCase();
  }
  throw new Error(`${name} için SHA-256 değeri bulunamadı`);
}

async function fetchChecked(url, signal) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('Yalnızca HTTPS indirmelerine izin verilir');
  const res = await fetch(url, { redirect: 'follow', signal });
  if (!res.ok) throw new Error(`İndirme başarısız (${res.status}): ${url}`);
  if (new URL(res.url).protocol !== 'https:') throw new Error('HTTPS dışına yönlendirme reddedildi');
  return res;
}

async function fetchText(url) {
  const res = await fetchChecked(url, AbortSignal.timeout(30_000));
  return res.text();
}

async function downloadVerified(url, dest, expectedSha, onProgress) {
  const ctrl = new AbortController();
  let timer;
  const bump = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctrl.abort(new Error('İndirme zaman aşımına uğradı')), STALL_MS);
  };
  const part = `${dest}.part`;
  try {
    bump();
    const res = await fetchChecked(url, ctrl.signal);
    const total = Number(res.headers.get('content-length')) || 0;
    if (total > MAX_BYTES) throw new Error('Dosya beklenenden büyük');
    let got = 0;
    // Electron içinde fetch parçaları yeniden kullanılan belleğe işaret edebiliyor;
    // diske yazılmadan önce kopyalanır. Hash de akıştan değil, diske yazılan dosyadan alınır.
    const copier = new Transform({
      transform(chunk, _enc, cb) {
        bump();
        got += chunk.length;
        if (got > MAX_BYTES) return cb(new Error('Dosya beklenenden büyük'));
        if (total && onProgress) onProgress(got / total);
        cb(null, Buffer.from(chunk));
      },
    });
    await pipeline(Readable.fromWeb(res.body), copier, fs.createWriteStream(part));
    if ((await sha256Stream(part)) !== expectedSha) {
      throw new Error('SHA-256 uyuşmadı, hiçbir şey kurulmadı');
    }
    fs.renameSync(part, dest);
  } finally {
    clearTimeout(timer);
    fs.rmSync(part, { force: true });
  }
}

async function sha256Stream(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function placeAtomically(tmpFile, dest) {
  if (!isWin) fs.chmodSync(tmpFile, 0o755);
  fs.renameSync(tmpFile, dest);
}

// ZIP içinden istenen dosyaları (klasör yolu fark etmeksizin dosya adıyla) akıtarak çıkarır
function extractFiles(zipPath, wanted, destDir) {
  const MAX_ENTRY = 400 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const found = new Set();
      const fail = (e) => { zip.close(); reject(e); };
      zip.on('error', fail);
      zip.on('end', () => {
        const missing = wanted.filter((w) => !found.has(w));
        if (missing.length) reject(new Error(`Pakette bulunamadı: ${missing.join(', ')}`));
        else resolve();
      });
      zip.on('entry', (entry) => {
        const base = path.posix.basename(entry.fileName);
        if (entry.fileName.endsWith('/') || !wanted.includes(base) || found.has(base)) {
          return zip.readEntry();
        }
        if (entry.uncompressedSize > MAX_ENTRY) return fail(new Error(`${base} beklenenden büyük`));
        zip.openReadStream(entry, (e, stream) => {
          if (e) return fail(e);
          const part = path.join(destDir, `${base}.part`);
          pipeline(stream, fs.createWriteStream(part))
            .then(() => {
              placeAtomically(part, path.join(destDir, base));
              found.add(base);
              zip.readEntry();
            })
            .catch(fail);
        });
      });
      zip.readEntry();
    });
  });
}

class Tools {
  constructor(dir) {
    this.dir = dir;
  }

  path(name) {
    return path.join(this.dir, isWin ? `${name}.exe` : name);
  }

  get ytdlp() { return this.path('yt-dlp'); }
  get ffmpegDir() { return this.dir; }

  // yt-dlp'nin deno ve ffmpeg'i bulabilmesi için PATH'in başına eklenir
  env() {
    const sep = isWin ? ';' : ':';
    return { ...process.env, PATH: `${this.dir}${sep}${process.env.PATH || ''}` };
  }

  ready() {
    return packages().every((p) => p.files.every((f) => fs.existsSync(path.join(this.dir, f))));
  }

  // onProgress({ text, percent }) ; percent 0..1 ya da null
  async ensure(onProgress = () => {}) {
    fs.mkdirSync(this.dir, { recursive: true });
    const pkgs = packages();
    for (let i = 0; i < pkgs.length; i++) {
      const pkg = pkgs[i];
      const allThere = pkg.files.every((f) => fs.existsSync(path.join(this.dir, f)));
      const base = i / pkgs.length;
      const span = 1 / pkgs.length;
      const report = (text, frac) =>
        onProgress({ text, percent: base + span * (frac ?? 0) });

      if (allThere && !pkg.refresh) continue;

      report(`${pkg.name} kontrol ediliyor…`, 0);
      let expected;
      try {
        expected = parseSum(await fetchText(pkg.sumsUrl), pkg.sumName);
      } catch (err) {
        if (allThere) continue; // çevrimdışıysak eldekiyle devam
        throw err;
      }
      if (allThere && sha256File(path.join(this.dir, pkg.files[0])) === expected) continue;

      const tmp = path.join(this.dir, `${pkg.name}.download`);
      report(`${pkg.name} indiriliyor…`, 0);
      await downloadVerified(pkg.url, tmp, expected, (f) =>
        report(`${pkg.name} indiriliyor…`, f * 0.9));

      if (pkg.zip) {
        report(`${pkg.name} açılıyor…`, 0.95);
        await extractFiles(tmp, pkg.files, this.dir);
        fs.rmSync(tmp, { force: true });
      } else {
        placeAtomically(tmp, path.join(this.dir, pkg.files[0]));
      }
    }
    onProgress({ text: 'Araçlar hazır', percent: 1 });
  }

  // Yalnızca yt-dlp'yi kontrol eder; gerçekten yeni sürüm yerleştirildiyse true döner.
  // Çağıran, yt-dlp çalışırken (Windows dosyayı kilitler) bunu çağırmamalıdır.
  updateYtdlp() {
    if (!this._updating) {
      this._updating = this._updateYtdlp().finally(() => { this._updating = null; });
    }
    return this._updating;
  }

  async _updateYtdlp() {
    fs.mkdirSync(this.dir, { recursive: true });
    const pkg = packages().find((p) => p.name === 'yt-dlp');
    const dest = path.join(this.dir, pkg.files[0]);
    const expected = parseSum(await fetchText(pkg.sumsUrl), pkg.sumName);
    if (fs.existsSync(dest) && sha256File(dest) === expected) return false;
    const tmp = path.join(this.dir, `${pkg.name}.download`);
    await downloadVerified(pkg.url, tmp, expected);
    placeAtomically(tmp, dest);
    return true;
  }
}

module.exports = { Tools };
