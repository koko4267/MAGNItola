# Contributing / Участие в проекте

Issues and pull requests are welcome in English or Russian. Сообщения об ошибках и pull request можно писать на русском или английском.

## Report a problem / Сообщить о проблеме

Search [existing issues](https://github.com/koko4267/MAGNItola/issues) first. Use the [bug report form](https://github.com/koko4267/MAGNItola/issues/new?template=bug-report.yml) for reproducible problems and an issue to discuss feature ideas. Follow [SECURITY.md](SECURITY.md) for security reports.

Сначала проверьте [открытые задачи](https://github.com/koko4267/MAGNItola/issues). Для воспроизводимых ошибок используйте [форму баг-репорта](https://github.com/koko4267/MAGNItola/issues/new?template=bug-report.yml). Уязвимости сообщайте приватно по инструкции в [SECURITY.md](SECURITY.md).

## Submit a change / Отправить изменение

1. Create a branch from `main` and keep the change focused. Follow the project conventions in [AGENTS.md](AGENTS.md).
2. Use Windows x64 and Node.js 24. Install dependencies using `npm.cmd ci`.
3. Run `npm.cmd test`, `npm.cmd run test:electron`, and `npm.cmd run lint`. If packaging changed, also run `npm.cmd run build` and inspect `dist/win-unpacked/`.
4. Open a pull request against `main`. Describe the user-visible change and how you verified it. Include a screenshot for visible UI changes when helpful.

## Commits / Коммиты

Use [Conventional Commits](https://www.conventionalcommits.org/) for new commits and pull request titles. Start with a type, an optional scope in parentheses, and a short summary. For example, `fix(player): preserve playback after changing folders`. Use `feat` for features, `fix` for bug fixes, and `docs`, `test`, `ci` or `chore` for maintenance.

Для новых коммитов и заголовков pull request используйте Conventional Commits. Например, `fix(player): сохранить воспроизведение при смене папки`. Описывайте одно изменение в каждом коммите. Для изменений, заметных пользователям, добавляйте запись в раздел Unreleased в [истории версий](CHANGELOG.md).

## Releases / Релизы

Move the user-facing entries from Unreleased in [CHANGELOG.md](CHANGELOG.md) into a dated release section. Update `package.json` and `package-lock.json` to the same version, merge the version bump, then push a matching tag such as `v1.4.0`. The [release workflow](.github/workflows/build.yml) tests and builds the Windows installer before publishing it to GitHub Releases. For a manual run, select the intended commit and leave the tag blank to use the package version. New tags require the `v` prefix. Existing unprefixed tags remain valid only at their original commits.

Every release includes `SHA256SUMS.txt`. To enable Authenticode through a trusted CI-compatible certificate, configure the GitHub Actions secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` as required by the certificate. The workflow requires valid signatures on both the installer and the application when signing is configured. Without credentials, the release identifies the installer as unsigned. See [Windows code-signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options).
