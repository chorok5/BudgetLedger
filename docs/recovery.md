# Offline recovery (operator procedure)

A busy-or-interrupted error is deliberately ambiguous. Do not treat an old lock timestamp or missing PID as proof that no writer exists. Automatic expiry could allow two writers and lose reservations.

1. Stop admission and all processes that can access this account's ledger. Disable restarts and scheduled jobs. Account for other hosts; shared/network storage is unsupported.
2. Preserve an offline copy of the entire account directory (including lock and pending files). Preserve provider usage records and outstanding job receipts.
3. If only a leftover `ledger.lock` exists, the operator has verified exclusive offline access, and the committed `ledger.json` is intact, remove only that lock. Restart with admission still disabled and call `preview(0, at)` for the applicable period. A successful preview validates the envelope and ledger structure, not the accuracy of external usage.
4. If a pending file exists, the committed file is missing/corrupt, or an operation's outcome is uncertain, do not delete the pending file, reinitialize, or guess which version to restore. Keep admission blocked until a reviewed recovery reconciles all reservations and actual usage against trusted records. This release has no automated recovery for these cases.
5. Resume only after resolving any ambiguity about executed work, reconciling the usage snapshot, and confirming the configured limits. Never release an unresolved reservation merely because its planned end passed.

This procedure assumes a trusted local filesystem and a single coordinated operator. No guarantee of power-loss durability, hostile-writer protection, or distributed locking is made.
