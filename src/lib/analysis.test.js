import { describe, expect, it } from "vitest";
import { analyzeRecent20 } from "./analysis.js";
import { sampleRounds } from "../data/sampleRounds.js";

describe("analyzeRecent20", () => {
  it("returns recent-20 trends and top recommendations", () => {
    const analysis = analyzeRecent20(sampleRounds);

    expect(analysis.recentCount).toBe(20);
    expect(analysis.scope).toMatchObject({ id: "recent20", label: "Most recent 20" });
    expect(analysis.trends.avgDifferential20).toBeTypeOf("number");
    expect(analysis.topRecommendations).toHaveLength(3);
    expect(analysis.topRecommendations[0]).toHaveProperty("key");
    expect(analysis.drillPlan.length).toBeGreaterThan(0);
  });

  it("can analyze all imported rounds when requested", () => {
    const analysis = analyzeRecent20(sampleRounds, { scope: "all" });

    expect(analysis.recentCount).toBe(sampleRounds.length);
    expect(analysis.scope).toMatchObject({ id: "all", label: "All rounds" });
    expect(analysis.chartData).toHaveLength(sampleRounds.length);
  });

  it("builds a score distribution for the overview metric toggle", () => {
    const analysis = analyzeRecent20(sampleRounds);
    const scoreBins = analysis.scoreDistribution.map((bin) => bin.label);
    const totalScores = analysis.scoreDistribution.reduce((sum, bin) => sum + bin.count, 0);

    expect(scoreBins).toEqual(["< 70", "70-74", "75-79", "80-84", "85+"]);
    expect(totalScores).toBe(analysis.recentCount);
  });

  it("includes round details needed by the differential chart tooltip", () => {
    const analysis = analyzeRecent20(sampleRounds);

    expect(analysis.chartData[0]).toMatchObject({
      course: expect.any(String),
      tee: expect.any(String),
      score: expect.any(Number),
      differential: expect.any(Number),
      holesPlayed: expect.any(Number),
      sourceHasStats: expect.any(Boolean),
    });
    expect(analysis.chartData[0]).toHaveProperty("fairwaysHit");
    expect(analysis.chartData[0]).toHaveProperty("gir");
    expect(analysis.chartData[0]).toHaveProperty("putts");
    expect(analysis.chartData[0]).toHaveProperty("penalties");
  });

  it("marks missing stats as limited-data mode", () => {
    const scoreOnly = sampleRounds.map((round) => ({
      ...round,
      sourceHasStats: false,
      holes: [],
      fairwaysHit: null,
      fairwaysTotal: null,
      gir: null,
      putts: null,
      penalties: null,
    }));
    const analysis = analyzeRecent20(scoreOnly);

    expect(analysis.limitedData.enabled).toBe(true);
    expect(analysis.topRecommendations.some((rec) => rec.confidence === "Low")).toBe(true);
  });
});
