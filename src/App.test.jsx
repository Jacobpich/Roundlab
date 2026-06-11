import { describe, expect, it } from "vitest";
import { buildAverageScorecard, buildIssueEvidence } from "./App.jsx";

describe("buildAverageScorecard", () => {
  it("excludes cached zero-score unplayed holes from averages and score counts", () => {
    const scorecard = buildAverageScorecard([
      {
        holes: [{ hole: 18, par: 4, score: 4, putts: 2, fairwayHit: true, gir: true }],
      },
      {
        holes: [{ hole: 18, par: 4, score: 0, putts: 0, fairwayHit: true, gir: true }],
      },
    ]);

    const hole18 = scorecard.holes.find((hole) => hole.hole === 18);

    expect(scorecard.excludedHoleRows).toBe(1);
    expect(hole18).toMatchObject({
      samples: 1,
      avgScore: 4,
      avgVsPar: 0,
      avgPutts: 2,
      fairwayPct: 100,
      girPct: 100,
      excludedScores: 1,
    });
    expect(hole18.scoreCounts).toEqual([{ score: 4, count: 1, vsPar: 0 }]);
    expect(hole18.relativeCounts).toEqual([{ vsPar: 0, count: 1 }]);
  });
});

describe("buildIssueEvidence", () => {
  it("lists par-5 holes where the round finished over par", () => {
    const evidence = buildIssueEvidence("par5", [
      {
        id: "round-a",
        date: "2026-06-10",
        course: "Evidence Club",
        tee: "Blue",
        score: 82,
        differential: 8.4,
        holes: [
          { hole: 1, par: 5, score: 6, putts: 2, fairwayHit: true, gir: false },
          { hole: 2, par: 5, score: 5, putts: 2, fairwayHit: true, gir: true },
          { hole: 3, par: 4, score: 6, putts: 2, fairwayHit: false, gir: false },
        ],
      },
    ]);

    expect(evidence.tracked).toBe(2);
    expect(evidence.rows).toHaveLength(1);
    expect(evidence.rows[0]).toMatchObject({
      course: "Evidence Club",
      hole: 1,
      par: 5,
      score: 6,
      vsPar: 1,
    });
    expect(evidence.groupedRounds).toHaveLength(1);
    expect(evidence.rate).toBe(50);
  });
});
