# Rubik's Cube solver

A fast, deterministic 3×3 Rubik's Cube solver in a single TypeScript file,
built for the make.fun bounty "Build the best Rubik's Cube solver,
29 November 2026".

## How to run

```sh
node main.ts
```

The program reads the cubes from `$MAKEFUN_INPUT_DIR` (default `/input`)
and writes one `solution.txt` per instance into `$MAKEFUN_OUTPUT_DIR`
(default `/output`), creating each `<id>/` directory itself. Each input
instance is a directory holding `cube.txt`, a 54-letter facelet string in
Kociemba order (faces U, R, F, D, L, B). Each answer is a whitespace
separated move string in half-turn metric (`U`, `U2`, `U'` each count as
one move). It needs Node 22 or newer, no dependencies, no network, and no
files outside `/bot`, `/input`, `/output`, `/tmp`.

One run answers all 10 instances in well under the 60-second limit
(about 10 seconds on the test machine), and two runs write identical bytes.

## How it works

The solver is a Kociemba two-phase search, written from scratch in this
file — no solver library, no copied code.

- **Model.** A cubie model (8 corners with orientation, 12 edges with
  orientation) plus the six quarter-turn permutations, from which all 18
  face-turn move tables are derived. Facelets are parsed into cubies and
  back, so a solution is verified by replaying its moves on a clone
  before it is written.
- **Phase 1** reaches the subgroup H (all corners and edges oriented,
  the four middle-slice edges in the slice). It is guided by two pruning
  tables built by breadth-first search at startup: twist+slice
  (2,187 × 495) and flip+slice (2,048 × 495).
- **Phase 2** finishes inside H using only U, D, R2, L2, F2, B2. It is
  guided by corner-permutation+slice (40,320 × 24) and
  edge-permutation+slice (40,320 × 24) pruning tables.
- **Search.** Phase 1 is enumerated by increasing exact depth, and the
  phase 2 finish of each path is tried as the path is met, capped at
  20,000 attempts per depth so one deep depth cannot eat the budget.
  The phase 2 limit is dynamic: while there is no solution yet it
  allows 12 phase 2 moves, and once a solution exists it only accepts a
  strictly shorter total, so the search keeps improving instead of
  re-finding the same answer. It stops at 14 moves (at or under every
  possible par) or when the budget is spent.
- **Determinism.** The budget is counted in search nodes, never in wall
  clock time, and the program never reads the clock, the environment, or
  any file outside its inputs. The same inputs always produce the same
  bytes.

## Results

On the competition's practice set (10 cubes, 16–18-move scrambles):

| | moves | points |
|---|---:|---:|
| i001 | 16 | 812,500 |
| i002 | 21 | 608,163 |
| i003 | 20 | 592,000 |
| i004 | 21 | 555,556 |
| i005 | 19 | 767,313 |
| i006 | 20 | 592,000 |
| i007 | 20 | 592,000 |
| i008 | 19 | 698,615 |
| i009 | 20 | 712,000 |
| i010 | 20 | 650,000 |
| **mean / total** | **19.6** | **658,015** |

The house baseline (make.fun's own two-phase 1.0.0) scores 564,967 on
the same set, with 21–22-move solutions. On a second, freshly generated
set of ten random 16–18-move scrambles the solver averages 19.2 moves,
including one 14-move solution.
