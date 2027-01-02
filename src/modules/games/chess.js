'use strict';

// Chess rules. Squares are 0..63 from a1; white pieces are upper case.
const FILES = 'abcdefgh';
const square = (i) => `${FILES[i % 8]}${Math.floor(i / 8) + 1}`;
const colorOf = (p) => (p === '.' ? null : p === p.toUpperCase() ? 'w' : 'b');
const other = (c) => (c === 'w' ? 'b' : 'w');

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL = [...STRAIGHT, ...DIAGONAL];

function fromFen(fen) {
  const [placement, turn, castle, ep, half = '0'] = fen.split(' ');
  const board = placement.split('/').reverse()
    .map((row) => row.replace(/\d/g, (n) => '.'.repeat(Number(n)))).join('');
  const state = {
    board, turn, castle: castle === '-' ? '' : castle,
    ep: ep === '-' ? -1 : FILES.indexOf(ep[0]) + (Number(ep[1]) - 1) * 8, half: Number(half), seen: [],
  };
  state.seen = [key(state)];
  return state;
}
const start = () => fromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0');
const key = (s) => `${s.board} ${s.turn} ${s.castle} ${s.ep}`;

/** The square one step away, or -1 when it would leave the board. */
function step(from, [df, dr]) {
  const file = (from % 8) + df;
  const rank = Math.floor(from / 8) + dr;
  return file < 0 || file > 7 || rank < 0 || rank > 7 ? -1 : rank * 8 + file;
}

function attacked(board, target, by) {
  const is = (i, type) => i >= 0 && board[i] === (by === 'w' ? type : type.toLowerCase());
  const back = by === 'w' ? -1 : 1;
  if (is(step(target, [1, back]), 'P') || is(step(target, [-1, back]), 'P')) return true;
  if (KNIGHT.some((d) => is(step(target, d), 'N')) || ALL.some((d) => is(step(target, d), 'K'))) return true;
  for (const [directions, slider] of [[STRAIGHT, 'R'], [DIAGONAL, 'B']]) {
    for (const d of directions) {
      for (let i = step(target, d); i >= 0; i = step(i, d)) {
        if (board[i] === '.') continue;
        if (is(i, slider) || is(i, 'Q')) return true;
        break;
      }
    }
  }
  return false;
}

const inCheck = (board, color) => attacked(board, board.indexOf(color === 'w' ? 'K' : 'k'), other(color));

/** Moves that follow how each piece travels, before checking the king's safety. */
function pseudo(s) {
  const moves = [];
  const { board, turn } = s;
  const add = (from, to, extra) => moves.push({ from, to, ...extra });
  for (let from = 0; from < 64; from += 1) {
    if (colorOf(board[from]) !== turn) continue;
    const type = board[from].toUpperCase();
    if (type === 'P') {
      const dir = turn === 'w' ? 1 : -1;
      const reach = (to, extra) => {
        if (to >= 56 || to < 8) for (const promo of 'QRBN') add(from, to, { ...extra, promo });
        else add(from, to, extra);
      };
      const one = step(from, [0, dir]);
      if (one >= 0 && board[one] === '.') {
        reach(one);
        const two = one + 8 * dir;
        if (Math.floor(from / 8) === (turn === 'w' ? 1 : 6) && board[two] === '.') add(from, two, { double: true });
      }
      for (const df of [-1, 1]) {
        const to = step(from, [df, dir]);
        if (to < 0) continue;
        if (colorOf(board[to]) === other(turn)) reach(to, { capture: true });
        else if (to === s.ep) add(from, to, { capture: true, enPassant: true });
      }
      continue;
    }
    const slides = type === 'B' || type === 'R' || type === 'Q';
    const directions = type === 'N' ? KNIGHT : type === 'B' ? DIAGONAL : type === 'R' ? STRAIGHT : ALL;
    for (const d of directions) {
      for (let to = step(from, d); to >= 0; to = step(to, d)) {
        const owner = colorOf(board[to]);
        if (owner !== turn) add(from, to, owner ? { capture: true } : undefined);
        if (owner || !slides) break;
      }
    }
    if (type === 'K') {
      const home = turn === 'w' ? 4 : 60;
      const enemy = other(turn);
      if (from !== home || attacked(board, home, enemy)) continue;
      const rook = turn === 'w' ? 'R' : 'r';
      const [short, long] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
      const empty = (...list) => list.every((i) => board[i] === '.');
      if (s.castle.includes(short) && board[home + 3] === rook && empty(home + 1, home + 2)
        && !attacked(board, home + 1, enemy)) add(from, home + 2, { castle: 'short' });
      if (s.castle.includes(long) && board[home - 4] === rook && empty(home - 1, home - 2, home - 3)
        && !attacked(board, home - 1, enemy)) add(from, home - 2, { castle: 'long' });
    }
  }
  return moves;
}

// A move from or to one of these squares loses that castling right.
const RIGHTS = { 0: 'Q', 4: 'KQ', 7: 'K', 56: 'q', 60: 'kq', 63: 'k' };

function apply(s, move) {
  const board = s.board.split('');
  const piece = board[move.from];
  const pawn = piece.toUpperCase() === 'P';
  board[move.to] = move.promo ? (s.turn === 'w' ? move.promo : move.promo.toLowerCase()) : piece;
  board[move.from] = '.';
  if (move.enPassant) board[move.to + (s.turn === 'w' ? -8 : 8)] = '.';
  if (move.castle) {
    const [rookFrom, rookTo] = move.castle === 'short' ? [move.from + 3, move.from + 1] : [move.from - 4, move.from - 1];
    board[rookTo] = board[rookFrom];
    board[rookFrom] = '.';
  }
  const lost = `${RIGHTS[move.from] ?? ''}${RIGHTS[move.to] ?? ''}`;
  const next = {
    board: board.join(''), turn: other(s.turn),
    castle: [...s.castle].filter((c) => !lost.includes(c)).join(''),
    ep: -1, half: pawn || move.capture ? 0 : s.half + 1,
  };
  // Only remember the en passant square when a capture there is possible, so repetitions compare equal.
  if (move.double && [-1, 1].some((df) => {
    const i = step(move.to, [df, 0]);
    return i >= 0 && next.board[i] === (next.turn === 'w' ? 'P' : 'p');
  })) next.ep = (move.from + move.to) / 2;
  // A capture or pawn move can never be undone, so older positions cannot repeat.
  next.seen = [...(next.half ? s.seen : []), key(next)];
  return next;
}

const legalMoves = (s) => pseudo(s).filter((m) => !inCheck(apply(s, m).board, s.turn));

/** Neither side has enough left to give checkmate. */
function bareBoard(board) {
  const left = [...board].map((p, i) => [p.toUpperCase(), (i % 8 + Math.floor(i / 8)) % 2])
    .filter(([p]) => p !== '.' && p !== 'K');
  if (!left.length) return true;
  if (left.length === 1) return 'BN'.includes(left[0][0]);
  return left.every(([p, shade]) => p === 'B' && shade === left[0][1]);
}

/** null while the game goes on, otherwise why it ended. */
function outcome(s) {
  if (!legalMoves(s).length) return inCheck(s.board, s.turn) ? 'checkmate' : 'stalemate';
  if (bareBoard(s.board)) return 'insufficient material';
  if (s.half >= 100) return 'fifty-move rule';
  if (s.seen.filter((k) => k === s.seen.at(-1)).length >= 3) return 'threefold repetition';
  return null;
}

module.exports = { start, fromFen, legalMoves, apply, outcome, inCheck, square, colorOf };
