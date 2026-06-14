import { describe, expect, it } from "vitest";
import { applyCourseDetails, mergeScorePayloads, normalizeRounds, summarizeRound } from "./rounds.js";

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
    expect(rounds[2]).toMatchObject({
      score: 82,
      postedScore: 41,
      scoreWasNormalized: true,
    });
  });

  it("infers sub-55 scores as 9-hole rounds and normalizes them to 18-hole equivalents", () => {
    const rounds = normalizeRounds({
      scores: [
        {
          id: 7,
          played_at: "2026-04-15",
          adjusted_gross_score: 41,
          course_name: "Nine Hole Club",
          par: 36,
        },
      ],
    });
    const summary = summarizeRound(rounds[0]);

    expect(summary).toMatchObject({
      score: 82,
      postedScore: 41,
      scoreWasNormalized: true,
      holesPlayed: 9,
      par: 72,
      postedPar: 36,
      vsPar: 10,
    });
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

describe("applyCourseDetails", () => {
  const baseScore = {
    id: 200,
    played_at: "2026-06-05",
    course_name: "Avery Ranch Golf Club",
    course_id: 123,
    tee_set_id: 456,
    tee_name: "Gold",
    adjusted_gross_score: 85,
    par: 72,
    hole_details: [
      { hole_number: 1, par: 4, score: 5, putts: 2 },
      { hole_number: 2, par: 3, score: 3, putts: 1 },
    ],
  };

  it("fills hole yardages from the matching tee set by id", () => {
    const rounds = normalizeRounds({ scores: [baseScore] });
    const details = new Map([
      [
        "123",
        {
          TeeSets: [
            { TeeSetRatingId: 999, Name: "Blue", Holes: [{ Number: 1, Length: 380 }, { Number: 2, Length: 150 }] },
            { TeeSetRatingId: 456, Name: "Gold", Holes: [{ Number: 1, Length: 412 }, { Number: 2, Length: 178 }] },
          ],
        },
      ],
    ]);

    const [round] = applyCourseDetails(rounds, details);
    expect(round.holes.map((hole) => hole.yards)).toEqual([412, 178]);
  });

  it("falls back to matching the tee set by name when ids are missing", () => {
    const rounds = normalizeRounds({ scores: [{ ...baseScore, tee_set_id: undefined }] });
    const details = new Map([
      ["123", { tee_sets: [{ name: "Gold M", holes: [{ hole_number: 1, length: 405 }, { hole_number: 2, length: 170 }] }] }],
    ]);

    const [round] = applyCourseDetails(rounds, details);
    expect(round.holes.map((hole) => hole.yards)).toEqual([405, 170]);
  });

  it("leaves yardage untouched when no tee set matches", () => {
    const rounds = normalizeRounds({ scores: [baseScore] });
    const details = new Map([
      ["123", { TeeSets: [{ TeeSetRatingId: 999, Name: "Blue", Holes: [{ Number: 1, Length: 380 }] }] }],
    ]);

    const [round] = applyCourseDetails(rounds, details);
    expect(round.holes.every((hole) => hole.yards === null)).toBe(true);
  });

  const nineHoleScore = {
    id: 300,
    played_at: "2026-06-07",
    course_name: "Evening Nine Club",
    course_id: 321,
    tee_set_id: 777,
    tee_name: "Gold",
    adjusted_gross_score: 41,
    number_of_holes: 9,
    score_differential: 5.1,
    course_rating: 35.2,
    slope_rating: 128,
    par: 36,
  };

  it("projects a 9-hole round on an 18-hole course from its differential", () => {
    const rounds = normalizeRounds({ scores: [nineHoleScore] });
    expect(rounds[0]).toMatchObject({ score: 82, scoreNormalization: "doubled" });

    const details = new Map([
      [
        "321",
        {
          TeeSets: [
            {
              TeeSetRatingId: 777,
              Name: "Gold",
              TotalPar: 72,
              Holes: Array.from({ length: 18 }, (_, i) => ({ Number: i + 1, Length: 380 })),
              Ratings: [
                { RatingType: "Front", CourseRating: 35.2, SlopeRating: 128 },
                { RatingType: "Total", CourseRating: 71.3, SlopeRating: 124 },
              ],
            },
          ],
        },
      ],
    ]);

    const [round] = applyCourseDetails(rounds, details);
    // 71.3 + (124 / 113) * 5.1 = 76.9 -> 77
    expect(round).toMatchObject({
      score: 77,
      postedScore: 41,
      scoreWasNormalized: true,
      scoreNormalization: "projected",
      rating: 71.3,
      slope: 124,
      par: 72,
    });
  });

  it("keeps the doubled score for a 9-hole round on a true 9-hole course", () => {
    const rounds = normalizeRounds({ scores: [nineHoleScore] });
    const details = new Map([
      [
        "321",
        {
          TeeSets: [
            {
              TeeSetRatingId: 777,
              Name: "Gold",
              Holes: Array.from({ length: 9 }, (_, i) => ({ Number: i + 1, Length: 320 })),
              Ratings: [{ RatingType: "Total", CourseRating: 35.2, SlopeRating: 128 }],
            },
          ],
        },
      ],
    ]);

    const [round] = applyCourseDetails(rounds, details);
    expect(round).toMatchObject({ score: 82, scoreNormalization: "doubled" });
  });
});
