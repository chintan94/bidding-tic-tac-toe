# Bid & Line

[Play bidding tic-tac-toe](https://bid-and-line.chintan69.chatgpt.site)

Play a solo match against the optimal bot, or choose **Play a friend** to create a two-player room. Send the invite link or six-character code to your opponent. Both players can request a rematch at the same table.

## Rules

Each player starts with 10 chips and a mark, X or O. Before each move, both players secretly bid a whole number from zero to their current balance. The higher bidder transfers their bid to the other player and chooses any empty square. The lower bidder keeps their own bid. This keeps 20 chips in play throughout the match.

One player starts with a randomly assigned tie token. On equal bids, its holder wins the auction, pays their bid, and passes the token. On unequal bids, the token stays put. Three marks in a line win immediately. A full board without a line is a draw.

## How the bot plays

At the opening, each player can force at least a draw with either assignment of the tie token. An optimal bot can still win when an opponent makes a mistake. For example, when X holds the opening tie token, optimal self-play bids 2 for X and 3 for O. O pays 3 chips to X and takes the center, leaving X with 13 chips for the next auction. Each side computed its bid using only the public board, balances and tie holder.

### The game value

Let $V(B,c,t)$ be the value to X before bidding on board $B$, with $c$ of the 20 chips and tie holder $t$. A win for X scores $+1$, a draw scores $0$, and a win for O scores $-1$. X maximizes that score and O minimizes it. Each auction adds a mark, so the solver can work backward from terminal boards.

For a fixed auction winner and **post-payment** balance and tie holder, the best square has continuation value

$$
W_X(B,c,t)=\max_{k\text{ empty}} V(B+X_k,c,t),\qquad
W_O(B,c,t)=\min_{k\text{ empty}} V(B+O_k,c,t).
$$

For each legal bid by X ($i=0,\ldots,c$) and O ($j=0,\ldots,20-c$), construct the payoff matrix $A_{ij}$. The winner $w$ is the higher bidder or the tie holder when bids match. If X wins, its new balance is $c'=c-i$. If O wins, X receives O's bid and $c'=c+j$. On equal bids, including zero against zero, the tie holder flips. Otherwise it stays with the same player. The entry is $A_{ij}=W_w(B,c',t')$.

Normally a simultaneous zero-sum auction can require randomized bids. Here the solver checks the pure-strategy lower and upper bounds at **every** auction.

$$
L=\max_i\min_j A_{ij},\qquad U=\min_j\max_i A_{ij}.
$$

For these rules and 20 total chips, $L=U$ everywhere. The maximizing row guarantees at least $L$ against every O bid, and the minimizing column caps the result at $U$ against every X bid. The same bounds hold against any mixture of bids. Setting $V=L=U$ and applying this argument backward one square at a time proves the selected policies optimal throughout the game. The solver checks equality using integer arithmetic and raises an error if a rule change ever breaks it.

### Choosing between equally strong plays

When multiple bids guarantee the best outcome, the bot chooses the one with the best average continuation value over all legal opposing bids. Remaining ties go to the lower bid. For placement it takes an immediate win first. Among squares with equal minimax value, it prefers the resulting board with the best average value across all balance splits for the current tie holder. These preferences affect only moves that already achieve the same guarantee.

### Checking the result

Rotations and reflections give 1,582 distinct nonterminal boards. Across 21 balances and two tie holders, the independent checker verifies **66,444 auction policies for each side** and **132,888 placement choices**. It checks the chosen bids against every unilateral deviation and the chosen square against every legal placement. The largest gap between the two certified bounds is exactly **zero**. All positions fit in a table built once on first use. Subsequent bids require a lookup and placements inspect at most nine squares.

Run the certificate checker from the repository root with Node.js 22 or newer.

```sh
node solver/verify.mjs
```

## Running locally

Use Node.js 22.13 or newer. Install the locked dependencies, build the Worker, and initialize the local room database once.

```sh
npm ci
npm run build
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_icy_forgotten_one.sql
npm start
```

Open the local address printed by Wrangler. To test a friend match on one machine, open the invite in a separate browser profile. Solo games run entirely in the browser. Room games use a Worker and a D1 database. The server checks the seat, round, balance and board before accepting an action. A version check serializes concurrent updates. Opponents see a pending bid's lock status until both bids have been submitted.

Refreshing a room in the same tab preserves the seat. The invite contains only the room code. Rooms expire 24 hours after their most recent change.
