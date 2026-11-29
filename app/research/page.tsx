import type { Metadata } from "next";
import SiteHeader from "../site-header";
import "./research.css";

export const metadata: Metadata = {
  title: "Research · Bid & Line",
  description: "Papers on bidding tic-tac-toe, the value of a move, and how bots choose a bid.",
};

const papers = [
  {
    title: "Discrete bidding games",
    authors: "Mike Develin and Sam Payne",
    publication: "The Electronic Journal of Combinatorics, 2010",
    tags: ["Tic-tac-toe", "Whole chips", "Tie token"],
    note: "Start with the four-chip match in §1.1. On the third auction, Alice lets Bob win a tied bid so she can keep the token. In Bid & Line the holder automatically takes the move and passes the token. With that difference in mind, §6 shows how many chips a player needs to force a win from different boards.",
    url: "https://arxiv.org/abs/0801.0579",
  },
  {
    title: "Richman games",
    authors: "Andrew J. Lazarus, Daniel E. Loeb, James G. Propp, and Daniel Ullman",
    publication: "Games of No Chance, 1996",
    tags: ["Bid sizing", "Continuous bids"],
    note: "How much is the next move worth? When chips are infinitely divisible and the winner pays the opponent, half the gap between the two players’ best continuations gives the bid as a share of the total pot. This is a starting point for understanding why a blocking move can be worth a large bid.",
    url: "https://arxiv.org/abs/math/9502222",
  },
  {
    title: "Algorithms for Computing Strategies in Two-Player Simultaneous Move Games",
    authors: "Branislav Bošanský, Viliam Lisý, Marc Lanctot, Jiří Čermák, and Mark H. M. Winands",
    publication: "Artificial Intelligence, 2016",
    tags: ["Simultaneous bids", "Backward induction"],
    note: "Section 4.1 works backward from finished games. To apply it to one auction here, put your possible bids in rows and the opponent’s in columns. Each cell gives the outcome after the winning bid is paid and the winner chooses a square. Looking across a row tells you what that bid can guarantee.",
    url: "https://mlanctot.info/files/papers/aij-2psimmove.pdf",
  },
  {
    title: "Artificial intelligence for Bidding Hex",
    authors: "Sam Payne and Elina Robeva",
    publication: "Games of No Chance 4, 2015",
    tags: ["Bidding Hex", "Monte Carlo"],
    note: "For a larger board, §5 offers a different way to price a move. The authors fill the remaining Hex board at random many times, estimate which empty cell matters most to the result, and use that estimate to choose both a cell and a bid.",
    url: "https://arxiv.org/abs/0812.3677",
  },
];

export default function Research() {
  return (
    <div className="shell">
      <SiteHeader />
      <main className="research-page">
        <div className="research-intro">
          <h1>Research</h1>
          <p>What is a move worth when the chips you spend go straight to your opponent?</p>
          <a href="https://github.com/chintan94/bidding-tic-tac-toe#how-the-bot-plays">
            How the Bid &amp; Line bot plays <span aria-hidden="true">↗</span>
          </a>
        </div>
        <div className="papers">
          {papers.map((paper) => (
            <article key={paper.url} className="paper">
              <ul className="paper-tags" aria-label="Topics">
                {paper.tags.map((tag) => <li key={tag}>{tag}</li>)}
              </ul>
              <h2><a href={paper.url}>{paper.title} <span aria-hidden="true">↗</span></a></h2>
              <p className="paper-credit">{paper.authors} · {paper.publication}</p>
              <p className="paper-note">{paper.note}</p>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
