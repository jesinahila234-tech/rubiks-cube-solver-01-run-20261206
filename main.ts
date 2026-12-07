// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// A from-scratch implementation of Kociemba's two-phase algorithm, written for
// this competition. It reads /input/<id>/cube.txt (a 54-letter facelet string
// in Kociemba order, faces U, R, F, D, L, B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
//
// Phase 1 brings the cube into the subgroup G1 = <U, D, R2, L2, F2, B2>
// (corners and edges oriented, middle-slice edges in the middle slice).
// Phase 2 finishes it with G1 moves only. Both phases are IDA* searches with
// pruning tables built at startup by breadth-first search, and every search
// is bounded by a fixed node budget (never by the clock), so the program is
// fully deterministic: two runs produce byte-identical output.
//
// Node 22 runs this file as-is (erasable TypeScript only). No dependencies,
// no network, no clock reads, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U, R, F, D, L, B. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
// Edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const FACES = 'URFDLB';
// The six quarter turns as cubie permutations (cp, co, ep, eo), one row per
// face in FACES order. A move number is face * 3 + power, power 0 = quarter,
// 1 = half, 2 = counter-quarter.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

// Facelet indices of each corner and edge position, in the order of the
// colour names below. Face f starts at 9 * FACES.indexOf(f).
const F = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply one quarter turn of face `face` (0..5) to the cubie, in place.
function applyFace(c: Cubie, face: number): void {
  const cp = BASIC_CP[face];
  const co = BASIC_CO[face];
  const ep = BASIC_EP[face];
  const eo = BASIC_EO[face];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + eo[to]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

// Apply move number m (face * 3 + power) to the cubie, in place.
function applyMove(c: Cubie, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(c, face);
}

function applyMoves(c: Cubie, moves: number[]): Cubie {
  for (const m of moves) applyMove(c, m);
  return c;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Parse a 54-letter facelet string into a cubie, or null if it names no cube.
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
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

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return FACT[n] / (FACT[k] * FACT[n - k]);
}

// Corner orientation: twist = sum co[i] * 3^i for i = 0..6 (co[7] is implied).
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[i];
  return t;
}
function coFromTwist(t: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(t / POW3[i]) % 3;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Edge orientation: flip = sum eo[i] * 2^i for i = 0..10 (eo[11] is implied).
function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += eo[i] * (1 << i);
  return f;
}
function eoFromFlip(f: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = (f >> i) & 1;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}

// Middle-slice edge positions: the 4 middle edges (values 8..11) sit in 4 of
// the 12 slots; their combination rank is C(p0,1)+C(p1,2)+C(p2,3)+C(p3,4),
// which is 494 when they occupy the middle slice (slots 8..11). The slice
// coordinate is 494 - rank, so the solved / G1 state has slice = 0,
// matching twist and flip (0 = solved). Phase 1 aims for (0, 0, 0).
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return (
    494 -
    (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4))
  );
}
function epFromSlice(s: number): number[] {
  const pos = new Array<number>(4);
  let rest = 494 - s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= rest) p++;
    pos[k - 1] = p;
    rest -= binom(p, k);
  }
  const ep = new Array<number>(12);
  const others = [0, 1, 2, 3, 4, 5, 6, 7];
  let oi = 0;
  const isMid = new Set(pos);
  for (let i = 0; i < 12; i++) {
    if (isMid.has(i)) ep[i] = 8 + pos.indexOf(i);
    else ep[i] = others[oi++];
  }
  return ep;
}

// Corner permutation as a Lehmer code, 0..40319.
function cornerPermOf(cp: number[]): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) c++;
    p += c * FACT[7 - i];
  }
  return p;
}
function cpFromCornerPerm(p: number): number[] {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const cp = new Array<number>(8);
  let rest = p;
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = Math.floor(rest / f);
    rest -= c * f;
    cp[i] = avail.splice(c, 1)[0];
  }
  return cp;
}

// Permutation of the 8 U/D edges (values 0..7) over slots 0..7, Lehmer code.
function edgePermOf(ep: number[]): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) c++;
    p += c * FACT[7 - i];
  }
  return p;
}
function epFromEdgePerm(p: number): number[] {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = new Array<number>(12);
  let rest = p;
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const c = Math.floor(rest / f);
    rest -= c * f;
    ep[i] = avail.splice(c, 1)[0];
  }
  ep[8] = 8;
  ep[9] = 9;
  ep[10] = 10;
  ep[11] = 11;
  return ep;
}

