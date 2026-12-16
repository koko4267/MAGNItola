# Changelog / История версий

## Unreleased / В разработке

- Pull requests must pass both the secret scan and Windows checks. New release tags use the `v` prefix.
- Для слияния нужны успешная проверка секретов и тесты Windows. Теги новых релизов начинаются с `v`.

## [1.3.2](https://github.com/koko4267/MAGNItola/releases/tag/v1.3.2) · 2026-12-15

- Private SoundCloud links are excluded from MP3 metadata. Releases include an installer checksum and signing status.
- Приватные ссылки SoundCloud больше не записываются в метаданные MP3. К установщику прилагается контрольная сумма, а в описании релиза указан статус цифровой подписи.

## [1.3.1](https://github.com/koko4267/MAGNItola/releases/tag/1.3.1) · 2026-12-12

- The app now retrieves the SoundCloud client ID at runtime. Large download queues render more efficiently.
- Приложение получает идентификатор клиента SoundCloud во время работы. Ускорено отображение больших очередей загрузки.

## [1.3.0](https://github.com/koko4267/MAGNItola/releases/tag/1.3.0) · 2026-11-28

- Added shuffle, repeat and volume controls.
- В плеере появились случайный порядок, повтор и регулировка громкости.

## [1.2.1](https://github.com/koko4267/MAGNItola/releases/tag/1.2.1) · 2026-11-26

- Fixed download cancellation and added rotating playback animations.
- Исправлена отмена загрузок. Добавлена смена анимаций при воспроизведении.

## [1.2.0](https://github.com/koko4267/MAGNItola/releases/tag/1.2.0) · 2026-11-22

- Switched to installer-only distribution and improved library metadata handling.
- Программа распространяется только через установщик. Улучшена обработка метаданных фонотеки.

## [1.1.1](https://github.com/koko4267/MAGNItola/releases/tag/v1.1.1) · 2026-11-16

- Added a Windows NSIS installer and improved startup performance.
- Добавлен установщик NSIS для Windows. Ускорен запуск приложения.

## [1.1.0](https://github.com/koko4267/MAGNItola/releases/tag/v1.1.0) · 2026-10-26

- Added organized download folders and bundled fonts. The archived ZIP reports version 1.0.0 internally.
- Добавлены папки для сортировки загрузок и встроенные шрифты. Внутри архивного ZIP указана версия 1.0.0.

## [1.0.0](https://github.com/koko4267/MAGNItola/releases/tag/v1.0.0) · 2026-10-16

- First Windows x64 release of the SoundCloud MP3 downloader.
- Первый выпуск загрузчика MP3 из SoundCloud для Windows x64.
