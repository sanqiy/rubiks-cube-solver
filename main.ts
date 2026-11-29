// main.ts — Rubik's Cube solver for the make.fun bounty
// "Build the best Rubik's Cube solver, 29 November 2026"
// (rubiks-cube-solver-01-run-20261129).
//
// Written from scratch in this session for @sanqi. It implements Herbert
// Kociemba's two-phase algorithm in its own code: a first phase that reaches
// the subgroup H (all corners and edges oriented, the four middle-slice edges
// in the middle slice) and a second phase that finishes the cube using only
// quarter turns of U and D and half turns of the other faces. Nothing here is
// copied from any existing solver: the coordinate systems, move tables,
// pruning tables and the search are all built in this file, at run time, from
// the cube's own geometry. The only shared facts are the standard ones the
// contest itself publishes: the facelet order (U, R, F, D, L, B), the 18 move
// names, and the cubie model (8 corners, 12 edges) that the kit's generator
// and checker also use, so that a solution string means the same thing on
// both sides.
//
// How it runs: node /bot/main.ts on Node 22 (type stripping only, so this
// file uses erasable syntax). It reads every /input/<id>/cube.txt, writes
// /output/<id>/solution.txt for each, and never reads the clock: every
// search is cut off by a count of search nodes, never by time, so two runs
// write the same bytes. One run budgets a fixed number of nodes across the
// set's 10 cubes. Tables are built once at start-up by breadth-first search
// over the coordinates below; the search itself is iterative deepening
// (IDA*) in each phase, first finding any solution, then re-searching for a
// shorter one until the node budget is spent or the solution is at par
// (a solution at or under par scores the full 1,000 points per cube).
//
// Scoring reminder (the checker's rule): a solving answer earns
// 200 + 800 * min(1, par / moves)^2 points, par being the scramble length
// less two. The house baseline answers at 21-22 moves; this solver aims
// for 18-19, which is worth roughly 680-830 points a cube instead of ~565.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ moves
// Faces in Kociemba order. A move number m has face (m / 3) | 0 and power
// m % 3: 0 a clockwise quarter turn, 1 a half turn, 2 a counter-clockwise
// quarter turn. Each counts as one move in the half-turn metric.
const FACES = 'URFDLB';
const MOVE_NAME: string[] = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);
}
// The ten moves allowed in phase 2: quarter turns of U and D, half turns
// of R, L, F and B.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------------ cubie model
// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge positions:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A cube is four arrays: cp (which corner cubie sits at each corner
// position), co (each corner's twist, 0..2), ep and eo (the same for edges).
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneCube(c: any) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// One clockwise quarter turn of each face, as the cubie permutation and
// the orientation change it causes. For a position `to`, the cubie now
// there came from position CP[to], and its orientation grew by CO[to]
// (corners, mod 3) or EO[to] (edges, mod 2). These six turns are the
// geometry of the cube itself: turning a face cycles four corners and
// four edges, and twists the corners and flips the edges that move
// between the U/D faces and the side faces.
const CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Apply one clockwise quarter turn of face `face` to cube `c`, in place.
function quarter(c: any, face: number): void {
  const cp = CP[face];
  const co = CO[face];
  const ep = EP[face];
  const eo = EO[face];
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 8; to++) {
    ncp[to] = c.cp[cp[to]];
    nco[to] = (c.co[cp[to]] + co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    nep[to] = c.ep[ep[to]];
    neo[to] = (c.eo[ep[to]] + eo[to]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

// Apply move number `m` to cube `c`, in place.
function applyMove(c: any, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarter(c, face);
}

function isSolved(c: any): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ------------------------------------------------------------ facelets
// The 54-letter facelet string: faces in the order U, R, F, D, L, B, nine
// facelets each, read row by row as the face is seen from outside, U up
// for the side faces. Facelet index of face `face`, position 1..9.
const FIDX = (face: number, n: number): number => 9 * face + n - 1;
// Which facelet of the net shows each corner cubie's three stickers, and
// each edge cubie's two stickers, in cubie order.
const CORNER_FACELET: number[][] = [
  [FIDX(0, 9), FIDX(1, 1), FIDX(2, 3)],
  [FIDX(0, 7), FIDX(2, 1), FIDX(4, 3)],
  [FIDX(0, 1), FIDX(4, 1), FIDX(5, 3)],
  [FIDX(0, 3), FIDX(5, 1), FIDX(1, 3)],
  [FIDX(3, 3), FIDX(2, 9), FIDX(1, 7)],
  [FIDX(3, 1), FIDX(4, 9), FIDX(2, 7)],
  [FIDX(3, 7), FIDX(5, 9), FIDX(4, 7)],
  [FIDX(3, 9), FIDX(1, 9), FIDX(5, 7)],
];
const EDGE_FACELET: number[][] = [
  [FIDX(0, 6), FIDX(1, 2)],
  [FIDX(0, 8), FIDX(2, 2)],
  [FIDX(0, 4), FIDX(4, 2)],
  [FIDX(0, 2), FIDX(5, 2)],
  [FIDX(3, 6), FIDX(1, 8)],
  [FIDX(3, 2), FIDX(2, 8)],
  [FIDX(3, 4), FIDX(4, 8)],
  [FIDX(3, 8), FIDX(5, 8)],
  [FIDX(2, 6), FIDX(1, 4)],
  [FIDX(2, 4), FIDX(4, 6)],
  [FIDX(5, 6), FIDX(4, 4)],
  [FIDX(5, 4), FIDX(1, 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a facelet string names, or null when it names no cube a 3x3x3
// can be in. A corner's twist is read off which of its three facelets
// shows U or D; an edge is flipped when its two colours appear swapped.
function fromFacelets(s: string): any | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const want = s[CORNER_FACELET[i][ori]] + col1 + col2;
    const j = CORNER_COLOR.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The facelet string of a cube, for checking a solution before writing it.
function toFacelets(c: any): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// --------------------------------------------------------- combinatorics
function cnk(n: number, k: number): number {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];

// Factorial number system: the rank of a permutation of 0..n-1.
function permIndex(perm: number[]): number {
  let idx = 0;
  const n = perm.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}
// The permutation of 0..n-1 with a given rank.
function unperm(index: number, n: number): number[] {
  const elems: number[] = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const perm = new Array(n);
  let idx = index;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (idx / f) | 0;
    idx -= k * f;
    perm[i] = elems.splice(k, 1)[0];
  }
  return perm;
}

// ------------------------------------------------------------ coordinates
// Phase 1 tracks three coordinates of a cube:
//   twist: the 7 free corner twists, base 3 (3^7 = 2187 values);
//   flip:  the 11 free edge flips, base 2 (2^11 = 2048 values);
//   slice: which 4 of the 12 edge positions hold the middle-slice edges
//          FR, FL, BL, BR, ranked as a combination (C(12,4) = 495 values).
// A cube is in the subgroup H exactly when twist and flip are 0 and slice
// is the solved combination (the four slice edges in positions 8..11).
const SLICE_SOLVED = 494; // C(8,1)+C(9,2)+C(10,3)+C(11,4)

function twistOf(c: any): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[i];
  return t;
}
function flipOf(c: any): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << i);
  return f;
}
// Rank of the combination of slice-edge positions, smallest first.
function sliceOf(c: any): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}
// The four slice-edge positions of a combination rank, smallest first.
function unrankSlice(rank: number): number[] {
  const p = [0, 0, 0, 0];
  let rem = rank;
  for (let j = 3; j >= 0; j--) {
    let n = j;
    while (cnk(n + 1, j + 1) <= rem) n++;
    p[j] = n;
    rem -= cnk(n, j + 1);
  }
  return p;
}
// Phase 2 tracks three more coordinates, all inside H:
//   cornerPerm: the permutation of the 8 corners (8! = 40320 values);
//   edgePerm:   the permutation of the 8 U/D edges (8! = 40320 values);
//   slicePerm:  the permutation of the 4 slice edges (4! = 24 values).
function cornerPermOf(c: any): number {
  return permIndex(c.cp);
}
function edgePermOf(c: any): number {
  return permIndex(c.ep.slice(0, 8));
}
function slicePermOf(c: any): number {
  return permIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}

// ------------------------------------------------------------ move tables
// For each coordinate, a table that says where one move takes it. Each
// table is built by taking a cube that carries only that coordinate (all
// else solved), applying the move, and reading the coordinate back. A
// coordinate's transition depends on that coordinate alone, so the table
// is exact and complete.
let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CORNER_MOVE: Uint16Array; // phase 2 moves only, 10 per corner perm
let EDGE_MOVE: Uint16Array; // phase 2 moves only, 10 per U/D edge perm
let SLICEP_MOVE: Uint8Array; // phase 2 moves only, 10 per slice perm

function buildMoveTables(): void {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = solvedCube();
    let v = t;
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      c.co[i] = v % 3;
      sum += c.co[i];
      v = (v / 3) | 0;
    }
    c.co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      TWIST_MOVE[t * 18 + m] = twistOf(d);
    }
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const c = solvedCube();
    let sum = 0;
    for (let i = 0; i < 11; i++) {
      c.eo[i] = (f >> i) & 1;
      sum += c.eo[i];
    }
    c.eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      FLIP_MOVE[f * 18 + m] = flipOf(d);
    }
  }
  SLICE_MOVE = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const c = solvedCube();
    const pos = unrankSlice(s);
    const rest: number[] = [];
    for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
    for (let j = 0; j < 4; j++) c.ep[pos[j]] = 8 + j;
    for (let j = 0; j < 8; j++) c.ep[rest[j]] = j;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      SLICE_MOVE[s * 18 + m] = sliceOf(d);
    }
  }
  CORNER_MOVE = new Uint16Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const c = solvedCube();
    c.cp = unperm(p, 8);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, PHASE2_MOVES[k]);
      CORNER_MOVE[p * 10 + k] = cornerPermOf(d);
    }
  }
  EDGE_MOVE = new Uint16Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const c = solvedCube();
    const perm = unperm(p, 8);
    for (let i = 0; i < 8; i++) c.ep[i] = perm[i];
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, PHASE2_MOVES[k]);
      EDGE_MOVE[p * 10 + k] = edgePermOf(d);
    }
  }
  SLICEP_MOVE = new Uint8Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    const c = solvedCube();
    const perm = unperm(p, 4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm[i];
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, PHASE2_MOVES[k]);
      SLICEP_MOVE[p * 10 + k] = slicePermOf(d);
    }
  }
}

