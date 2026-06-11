import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createGhinLoginToken,
  extractLoginToken,
  extractPrimaryGolfer,
  fetchGolferScores,
  fetchGolferScoresWithStats,
} from "./ghinClient.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createGhinLoginToken", () => {
  it("creates the encrypted GHIN login token expected by the GHIN web client", () => {
    const token = createGhinLoginToken(new Date("2026-06-06T00:00:00.000Z"));

    expect(token).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(Buffer.from(token, "base64").length).toBeGreaterThan(400);
  });
});

describe("GHIN login response parsing", () => {
  it("reads the current GHIN web login token and primary golfer shape", () => {
    const data = {
      golfer_user_token: "live-token",
      golfers: [
        {
          ghin_number: "1234567",
          player_name: "Test Golfer",
        },
      ],
      minor_accounts: [],
    };

    expect(extractLoginToken(data)).toBe("live-token");
    expect(extractPrimaryGolfer(data)).toEqual(data.golfers[0]);
  });

  it("reads the normal GHIN app login wrapper returned by golfer_login.json", () => {
    const data = {
      golfer_user: {
        golfer_user_token: "wrapped-token",
        golfer_user_accepted_terms: true,
        golfers: [
          {
            ghin_number: "7654321",
            player_name: "Wrapped Golfer",
          },
        ],
      },
    };

    expect(extractLoginToken(data)).toBe("wrapped-token");
    expect(extractPrimaryGolfer(data)).toEqual(data.golfer_user.golfers[0]);
  });

  it("keeps support for older nested token response shapes", () => {
    expect(extractLoginToken({ golfer_user: { token: "nested-token" } })).toBe("nested-token");
    expect(extractLoginToken({ access_token: "access-token" })).toBe("access-token");
  });
});

describe("fetchGolferScores", () => {
  it("uses GHIN's logged-in score history endpoint with golfer_id params", async () => {
    let requestedUrl = "";
    let requestedAuth = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, options) => {
        requestedUrl = String(url);
        requestedAuth = options.headers.Authorization;
        return new Response(JSON.stringify({ scores: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    await fetchGolferScores({
      token: "test-token",
      ghinNumber: "1234567",
      extraParams: { offset: 0, limit: 200 },
    });

    expect(requestedUrl).toContain("/api/v1/scores.json?");
    expect(requestedUrl).toContain("golfer_id=1234567");
    expect(requestedUrl).toContain("offset=0");
    expect(requestedUrl).toContain("limit=200");
    expect(requestedAuth).toBe("Bearer test-token");
  });
});

describe("fetchGolferScoresWithStats", () => {
  it("uses GHIN's stats-filtered golfer score endpoint", async () => {
    let requestedUrl = "";
    let requestedAuth = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, options) => {
        requestedUrl = String(url);
        requestedAuth = options.headers.Authorization;
        return new Response(JSON.stringify({ recent_scores: { scores: [{ id: 1 }] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    await fetchGolferScoresWithStats({
      token: "test-token",
      ghinNumber: "1234567",
    });

    expect(requestedUrl).toContain("/api/v1/golfers/1234567/scores.json?");
    expect(requestedUrl).toContain("only_with_stats=true");
    expect(requestedUrl).toContain("source=GHINcom");
    expect(requestedAuth).toBe("Bearer test-token");
  });

  it("falls back to score-history stats candidates when the golfer stats feed is empty", async () => {
    const requestedUrls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        requestedUrls.push(String(url));
        const isFallback = String(url).includes("/api/v1/scores.json?");
        return new Response(JSON.stringify(isFallback ? { scores: [{ id: 9 }] } : { recent_scores: { scores: [] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const data = await fetchGolferScoresWithStats({
      token: "test-token",
      ghinNumber: "1234567",
    });

    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[2]).toContain("/api/v1/scores.json?");
    expect(requestedUrls[2]).toContain("golfer_id=1234567");
    expect(requestedUrls[2]).toContain("only_with_stats=true");
    expect(data.scores).toHaveLength(1);
  });
});
