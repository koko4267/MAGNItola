<p align="center">
  <img src="assets/images/magnitolalogo.jpg" width="160" alt="" />
</p>

# MAGNItola

SoundCloud downloader and offline music player for Windows x64.

[![Latest release](https://img.shields.io/github/v/release/koko4267/MAGNItola?label=release)](https://github.com/koko4267/MAGNItola/releases/latest)
[![Checks](https://github.com/koko4267/MAGNItola/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/koko4267/MAGNItola/actions/workflows/check.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](#english) · [Русский](#русский) · [Releases / История версий](https://github.com/koko4267/MAGNItola/releases) · [Security / Безопасность](SECURITY.md)

## English

**[Download for Windows x64](https://github.com/koko4267/MAGNItola/releases/latest)**

Open the latest release, download `MAGNItola-Setup-<version>.exe` under **Assets**, and verify it before running it. Download `SHA256SUMS.txt` from the same release. In PowerShell, run the command below in the download folder. Compare the SHA-256 hash for your installer with the matching line in the file. If they differ, do not run the installer. The release notes state whether the installer is signed.

```powershell
Get-FileHash .\MAGNItola-Setup-*.exe -Algorithm SHA256
```

In the app, paste a SoundCloud track, playlist, or likes link, select a destination folder, and start the download. To play local music, select a folder containing audio files.

- Downloads tracks, playlists, and user likes. Organizes playlists, albums, and likes into folders.
- Preserves compatible MP3 audio and converts other supported streams to MP3 at 192 kbps by default. Saves ID3v2.3 tags and cover art.
- Scans and plays local audio with seeking, shuffle, and repeat.

![MAGNItola downloader and offline player](assets/images/docs/demopic.jpg)

### Development

Use Windows x64 and Node.js 24. From the repository root in PowerShell:

```powershell
npm.cmd ci
npm.cmd start
npm.cmd test
npm.cmd run test:electron
npm.cmd run lint
npm.cmd run build
```

The build writes `dist/MAGNItola-Setup-<version>.exe`. See [Contributing](CONTRIBUTING.md) for the pull request and release workflow, or [report a bug](https://github.com/koko4267/MAGNItola/issues/new?template=bug-report.yml).

## Русский

MAGNItola — загрузчик музыки из SoundCloud и офлайн-плеер для Windows x64.

**[Скачать для Windows x64](https://github.com/koko4267/MAGNItola/releases/latest)**

Откройте последний релиз, скачайте `MAGNItola-Setup-<версия>.exe` из раздела **Assets** и `SHA256SUMS.txt` из того же релиза. Перед запуском выполните в PowerShell из папки загрузок команду ниже. Сравните SHA-256 установщика со строкой для этого файла в `SHA256SUMS.txt`. Если значения различаются, не запускайте файл. В описании релиза указано, есть ли у установщика цифровая подпись.

```powershell
Get-FileHash .\MAGNItola-Setup-*.exe -Algorithm SHA256
```

В приложении вставьте ссылку на трек, плейлист или лайки SoundCloud, выберите папку и начните загрузку. Для воспроизведения локальной музыки выберите папку с аудиофайлами.

- Скачивает треки, плейлисты и лайки. Раскладывает плейлисты, альбомы и лайки по папкам.
- Сохраняет совместимые MP3 без перекодирования, остальные поддерживаемые потоки преобразует в MP3 с битрейтом 192 кбит/с по умолчанию. Записывает теги ID3v2.3 и обложки.
- Сканирует и воспроизводит локальные аудиофайлы. Есть перемотка, случайный порядок и повтор.

### Разработка

Используйте Windows x64 и Node.js 24. Выполните команды из раздела [Development](#development) в PowerShell из корня репозитория. Сборка создаст `dist/MAGNItola-Setup-<версия>.exe`. См. [инструкцию для участников](CONTRIBUTING.md) или [сообщите об ошибке](https://github.com/koko4267/MAGNItola/issues/new?template=bug-report.yml).

## License / Лицензия

[MIT](LICENSE) · [lamejs](licenses/lamejs/NOTICE.txt) · [JetBrains Mono](fonts/OFL.txt)
