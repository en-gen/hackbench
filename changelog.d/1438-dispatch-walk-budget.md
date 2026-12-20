### Fixed

- The dispatch walk's return probe now spends one shared step budget per probe instead of a fresh one per nested call, so a chain of branching calls costs a bounded number of steps rather than doubling per level (#1438). A probe that spends the budget refuses; it never answers "returns" or "does not return". Synthetic unit tests count steps at 18 and 64 levels; no ROM corpus involved.
- The dispatch walk no longer keeps the old accumulator value across `AND #imm` (load 5, AND 3 now reads 1, or unknown when it cannot be worked out), and a routine first reached at the call-depth limit is walked again when a shallower call reaches it, so the result no longer depends on call order (#1439). Synthetic unit tests, one machine.
