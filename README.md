# Bid & Line

[Play bidding tic-tac-toe](https://bidding-tic-tac-toe.onrender.com/)

Play a solo match against the optimal bot, or choose **Play a friend** to create a two-player room. Send the invite link or six-character code to your opponent. Both players can request a rematch at the same table.

## Rules

Each player starts with **100 chips** and a mark, X or O. Open **Settings** to choose a whole number from **1 to 1,000** per player. Your browser remembers the setting for new solo games and rooms you host. A room keeps its starting stack for rematches. Before each move, both players secretly bid a whole number from zero to their current balance. The higher bidder transfers their bid to the other player and chooses any empty square. The lower bidder keeps their own bid. The total number of chips stays constant throughout the match.

One player starts with a randomly assigned tie token. On equal bids, its holder wins the auction, pays their bid, and passes the token. On unequal bids, the token stays put. Three marks in a line win immediately. A full board without a line is a draw.

## How the bot plays

The bot first looks for a square that completes a line. If it can buy that square with certainty, it bids exactly enough and plays it. For example, with O in the top-left, top-middle and bottom-left squares, the middle-left square finishes the first column. If O has 15 chips, X has 5, and X holds the tie token, **O bids 6**. If O holds the token, **5** secures the same win. This decision uses only information both players see.

With the default 100 chips each, perfect play draws for either initial tie holder. The bot uses exact backward induction to decide when it can force a win, when it can secure a draw, and how much a move is worth.

### The game value

Let $V(B,c,t)$ be the value to X before bidding on board $B$, with $c$ of the $N$ chips in play and tie holder $t$. If each player starts with $s$ chips, $N=2s$. A win for X scores $+1$, a draw scores $0$, and a win for O scores $-1$. X maximizes that score and O minimizes it. Each auction adds a mark, so the solver can work backward from terminal boards.

For a fixed auction winner and **post-payment** balance and tie holder, the best square has continuation value

$$
W_X(B,c,t)=\max_{k\text{ empty}} V(B+X_k,c,t),\qquad
W_O(B,c,t)=\min_{k\text{ empty}} V(B+O_k,c,t).
$$

For each legal bid by X ($i=0,\ldots,c$) and O ($j=0,\ldots,N-c$), construct the payoff matrix $A_{ij}$. The winner $w$ is the higher bidder or the tie holder when bids match. If X wins, its new balance is $c'=c-i$. If O wins, X receives O's bid and $c'=c+j$. On equal bids, including zero against zero, the tie holder flips. Otherwise it stays with the same player. The entry is $A_{ij}=W_w(B,c',t')$.

Normally a simultaneous zero-sum auction can require randomized bids. Here the solver checks the pure-strategy lower and upper bounds at **every** auction.

$$
L=\max_i\min_j A_{ij},\qquad U=\min_j\max_i A_{ij}.
$$

The maximizing row guarantees at least $L$ against every O bid, and the minimizing column caps the result at $U$ against every X bid. Where $L=U$, both bids are optimal against any opponent, including one who randomizes.

### Solving larger chip pools

The solver stores the **minimum balance** needed to force a win and the minimum needed to avoid defeat, for each board, player, and tie holder. If a balance can secure an outcome, every larger balance can use the same strategy. Extra chips preserve all affordable bids and reduce the opponent’s budget.

Working backward, the winner of an auction chooses their best empty square. If the opponent wins, they choose the least favorable square. For a proposed bid, the solver checks three cases. A lower opposing bid costs the player their own bid. An equal bid transfers the token. Among higher opposing bids, the smallest payment received gives the least favorable new balance. These constraints give a feasible interval of bids, and binary search finds the minimum starting balance that can meet them.

For each player’s forced-win threshold $w$, the opponent’s non-loss threshold for the same board and token assignment must be $N+1-w$. The checker verifies this partition for every legal starting stack. That equality certifies matching pure-strategy guarantees. Rotations and reflections share their thresholds.

### Choosing among optimal bids

The cheapest bid that guarantees an immediate win takes priority. Otherwise the bot preserves its best guaranteed outcome, then favors bids that finish the game immediately against the most legal replies. Further ties go to the best average continuation score across legal replies, then to the cheaper bid. When placing a mark, the bot always completes an available line. Among equally strong alternatives it favors the board with the lowest combined win and non-loss thresholds.

### Reproducing the checks

With 100 chips each, the independent verifier checks **635,964 auction states** and **1,271,928 placement decisions** against legal alternatives. The measured gap between the two bidding guarantees is zero. The regression test replays a reported six-auction game with the original 10-chip stack and checks that the bot ends it against every possible final bid.

```sh
node solver/verify.mjs 100
node solver/verify.mjs 10
node --experimental-strip-types solver/verify-stacks.mjs
node --experimental-strip-types solver/tactics.test.mjs
```

## Bot match review and feedback

After a solo match, pick a mark on the review board to see that auction’s bids and the solver’s bid from your seat. Choose **Whole match** for general feedback. Players can send a reaction, a written note, or both. The submitted record includes the starting stack, initial tie holder, auction history, selected auction and result so the game can be replayed.

Render stores submissions for up to 30 days in `/var/data/game.sqlite` on the service’s persistent disk. To inspect them from an authorized session, query `SELECT body FROM records WHERE path LIKE 'feedback/%'` in that database.

## Local move archive and public game count

Since November 29, 2026, the game queues a private snapshot after each solo auction and placement and each accepted bid or placement in a friend room. Each snapshot has a random match ID, mode, starting stack, initial tie holder, auction bids, winners, chosen squares, result so far, and server receipt time. A rematch gets a new ID. The move archive excludes names, IP addresses, location, device information, room codes and seat credentials. Players can submit feedback separately.

If a friend-room snapshot cannot be queued immediately, the room keeps a pending archive flag in SQLite. Room requests, WebSocket sync messages, and the periodic sweep can retry the write. Room expiry makes a final best-effort attempt.

The hourly Codex collector on the owner's Mac runs `node scripts/collect-games.mjs` from this checkout. It uses the private signing key in `.data/archive-key.pem` to fetch queued snapshots over HTTPS. It commits them to `.data/match-history.sqlite`, publishes the number of distinct finished games, then acknowledges the snapshots so the server can remove them from its SQLite queue. If the Mac is asleep or offline, the server keeps uncollected snapshots for up to 30 days. The homepage shows the most recently published total. Older games have no comprehensive history.

To inspect the local archive:

```sh
sqlite3 -header -column .data/match-history.sqlite 'SELECT mode, COUNT(*) AS games_seen FROM games GROUP BY mode'
sqlite3 -header -column .data/match-history.sqlite 'SELECT * FROM moves ORDER BY mode, game_id, auction'
```

`games` includes unfinished matches. In `moves`, cells run from 0 (top left) to 8 (bottom right). A null cell means the auction resolved before a square was selected. Individual pending friend bids are in `snapshots.body` under `pendingBids`. Keep the database and signing key private and backed up. To rotate the key, replace the local Ed25519 key and deploy its corresponding public key in `lib/archive-public-key.ts`.

## Running locally

Use Node.js 24 and run:

```sh
npm ci
npm run dev
```

Open the address printed by Next.js. Use a separate browser profile to test a friend's seat. Solo matches run in the browser. Local room state and submitted feedback persist in `.data/game.sqlite`. To read local submissions, query `SELECT body FROM records WHERE path LIKE 'feedback/%'`.

## Hosting and architecture

Bid & Line runs on **Render** as a single Node.js web service defined in `render.yaml`.

```mermaid
flowchart LR
  P1[Player X Browser] <-- "WebSocket /ws/rooms\n+ POST /api/rooms" --> S[Render Web Service\nserver.mjs: Next.js + ws]
  P2[Player O Browser] <-- "WebSocket /ws/rooms\n+ POST /api/rooms" --> S
  S <--> M[(In-Memory RoomHub\nActive Rooms + Per-Room Locks)]
  S <--> D[(Render Persistent Disk\n/var/data/game.sqlite WAL)]
  C[Hourly Collector\nscripts/collect-games.mjs] -- "Ed25519 Signed\nPOST /api/archive" --> S
```

### Storage and persistence

- **Ephemeral active rooms**: Held in memory in `lib/room-hub.mjs` with per-room async locking and WebSocket push synchronization (`/ws/rooms`). Room updates are written to SQLite before they replace the cached copy, so active rooms can recover across Render deploys and restarts within their 24-hour inactivity TTL.
- **Durable history and feedback**: `move-queue/*` snapshots, `feedback/*` submissions, and `stats/games.json` are stored in SQLite WAL (`${DATA_DIR}/game.sqlite`, mounted at `/var/data` on Render Persistent Disk). There is zero Vercel Blob usage and zero continuous polling.
- **Public write limits**: `POST /api/games`, `POST /api/feedback`, and room creation use separate per-client buckets in `lib/rate-limit.mjs`. Exceeding a limit returns 429 with a `Retry-After` header. `server.mjs` resolves the client from the socket address, or on Render (`RENDER=true`) from the rightmost `X-Forwarded-For` entry (override the hop count with `TRUSTED_PROXY_HOPS`). `move-queue/*` and `feedback/*` rows expire after 30 days and are capped at 50,000 and 10,000 rows; active rooms are capped at 10,000. Requests past a cap return 503.
- **Local collector**: Point `ARCHIVE_ENDPOINT` at the Render URL (`https://bidding-tic-tac-toe.onrender.com/api/archive` by default) to drain `move-queue/*` into `.data/match-history.sqlite`.

### Deployment and cost controls

- **Plan**: Render Web Service (`starter`, ~$7/mo) + 1 GB Persistent Disk (`$0.25/mo`), covered by Render startup credits (~$7.25/mo total, $0 out-of-pocket).
- **Deploy**: Connect the GitHub repo as a Render Blueprint (`render.yaml`). Render automatically deploys commits from the branch selected in Render; the Blueprint does not pin a branch. The build installs dev dependencies with `npm ci --include=dev` before running `npm run build`. Health check runs at `GET /health`. Automatic Vercel Git deployments are disabled in `vercel.json`.
- **Monitoring**: Watch Render billing/credit balance and disk usage (SQLite stays well under 100 MB; expired rooms are swept every 5 minutes).
- **Rollback**: Use Render’s deploy history to restore a previous compatible release. Keep both legacy Vercel links redirecting to Render with room query parameters intact.
