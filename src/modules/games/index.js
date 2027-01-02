'use strict';

// Two-player mini games: ,ttt @user and ,chess @user. Nothing is staked.
const {
  AttachmentBuilder, ButtonStyle, StringSelectMenuBuilder,
} = require('discord.js');
const views = require('../network/views');
const chess = require('./chess');
const { boardPng } = require('./board');

const MINUTE = 60_000;
const ASK_MS = 10 * MINUTE;
const IDLE_MS = { ttt: 30 * MINUTE, chess: 24 * 60 * MINUTE };
const MAX_OPEN = 3;
const NAMES = { ttt: 'Tic Tac Toe', chess: 'Chess' };
const ICONS = { ttt: '❌', chess: '♟️' };
const COMMANDS = { ttt: 'ttt', tictactoe: 'ttt', chess: 'chess' };
const PIECES = { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' };
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

const nameOf = (piece) => PIECES[piece.toUpperCase()];
const code = (m) => `${m.from}-${m.to}${m.promo ? `-${m.promo}` : ''}`;
const winningLine = (cells) => LINES.find(([a, b, c]) => cells[a] !== '.' && cells[a] === cells[b] && cells[a] === cells[c]);

function describe(board, m) {
  if (m.castle) return `castles ${m.castle}`;
  const taken = m.enPassant ? 'pawn' : m.capture ? nameOf(board[m.to]).toLowerCase() : null;
  return `${nameOf(board[m.from])} ${chess.square(m.from)} → ${chess.square(m.to)}`
    + `${taken ? `, takes ${taken}` : ''}${m.promo ? `, becomes a ${nameOf(m.promo).toLowerCase()}` : ''}`;
}

function createGames({ db }) {
  const q = {
    add: db.prepare(`INSERT INTO games (guild_id, kind, first_id, second_id, status, data, updated_at)
      VALUES (?, ?, ?, ?, 'pending', '{}', ?)`),
    get: db.prepare('SELECT * FROM games WHERE id = ?'),
    save: db.prepare('UPDATE games SET first_id = ?, second_id = ?, status = ?, data = ?, updated_at = ? WHERE id = ?'),
    open: db.prepare(`SELECT * FROM games WHERE guild_id = ? AND status != 'over' AND (first_id = ? OR second_id = ?)`),
  };
  const expired = (g) => Date.now() - g.updated_at > (g.status === 'pending' ? ASK_MS : IDLE_MS[g.kind]);
  const load = (id) => {
    const row = q.get.get(Number(id));
    return row ? { ...row, data: JSON.parse(row.data) } : null;
  };
  const save = (g) => q.save.run(g.first_id, g.second_id, g.status, JSON.stringify(g.data), Date.now(), g.id);
  const busy = (guildId, userId) => q.open.all(guildId, userId, userId).filter((g) => !expired(g)).length >= MAX_OPEN;
  const note = (body) => views.card('Mini games', [body], { ephemeral: true, emoji: '🎮' });
  const card = (kind, blocks, options = {}) => views.card(NAMES[kind], blocks, { emoji: ICONS[kind], ...options });

  // ---- drawing ----

  function challengeCard(g) {
    return card(g.kind, [`<@${g.first_id}> challenged <@${g.second_id}>.\nThe challenge expires in 10 minutes.`], {
      rows: [views.row(
        views.button(`${scope(g)}:${g.id}:accept`, 'Accept', ButtonStyle.Success),
        views.button(`${scope(g)}:${g.id}:decline`, 'Decline', ButtonStyle.Danger),
      )],
    });
  }

  const scope = (g) => (g.kind === 'ttt' ? 'tt' : 'ch');
  const turnId = (g) => (g.data.turn === 'w' || g.data.turn === 'X' ? g.first_id : g.second_id);

  function tttCard(g) {
    const { cells, result } = g.data;
    const won = winningLine(cells) ?? [];
    const over = g.status === 'over';
    const cell = (i) => {
      const mark = cells[i];
      const style = won.includes(i) ? ButtonStyle.Success
        : mark === 'X' ? ButtonStyle.Danger : mark === 'O' ? ButtonStyle.Primary : ButtonStyle.Secondary;
      return views.button(`tt:${g.id}:${i}`, mark === '.' ? '·' : mark, style, over || mark !== '.');
    };
    const rows = [0, 3, 6].map((i) => views.row(cell(i), cell(i + 1), cell(i + 2)));
    if (!over) rows.push(views.row(views.button(`tt:${g.id}:resign`, 'Resign', ButtonStyle.Secondary)));
    return card('ttt', [
      `**X** <@${g.first_id}> vs **O** <@${g.second_id}>`,
      over ? `**${result}**` : `<@${turnId(g)}>'s turn (**${g.data.turn}**)`,
    ], { rows });
  }

  function select(id, placeholder, options) {
    return views.row(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(options));
  }

  /** The piece menu, then the squares for the chosen piece, then draw and resign. */
  function chessRows(g, state) {
    const moves = chess.legalMoves(state);
    const froms = [...new Set(moves.map((m) => m.from))];
    const rows = [select(`ch:${g.id}:piece`, '1. Pick a piece', froms.map((from) => ({
      label: `${nameOf(state.board[from])} on ${chess.square(from)}`, value: String(from), default: from === g.data.selected,
    })))];
    const targets = moves.filter((m) => m.from === g.data.selected);
    // A menu holds 25 options and a queen can have 27 moves.
    for (let at = 0; at < targets.length; at += 25) {
      rows.push(select(`ch:${g.id}:to${at / 25}`, at ? '2. More squares' : '2. Pick where it goes', targets.slice(at, at + 25).map((m) => ({
        label: describe(state.board, m).replace(/^.*→ /, 'To ').replace(/^castles (\w+)/, `Castle $1 (${chess.square(m.to)})`),
        value: code(m),
      }))));
    }
    const offered = g.data.drawBy;
    rows.push(views.row(
      views.button(`ch:${g.id}:draw`, offered ? 'Accept draw' : 'Offer draw', offered ? ButtonStyle.Success : ButtonStyle.Secondary),
      views.button(`ch:${g.id}:resign`, 'Resign', ButtonStyle.Danger),
    ));
    return rows;
  }

  function chessCard(g) {
    const { state, result, selected = -1, last } = g.data;
    const over = g.status === 'over';
    const checked = chess.inCheck(state.board, state.turn);
    // The board faces whoever is to move.
    const png = boardPng(state.board, {
      flip: state.turn === 'b',
      last: last ? [last.from, last.to] : [],
      selected: over ? -1 : selected,
      targets: over ? [] : chess.legalMoves(state).filter((m) => m.from === selected).map((m) => m.to),
      check: checked ? state.board.indexOf(state.turn === 'w' ? 'K' : 'k') : -1,
    });
    const name = `board-${g.id}-${Date.now()}.png`;
    const status = over ? `**${result}**`
      : `<@${turnId(g)}>'s turn (**${state.turn === 'w' ? 'White' : 'Black'}**)${checked ? ' · **Check!**' : ''}`
        + `${g.data.drawBy ? `\n<@${g.data.drawBy}> offers a draw.` : ''}`;
    return card('chess', [
      `**White** <@${g.first_id}> vs **Black** <@${g.second_id}>`,
      `${last ? `Last move: ${last.text}\n` : ''}${status}`,
    ], { rows: over ? [] : chessRows(g, state), image: { name, file: new AttachmentBuilder(png, { name }) } });
  }

  const draw = (g) => (g.kind === 'ttt' ? tttCard(g) : chessCard(g));

  // ---- commands ----

  async function opponentOf(message, args) {
    const raw = args.trim();
    if (!raw) {
      if (!message.reference?.messageId) return null;
      return (await message.fetchReference().catch(() => null))?.author ?? null;
    }
    const id = /^<@!?(\d{15,22})>$/.exec(raw)?.[1] ?? /^\d{15,22}$/.exec(raw)?.[0];
    return id ? message.client.users.fetch(id).catch(() => null) : null;
  }

  async function prefix(message, name, args, prefixText) {
    const kind = COMMANDS[name];
    const say = (body) => message.reply(views.card(NAMES[kind], [body], { emoji: ICONS[kind] }));
    const user = await opponentOf(message, args);
    const me = message.author.id;
    if (!user) return say(`Use \`${prefixText}${name} @user\`, or reply to their message with \`${prefixText}${name}\`.`);
    if (user.id === me) return say('You need someone else to play against.');
    if (user.bot) return say('Bots cannot play. Challenge a person.');
    if (busy(message.guildId, me)) return say(`You already have ${MAX_OPEN} games going. Finish one first.`);
    if (busy(message.guildId, user.id)) return say('They already have too many games going.');
    const { lastInsertRowid } = q.add.run(message.guildId, kind, me, user.id, Date.now());
    return message.reply({ ...challengeCard(load(lastInsertRowid)), allowedMentions: { users: [user.id], repliedUser: false } });
  }

  // ---- buttons and menus ----

  function begin(g) {
    // Coin flip for who goes first.
    if (Math.random() < 0.5) [g.first_id, g.second_id] = [g.second_id, g.first_id];
    g.status = 'active';
    g.data = g.kind === 'ttt' ? { cells: '.........', turn: 'X' } : { state: chess.start() };
    if (g.kind === 'chess') g.data.turn = 'w';
  }

  function finish(g, result) {
    g.status = 'over';
    g.data.result = result;
  }

  /** Changes the game for one press. Returns a refusal to show, or null when it went through. */
  function act(g, userId, action, value) {
    const players = [g.first_id, g.second_id];
    if (!players.includes(userId)) return 'Only the two players can use this.';
    const rival = players.find((id) => id !== userId);
    if (action === 'resign') {
      finish(g, `<@${userId}> resigned. <@${rival}> wins!`);
      return null;
    }
    if (action === 'draw') {
      if (g.data.drawBy === userId) return 'You already offered a draw.';
      if (g.data.drawBy) finish(g, 'Draw agreed.');
      else g.data.drawBy = userId;
      return null;
    }
    if (turnId(g) !== userId) return 'It is not your turn.';
    if (g.kind === 'ttt') {
      const at = Number(action);
      const { cells, turn } = g.data;
      if (cells[at] !== '.') return 'That square is taken.';
      g.data.cells = cells.slice(0, at) + turn + cells.slice(at + 1);
      if (winningLine(g.data.cells)) finish(g, `<@${userId}> wins!`);
      else if (!g.data.cells.includes('.')) finish(g, 'Draw.');
      else g.data.turn = turn === 'X' ? 'O' : 'X';
      return null;
    }
    const moves = chess.legalMoves(g.data.state);
    if (action === 'piece') {
      g.data.selected = Number(value);
      return null;
    }
    const move = moves.find((m) => code(m) === value);
    if (!move) return 'That move is no longer possible.';
    g.data.last = { from: move.from, to: move.to, text: describe(g.data.state.board, move) };
    g.data.state = chess.apply(g.data.state, move);
    g.data.turn = g.data.state.turn;
    delete g.data.selected;
    if (g.data.drawBy && g.data.drawBy !== userId) delete g.data.drawBy; // moving on declines it
    const end = chess.outcome(g.data.state);
    if (end === 'checkmate') finish(g, `Checkmate! <@${userId}> wins.`);
    else if (end) finish(g, `Draw: ${end}.`);
    return null;
  }

  async function component(i, [id, action]) {
    const g = load(id);
    const refuse = (body) => i.reply(note(body));
    if (!g || g.guild_id !== i.guildId) return refuse('That game no longer exists.');
    if (g.status === 'over') return refuse('That game is over.');
    if (expired(g)) {
      g.status = 'over';
      save(g);
      return refuse('That game expired. Start a new one.');
    }
    const userId = i.user.id;
    if (g.status === 'pending') {
      if (action === 'decline' && (userId === g.first_id || userId === g.second_id)) {
        g.status = 'over';
        save(g);
        const who = userId === g.first_id ? 'cancelled' : 'declined';
        return i.update(card(g.kind, [`<@${userId}> ${who} the challenge.`]));
      }
      if (action !== 'accept' || userId !== g.second_id) return refuse('Only the person challenged can accept.');
      begin(g);
    } else {
      const problem = act(g, userId, action.startsWith('to') ? 'move' : action, i.values?.[0]);
      if (problem) return refuse(problem);
    }
    save(g); // saved before any waiting, so a second press sees the new position
    await i.deferUpdate(); // drawing the board can take a moment
    return i.editReply(draw(g));
  }

  return { isCommand: (name) => Object.hasOwn(COMMANDS, name ?? ''), prefix, component };
}

module.exports = { createGames, winningLine };
