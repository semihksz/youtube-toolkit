# Görevler

## Açık: Dört kritik hata düzeltmesi

Durum: başlamadı. Kodlayıcı ajan git deposu istediği için açılamadı (1 Kasım 2026).
Hatalar kod okunarak bulundu, çalışırken gözlenmedi; önce kodda doğrulanmalı.

### 1. İptal bayrağı takılı kalıyor
- Sorun: `src/downloader.js` içinde `cancelled` yalnızca `run()` başında sıfırlanıyor, `_run()` ise her kapanışta bakıyor. İptalden sonra `getInfo` "İptal edildi" hatası veriyor.
- Çözüm: `run()` bitince `finally` içinde bayrak sıfırlansın. İş yokken gelen `cancel()` bayrağı kalıcı olarak true yapmasın.

### 2. Paketli sürüm ilk açılışta pencere göstermiyor
- Sorun: `src/main.js` içindeki `!app.isPackaged` koşulu pencereyi açtırmıyor; `setLoginItemSettings` da `--hidden` göndermiyor.
- Çözüm: Otomatik başlatmaya `args: ['--hidden']` verilsin. Pencere `--hidden` yoksa her zaman gösterilsin. Eski argümansız kayıt, sonraki açılışta aynı çağrıyla üzerine yazılsın.

### 3. Tek parçadaki hata tüm işi siliyor
- Sorun: Transkript veya kapak adımı hata verince iş duruyor ve inen video da siliniyor.
- Çözüm: Bu iki adımın hataları yakalanıp `notes` dizisine Türkçe not olarak eklensin, ZIP üretilsin. Notlar bitti ekranında (`done-notes`) gösterilir, ZIP'e ayrı not dosyası eklenmez.
- Korunacak: Kullanıcı iptali yine işi durdurur. Video veya ses hatası işi durdurur. Hiç dosya yoksa mevcut `!files.length` davranışı geçerlidir.

### 4. yt-dlp uzun açık kalan süreçte güncellenmiyor
- Sorun: `ensureTools()` sonucu `toolsReady` içinde önbelleğe alınıyor, kontrol yalnızca süreç başlarken yapılıyor.
- Çözüm: `Tools` sınıfına yalnızca yt-dlp'yi kontrol edip güncelleyen ve güncelleme olup olmadığını döndüren bir metot eklensin (mevcut SHA-256 ve atomik yerleştirme kullanılır).
- `src/main.js`: 6 saatte bir boştayken sessiz kontrol yapılsın. Bilgi alma veya indirme iptal dışı bir hatayla bitince bir kez kontrol edilsin; yt-dlp gerçekten güncellendiyse işlem yalnızca bir kez yeniden denensin, değilse orijinal hata gösterilsin.
- Periyodik kontrol hataları kullanıcıya gösterilmez, çevrimdışıyken sessizce atlanır.

### Kısıtlar
- `yt-dlp.exe` çalışırken Windows dosyayı kilitler: indirme veya bilgi alma sürerken güncelleme çalışmaz, meşgulse o tur atlanır, eşzamanlı iki güncelleme olmaz.
- Yeniden deneme iptalde çalışmaz, döngüye girmez, `busy` kilidi tutarlı kalır.
- Yeni npm bağımlılığı eklenmez, arayüz değişikliği beklenmez.
- SHA-256, HTTPS kontrolü, URL'nin yeniden kurulması ve Electron sandbox gevşetilmez.

### Kapsam dışı
`release.yml`, Electron sürümü, `appId`, ZIP sıkıştırma ayarı, otomatik başlatma ayarı arayüzü, ffmpeg/deno güncelleme, indirme hatasında kurulum ekranına düşme, `--load-info-json`, canlı yayın, çıkışta temizlik.

### Bitti tanımı
- Dört hata düzeltilmiş.
- `scripts/test-core.js` birim bölümüne testler eklenmiş: iptalden sonra `getInfo` çalışıyor; iş yokken `cancel()` sonraki çağrıyı bozmuyor; transkript veya kapak hatasında video ZIP'e giriyor ve not ekleniyor; iptal nota dönüşmüyor.
- `npm run test:core` sonucu raporlanmış; ağ veya YouTube kaynaklı başarısızlık varsa açıkça yazılmış.
- Paketli sürüm davranışı test edilemediyse bu belirtilmiş.