// Permutation of the 4 middle edges (values 8..11) over slots 8..11, Lehmer.
function slicePermOf(ep: number[]): number {
  let p = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++;
    p += c * FACT[3 - i];
  }
  return p;
}
function epFromSlicePerm(p: number): number[] {
  const avail = [8, 9, 10, 11];
  const ep = new Array<number>(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  let rest = p;
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const c = Math.floor(rest / f);
    rest -= c * f;
    ep[8 + i] = avail.splice(c, 1)[0];
  }
  return ep;
}

// ------------------------------------------------------- move + pruning tables
// A move table maps coordinate -> coordinate after one move (18 moves).
function buildMoveTable(
  size: number,
  decode: (x: number) => Cubie,
  encode: (c: Cubie) => number,
): Int32Array {
  const tab = new Int32Array(size * 18);
  for (let s = 0; s < size; s++) {
    for (let m = 0; m < 18; m++) {
      const c = decode(s);
      applyMove(c, m);
      tab[s * 18 + m] = encode(c);
    }
  }
  return tab;
}

function cubieWithCo(co: number[]): Cubie {
  const c = solvedCubie();
  c.co = co;
  return c;
}
function cubieWithEo(eo: number[]): Cubie {
  const c = solvedCubie();
  c.eo = eo;
  return c;
}
function cubieWithEp(ep: number[]): Cubie {
  const c = solvedCubie();
  c.ep = ep;
  return c;
}
function cubieWithCp(cp: number[]): Cubie {
  const c = solvedCubie();
  c.cp = cp;
  return c;
}

