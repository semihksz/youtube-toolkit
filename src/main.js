const fs = require('fs');
const path = require('path');
const {
  app, BrowserWindow, Tray, Menu, globalShortcut, clipboard, ipcMain, shell, nativeImage, Notification,
} = require('electron');
const { Tools } = require('./tools');
const { Downloader, cancelError } = require('./downloader');
const { parseYoutubeUrl } = require('./youtube');
const { History } = require('./history');

const SHORTCUT = 'CommandOrControl+Shift+Y';

let win = null;
let tray = null;
let quitting = false;
let busy = false;
let jobCancelled = false; // çalışan işe iptal istendi mi (iş başında sıfırlanır)
let toolsReady = null; // devam eden ya da biten kurulum sözü
let toolsDone = false;
let active = 0; // çalışan yt-dlp işlemi sayısı
let updating = null; // devam eden yt-dlp güncellemesi
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;
let tools;
let downloader;
let history;
const infoCache = new Map(); // video id -> yt-dlp ham bilgisi

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => openFromClipboard());
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 480,
    height: 700,
    show: false,
    autoHideMenuBar: true,
    resizable: false,
    maximizable: false,
    title: 'YT Toolkit',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#14151a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
  // Dışarıdaki linkler uygulama içinde açılmasın
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openFromClipboard() {
  const parsed = parseYoutubeUrl(clipboard.readText());
  showWindow();
  const payload = { url: parsed ? parsed.url : null };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => send('open', payload));
  } else {
    send('open', payload);
  }
}

function ensureTools() {
  if (!toolsReady) {
    toolsReady = tools
      .ensure((p) => send('tools:progress', p))
      .then(() => { toolsDone = true; })
      .catch((err) => { toolsReady = null; throw err; });
  }
  return toolsReady;
}

// yt-dlp.exe çalışırken Windows dosyayı kilitler; bu yüzden her yt-dlp kullanımı sayılır
// ve güncelleme yalnızca hiçbiri yokken yapılır.
function ytdlpUpdate() {
  if (updating) return updating;
  if (!toolsDone || active > 0) return Promise.resolve(false);
  updating = tools.updateYtdlp()
    .catch(() => false) // çevrimdışı ya da hata: sessizce atla
    .finally(() => { updating = null; });
  return updating;
}

// isCancelled: iş başına iptal niyeti; beklemelerden sonra, yt-dlp başlamadan önce bakılır
async function withYtdlp(fn, isCancelled = () => false) {
  await ensureTools();
  while (updating) await updating;
  if (isCancelled()) throw cancelError();
  active++;
  try { return await fn(); } finally { active--; }
}

