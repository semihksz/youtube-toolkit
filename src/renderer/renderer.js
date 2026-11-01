const $ = (id) => document.getElementById(id);
const views = ['setup', 'input', 'history', 'loading', 'options', 'progress', 'done', 'error'];

let state = 'setup';
let currentUrl = null;
let resultFile = null;
let toolsOk = false;

function show(name) {
  state = name;
  for (const v of views) $(`view-${v}`).hidden = v !== name;
  if (name === 'input') $('url-input').focus();
}

function fmtDuration(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function showError(msg, backTo = 'input') {
  $('error-text').textContent = msg;
  $('error-back').onclick = () => show(backTo);
  show('error');
}

async function setupTools() {
  show('setup');
  $('setup-error').hidden = true;
  $('setup-retry').hidden = true;
  const res = await window.api.ensureTools();
  if (!res.ok) {
    $('setup-error').textContent = `Kurulum başarısız: ${res.error}`;
    $('setup-error').hidden = false;
    $('setup-retry').hidden = false;
    return false;
  }
  toolsOk = true;
  return true;
}

async function loadUrl(url) {
  show('loading');
  const res = await window.api.getInfo(url);
  if (!res.ok) return showError(res.error, 'input');

  const info = res.info;
  currentUrl = res.url;
  $('title').textContent = info.title;
  $('sub').textContent = `${info.uploader} · ${fmtDuration(info.duration)}`;
  $('thumb').src = info.thumbnail;

  const q = $('o-quality');
  q.replaceChildren();
  const best = document.createElement('option');
  best.value = '0';
  best.textContent = 'En iyi';
  q.append(best);
  for (const h of info.heights.filter((x) => x >= 144)) {
    const o = document.createElement('option');
    o.value = String(h);
    o.textContent = `${h}p`;
    q.append(o);
  }
  q.value = info.heights.includes(1080) ? '1080' : '0';

  const t = $('o-transcript');
  const note = $('transcript-note');
  if (info.subtitle) {
    t.disabled = false;
    note.textContent = `.txt + .srt · ${info.subtitle.lang}${info.subtitle.auto ? ' (otomatik)' : ''}`;
  } else {
    t.checked = false;
    t.disabled = true;
    note.textContent = 'bu videoda yok';
  }
  t.closest('.opt').classList.toggle('disabled', t.disabled);

  const d = $('o-description');
  d.disabled = !info.hasDescription;
  if (d.disabled) d.checked = false;
  show('options');
}

function renderHistory(items) {
  const list = $('history-list');
  list.replaceChildren();
  $('history-empty').hidden = items.length > 0;
  $('history-clear').hidden = items.length === 0;
  for (const it of items) {
    const li = document.createElement('li');

    // Kapak kopyalanmaz; doğrudan YouTube'un görsel sunucusundan çağrılır
    const img = document.createElement('img');
    img.src = `https://i.ytimg.com/vi/${it.id}/mqdefault.jpg`;
    img.alt = '';
    img.loading = 'lazy';

    const meta = document.createElement('div');
    meta.className = 'h-meta';
    const title = document.createElement('div');
    title.className = 'h-title';
    title.textContent = it.title;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    const date = new Date(it.addedAt).toLocaleDateString('tr-TR');
    sub.textContent = [it.channel, it.duration ? fmtDuration(it.duration) : '', date].filter(Boolean).join(' · ');

    const actions = document.createElement('div');
    actions.className = 'h-actions';
    const mk = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = fn;
      actions.append(b);
    };
    mk('YouTube\'da aç', () => window.api.historyOpen(it.id));
    mk('Klasörde göster', async () => {
      const ok = await window.api.historyShow(it.id);
      $('history-msg').textContent = ok ? '' : 'Bu ZIP dosyası artık yerinde değil.';
      $('history-msg').hidden = ok;
    });
    mk('Tekrar indir', () => loadUrl(`https://www.youtube.com/watch?v=${it.id}`));
    mk('Sil', async () => renderHistory(await window.api.historyRemove(it.id)));

    meta.append(title, sub, actions);
    li.append(img, meta);
    list.append(li);
  }
}

async function showHistory() {
  $('history-msg').hidden = true;
  renderHistory(await window.api.historyList());
  show('history');
}

async function handleOpen({ url }) {
  if (state === 'progress' || state === 'setup') return;
  if (url) loadUrl(url);
  else {
    $('url-input').value = '';
    $('input-error').hidden = true;
    show('input');
  }
}

$('url-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = await window.api.parseUrl($('url-input').value);
  if (!p.ok) {
    $('input-error').textContent = 'Bu bir YouTube video linki gibi görünmüyor. Playlist linkleri şimdilik desteklenmiyor, tek bir video linki ver.';
    $('input-error').hidden = false;
    return;
  }
  $('input-error').hidden = true;
  loadUrl(p.url);
});

$('open-history').onclick = showHistory;
$('history-back').onclick = () => show('input');
$('history-clear').onclick = async () => {
  if (confirm('Geçmiş listesindeki tüm kayıtlar silinsin mi? İndirdiğin ZIP dosyalarına dokunulmaz.')) {
    renderHistory(await window.api.historyClear());
  }
};
$('back').onclick =() => { $('url-input').value = ''; show('input'); };
$('again').onclick = () => { $('url-input').value = ''; show('input'); };
$('setup-retry').onclick = () => setupTools().then((ok) => ok && show('input'));

$('download').onclick = async () => {
  const options = {
    video: $('o-video').checked,
    audio: $('o-audio').checked,
    transcript: $('o-transcript').checked,
    thumbnail: $('o-thumbnail').checked,
    description: $('o-description').checked,
    quality: $('o-quality').value,
    addToList: $('o-history').checked,
  };
  if (!Object.entries(options).some(([k, v]) => k !== 'quality' && k !== 'addToList' && v)) {
    $('sub').textContent = 'En az bir seçenek işaretle.';
    return;
  }
  $('progress-bar').style.width = '0%';
  $('progress-text').textContent = 'Başlıyor…';
  show('progress');
  const res = await window.api.startJob(currentUrl, options);
  if (!res.ok) {
    return showError(res.error === 'İptal edildi' ? 'İndirme iptal edildi.' : res.error, 'options');
  }
  resultFile = res.file;
  $('done-file').textContent = res.file;
  $('done-notes').textContent = res.notes.join(' ');
  show('done');
};

$('cancel').onclick = () => window.api.cancelJob();
$('show').onclick = () => resultFile && window.api.showFile(resultFile);

window.api.onToolsProgress((p) => {
  $('setup-bar').style.width = `${Math.round(p.percent * 100)}%`;
  $('setup-text').textContent = p.text;
});
window.api.onJobProgress((p) => {
  $('progress-bar').style.width = `${Math.round(p.percent * 100)}%`;
  $('progress-text').textContent = p.text;
});
window.api.onOpen(handleOpen);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state !== 'progress') window.api.hide();
});

(async () => {
  if (await setupTools()) show('input');
})();