// Breadth-first depths from the solved coordinate, over the given moves.
function bfsDepths(size: number, tab: Int32Array, moves: number[]): Uint8Array {
  const depth = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s];
    for (const m of moves) {
      const ns = tab[s * 18 + m];
      if (depth[ns] === 255) {
        depth[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

// Breadth-first depths over a product of two coordinates.
function bfsDepths2(
  sizeA: number,
  sizeB: number,
  tabA: Int32Array,
  tabB: Int32Array,
  moves: number[],
): Uint8Array {
  const total = sizeA * sizeB;
  const depth = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s];
    const a = Math.floor(s / sizeB);
    const b = s - a * sizeB;
    for (const m of moves) {
      const ns = tabA[a * 18 + m] * sizeB + tabB[b * 18 + m];
      if (depth[ns] === 255) {
        depth[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

interface Tables {
  twistMove: Int32Array;
  flipMove: Int32Array;
  sliceMove: Int32Array;
  cornerPermMove: Int32Array;
  edgePermMove: Int32Array;
  slicePermMove: Int32Array;
  twistPrun: Uint8Array;
  flipPrun: Uint8Array;
  slicePrun: Uint8Array;
  twistFlipPrun: Uint8Array;
  flipSlicePrun: Uint8Array;
  twistSlicePrun: Uint8Array;
  cornerPermPrun: Uint8Array;
  edgePermPrun: Uint8Array;
  slicePermPrun: Uint8Array;
  cornerSlicePrun: Uint8Array;
  edgeSlicePrun: Uint8Array;
}

function buildTables(): Tables {
  const twistMove = buildMoveTable(2187, (t) => cubieWithCo(coFromTwist(t)), (c) => twistOf(c.co));
  const flipMove = buildMoveTable(2048, (f) => cubieWithEo(eoFromFlip(f)), (c) => flipOf(c.eo));
  const sliceMove = buildMoveTable(495, (s) => cubieWithEp(epFromSlice(s)), (c) => sliceOf(c.ep));
  const cornerPermMove = buildMoveTable(40320, (p) => cubieWithCp(cpFromCornerPerm(p)), (c) => cornerPermOf(c.cp));
  const edgePermMove = buildMoveTable(40320, (p) => cubieWithEp(epFromEdgePerm(p)), (c) => edgePermOf(c.ep));
  const slicePermMove = buildMoveTable(24, (p) => cubieWithEp(epFromSlicePerm(p)), (c) => slicePermOf(c.ep));
  const twistPrun = bfsDepths(2187, twistMove, ALL_MOVES);
  const flipPrun = bfsDepths(2048, flipMove, ALL_MOVES);
  const slicePrun = bfsDepths(495, sliceMove, ALL_MOVES);
  const twistFlipPrun = bfsDepths2(2187, 2048, twistMove, flipMove, ALL_MOVES);
  const flipSlicePrun = bfsDepths2(2048, 495, flipMove, sliceMove, ALL_MOVES);
  const twistSlicePrun = bfsDepths2(2187, 495, twistMove, sliceMove, ALL_MOVES);
  const cornerPermPrun = bfsDepths(40320, cornerPermMove, P2_MOVES);
  const edgePermPrun = bfsDepths(40320, edgePermMove, P2_MOVES);
  const slicePermPrun = bfsDepths(24, slicePermMove, P2_MOVES);
  const cornerSlicePrun = bfsDepths2(40320, 24, cornerPermMove, slicePermMove, P2_MOVES);
  const edgeSlicePrun = bfsDepths2(40320, 24, edgePermMove, slicePermMove, P2_MOVES);
  return {
    twistMove, flipMove, sliceMove, cornerPermMove, edgePermMove, slicePermMove,
    twistPrun, flipPrun, slicePrun, twistFlipPrun, flipSlicePrun, twistSlicePrun,
    cornerPermPrun, edgePermPrun, slicePermPrun, cornerSlicePrun, edgeSlicePrun,
  };
}

// ------------------------------------------------------------------- search
// Face of move m, and the face opposite it (U<->D, R<->L, F<->B).
const OPPOSITE = [3, 4, 5, 0, 1, 2];

interface SearchState {
  tables: Tables;
  // Shared node counters (deterministic budgets, never the clock).
  nodes1: number;
  nodes2: number;
  budget1: number;
  budget2: number;
  // Best solution found so far for the current cube.
  best: number;
  bestMoves: number[] | null;
}

function h1(t: Tables, twist: number, flip: number, slice: number): number {
  const a = t.twistFlipPrun[twist * 2048 + flip];
  const b = t.flipSlicePrun[flip * 495 + slice];
  const c = t.twistSlicePrun[twist * 495 + slice];
  return Math.max(a, b, c);
}

function h2(t: Tables, cp: number, ep: number, sp: number): number {
  return Math.max(
    t.cornerPermPrun[cp],
    t.edgePermPrun[ep],
    t.slicePermPrun[sp],
    t.cornerSlicePrun[cp * 24 + sp],
    t.edgeSlicePrun[ep * 24 + sp],
  );
}

// Phase 2: IDA* over the 10 G1 moves. Returns the move list, or null.
function phase2Search(
  st: SearchState,
  cp: number,
  ep: number,
  sp: number,
  maxDepth: number,
): number[] | null {
  const t = st.tables;
  const start = h2(t, cp, ep, sp);
  for (let depth = start; depth <= maxDepth; depth++) {
    const path: number[] = [];
    const found = phase2Dfs(st, cp, ep, sp, depth, 0, -1, -1, path);
    if (found) return path;
    if (st.nodes2 > st.budget2) return null;
  }
  return null;
}

function phase2Dfs(
  st: SearchState,
  cp: number,
  ep: number,
  sp: number,
  maxDepth: number,
  depth: number,
  lastFace: number,
  last2Face: number,
  path: number[],
): boolean {
  if (st.nodes2 > st.budget2) return false;
  st.nodes2++;
  const t = st.tables;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  const h = h2(t, cp, ep, sp);
  if (depth + h > maxDepth) return false;
  if (depth === maxDepth) return false;
  for (const m of P2_MOVES) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (last2Face >= 0 && OPPOSITE[last2Face] === lastFace && face === last2Face) continue;
    path.push(m);
    const ncp = t.cornerPermMove[cp * 18 + m];
    const nep = t.edgePermMove[ep * 18 + m];
    const nsp = t.slicePermMove[sp * 18 + m];
    if (phase2Dfs(st, ncp, nep, nsp, maxDepth, depth + 1, face, lastFace, path)) return true;
    path.pop();
    if (st.nodes2 > st.budget2) return false;
  }
  return false;
}

// Phase 1: depth-first search to maxDepth. Whenever a G1 state is reached at
// exactly maxDepth, phase 2 is tried on it. Returns nothing; updates st.best.
function phase1Dfs(
  st: SearchState,
  twist: number,
  flip: number,
  slice: number,
  maxDepth: number,
  depth: number,
  lastFace: number,
  last2Face: number,
  path: number[],
  cube: Cubie,
): void {
  if (st.nodes1 > st.budget1) return;
  st.nodes1++;
  const t = st.tables;
  if (twist === 0 && flip === 0 && slice === 0) {
    // In G1. Only run phase 2 when reached at exactly maxDepth; shallower
    // G1 states were already tried at their own depth.
    if (depth === maxDepth) {
      const cp = cornerPermOf(cube.cp);
      const ep = edgePermOf(cube.ep);
      const sp = slicePermOf(cube.ep);
      const limit = Math.min(18, st.best - depth - 1);
      if (limit >= h2(t, cp, ep, sp)) {
        const p2 = phase2Search(st, cp, ep, sp, limit);
        if (p2 !== null) {
          const total = depth + p2.length;
          if (total < st.best) {
            st.best = total;
            st.bestMoves = path.concat(p2);
          }
        }
      }
    }
    return;
  }
  const h = h1(t, twist, flip, slice);
  if (depth + h > maxDepth) return;
  if (depth === maxDepth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (last2Face >= 0 && OPPOSITE[last2Face] === lastFace && face === last2Face) continue;
    const ntwist = t.twistMove[twist * 18 + m];
    const nflip = t.flipMove[flip * 18 + m];
    const nslice = t.sliceMove[slice * 18 + m];
    path.push(m);
    applyMove(cube, m);
    phase1Dfs(st, ntwist, nflip, nslice, maxDepth, depth + 1, face, lastFace, path, cube);
    // Undo the move by applying its inverse (quarter <-> counter-quarter,
    // half turn is its own inverse).
    const inv = m % 3 === 0 ? m + 2 : m % 3 === 1 ? m : m - 2;
    applyMove(cube, inv);
    path.pop();
    if (st.nodes1 > st.budget1) return;
  }
}

// Solve one cube. Returns the move list, or null if the budgets ran out.
function solveCube(tables: Tables, cube: Cubie, budget1: number, budget2: number): number[] | null {
  const st: SearchState = {
    tables,
    nodes1: 0,
    nodes2: 0,
    budget1,
    budget2,
    best: Infinity,
    bestMoves: null,
  };
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const start = h1(tables, twist, flip, slice);
  const work = cloneCubie(cube);
  for (let maxDepth = start; maxDepth <= 12; maxDepth++) {
    if (maxDepth >= st.best) break;
    phase1Dfs(st, twist, flip, slice, maxDepth, 0, -1, -1, [], work);
    if (st.nodes1 > st.budget1) break;
  }
  return st.bestMoves;
}

// ---------------------------------------------------------------------- main
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budgets per cube. Fixed counts keep the run deterministic and bound
// the wall time by work, never by the clock. 5M nodes per phase solves all
// 10 practice cubes (avg 20.5 moves, score ~631k) in ~38 s locally.
const BUDGET1 = 5000000;
const BUDGET2 = 5000000;

export {
  applyMove, applyMoves, buildTables, coFromTwist, cornerPermOf, cpFromCornerPerm,
  edgePermOf, epFromEdgePerm, epFromSlice, epFromSlicePerm, eoFromFlip, flipOf,
  fromFacelets, h1, h2, isSolved, moveName, sliceOf, slicePermOf, solveCube,
  toFacelets, twistOf,
};

function main(): void {
  const tables = buildTables();
  for (const id of readdirSync(IN).sort()) {
    const facelets = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    let moves: number[] = [];
    if (cube !== null) {
      const sol = solveCube(tables, cube, BUDGET1, BUDGET2);
      if (sol !== null) moves = sol;
    }
    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

// Run only when executed directly (node main.ts); importing this module for
// tests must not start solving.
if (process.argv[1] !== undefined && process.argv[1].endsWith('main.ts')) {
  main();
}
