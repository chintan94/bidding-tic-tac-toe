"use client";

import { useState, type FormEvent } from "react";
import { Check, MessageSquare } from "lucide-react";
import { chipPool, type Game } from "@/lib/game";
import { initialToken, replay } from "@/lib/review";
import { solverFor } from "@/solver/bot.mjs";

export default function MatchFeedback({ game }: { game: Game }) {
  const [auction, setAuction] = useState(0);
  const [topic, setTopic] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState<"ready" | "sending" | "saved" | "error">(
    "ready",
  );
  const [id] = useState(() => crypto.randomUUID());
  const { history } = game;
  const stack = chipPool(game) / 2;
  const token = initialToken(game);
  const round = history[auction - 1];
  const before = round
    ? replay(stack, token, history.slice(0, auction - 1))
    : null;
  const suggested =
    before &&
    solverFor(stack * 2).chooseBid(
      before.board,
      "X",
      before.chips.X,
      before.priority,
    );
  const locked = status === "sending" || status === "saved";

  async function send(event: FormEvent) {
    event.preventDefault();
    if (locked || (!topic && !comment.trim())) return;
    setStatus("sending");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          topic,
          comment,
          auction,
          stack,
          token,
          rounds: history,
        }),
      });
      if (!response.ok) throw Error("Submission failed");
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  return (
    <section className="match-feedback" aria-labelledby="feedback-heading">
      <div className="review">
        <h2 id="feedback-heading">Match review</h2>
        <p>Pick a mark to review its auction.</p>
        <div className="review-board" aria-label="Auction review board">
          {game.board.map((side, cell) => {
            const number = history.findIndex((r) => r.cell === cell) + 1;
            return (
              <button
                key={cell}
                type="button"
                disabled={!number || status === "sending"}
                className={auction === number && number ? "selected" : ""}
                aria-pressed={!!number && auction === number}
                aria-label={
                  number
                    ? `Auction ${number}, ${side === "X" ? "your" : "bot"} mark`
                    : "Empty square"
                }
                onClick={() => setAuction(number)}
              >
                {side && (
                  <>
                    <span className={"mark mark-" + side} />
                    <small>{number}</small>
                  </>
                )}
              </button>
            );
          })}
        </div>
        <button
          className="text-btn"
          type="button"
          disabled={!auction || status === "sending"}
          onClick={() => setAuction(0)}
        >
          Whole match
        </button>
        <div className="review-note" aria-live="polite">
          {round ? (
            <>
              <strong>Auction {auction}</strong>
              <p>
                You bid {round.bids.X}. The bot bid {round.bids.O}.{" "}
                {round.winner === "X" ? "You won" : "The bot won"}
                {round.bids.X === round.bids.O
                  ? " with the tie token"
                  : " the auction"}
                .
              </p>
              <p>From your seat, the solver would bid {suggested}.</p>
            </>
          ) : (
            <p>
              {history.length} auctions played with {stack} starting{" "}
              {stack === 1 ? "chip" : "chips"} each.
            </p>
          )}
        </div>
      </div>
      <div className="feedback-form">
        <h2>
          <MessageSquare size={21} aria-hidden="true" /> Game feedback
        </h2>
        {status === "saved" ? (
          <p className="feedback-saved" role="status">
            <Check size={18} /> Thanks, your feedback was saved.
          </p>
        ) : (
          <form onSubmit={send}>
            <p>
              Send a private note about{" "}
              {auction ? `auction ${auction}` : "the whole match"}. The auction
              history is included.
            </p>
            <fieldset disabled={locked}>
              <legend>How did it go?</legend>
              <div className="feedback-topics">
                {["Enjoyed it", "Confusing", "Found a bug"].map((label) => (
                  <button
                    key={label}
                    type="button"
                    className="help"
                    aria-pressed={topic === label}
                    onClick={() => setTopic(topic === label ? null : label)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label htmlFor="feedback-comment">
                Your note <span>(optional)</span>
              </label>
              <textarea
                id="feedback-comment"
                maxLength={1000}
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <button
                className="btn secondary"
                disabled={locked || (!topic && !comment.trim())}
              >
                {status === "sending" ? "Sending…" : "Send feedback"}
              </button>
            </fieldset>
            {status === "error" && (
              <p className="error" role="alert">
                Your feedback couldn’t be confirmed. Try sending it again.
              </p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
