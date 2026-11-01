// İndirme geçmişi: yalnızca video kimliği ve başlık gibi küçük bilgiler saklanır.
// Kapak görseli kopyalanmaz; liste ekranı onu YouTube'dan (i.ytimg.com) çağırır.
const fs = require('fs');
const path = require('path');

const MAX_ITEMS = 500;
const ID = /^[A-Za-z0-9_-]{11}$/;

function valid(x) {
  return x && typeof x.id === 'string' && ID.test(x.id) && typeof x.title === 'string';
}

class History {
  constructor(file) {
    this.file = file;
    this.items = null;
  }

  _load() {
    if (this.items) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.items = Array.isArray(data) ? data.filter(valid) : [];
    } catch {
      this.items = [];
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.items, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  list() {
    this._load();
    return this.items;
  }

  // Aynı video tekrar eklenirse eskisi silinip en üste alınır
  add({ id, title, channel = '', duration = 0, file = '' }) {
    this._load();
    this.items = [
      { id, title, channel, duration, file, addedAt: new Date().toISOString() },
      ...this.items.filter((x) => x.id !== id),
    ].slice(0, MAX_ITEMS);
    this._save();
  }

  remove(id) {
    this._load();
    this.items = this.items.filter((x) => x.id !== id);
    this._save();
  }

  clear() {
    this.items = [];
    this._save();
  }
}

module.exports = { History };
