import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./index.js";

describe("RoundLab API", () => {
  it("logs in, fetches rounds, analyzes recent 20, and logs out with mocked GHIN", async () => {
    const app = createApp({
      store: new Map(),
      ghin: {
        loginToGhin: async () => ({
          token: "test-token",
          golfer: { ghin_number: "1234567", first_name: "Jacob" },
        }),
        fetchGolferScores: async () => ({
          scores: [
            {
              id: 1,
              played_at: "2026-06-01",
              course_name: "Mock Club",
              tee_name: "Blue",
              adjusted_gross_score: 78,
              score_differential: 7.4,
              par: 72,
            },
          ],
        }),
        fetchGolferScoresWithStats: async () => ({
          recent_scores: {
            scores: [
              {
                id: 1,
                statistics: { total_putts: 30 },
                hole_details: [
                  { hole_number: 1, par: 4, score: 4, putts: 1, fairway_hit: true, gir: true },
                  { hole_number: 2, par: 5, score: 6, putts: 2, fairway_hit: false, gir: false },
                ],
              },
            ],
          },
        }),
        fetchHandicapHistory: async () => ({ handicap_revisions: [] }),
        fetchGolferStatistics: async () => ({ statistics: {} }),
      },
    });
    const agent = request.agent(app);

    const login = await agent.post("/api/auth/ghin/login").send({ emailOrGhin: "1234567", password: "secret" });
    expect(login.status).toBe(200);
    expect(login.body.ghinNumber).toBe("1234567");

    const rounds = await agent.get("/api/rounds");
    expect(rounds.status).toBe(200);
    expect(rounds.body.rounds[0].course).toBe("Mock Club");
    expect(rounds.body.rounds[0].sourceHasStats).toBe(true);
    expect(rounds.body.rounds[0].putts).toBe(30);
    expect(rounds.body.syncDiagnostics).toMatchObject({
      summaryScoreRows: 1,
      statsScoreRows: 1,
      roundsImported: 1,
      statsRoundsImported: 1,
      statsFetchStatus: "ok",
    });

    const analysis = await agent.get("/api/analysis/recent-20");
    expect(analysis.status).toBe(200);
    expect(analysis.body.topRecommendations).toHaveLength(3);

    const logout = await agent.post("/api/auth/logout").send({});
    expect(logout.status).toBe(200);
  });

  it("keeps score history and reports diagnostics when the GHIN stats feed fails", async () => {
    const app = createApp({
      store: new Map(),
      ghin: {
        loginToGhin: async () => ({
          token: "test-token",
          golfer: { ghin_number: "1234567", first_name: "Jacob" },
        }),
        fetchGolferScores: async () => ({
          scores: [{ id: 2, played_at: "2026-06-02", course_name: "Score Club", adjusted_gross_score: 82 }],
        }),
        fetchGolferScoresWithStats: async () => {
          const error = new Error("Stats endpoint blocked");
          error.status = 403;
          throw error;
        },
        fetchHandicapHistory: async () => ({ handicap_revisions: [] }),
        fetchGolferStatistics: async () => ({ statistics: {} }),
      },
    });
    const agent = request.agent(app);

    await agent.post("/api/auth/ghin/login").send({ emailOrGhin: "1234567", password: "secret" });
    const rounds = await agent.get("/api/rounds");

    expect(rounds.status).toBe(200);
    expect(rounds.body.rounds).toHaveLength(1);
    expect(rounds.body.syncDiagnostics).toMatchObject({
      summaryScoreRows: 1,
      statsScoreRows: 0,
      statsRoundsImported: 0,
      statsFetchStatus: "failed",
      statsError: { message: "Stats endpoint blocked", status: 403 },
    });
  });
});
