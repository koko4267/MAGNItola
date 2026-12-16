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

## Releases / Релизы

For maintainers, update `package.json` and `package-lock.json` to the same version, merge the version bump, then push a matching tag such as `v1.4.0`. The [release workflow](.github/workflows/build.yml) tests and builds the Windows installer before publishing it to GitHub Releases. Automatic releases start on tags beginning with `v`. For a manual run, select the intended commit and enter either `1.4.0` or `v1.4.0` for version 1.4.0. Leave the tag blank to reuse an existing tag or default to the prefixed form.

Every release includes `SHA256SUMS.txt`. To enable Authenticode through a trusted CI-compatible certificate, configure the GitHub Actions secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` as required by the certificate. The workflow requires valid signatures on both the installer and the application when signing is configured. Without credentials, the release identifies the installer as unsigned. See [Windows code-signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options).
