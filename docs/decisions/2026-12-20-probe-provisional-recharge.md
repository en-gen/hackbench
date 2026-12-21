Proposed 2026-12-20 (alpha-1438, #1438, PR #1451; night-shift [PROP], awaiting owner)

# A provisional state re-reached in one probe is charged again

## Question

CodeRabbit found that a provisional routine state (cut by a cycle or the depth cap, so never memoised) is decoded and charged again each time it is reached within one top-level probe. That contradicts the wording "each routine state is charged once per top-level probe". Should a provisional state re-reached in one probe be free?

## Options considered

1. Keep the scheme and correct the wording: decided (non-provisional) states are charged once per probe; a provisional state is re-decided and re-charged each time.
2. Cache provisional results per probe, keyed on the state plus its stack context, so a re-reach is free.

## Ruling

wording not recorded. 2026-12-20, night shift: option 1. `[PROP]`

## Why

- The cost is coverage only. Decoded steps stay bounded by the budget (the closure merge is not counted, see the third question), and a refusal is explicit (`probeBudget`), so it never produces a wrong verdict.
- The corpus peak charge is 1424 to 1473 against a budget of 4000, with zero budget stops on 7 ROMs x 201 ids (one run, one machine). About 4000 calls of a self-recursive helper in one probe would be needed to bind.
- Option 2 is where four earlier review rounds found order dependence: a provisional verdict is true only under the stack that produced it, so a key that omits the stack context gives order-dependent answers and one that includes it saves little.
- The behavior is pinned: `test/suite/unit/HandlerWalkBudget.synthetic.test.ts` (R calls a self-recursive S twice: budget 6 refuses, budget 20 decides; probeSteps 18 for 2 calls, 60 for 8). Making provisional states free turns those tests red (planted once, synthetic carts).

## Applies to

`src/rom/dispatch/HandlerWalk.ts` (`probeReturns` doc and charge-site comment), and the budget paragraph in `docs/sprites/sprite-gfx-routine-reading.md`.

# Second question: refusal precedence

## Question

CodeRabbit found a wrong stop label: `refusal ??= ...` keeps the first refusal met, so when a branch hits the depth cap before the budget runs out, the stop reads `probeDepth` although the budget was spent. Should budget take precedence?

## Options considered

1. Budget takes precedence over depth at the three refusal sites and in the final selection, with a trigger test and the order fuzz extended.
2. Accept and document it as a known limit; precedence unchanged.

## Ruling

wording not recorded. 2026-12-20, night shift: option 2. `[PROP]`

## Why

- Label only. The verdict is a refusal either way, never a return or non-return, and a return on any branch still wins.
- Precedence interacts with the order-independence invariants (a remembered verdict skips the depth cap), so changing it needs a fresh review round.
- No corpus probe stops at all: zero `probeBudget`, `probeDepth` or `insnBudget` stops on 7 ROMs x 201 ids (one run, one machine).

## Applies to

`src/rom/dispatch/HandlerWalk.ts` (`probeReturns` doc), the "What this does NOT cover" sentence in `docs/sprites/sprite-gfx-routine-reading.md`, and the changelog line.

# Third question: closure merge cost

## Question

CodeRabbit found that the closure merge at a call site (`closure.add(k)` for every state in a remembered callee's closure) is work the step budget does not count. A parent calling a routine with 1,300 distinct returning callees 1,300 times stays under 4,000 steps but does about 1.7 million set operations: quadratic in closure size, not the exponential re-walk #1438 fixed. Should merge work count against the budget, or should the closure representation change?

## Options considered

1. Change the representation (shared or persistent sets) or charge the merge size against the budget.
2. Accept and document: the budget bounds decoded steps; the merge is not counted.

## Ruling

wording not recorded. 2026-12-20, night shift: option 2. `[PROP]`

## Why

- Not reachable on the corpus: peak charge 1424-1473 against a budget of 4000, and zero `probeBudget`, `probeDepth` or `insnBudget` stops on 7 ROMs x 201 ids (one run, one machine).
- Either change touches the closure bookkeeping the order-independence invariants rest on, so it needs its own review round.

## Applies to

`src/rom/dispatch/HandlerWalk.ts` (`DEFAULT_PROBE_BUDGET` comment and `probeReturns` doc), the budget paragraph and the "What this does NOT cover" sentence in `docs/sprites/sprite-gfx-routine-reading.md`, and the changelog line.