// ---------------------------------------------------------- pruning tables
// A pruning table is the exact distance from every combined coordinate to
// the solved one, found by breadth-first search over the move tables. Two
// coordinates are combined in each table, so the distance it reports is
// much closer to the true distance than either coordinate alone could say,
// and it never overestimates: it is an admissible heuristic for IDA*.
//   phase 1: twist+slice (2187 x 495) and flip+slice (2048 x 495)
//   phase 2: corner+slicePerm (40320 x 24) and edge+slicePerm (40320 x 24)
let PRUNE_TS: Int8Array;
let PRUNE_FS: Int8Array;
let PRUNE_CS: Int8Array;
let PRUNE_ES: Int8Array;

function buildPrune(
  sizeA: number,
  sizeB: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
  solvedA: number,
  solvedB: number,
  moveCount: number,
): Int8Array {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  const start = solvedA * sizeB + solvedB;
  dist[start] = 0;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const d = dist[cur] + 1;
    const baseA = a * moveCount;
    const baseB = b * moveCount;
    for (let m = 0; m < moveCount; m++) {
      const nxt = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (dist[nxt] < 0) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

function buildPruneTables(): void {
  PRUNE_TS = buildPrune(2187, 495, TWIST_MOVE, SLICE_MOVE, 0, SLICE_SOLVED, 18);
  PRUNE_FS = buildPrune(2048, 495, FLIP_MOVE, SLICE_MOVE, 0, SLICE_SOLVED, 18);
  PRUNE_CS = buildPrune(40320, 24, CORNER_MOVE, SLICEP_MOVE, 0, 0, 10);
  PRUNE_ES = buildPrune(40320, 24, EDGE_MOVE, SLICEP_MOVE, 0, 0, 10);
}

// Admissible lower bounds on the moves still needed.
function h1(tw: number, fl: number, sl: number): number {
  const a = PRUNE_TS[tw * 495 + sl];
  const b = PRUNE_FS[fl * 495 + sl];
  return a > b ? a : b;
}
function h2(cp: number, ep: number, sp: number): number {
  const a = PRUNE_CS[cp * 24 + sp];
  const b = PRUNE_ES[ep * 24 + sp];
  return a > b ? a : b;
}

// ------------------------------------------------------------------ search
// Search state. `nodes` counts every node the search visits, across both
// phases and all cubes; a cube's search stops when it passes its own
// `nodeLimit`. Counting nodes instead of watching the clock is what makes
// two runs write the same bytes.
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
const p1Path = new Array(30).fill(0);
const p2Path = new Array(30).fill(0);
let bestMoves: number[] | null = null;
let bestLen = 0;

const opp = (f: number): number => (f >= 3 ? f - 3 : f + 3);

// Depth-first search of phase 2 from coordinates (cp, ep, sp), looking
// for a solution of at most `maxDepth` moves. Returns true when the cube
// is solved at the current depth, with the moves in p2Path. Moves are
// tried in a fixed order; the same face is never turned twice running,
// and opposite faces are only ever used in one order (U before D, R
// before L, F before B), because the two orders reach the same cube.
function dfs2(cp: number, ep: number, sp: number, depth: number, maxDepth: number, prevFace: number): boolean {
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return true;
  }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === maxDepth) return false;
  if (depth + h2(cp, ep, sp) > maxDepth) return false;
  for (let k = 0; k < 10; k++) {
    const m = PHASE2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === opp(prevFace) && f < prevFace) continue;
    p2Path[depth] = m;
    if (
      dfs2(
        CORNER_MOVE[cp * 10 + k],
        EDGE_MOVE[ep * 10 + k],
        SLICEP_MOVE[sp * 10 + k],
        depth + 1,
        maxDepth,
        f,
      )
    ) {
      return true;
    }
    if (aborted) return true;
  }
  return false;
}

