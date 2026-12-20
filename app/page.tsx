"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  Coins,
  Copy,
  Flag,
  Grid2X2,
  Link as LinkIcon,
  LockKeyhole,
  Minus,
  Plus,
  Users,
  Settings,
  X as Close,
} from "lucide-react";
import {
  bid,
  chipPool,
  DEFAULT_STACK,
  MAX_STACK,
  validStack,
  move,
  newGame,
  opponent,
  randomSide,
  view,
  type Game,
  type Side,
  type View,
} from "@/lib/game";
import { logSolo, retrySoloLogs } from "@/lib/solo-log";
import Image from "next/image";
import SiteHeader from "./site-header";
import MatchFeedback from "./match-feedback";
import { solverFor } from "@/solver/bot.mjs";

type Room = {
  code: string;
  side: Side;
  version: number;
  match: number;
  again: Side[];
  joined: boolean;
  game: View;
  opponentConnected?: boolean;
};
type Modal = "settings" | "rules" | "room" | "leave" | null;
const source = "https://github.com/chintan94/bidding-tic-tac-toe";
const steps = (stack: number) => [
  {
    icon: Coins,
    title: `Start with ${stack} ${stack === 1 ? "chip" : "chips"}`,
    text: "Both players get the same stack. Your chips buy chances to mark the board.",
  },
  {
    icon: LockKeyhole,
    title: "Bid for your turn",
    text: "Choose a secret bid. The higher bidder pays the other player and places a mark.",
  },
  {
    icon: Grid2X2,
    title: "Line up three",
    text: "Get three of your marks in a row, column, or diagonal to win the game.",
  },
];
function Mark({ side }: { side: Side }) {
  return <span aria-hidden="true" className={"mark mark-" + side} />;
}
function Rules({
  stack,
  detailed = false,
}: {
  stack: number;
  detailed?: boolean;
}) {
  return (
    <>
      <div className="steps">
        {steps(stack).map(({ icon: Icon, title, text }) => (
          <section className="step" key={title}>
            <span className="step-icon">
              <Icon size={24} strokeWidth={1.8} />
            </span>
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          </section>
        ))}
      </div>
      {detailed && (
        <div className="fine-rules">
          <h3>What happens on a tie?</h3>
          <p>
            The player with the tie token wins equal bids, pays their bid, and
            hands over the token. The first holder is chosen at random.
          </p>
          <h3>Can I bid zero?</h3>
          <p>
            Yes. Bid any whole number from zero to your balance. Only the winner
            pays. If the board fills without a line of three, the game is a
            draw.
          </p>
          <h3>What gets recorded?</h3>
          <p>
            We save bids and board moves under a random game ID, including for
            unfinished games. The public counter includes wins and draws.
          </p>
        </div>
      )}
    </>
  );
}
function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <article>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button
            className="icon-btn"
            aria-label="Close dialog"
            onClick={close}
          >
            <Close />
          </button>
        </div>
        {children}
      </article>
    </dialog>
  );
}
function playerKey() {
  let key = sessionStorage.getItem("bid-line-seat");
  if (!key) {
    key = crypto.randomUUID();
    sessionStorage.setItem("bid-line-seat", key);
  }
  return key;
}
async function requestRoom(
  action: string,
  payload: object = {},
): Promise<Room> {
  const response = await fetch("/api/rooms", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + playerKey(),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = (await response.json()) as Room & { error?: string };
  if (!response.ok) throw Error(data.error || "The room could not be reached.");
  return data;
}
function BidForm({
  bidMax,
  busy,
  submitBid,
}: {
  bidMax: number;
  busy: boolean;
  submitBid: (amount: number) => void;
}) {
  const [amount, setAmount] = useState(1);
  const stake = Math.min(bidMax, amount);
  return (
    <div className="bid-form">
      <label htmlFor="stake">
        Your bid <span>{bidMax} available</span>
      </label>
      <div className="stepper">
        <button
          aria-label="Decrease bid"
          disabled={stake === 0}
          onClick={() => setAmount(stake - 1)}
        >
          <Minus size={18} />
        </button>
        <output htmlFor="stake">{stake}</output>
        <button
          aria-label="Increase bid"
          disabled={stake >= bidMax}
          onClick={() => setAmount(stake + 1)}
        >
          <Plus size={18} />
        </button>
      </div>
      <input
        id="stake"
        aria-label="Bid amount"
        type="range"
        min="0"
        max={bidMax}
        value={stake}
        onChange={(e) => setAmount(Number(e.target.value))}
      />
      <button
        className="btn primary"
        disabled={busy}
        onClick={() => submitBid(stake)}
      >
        <LockKeyhole size={17} /> Lock bid of {stake}
      </button>
    </div>
  );
}

export default function Home() {
  const [modal, setModal] = useState<Modal>(null);
  const [stack, setStack] = useState(DEFAULT_STACK);
  const [draftStack, setDraftStack] = useState(String(DEFAULT_STACK));
  const [solo, setSolo] = useState<Game | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [network, setNetwork] = useState("");
  const soloId = useRef("");
  const [total, setTotal] = useState<number | null>(null);
  const currentCode = room?.code;
  const game = solo ? view(solo) : room?.game;
  const side = room?.side ?? "X";
  const other = opponent(side);
  const rival = room ? "Opponent" : "Bot";
  const waiting = room && !room.joined;
  const label = (s: Side) => (s === side ? "You" : rival);
  const placed = game?.board.filter(Boolean).length ?? 0;
  const last = game?.history.at(-1);
  const roomTicket = useRef(0);

  useEffect(() => {
    retrySoloLogs();
    window.addEventListener("online", retrySoloLogs);
    return () => {
      window.removeEventListener("online", retrySoloLogs);
    };
  }, []);

  const inLobby = !game;
  useEffect(() => {
    if (!inLobby) return;
    let active = true;
    let lastFetched = 0;
    async function refresh() {
      lastFetched = Date.now();
      try {
        const response = await fetch("/api/games");
        if (response.ok) {
          const { total } = await response.json();
          if (active && Number.isSafeInteger(total)) setTotal(total);
        }
      } catch { /* Keep the last known count while offline. */ }
    }
    void refresh();
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastFetched > 300_000) {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [inLobby]);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem("bid-line-starting-chips"));
      // Restore the browser-only preference after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (validStack(saved)) setStack(saved);
    } catch {
      /* Browser storage is optional. */
    }
    const invite = new URLSearchParams(window.location.search)
      .get("room")
      ?.toUpperCase();
    if (!invite) return;
    setCode(invite);
    setModal("room");
    if (sessionStorage.getItem("bid-line-room") === invite) {
      const ticket = ++roomTicket.current;
      requestRoom("sync", { code: invite })
        .then((data) => {
          if (roomTicket.current === ticket) {
            setRoom(data);
            setModal(null);
          }
        })
        .catch(() => {});
    }
  }, []);
  useEffect(() => {
    if (!currentCode) return;
    let active = true;
    let terminal = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const clearReconnect = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (!active || terminal || document.hidden) return;
      clearReconnect();
      const base = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
      const jitter = Math.floor(Math.random() * 400);
      attempt++;
      reconnectTimer = setTimeout(connect, base + jitter);
    };

    const connect = () => {
      if (!active || terminal || document.hidden) return;
      clearReconnect();
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws/rooms`);
      ws = socket;

      socket.onopen = () => {
        if (!active || ws !== socket) {
          socket.close();
          return;
        }
        socket.send(
          JSON.stringify({
            type: "auth",
            code: currentCode,
            token: playerKey(),
          }),
        );
      };

      socket.onmessage = (event) => {
        if (!active || ws !== socket) return;
        let msg: {
          type?: string;
          room?: Room;
          opponentConnected?: boolean;
          error?: string;
        };
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (msg.type === "state" && msg.room) {
          attempt = 0;
          setNetwork("");
          const nextRoom = msg.room;
          setRoom((old) =>
            old?.code === nextRoom.code && old.version > nextRoom.version
              ? old
              : nextRoom,
          );
        } else if (
          msg.type === "presence" &&
          typeof msg.opponentConnected === "boolean"
        ) {
          setRoom((old) =>
            old?.code === currentCode
              ? { ...old, opponentConnected: msg.opponentConnected }
              : old,
          );
        } else if (msg.type === "expired") {
          terminal = true;
          setNetwork(msg.error || "This room has expired.");
        } else if (msg.type === "error" && msg.error) {
          setNetwork(msg.error);
        }
      };

      socket.onclose = (event) => {
        if (ws === socket) ws = null;
        if (!active || terminal) return;
        if (event.code === 4003 || event.code === 4004) {
          terminal = true;
          return;
        }
        if (!document.hidden) {
          setNetwork("Connection interrupted. Reconnecting…");
          scheduleReconnect();
        }
      };

      socket.onerror = () => {
        // onclose handles backoff and status messaging.
      };
    };

    const onVisibility = () => {
      if (document.hidden) {
        clearReconnect();
        return;
      }
      if (!active || terminal) return;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "sync" }));
      } else {
        attempt = 0;
        connect();
      }
    };

    const onOnline = () => {
      if (!active || terminal || document.hidden) return;
      attempt = 0;
      connect();
    };

    connect();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      active = false;
      clearReconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      if (ws) {
        ws.close(1000, "Leaving room");
        ws = null;
      }
    };
  }, [currentCode]);
  useEffect(() => {
    if (solo?.turn !== "O") return;
    const timer = setTimeout(() => {
      const next = structuredClone(solo);
      move(
        next,
        "O",
        solverFor(chipPool(next)).chooseMove(
          next.board,
          "O",
          next.chips.O,
          next.priority,
        ),
      );
      logSolo(soloId.current, next);
      setSolo(next);
    }, 800);
    return () => clearTimeout(timer);
  }, [solo]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  function open(which: Modal) {
    if (which === "settings") setDraftStack(String(stack));
    setError("");
    setModal(which);
  }
  function startSolo() {
    soloId.current = crypto.randomUUID();
    setSolo(newGame(randomSide(), stack));
    setRoom(null);
    setError("");
    window.scrollTo(0, 0);
  }
  function lobby() {
    roomTicket.current++;
    setSolo(null);
    setRoom(null);
    setModal(null);
    setError("");
    setNetwork("");
    setCode("");
    setBusy(false);
    window.history.replaceState(null, "", window.location.pathname);
  }
  async function remote(action: string, payload: object = {}) {
    if (busy) return;
    const ticket = ++roomTicket.current;
    setBusy(true);
    setError("");
    try {
      const next = await requestRoom(action, {
        code: room?.code ?? code.trim().toUpperCase(),
        match: room?.match,
        placed,
        ...payload,
      });
      if (ticket !== roomTicket.current) return;
      setRoom((old) =>
        old?.code === next.code && old.version > next.version ? old : next,
      );
      setModal(null);
      sessionStorage.setItem("bid-line-room", next.code);
      window.history.replaceState(null, "", "?room=" + next.code);
    } catch (e) {
      if (ticket === roomTicket.current) setError((e as Error).message);
    } finally {
      if (ticket === roomTicket.current) setBusy(false);
    }
  }
  function submitBid(amount: number) {
    if (!solo) {
      void remote("bid", { amount });
      return;
    }
    const next = structuredClone(solo);
    const botBid = solverFor(chipPool(next)).chooseBid(
      next.board,
      "O",
      next.chips.O,
      next.priority,
    );
    bid(next, "O", botBid);
    bid(next, "X", amount);
    logSolo(soloId.current, next);
    setSolo(next);
  }
  function place(cell: number) {
    if (!solo) {
      void remote("move", { cell });
      return;
    }
    const next = structuredClone(solo);
    move(next, "X", cell);
    logSolo(soloId.current, next);
    setSolo(next);
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        window.location.origin + "/?room=" + room?.code,
      );
      setCopied("link");
    } catch {
      setError("Share the six-character room code with your opponent.");
    }
  }
  return (
    <div className="shell">
      <SiteHeader onHome={() => (game ? open("leave") : lobby())} atTable={!!game}>
        <nav className="header-actions" aria-label="Game options">
          <button
            className="help settings-btn"
            aria-label="Settings"
            onClick={() => open("settings")}
          >
            <Settings size={18} /> <span>Settings</span>
          </button>
          <button className="help" onClick={() => open("rules")}>
            <BookOpen size={18} /> How to play
          </button>
        </nav>
      </SiteHeader>
      <main>
        {!game ? (
          <>
            <div className="hero">
              <div className="hero-copy">
                <div className="game-meta">
                  <span className="dot" /> TWO-PLAYER STRATEGY GAME
                </div>
                <h1>
                  Bidding
                  <br />
                  <em>tic-tac-toe.</em>
                </h1>
                <p className="intro">
                  Every move is up for auction. Outbid your opponent, place your
                  mark, and get three in a row.
                </p>
                <div className="play-buttons">
                  <button className="btn primary" onClick={startSolo}>
                    <Bot size={21} /> Play the bot <ArrowRight size={18} />
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() => open("room")}
                  >
                    <Users size={20} /> Play a friend
                  </button>
                </div>
                {total !== null && (
                  <p className="game-count">
                    <strong>{total.toLocaleString("en-US")}</strong> {total === 1 ? "game" : "games"} completed
                    <span> · Since Nov 29, 2026 · Updated hourly</span>
                  </p>
                )}
              </div>
              <div className="hero-image">
                <Image
                  fill
                  unoptimized
                  src="/tabletop.webp"
                  alt="A wooden tic-tac-toe board with red crosses, blue rings, and stacks of bidding chips"
                  fetchPriority="high"
                />
              </div>
            </div>
            <section className="rule-strip">
              <div className="section-head">
                <h2>How the game works</h2>
                <button className="text-btn" onClick={() => open("rules")}>
                  Full rules <ArrowRight size={16} />
                </button>
              </div>
              <Rules stack={stack} />
            </section>
          </>
        ) : (
          <section className="match">
            <div className="match-nav">
              <button className="text-btn" onClick={() => open("leave")}>
                <ArrowLeft size={16} /> Lobby
              </button>
              <span>{room ? "ROOM " + room.code : "SOLO MATCH"}</span>
            </div>
            <div className="match-heading">
              <h1>
                {room ? "Friend’s table" : "Bot match"}
                <span>.</span>
              </h1>
              {room && (
                <button className="help" onClick={copyLink}>
                  {copied ? <Check size={16} /> : <LinkIcon size={16} />}{" "}
                  {copied ? "Copied" : "Invite link"}
                </button>
              )}
            </div>
            <div className="table">
              <div className="board-panel">
                <div className="balances">
                  {([side, other] as const).map((s) => (
                    <div className="balance" key={s}>
                      <Mark side={s} />
                      <div>
                        <strong>{label(s)}</strong>
                        <small>{game.chips[s]} chips</small>
                      </div>
                      {game.priority === s && (
                        <span
                          className="token"
                          title="Wins the next tied bid"
                          aria-label="Holds tie token"
                        >
                          <Flag size={14} />
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                <div className="board" aria-label="Tic-tac-toe board">
                  {game.board.map((s, i) => (
                    <button
                      key={i}
                      className={game.line.includes(i) ? "won" : ""}
                      disabled={
                        !!s || game.turn !== side || busy || !!game.result
                      }
                      onClick={() => place(i)}
                      aria-label={
                        "Row " +
                        (Math.floor(i / 3) + 1) +
                        ", column " +
                        ((i % 3) + 1) +
                        ", " +
                        (s ?? "empty")
                      }
                    >
                      {s && <Mark side={s} />}
                    </button>
                  ))}
                </div>
                <div className="board-note">
                  <Flag size={15} />
                  {game.priority === side ? "You hold" : rival + " holds"} the
                  tie token
                </div>
              </div>
              <div className="auction">
                <div className="game-meta">
                  <span className="dot" />
                  {waiting
                    ? "ROOM OPEN"
                    : game.result
                      ? "FINAL BOARD"
                      : "AUCTION " + Math.min(9, placed + 1)}
                </div>
                <div aria-live="polite">
                  <h2>
                    {waiting
                      ? "Invite a friend."
                      : game.result
                        ? game.result === "draw"
                          ? "It’s a draw."
                          : game.result === side
                            ? "You win!"
                            : rival + " wins."
                        : game.turn
                          ? game.turn === side
                            ? "Your move."
                            : rival + "’s move."
                          : game.locked[side]
                            ? "Bid locked."
                            : "Place your bid."}
                  </h2>
                  <p>
                    {waiting
                      ? "Send the invite link or share this room code to fill the other seat."
                      : game.result
                        ? game.result === "draw"
                          ? "Nine squares filled. A well-fought draw."
                          : "Three in a row ends the match."
                        : game.turn
                          ? game.turn === side
                            ? "Choose an empty square on the board."
                            : "Waiting for the winning mark."
                          : game.locked[side]
                            ? "Your bid stays secret until your opponent locks theirs."
                            : "How many chips is the next square worth to you?"}
                  </p>
                </div>
                {waiting ? (
                  <>
                    <div className="room-code">{room.code}</div>
                    <button className="btn primary" onClick={copyLink}>
                      {copied ? <Check size={18} /> : <Copy size={18} />}{" "}
                      {copied ? "Link copied" : "Copy invite link"}
                    </button>
                  </>
                ) : game.result ? (
                  <button
                    className="btn primary"
                    disabled={busy || !!room?.again.includes(side)}
                    onClick={() => (room ? remote("again") : startSolo())}
                  >
                    {room?.again.includes(side)
                      ? "Waiting for rematch"
                      : room?.again.includes(other)
                        ? "Accept rematch"
                        : "Play again"}
                    <ArrowRight size={17} />
                  </button>
                ) : !game.turn && !game.locked[side] ? (
                  <BidForm
                    key={placed}
                    bidMax={game.chips[side]}
                    busy={busy}
                    submitBid={submitBid}
                  />
                ) : null}
                {last && (
                  <div className="last-bid">
                    <strong>Last auction</strong>
                    <p>
                      {"You bid " +
                        last.bids[side] +
                        " · " +
                        rival +
                        " bid " +
                        last.bids[other]}
                    </p>
                    <small>
                      {last.bids.X === last.bids.O
                        ? "Tie token decided the auction."
                        : label(last.winner) + " won the bid."}
                    </small>
                  </div>
                )}
                {error && !modal && (
                  <p role="alert" className="error">
                    {error}
                  </p>
                )}
                {network && (
                  <p role="status" className="error">
                    {network} Reconnecting…
                  </p>
                )}
              </div>
            </div>
            {solo?.result && <MatchFeedback game={solo} />}
            {!!game.history.length && (
              <details>
                <summary>
                  Auction history <ChevronDown size={16} />
                </summary>
                {game.history.map((h, i) => (
                  <p key={i}>
                    #{i + 1} · X bid {h.bids.X}, O bid {h.bids.O} · {h.winner}{" "}
                    won
                    {h.cell !== null
                      ? " and marked row " +
                        (Math.floor(h.cell / 3) + 1) +
                        ", column " +
                        ((h.cell % 3) + 1)
                      : ""}
                    .
                  </p>
                ))}
              </details>
            )}
          </section>
        )}
      </main>
      <footer>
        <span>Bid &amp; Line</span>
        <a href={source} target="_blank" rel="noreferrer">
          Source on GitHub ↗
        </a>
      </footer>
      {modal === "settings" && (
        <Dialog title="Game settings" close={() => open(null)}>
          <form
            className="settings-form"
            onSubmit={(e) => {
              e.preventDefault();
              const nextStack = Number(draftStack);
              if (!validStack(nextStack)) return;
              setStack(nextStack);
              try {
                localStorage.setItem(
                  "bid-line-starting-chips",
                  String(nextStack),
                );
              } catch {
                /* Use the setting for this visit. */
              }
              open(null);
            }}
          >
            <label htmlFor="starting-chips">Starting chips per player</label>
            <input
              id="starting-chips"
              type="number"
              inputMode="numeric"
              min="1"
              max={MAX_STACK}
              step="1"
              required
              value={draftStack}
              onChange={(e) => setDraftStack(e.target.value)}
              aria-describedby="stack-hint"
            />
            <p id="stack-hint">
              Choose 1–1,000 chips. Applies to your next bot match or a new room
              you host.
            </p>
            <button
              className="btn primary wide"
              disabled={!validStack(Number(draftStack))}
            >
              Save settings
            </button>
          </form>
        </Dialog>
      )}
      {modal === "rules" && (
        <Dialog title="How to play" close={() => open(null)}>
          <Rules stack={game ? chipPool(game) / 2 : stack} detailed />
        </Dialog>
      )}
      {modal === "room" && (
        <Dialog title="Play a friend" close={() => open(null)}>
          <p>
            Create a table with {stack} {stack === 1 ? "chip" : "chips"} per
            player and send the invite, or take a seat with a room code.
          </p>
          <button
            className="btn primary wide"
            disabled={busy}
            onClick={() => remote("create", { startingChips: stack })}
          >
            <Users size={19} /> Create a room <ArrowRight size={17} />
          </button>
          <div className="divider">or join a room</div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void remote("join");
            }}
          >
            <label htmlFor="roomcode">Room code</label>
            <div className="join-row">
              <input
                autoComplete="off"
                id="roomcode"
                value={code}
                maxLength={6}
                onChange={(e) => setCode(e.target.value.toUpperCase().trim())}
                placeholder="ABC123"
              />
              <button
                className="btn secondary"
                disabled={busy || code.length !== 6}
              >
                Join room
              </button>
            </div>
          </form>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </Dialog>
      )}
      {modal === "leave" && (
        <Dialog title="Back to the lobby?" close={() => open(null)}>
          <p>
            {room
              ? "Your seat stays yours in this tab. Use the invite link to return."
              : "Leaving ends this solo match."}
          </p>
          <div className="play-buttons">
            <button className="btn primary" onClick={lobby}>
              Leave table
            </button>
            <button className="btn secondary" onClick={() => open(null)}>
              Keep playing
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
