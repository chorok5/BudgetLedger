# Contributing to BudgetLedger

Bug reports, documentation corrections and focused improvements are welcome.

## Local development

Use Node.js 22 or later. Clone the repository and run:

```sh
npm run check
npm test
npm run example
npm pack --dry-run
```

The project has no runtime dependencies. Keep examples offline and use disposable directories for filesystem tests. Do not test on valuable files or production state.

## Issues and pull requests

Describe the behavior, expected result, Node.js version, operating system and a minimal reproducible example. Remove credentials and private data. Keep changes focused, add regression tests for behavior changes, and document any new assumptions or limitations. Avoid weakening safety checks or adding dependencies without discussing the tradeoff first.

For security issues follow [SECURITY.md](SECURITY.md) rather than posting sensitive details publicly. Contributions are subject to the project's [MIT license](LICENSE).