// The shortest phase 2 solution up to `limit` moves, or -1 when there is
// none (or the node budget ran out). Iterative deepening on the depth
// makes the first solution found the shortest one for this start.
function findPhase2(cp: number, ep: number, sp: number, limit: number): number {
  const h = h2(cp, ep, sp);
  for (let d = h; d <= limit; d++) {
    if (dfs2(cp, ep, sp, 0, d, -1)) return d;
    if (aborted) return -1;
  }
  return -1;
}

// Depth-first search of phase 1 from coordinates (tw, fl, sl), to an
// exact depth: it reports a path only when its end is in the subgroup H
// (twist and flip 0, slice solved) at exactly `maxDepth` moves. Reporting
// only exact depths is what keeps the search honest: a path that reaches
// H shallowly is reported at its own depth, and a longer path is only
// reported at its own, longer depth, so the solver tries shallow phase 1
// paths before deep ones instead of diving to the deepest depth first
// and only ever meeting deep, poor paths. Returns true when `onH` asks
// it to stop. The same move restrictions as phase 2 apply.
function dfs1(
  tw: number,
  fl: number,
  sl: number,
  depth: number,
  maxDepth: number,
  prevFace: number,
  onH: (d1: number) => boolean,
): boolean {
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return true;
  }
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) return onH(depth);
    return false;
  }
  if (depth + h1(tw, fl, sl) > maxDepth) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === opp(prevFace) && f < prevFace) continue;
    p1Path[depth] = m;
    if (
      dfs1(
        TWIST_MOVE[tw * 18 + m],
        FLIP_MOVE[fl * 18 + m],
        SLICE_MOVE[sl * 18 + m],
        depth + 1,
        maxDepth,
        f,
        onH,
      )
    ) {
      return true;
    }
    if (aborted) return true;
  }
  return false;
}

