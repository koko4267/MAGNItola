<p align="center">
  <img src="assets/images/magnitolalogo.jpg" width="160" alt="" />
</p>

# MAGNItola

SoundCloud downloader and offline music player for Windows x64.

[![Latest release](https://img.shields.io/github/v/release/koko4267/MAGNItola?label=release)](https://github.com/koko4267/MAGNItola/releases/latest)
[![Checks](https://github.com/koko4267/MAGNItola/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/koko4267/MAGNItola/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](#english) · [Русский](#русский) · [Releases / История версий](https://github.com/koko4267/MAGNItola/releases)

## English

**[Download for Windows x64](https://github.com/koko4267/MAGNItola/releases/latest)**

Download `MAGNItola-Setup-<version>.exe` under **Assets**. To verify the download, compare its SHA-256 hash with `SHA256SUMS.txt` from the same release.

In the app, paste a SoundCloud track, playlist, or likes link, select a destination folder, and start the download. To play local music, select a folder containing audio files.

- Downloads tracks, playlists, and user likes. Organizes playlists, albums, and likes into folders.
- Preserves compatible MP3 audio and converts other supported streams to MP3 at 192 kbps by default. Saves ID3v2.3 tags and cover art.
- Scans and plays local audio with seeking, shuffle, and repeat.

![MAGNItola downloader and offline player](assets/images/docs/demopic.jpg)

## Русский

MAGNItola — загрузчик музыки из SoundCloud и офлайн-плеер для Windows x64.

**[Скачать для Windows x64](https://github.com/koko4267/MAGNItola/releases/latest)**

Скачайте `MAGNItola-Setup-<версия>.exe` из раздела **Assets**. Для проверки файла сравните его SHA-256 с контрольной суммой в `SHA256SUMS.txt` из того же релиза.

В приложении вставьте ссылку на трек, плейлист или лайки SoundCloud, выберите папку и начните загрузку. Для воспроизведения локальной музыки выберите папку с аудиофайлами.

- Скачивает треки, плейлисты и лайки. Раскладывает плейлисты, альбомы и лайки по папкам.
- Сохраняет совместимые MP3 без перекодирования, остальные поддерживаемые потоки преобразует в MP3 с битрейтом 192 кбит/с по умолчанию. Записывает теги ID3v2.3 и обложки.
- Сканирует и воспроизводит локальные аудиофайлы. Есть перемотка, случайный порядок и повтор.

## Build / Сборка

Windows x64 · Node.js 24 · PowerShell

```powershell
npm.cmd ci
npm.cmd start
npm.cmd run build
```

Installer / Установщик — `dist/MAGNItola-Setup-<version>.exe`.

## License / Лицензия

[MIT](LICENSE) · [lamejs](licenses/lamejs/NOTICE.txt) · [JetBrains Mono](fonts/OFL.txt)
