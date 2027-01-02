# Owners Society bot

## Setup (Termux)
1. `pkg install nodejs` (Node 22.13 or newer)
2. `npm install`
3. `cp .env.example .env` and fill it in
4. Developer Portal → Bot: enable **Message Content** and **Server Members** intents
5. Invite with scopes `bot` and `applications.commands`, with: View Channels, Send Messages, Attach Files,
   Read Message History, Use External Emojis, Manage Messages, Manage Roles, View Audit Log
   (add Manage Channels only if you use network verification tickets)
6. Drag the bot's role **above** the network roles
7. `npm start` (slash commands register themselves)

## First-time configuration (server owner)
1. `/staffrole` — required before tickets work
2. `/thresholds change members:100000 role:@…` (repeat for 200k, 500k, 1M)
3. `/settings verifiedrole` (offered to staff for 1K+ networks), `/settings logchannel`, `/settings ticketcategory` (optional)
4. `/automod add words: word1, word2`
5. `/ticketpanel` in the channel where members open tickets

Staff actions need the staff role, including for the owner.

## Commands
| Command | Who |
|---|---|
| `,snipe [1-10]` / `,s` | anyone who can talk in the channel |
| `,quote "text"` / reply + `,quote` | anyone |
| `,ttt @user` (or `,tictactoe`), `,chess @user` (or reply) | anyone in the server |
| `/setaddy`, `/mybal`, `/addy` | anyone, also in DMs and group DMs |
| `+afk` / `,afk` / `/afk` | anyone |
| `/network freeze` / `enable` | owner, developer |
| `,close` or the **Close** button (in a ticket) | ticket owner, staff |
| `/user servers [user]` | anyone, also in DMs |
| `/userservers add` / `remove` | staff |
| `/brand set` / `reset` | owner, developer |
| `/guide …`, `/premium …` | owner, developer |
| `,card`, `,like`, `,dislike`, `,check` (mention, ID, username or reply) | anyone in the server |
| `,vouch`, `,unvouch` (one vouch per person; the server owner's shows as Thunderbolt) | staff, owner |
| `/title create` / `delete` | owner, developer |
| `/title give` / `take`, `/scam add` | staff, owner, developer |
| `/scam remove` | owner, developer |
| `/bal address [network] [coin]` | anyone, also in DMs |
| `/calc`, `/avatar`, `/banner`, `/userinfo`, `/timestamp`, `/ping` | anyone, also in DMs |
| `/automod …` | owner, developer |
| `/prefix`, `/staffrole`, `/settings`, `/thresholds`, `/ticketpanel` | owner, developer |

## Behaviour to know about
- Members need a combined 1,000 members to submit. Ticket wording is in `src/modules/network/copy.js`.
- Closing a ticket removes the member's access and keeps the channel. Delete old ones by hand (Discord caps channels at 500).
- Message history is kept for 7 days. Bot messages are not recorded. Messages sent while the bot is offline are missed.
- Member counts are Discord's approximate totals. Invites are re-checked daily.
- Quote fonts cover Latin, Greek, Cyrillic and emoji among others. For Bengali, CJK etc., add a `.ttf` to
  `assets/fonts` and add its family name to `FAMILY` in `src/modules/quote/draw.js`.

## Mini games
The challenged person accepts or declines, and a coin flip decides who goes first. Chess uses two menus
(pick a piece, then a square); the board turns to face whoever is to move. Only the two players can press
anything. Challenges expire after 10 minutes, tic tac toe after 30 idle minutes and chess after 24 idle
hours. Each person can have 3 games going. Games survive restarts. Nothing is staked.

## Using wallet commands in DMs
Developer Portal → Installation: tick **User Install** (scope `applications.commands`), save, then redeploy.
People add the bot to their account with the install link from that page. AFK mentions are only noticed
in the server, because bots cannot read other people's DMs.

Balances come from free public endpoints (CoinGecko, mempool.space, litecoinspace, PublicNode and others).
They can be rate limited, in which case the balance shows as unavailable. Zcash, Sui and Custom are address-only.
Picking a wallet in `/mybal` shows the last 5 transfers and the total received and sent, read from the whole history
(change is not counted; network fees count as sent). If the records do not add up to the balance the totals are marked
approximate. Solana is limited to the newest 200 transactions. USDT/USDC on BNB Smart Chain need `MORALIS_API_KEY`;
native BNB, Hyperliquid, Zcash and Sui have no totals.

## Coin emojis
Artwork in `assets/emojis` (coins, plus/minus, like/dislike, reputation star) is uploaded to the application as `os_<name>` and
takes priority. For the other coins:
On startup the bot uses emojis named after each coin (`Litecoin`, `Sol`, `Tether`, `BnB`, `UsdC`, …). Missing ones are
downloaded from CoinGecko and uploaded to the application automatically. Memecoins are not supported.

## Giveaways and drops
Only the owner, the developer and the event host role. `/gw hostrole role` sets that role (owner or developer).
- `/gw start prize duration [winners] [messages] [role] [channel]`, then `/gw end` or `/gw reroll`.
- `/drop prize [winners] [messages] [role] [channel]`: the first to press **Claim** wins.

`messages` counts messages since giveaways were added, at most one per member every 5 seconds.

## Owner guides and premium
Two panels: free (**Browse Guides**) and premium (**Browse Premium Guides**).

1. Make the premium channel private yourself: everyone cannot view it, the premium role can.
2. `/premium setup channel role` records them. The bot's role must be above the premium role.
3. `/guide panel version:free` in a public channel, and `/guide panel version:premium` for the premium channel.
4. Take payment however you like, then `/premium grant @user`. `/premium revoke` undoes it.

`/guide add`, `content` (typed or from a .txt/.md file), `remove` and `intro` manage guides. The bot does not handle
payments. Owner and developer only.

## Railway
Attach a Volume (e.g. at `/data`), set `DATABASE_PATH=/data/bot.db` and the other variables, start with `npm start`.
Run **one** instance. Register commands once with `npm run register`. The health check answers on `PORT`.

## Testing
`npm test` covers the logic and full flows against a stand-in for discord.js.
It has **not** been run against real Discord. Check this list on a private test server:
- [ ] `npm run register` succeeds and commands appear
- [ ] Automod deletes, `,s` shows it, paging buttons work
- [ ] Delete as a moderator and as yourself (self-delete shows Unknown)
- [ ] `,quote "text"` and reply `,quote` produce images
- [ ] Ticket: open → links → Done → screenshot → Send to staff → Review → Finish → role
- [ ] `,close`, and restart the bot during the one-hour wait
- [ ] `/userservers add`, `remove`, `/user servers`
- [ ] `,ttt` and `,chess`: accept, play to a win, draw offer, resign, board image updates
- [ ] `/brand set`
