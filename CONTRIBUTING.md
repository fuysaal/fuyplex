# Contributing to Fuyplex

Thanks for your interest in improving Fuyplex! This project is open source under the Apache 2.0 licence, and contributions of all kinds are welcome.

## Ways to contribute

- **Report bugs** — open an [issue](https://github.com/fuysaal/fuyplex/issues) with clear steps to reproduce, your operating system, and what you expected to happen.
- **Suggest features** — open an issue describing the use case before writing code, so we can agree on the approach.
- **Submit fixes** — small, focused pull requests are easiest to review.

## Development setup

```bash
git clone https://github.com/fuysaal/fuyplex.git
cd fuyplex
npm install
npm run dev
```

See the [README](README.md#development) for the project layout and the available scripts.

## Before you open a pull request

Please make sure the checks pass locally:

```bash
npm run check   # lint + typecheck
npm test        # unit tests
```

For changes that affect the UI or a user-facing flow, also run the relevant end-to-end tests:

```bash
npm run build
npm run test:e2e
```

A pre-commit hook runs lint and typecheck automatically.

The dependency-free repository privacy guard checks the current checkout for private files,
specific credential patterns and hardcoded home paths. Run it before staging changes:

```bash
node --test scripts/check-repository-privacy.test.cjs
node scripts/check-repository-privacy.cjs
```

CI runs the same checks on Windows and Linux. The guard reports only rule, file and line,
never credential values. Existing synthetic fixtures have exact file-scoped fingerprints;
do not add real secrets to the exceptions. This is not a complete secret scanner and does
not erase or scan the complete historical Git record.

## Guidelines

- Keep pull requests focused; one logical change per PR.
- Match the existing code style (enforced by ESLint and Prettier — run `npm run format`).
- Add or update tests for behaviour you change.
- Write clear commit messages explaining the *why*, not just the *what*.
- For larger or architectural changes, open an issue to discuss first.

## Reporting security issues

Please do **not** report security vulnerabilities through public issues. Use the repository's **Security** tab to report them privately; see [SECURITY.md](SECURITY.md) for details.

## Licence

By contributing, you agree that your contributions will be licensed under the Apache License 2.0, the same licence as the project.
