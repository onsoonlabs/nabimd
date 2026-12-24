# Contributing

Thank you for your interest in Nabi Markdown.

## Issues are welcome

Open an issue to report a problem or share feedback. The most useful reports
say which screen language you used (한국어 or English), which document you were
writing (its title, or the `doc=` part of the address), a minimal anonymized example, and
what the verdict said. Please do not paste personal information into an issue.

Report security problems privately as described in [SECURITY.md](SECURITY.md).

## Pull requests

The project does not merge outside pull requests yet. Code is licensed under
the AGPL and problem-bank content under CC BY-SA, and the maintainer has not
yet chosen a contributor-rights agreement that fits those licenses and the
project's commercial-licensing goals. Until one exists, unsolicited pull
requests are closed without merging. An issue that describes the change is the
best way to propose it.

## Working locally

Requires Node.js `22.13`–`22.x`, `24.x`, or `26` or later.

```bash
npm ci
npm run dev
```

Run `npm run check` in a Git clone with `origin/main` available. The problem
bank checks compare review records against that branch. The command checks
types, Korean copy, third-party notices and the problem bank, runs unit tests,
builds the app and verifies the bundle.

Run the browser tests separately. Use the last command for full keyboard coverage.

```bash
npx playwright install chromium
npm run test:e2e
npm run test:keyboard
```

Korean screen copy lives in `src/i18n/ko.ts` and ends its sentences in "~다";
`npm run lint:ko-copy` checks that, and that components carry no copy of their
own.

## History

Nabi Markdown started as an individual entry in OpenAI Build Week (July 2026),
whose rules required the submission to stay the entrant's own work. That was the
original reason outside contributions were closed.
