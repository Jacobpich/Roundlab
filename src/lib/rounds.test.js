import { describe, expect, it } from "vitest";
import { mergeScorePayloads, normalizeRounds, summarizeRound } from "./rounds.js";

describe("normalizeRounds", () => {
  it("normalizes score-only GHIN rounds", () => {
    const rounds = normalizeRounds({
      scores: [
        {
          id: 10,
          played_at: "2026-05-01",
          course_name: "Test Club",
          tee_name: "Blue",
          adjusted_gross_score: 82,
          score_differential: 9.4,
          course_rating: 71.2,
          slope_rating: 133,
          par: 72,
        },
      ],
    });

    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({
      id: "10",
      course: "Test Club",
      tee: "Blue",
      score: 82,
      differential: 9.4,
      sourceHasStats: false,
    });
  });

  it("normalizes hole-by-hole rounds and derived summary fields", () => {
    const rounds = normalizeRounds({
      scores: [
        {
          id: 11,
          date_played: "2026-06-01",
          course_name: "Stats Club",
          score: 78,
          differential: 6.2,
          par: 72,
          fairways_hit: 8,
          fairways_total: 14,
          gir: 10,
          putts: 31,
          penalties: 1,
          holes: [{ hole: 1, par: 4, score: 6, putts: 2, penalty_strokes: 1 }],
        },
      ],
    });
    const summary = summarizeRound(rounds[0]);

    expect(rounds[0].sourceHasStats).toBe(true);
    expect(summary.vsPar).toBe(6);
    expect(summary.fairwayPct).toBe(57);
    expect(summary.girPct).toBe(56);
  });

  it("sorts newest rounds first and drops invalid score rows", () => {
    const rounds = normalizeRounds({
      golfer_scores: [
        { id: 1, played_at: "2026-01-01", score: 80 },
        { id: 2, played_at: "2026-03-01", score: 77 },
        { id: 3, played_at: "2026-02-01" },
      ],
    });

    expect(rounds.map((round) => round.id)).toEqual(["2", "1"]);
  });

  it("normalizes grouped GHIN golfer score history payloads", () => {
    const rounds = normalizeRounds({
      recent_scores: {
        scores: [{ id: 4, played_at: "2026-06-01", adjusted_gross_score: 82, course_name: "Recent Club" }],
      },
      revision_scores: {
        scores: [{ id: 5, played_at: "2026-05-01", adjusted_gross_score: 79, course_name: "Revision Club" }],
      },
      "9_hole_score": {
        scores: [{ id: 6, played_at: "2026-04-01", adjusted_gross_score: 41, number_of_holes: 9 }],
      },
    });

    expect(rounds.map((round) => round.id)).toEqual(["4", "5", "6"]);
    expect(rounds[2].holesPlayed).toBe(9);
  });

  it("normalizes GHIN hole_details and derives round stats", () => {
    const rounds = normalizeRounds({
      scores: [
        {
          id: 12,
          played_at: "2026-06-02",
          adjusted_gross_score: 80,
          course_name: "Detail Club",
          hole_details: [
            { hole_number: 1, par: 4, hole_score: 4, putts: 1, fairway_hit: true, approach_shot_accuracy: "Green" },
            { hole_number: 2, par: 5, hole_score: 7, putts: 3, drive_accuracy: "Left", gir: false, penalty_strokes: 1 },
            { hole_number: 3, par: 3, hole_score: 3, putts: 2, green_in_regulation: true },
          ],
        },
      ],
    });

    expect(rounds[0]).toMatchObject({
      sourceHasStats: true,
      fairwaysHit: 1,
      fairwaysTotal: 2,
      gir: 2,
      putts: 6,
      penalties: 1,
    });
    expect(rounds[0].holes[1]).toMatchObject({ fairwayHit: false, gir: false });
  });

  it("treats zero-score GHIN hole rows as unplayed instead of impossible birdies", () => {
    const rounds = normalizeRounds({
      scores: [
        {
          id: 13,
          played_at: "2026-06-03",
          adjusted_gross_score: 69,
          course_name: "Darkness Club",
          hole_details: [
            { hole_number: 17, par: 4, score: 4, putts: 2, fairway_hit: true, gir: true },
            { hole_number: 18, par: 4, score: 0, putts: 0, fairway_hit: true, gir: true },
          ],
        },
      ],
    });

    expect(rounds[0].holes[0]).toMatchObject({ score: 4, fairwayHit: true, gir: true, unplayed: false });
    expect(rounds[0].holes[1]).toMatchObject({
      score: null,
      putts: null,
      fairwayHit: null,
      gir: null,
      penaltyStrokes: null,
      unplayed: true,
    });
  });

  it("merges score history rows with GHIN stats-only rows by score id", () => {
    const merged = mergeScorePayloads(
      {
        scores: [
          {
            id: 101,
            played_at: "2026-05-30",
            course_name: "Teravista Golf Club",
            tee_name: "Blue",
            adjusted_gross_score: 79,
            score_differential: 5.9,
            par: 72,
          },
        ],
      },
      {
        recent_scores: {
          scores: [
            {
              score_id: 101,
              statistics: { total_putts: 31 },
              hole_details: [
                { hole_number: 1, par: 4, score: 4, putts: 1, fairway_hit: true, gir: true },
                { hole_number: 2, par: 5, score: 6, putts: 2, fairway_hit: false, gir: false },
              ],
            },
          ],
        },
      },
    );

    const rounds = normalizeRounds(merged);

    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({
      id: "101",
      course: "Teravista Golf Club",
      tee: "Blue",
      score: 79,
      differential: 5.9,
      sourceHasStats: true,
      fairwaysHit: 1,
      fairwaysTotal: 2,
      gir: 1,
      putts: 31,
    });
  });
});
