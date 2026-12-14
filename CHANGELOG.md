# Changelog

## 0.1.0

- Initial public release candidate finalized under the MIT license as `local-budget-ledger`.
- No runtime or test changes since the validated release candidate.

## 0.1.0-rc.2 (private review)

- Clarify trusted storage, shared configuration and timestamp assumptions.
- Record local regression evidence and outstanding publication gates.
- No runtime or test changes; publication remains disabled.

## 0.1.0-rc.1 (private review)

- Preserve preview runtime implementation unchanged.
- Add multi-process contention, interrupted-lock and boundary tests.
- Add ESM type declarations, cross-platform CI configuration, offline examples and recovery guidance.
- Keep publication disabled pending name and license review.


## 0.1.0-preview.1 (private review)

- Extracted the generic reservation, settlement, persistent ledger and integrity-checking behavior.
- Removed application-specific integrations, provider constants and operational constraints unrelated to general budgeting.
- Record reported overruns instead of rejecting them; allow identical usage snapshots; serialize previews using the existing lock.
- Adapted five existing regression scenarios and added four new tests.
- Public release, final license, package name and Windows verification remain pending.
