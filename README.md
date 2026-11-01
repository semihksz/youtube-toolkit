# YT Toolkit

YouTube linkini kopyala, `Ctrl+Shift+Y` bas; video, ses (mp3), transkript, kapak ve açıklamayı seç, tek bir ZIP olarak İndirilenler klasörüne insin.

- Tepsi uygulaması: kapatınca arka planda çalışmaya devam eder, kurulu sürümde Windows açılışında başlar.
- İlk açılışta yt-dlp, ffmpeg ve deno uygulamanın kendi klasörüne indirilir ve SHA-256 ile doğrulanır. yt-dlp her açılışta güncel mi diye bakılır.
- Transkript videonun kendi dilindedir (elle girilmiş altyazı, yoksa otomatik altyazının orijinal dili).
- Şimdilik tek video; playlist sonraki sürümde.
- Şimdilik yalnızca Windows (`src/tools.js` içindeki araç kurulumu Windows için yazıldı).

## Geliştirme

```bash
npm install
npm start            # uygulamayı çalıştırır
npm run test:core    # araç kurulumu + gerçek bir indirme (internet gerekir)
npm run dist         # dist/ altında ZIP üretir
```

## Sürüm yayınlama

```bash
git tag v0.1.0 && git push --tags
```

`.github/workflows/release.yml` Windows ZIP'ini derleyip Release'e yükler.