// yt-dlp sıfırdan farklı kodla çıkınca (err.ytdlp) yt-dlp'yi güncellemeyi dener; gerçekten güncellendiyse yalnızca bir kez yeniden dener
async function withUpdateRetry(fn, isCancelled = () => false) {
  try {
    return await withYtdlp(fn, isCancelled);
  } catch (err) {
    if (!err.ytdlp) throw err; // yerel hata ya da iptal: güncelleme kontrolü yapılmaz
    if (isCancelled()) throw cancelError(); // iptal istendiyse güncelleme de yeniden deneme de yok
    if (!(await ytdlpUpdate())) throw err;
    return withYtdlp(fn, isCancelled);
  }
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'))
    .resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(`YT Toolkit — ${SHORTCUT.replace('CommandOrControl', 'Ctrl')}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Panodaki linki aç', click: openFromClipboard },
    { label: 'Pencereyi göster', click: showWindow },
    { type: 'separator' },
    { label: 'Çıkış', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', openFromClipboard);
}

function registerIpc() {
  ipcMain.handle('tools:ensure', async () => {
    try { await ensureTools(); return { ok: true }; }
    catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('url:parse', (_e, text) => {
    const p = parseYoutubeUrl(text);
    return p ? { ok: true, ...p } : { ok: false };
  });

  ipcMain.handle('info:get', async (_e, url) => {
    const p = parseYoutubeUrl(url);
    if (!p) return { ok: false, error: 'Geçerli bir YouTube video linki değil.' };
    try {
      const { raw, view } = await withUpdateRetry(() => downloader.getInfo(p.url));
      infoCache.set(p.id, raw);
      if (infoCache.size > 20) infoCache.delete(infoCache.keys().next().value);
      return { ok: true, info: view, url: p.url };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('job:start', async (_e, { url, options }) => {
    const p = parseYoutubeUrl(url);
    const info = p && infoCache.get(p.id);
    if (!info) return { ok: false, error: 'Video bilgisi bulunamadı, linki yeniden yükle.' };
    if (busy) return { ok: false, error: 'Başka bir indirme sürüyor.' };
    busy = true;
    jobCancelled = false; // iptal niyeti iş başına: önceki işten kalan etkilemez
    try {
      const res = await withUpdateRetry(() => downloader.run({
        url: p.url,
        info,
        options: {
          video: Boolean(options.video),
          audio: Boolean(options.audio),
          transcript: Boolean(options.transcript),
          thumbnail: Boolean(options.thumbnail),
          description: Boolean(options.description),
          quality: Number(options.quality) || 0,
        },
        outDir: app.getPath('downloads'),
        onProgress: (prog) => send('job:progress', prog),
      }), () => jobCancelled);
      if (options.addToList) {
        history.add({
          id: p.id,
          title: info.title,
          channel: info.uploader || info.channel || '',
          duration: info.duration || 0,
          file: res.file,
        });
      }
      if (!win || !win.isVisible()) {
        new Notification({ title: 'İndirme tamamlandı', body: path.basename(res.file) }).show();
      }
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      busy = false;
    }
  });

  ipcMain.handle('history:list', () => history.list());
  ipcMain.handle('history:remove', (_e, id) => {
    history.remove(String(id));
    return history.list();
  });
  ipcMain.handle('history:clear', () => {
    history.clear();
    return [];
  });
  ipcMain.on('history:open', (_e, id) => {
    if (/^[A-Za-z0-9_-]{11}$/.test(id)) shell.openExternal(`https://www.youtube.com/watch?v=${id}`);
  });
  // ZIP hâlâ yerindeyse klasörde göster; silinmişse false döner
  ipcMain.handle('history:show', (_e, id) => {
    const item = history.list().find((x) => x.id === id);
    if (!item || !item.file || !fs.existsSync(item.file)) return false;
    shell.showItemInFolder(item.file);
    return true;
  });

  ipcMain.on('job:cancel', () => {
    if (busy) jobCancelled = true; // run() başlamadan ya da güncelleme beklenirken gelen iptal de kaybolmaz
    downloader.cancel();
  });
  ipcMain.on('shell:show', (_e, file) => {
    if (typeof file === 'string' && path.isAbsolute(file)) shell.showItemInFolder(file);
  });
  ipcMain.on('win:hide', () => win && win.hide());
}

app.whenReady().then(() => {
  tools = new Tools(path.join(app.getPath('userData'), 'tools'));
  downloader = new Downloader(tools);
  history = new History(path.join(app.getPath('userData'), 'history.json'));
  registerIpc();
  createWindow();
  createTray();

  if (!globalShortcut.register(SHORTCUT, openFromClipboard)) {
    new Notification({
      title: 'Kısayol kaydedilemedi',
      body: `${SHORTCUT} başka bir uygulama tarafından kullanılıyor. Tepsi simgesine tıklayabilirsin.`,
    }).show();
  }

  // Her açılışta aynı çağrı: önceki sürümden kalan argümansız kayıt da üzerine yazılır
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });

  // İlk kurulum ve yt-dlp güncellemesi arka planda
  ensureTools().catch(() => {});
  // Uzun açık kalan süreçte yt-dlp eskimesin: boştayken 6 saatte bir sessiz kontrol
  setInterval(() => {
    if (busy) return;
    ytdlpUpdate();
  }, UPDATE_EVERY_MS).unref();
  if (!process.argv.includes('--hidden')) showWindow();
});

// Tepsi uygulaması: pencereler kapanınca çıkma
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
