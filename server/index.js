import cookieParser from "cookie-parser";
import cors from "cors";
import crypto from "node:crypto";
import express from "express";
import {
  fetchCourseDetails,
  fetchGolferScores,
  fetchGolferScoresWithStats,
  fetchGolferStatistics,
  fetchHandicapHistory,
  inferGhinNumber,
  loginToGhin,
} from "./ghinClient.js";
import { analyzeRecent20 } from "../src/lib/analysis.js";
import { applyCourseDetails, countScoreRows, mergeScorePayloads, normalizeRounds } from "../src/lib/rounds.js";

const sessions = new Map();

export function createApp({ store = sessions, ghin = {} } = {}) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(
    cors({
      origin: ["http://127.0.0.1:5173", "http://localhost:5173"],
      credentials: true,
    }),
  );

  const login = ghin.loginToGhin || loginToGhin;
  const getScores = ghin.fetchGolferScores || fetchGolferScores;
  const getScoresWithStats = ghin.fetchGolferScoresWithStats || fetchGolferScoresWithStats;
  const getHistory = ghin.fetchHandicapHistory || fetchHandicapHistory;
  const getStats = ghin.fetchGolferStatistics || fetchGolferStatistics;
  const getCourseDetails = ghin.fetchCourseDetails || fetchCourseDetails;
  const courseDetailsCache = new Map();

  // GHIN scorecard rows omit hole lengths and 9-hole postings need the tee's
  // full-18 rating to project an 18-hole score, so pull course/tee-set details
  // for any round that needs either.
  async function attachCourseDetails(rounds, token) {
    const needsDetails = (round) => {
      if (round.courseId === null || round.courseId === undefined) return false;
      if (round.holesPlayed === 9 && Number.isFinite(round.differential)) return true;
      return Array.isArray(round.holes) && round.holes.length && round.holes.some((hole) => !Number.isFinite(hole.yards));
    };
    const courseIds = [...new Set(rounds.filter(needsDetails).map((round) => String(round.courseId)))];
    if (!courseIds.length) return rounds;
    await Promise.all(
      courseIds.map(async (courseId) => {
        if (!courseDetailsCache.has(courseId)) {
          courseDetailsCache.set(courseId, await getCourseDetails({ token, courseId }).catch(() => null));
        }
      }),
    );
    return applyCourseDetails(rounds, courseDetailsCache);
  }

  function setSessionCookie(res, id) {
    res.cookie("roundlab_sid", id, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      maxAge: 1000 * 60 * 60 * 8,
    });
  }

  function currentSession(req) {
    const id = req.cookies.roundlab_sid;
    return id ? store.get(id) : null;
  }

  async function fetchAndCacheRounds(session, { includeHistory = false } = {}) {
    const [scores, statsResult, handicapHistory] = await Promise.all([
      getScores({
        token: session.token,
        ghinNumber: session.ghinNumber,
        extraParams: { offset: 0, limit: 200 },
      }),
      getScoresWithStats({
        token: session.token,
        ghinNumber: session.ghinNumber,
      })
        .then((data) => ({ data, error: null }))
        .catch((error) => ({
          data: null,
          error: {
            message: error.message || "GHIN stats score request failed.",
            status: error.status || null,
          },
        })),
      includeHistory
        ? getHistory({ token: session.token, ghinNumber: session.ghinNumber }).catch(() => null)
        : Promise.resolve(session.cachedHandicapHistory || null),
    ]);

    const scoresWithStats = statsResult.data;
    const rounds = await attachCourseDetails(
      normalizeRounds(mergeScorePayloads(scores, scoresWithStats)),
      session.token,
    );
    const summaryScoreRows = countScoreRows(scores);
    const statsScoreRows = countScoreRows(scoresWithStats);
    const statsRoundsImported = rounds.filter((round) => round.sourceHasStats).length;
    const diagnostics = {
      summaryScoreRows,
      statsScoreRows,
      roundsImported: rounds.length,
      statsRoundsImported,
      scoreOnlyRounds: Math.max(0, rounds.length - statsRoundsImported),
      statsCoveragePct: rounds.length ? Math.round((statsRoundsImported / rounds.length) * 100) : 0,
      statsFetchStatus: statsResult.error ? "failed" : statsScoreRows > 0 ? "ok" : "empty",
      statsError: statsResult.error,
      statsEndpoint: scoresWithStats?.__roundlab_endpoint || "/api/v1/golfers/:ghinNumber/scores.json?only_with_stats=true&source=GHINcom",
    };

    session.cachedRounds = rounds;
    session.lastSyncDiagnostics = diagnostics;
    if (includeHistory) session.cachedHandicapHistory = handicapHistory;
    return { rounds, handicapHistory, diagnostics };
  }

  app.get("/api/health", (req, res) => {
    res.json({ ok: true, service: "roundlab-api" });
  });

  app.post("/api/auth/ghin/login", async (req, res) => {
    try {
      const { emailOrGhin, password, remember } = req.body || {};
      if (!emailOrGhin || !password) {
        return res.status(400).json({ error: "GHIN/email and password are required." });
      }

      const loginResult = await login({ emailOrGhin, password, remember });
      const ghinNumber = inferGhinNumber(loginResult.golfer) || String(emailOrGhin);
      const sessionId = crypto.randomUUID();
      store.set(sessionId, {
        token: loginResult.token,
        golfer: loginResult.golfer,
        ghinNumber,
        createdAt: Date.now(),
        cachedRounds: null,
        cachedStats: null,
      });
      setSessionCookie(res, sessionId);

      res.json({
        ok: true,
        golfer: loginResult.golfer,
        ghinNumber,
      });
    } catch (error) {
      res.status(error.status || 502).json({
        error: error.message || "GHIN login failed.",
        details: error.data || null,
      });
    }
  });

  app.get("/api/session", (req, res) => {
    const session = currentSession(req);
    if (!session) return res.json({ authenticated: false });
    res.json({
      authenticated: true,
      golfer: session.golfer,
      ghinNumber: session.ghinNumber,
      hasCachedRounds: Boolean(session.cachedRounds),
      lastSyncDiagnostics: session.lastSyncDiagnostics || null,
    });
  });

  app.get("/api/rounds", async (req, res) => {
    const session = currentSession(req);
    if (!session) return res.status(401).json({ error: "Not connected to GHIN." });

    try {
      const { rounds, handicapHistory, diagnostics } = await fetchAndCacheRounds(session, { includeHistory: true });

      res.json({
        rounds,
        handicapHistory,
        syncDiagnostics: diagnostics,
        syncedAt: new Date().toISOString(),
      });
    } catch (error) {
      res.status(error.status || 502).json({
        error: error.message || "Could not fetch GHIN rounds.",
        details: error.data || null,
      });
    }
  });

  app.get("/api/analysis/recent-20", async (req, res) => {
    const session = currentSession(req);
    if (!session) return res.status(401).json({ error: "Not connected to GHIN." });

    try {
      let rounds = session.cachedRounds;
      if (!rounds) {
        ({ rounds } = await fetchAndCacheRounds(session));
      }

      const stats = await getStats({
        token: session.token,
        ghinNumber: session.ghinNumber,
      }).catch(() => null);
      session.cachedStats = stats;

      res.json(analyzeRecent20(rounds, { ghinStats: stats }));
    } catch (error) {
      res.status(error.status || 502).json({
        error: error.message || "Could not analyze recent GHIN rounds.",
        details: error.data || null,
      });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    const id = req.cookies.roundlab_sid;
    if (id) store.delete(id);
    res.clearCookie("roundlab_sid");
    res.json({ ok: true });
  });

  return app;
}

if (process.env.NODE_ENV !== "test") {
  const port = Number(process.env.ROUNDLAB_API_PORT || 5174);
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`RoundLab API listening at http://127.0.0.1:${port}`);
  });
}