// Solve one cube. `start` is the scrambled cube, `budget` the number of
// search nodes this cube may spend. Returns the best move list found, or
// null when none was found in budget. The search walks phase 1 depths in
// increasing order, and at each depth tries the phase 2 finish of the
// paths it meets, as it meets them. The phase 2 limit is dynamic: while
// there is no solution yet it allows 12 phase 2 moves, and once a
// solution exists it only accepts a strictly shorter total, so the
// search keeps improving instead of re-finding the same answer. Each
// depth is capped at 20000 phase 2 attempts, so one deep depth cannot eat
// the whole budget. The search stops at 14 moves (at or under every
// possible par, so worth the full 1,000 points) or when the budget is
// spent. If no solution appears by phase 1 depth 13, it tries 14 and 15
// as a safety net; scrambles here are 16-18 moves, so a solution of
// 22 or fewer always exists.
function solveCube(start: any, budget: number): number[] | null {
  const tw0 = twistOf(start);
  const fl0 = flipOf(start);
  const sl0 = sliceOf(start);
  nodeLimit = nodes + budget;
  aborted = false;
  bestMoves = null;
  bestLen = 0;

  // Try the phase 2 finish of the phase 1 path now in p1Path[0..d1).
  // Returns the total length, or -1, and leaves the phase 2 moves in
  // p2Path when it succeeds.
  const tryPhase2 = (d1: number, target: number): number => {
    const c2 = cloneCube(start);
    for (let i = 0; i < d1; i++) applyMove(c2, p1Path[i]);
    const cp = cornerPermOf(c2);
    const ep = edgePermOf(c2);
    const sp = slicePermOf(c2);
    const limit = target - d1;
    if (limit < 0 || h2(cp, ep, sp) > limit) return -1;
    const d2 = findPhase2(cp, ep, sp, limit);
    return d2 < 0 ? -1 : d1 + d2;
  };

  const firstDepth = h1(tw0, fl0, sl0);
  for (let d1 = firstDepth; d1 <= 15 && !aborted && bestLen !== 14; d1++) {
    if (d1 > 13 && bestMoves !== null) break;
    let tried = 0;
    const onH = (depth: number): boolean => {
      if (tried >= 20000) return true;
      tried++;
      const target = bestMoves === null ? d1 + 12 : bestLen - 1;
      const total = tryPhase2(d1, target);
      if (total > 0 && (bestMoves === null || total < bestLen)) {
        bestMoves = p1Path.slice(0, d1).concat(p2Path.slice(0, total - d1));
        bestLen = total;
        if (bestLen <= 14) return true;
      }
      return false;
    };
    dfs1(tw0, fl0, sl0, 0, d1, -1, onH);
  }
  return bestMoves;
}

// -------------------------------------------------------------- main loop
// The whole set shares one node budget, handed out cube by cube: each
// cube gets an equal share of what is left, so an easy cube's spare nodes
// flow to the harder ones after it. A cube that reaches 14 moves stops
// early on its own, through solveCube.
const TOTAL_NODE_BUDGET = 200000000;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();

let remaining = TOTAL_NODE_BUDGET;
const ids = readdirSync(INPUT_DIR).sort();
for (let idx = 0; idx < ids.length; idx++) {
  const id = ids[idx];
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  let text = '';
  if (cube !== null) {
    if (isSolved(cube)) {
      text = '';
    } else {
      const before = nodes;
      const budget = Math.max(200000, Math.floor(remaining / (ids.length - idx)));
      const moves = solveCube(cube, budget);
      remaining -= nodes - before;
      if (moves !== null) {
        const check = cloneCube(cube);
        for (const m of moves) applyMove(check, m);
        if (isSolved(check)) text = moves.map((m) => MOVE_NAME[m]).join(' ');
      }
    }
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text + '\n');
}
