import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  CalendarDays,
  Check,
  ChevronRight,
  CircleGauge,
  ClipboardList,
  Flag,
  FlagTriangleRight,
  Gauge,
  Home,
  LineChart as LineChartIcon,
  ListFilter,
  LogOut,
  Minus,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sun,
  Target,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { sampleRounds } from "./data/sampleRounds.js";
import { analyzeRecent20 } from "./lib/analysis.js";
import { clearCache, loadCachedRounds, loadSyncedAt, loadSyncMeta, saveCachedRounds } from "./lib/storage.js";
import { summarizeRound } from "./lib/rounds.js";
import { apiGet, apiPost } from "./services/api.js";

const nav = [
  { id: "overview", label: "Overview", icon: Home },
  { id: "rounds", label: "Rounds", icon: CalendarDays },
  { id: "trends", label: "Trends", icon: LineChartIcon },
  { id: "practice", label: "Practice", icon: Target },
  { id: "settings", label: "Settings", icon: Settings },
];

const CHART_METRICS = {
  differential: {
    key: "differential",
    label: "Differential",
    trendTitle: "Score Differential Trend",
    distributionTitle: "Differential Distribution",
    ariaLabel: "score differential trend",
    distributionKey: "distribution",
  },
  score: {
    key: "score",
    label: "Score",
    trendTitle: "Score Trend",
    distributionTitle: "Score Distribution",
    ariaLabel: "gross score trend",
    distributionKey: "scoreDistribution",
  },
};

function formatDate(date) {
  if (!date) return "Never";
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(date));
}

function formatTime(date) {
  if (!date) return "Not synced";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(date));
}

// Key is versioned: the original key was auto-written with "light" on every
// load, so honoring it would prevent the system default from ever applying.
const THEME_STORAGE_KEY = "roundlab-theme-choice";
const ThemeContext = createContext("light");

// Recharts takes concrete color values, so the chart palette is mirrored here
// per theme instead of read from CSS variables.
const CHART_COLORS = {
  light: {
    grid: "#e6e3d8",
    tick: "#91998f",
    tooltipBg: "#ffffff",
    tooltipBorder: "#e6e3d8",
    tooltipInk: "#1d2620",
    cursor: "rgba(29, 38, 32, 0.05)",
    green: "#0e7d48",
    blue: "#44719e",
  },
  dark: {
    grid: "#2b322a",
    tick: "#79827a",
    tooltipBg: "#222922",
    tooltipBorder: "#3a423a",
    tooltipInk: "#e9ece6",
    cursor: "rgba(233, 236, 230, 0.06)",
    green: "#4cb87c",
    blue: "#7da7d4",
  },
};

function loadTheme() {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === "dark" || value === "light" ? value : "system";
  } catch {
    return "system";
  }
}

// Traditional scorecard notation: circles under par (one per stroke gained,
// up to a triple circle for an albatross), boxes over par (single for bogey,
// double for double bogey, shaded for triple or worse).
function scoreMarkClass(vsPar) {
  if (!Number.isFinite(vsPar) || vsPar === 0) return "";
  if (vsPar <= -3) return "mark-circle-3";
  if (vsPar === -2) return "mark-circle-2";
  if (vsPar === -1) return "mark-circle-1";
  if (vsPar === 1) return "mark-box-1";
  if (vsPar === 2) return "mark-box-2";
  return "mark-box-3";
}

function signed(value, suffix = "") {
  if (value === null || value === undefined) return "n/a";
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

function displayValue(value, suffix = "") {
  return value === null || value === undefined || value === "" ? "n/a" : `${value}${suffix}`;
}

function normalizedScoreDetail(round) {
  if (!round.scoreWasNormalized) return signed(round.vsPar);
  const method = round.scoreNormalization === "projected" ? "projected from diff" : "doubled";
  return `${displayValue(round.postedScore)} over 9H, ${method}`;
}

function average(values) {
  const clean = values.filter(Number.isFinite);
  if (!clean.length) return null;
  return clean.reduce((sum, value) => sum + value, 0) / clean.length;
}

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function formatAverage(value) {
  return Number.isFinite(value) ? value.toFixed(1) : "-";
}

function signedAverage(value) {
  return Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(1)}` : "n/a";
}

function relativeScoreLabel(value) {
  if (!Number.isFinite(value)) return "n/a";
  if (value === 0) return "E";
  return `${value > 0 ? "+" : ""}${value}`;
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : "-";
}

function courseKey(course) {
  return String(course || "").trim().toLowerCase();
}

function commonNumber(values) {
  const counts = new Map();
  for (const value of values.filter(Number.isFinite)) {
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  let winner = null;
  let winnerCount = 0;
  for (const [value, count] of counts.entries()) {
    if (count > winnerCount || (count === winnerCount && value < winner)) {
      winner = value;
      winnerCount = count;
    }
  }
  return winner;
}

function isValidHoleScore(score) {
  return Number.isFinite(score) && score > 0;
}

export function buildAverageScorecard(rounds) {
  const groups = new Map();
  let roundsWithHoles = 0;
  let excludedHoleRows = 0;

  for (const round of rounds) {
    const holes = Array.isArray(round.holes) ? round.holes : [];
    if (!holes.length) continue;
    roundsWithHoles += 1;

    for (const hole of holes) {
      if (!Number.isFinite(hole.hole)) continue;
      const group = groups.get(hole.hole) || {
        hole: hole.hole,
        pars: [],
        scores: [],
        putts: [],
        penalties: [],
        fairwaysHit: 0,
        fairwaysTotal: 0,
        girHit: 0,
        girTotal: 0,
        excludedScores: 0,
      };

      if (Number.isFinite(hole.par)) group.pars.push(hole.par);
      if (!isValidHoleScore(hole.score)) {
        if (Number.isFinite(hole.score) || hole.unplayed) {
          group.excludedScores += 1;
          excludedHoleRows += 1;
        }
        groups.set(hole.hole, group);
        continue;
      }

      group.scores.push(hole.score);
      if (Number.isFinite(hole.putts)) group.putts.push(hole.putts);
      if (Number.isFinite(hole.penaltyStrokes)) group.penalties.push(hole.penaltyStrokes);
      if (hole.fairwayHit !== null && hole.fairwayHit !== undefined) {
        group.fairwaysTotal += 1;
        if (hole.fairwayHit) group.fairwaysHit += 1;
      }
      if (hole.gir !== null && hole.gir !== undefined) {
        group.girTotal += 1;
        if (hole.gir) group.girHit += 1;
      }
      groups.set(hole.hole, group);
    }
  }

  const holes = Array.from(groups.values())
    .sort((a, b) => a.hole - b.hole)
    .map((group) => {
      const par = commonNumber(group.pars) ?? round1(average(group.pars));
      const avgScore = round1(average(group.scores));
      const scoreCounts = Array.from(
        group.scores.reduce((map, score) => {
          map.set(score, (map.get(score) || 0) + 1);
          return map;
        }, new Map()),
        ([score, count]) => ({
          score,
          count,
          vsPar: Number.isFinite(par) ? score - par : null,
        }),
      ).sort((a, b) => a.score - b.score);
      const relativeCounts = Array.from(
        scoreCounts.reduce((map, item) => {
          if (!Number.isFinite(item.vsPar)) return map;
          map.set(item.vsPar, (map.get(item.vsPar) || 0) + item.count);
          return map;
        }, new Map()),
        ([vsPar, count]) => ({ vsPar, count }),
      ).sort((a, b) => a.vsPar - b.vsPar);
      return {
        hole: group.hole,
        par,
        avgScore,
        avgVsPar: Number.isFinite(avgScore) && Number.isFinite(par) ? round1(avgScore - par) : null,
        avgPutts: round1(average(group.putts)),
        fairwayPct: group.fairwaysTotal ? (group.fairwaysHit / group.fairwaysTotal) * 100 : null,
        girPct: group.girTotal ? (group.girHit / group.girTotal) * 100 : null,
        avgPenalties: round1(average(group.penalties)),
        samples: group.scores.length,
        scoreCounts,
        relativeCounts,
        excludedScores: group.excludedScores,
      };
    });

  const scoreTotal = holes.every((hole) => Number.isFinite(hole.avgScore))
    ? round1(holes.reduce((sum, hole) => sum + hole.avgScore, 0))
    : null;
  const parTotal = holes.every((hole) => Number.isFinite(hole.par))
    ? holes.reduce((sum, hole) => sum + hole.par, 0)
    : null;

  return {
    holes,
    rounds: roundsWithHoles,
    scoreTotal,
    parTotal,
    vsParTotal: Number.isFinite(scoreTotal) && Number.isFinite(parTotal) ? round1(scoreTotal - parTotal) : null,
    excludedHoleRows,
  };
}

const ISSUE_DEFINITIONS = {
  par5: {
    title: "Par-5 restraint",
    trackedLabel: "tracked par 5s",
    flaggedLabel: "over-par par 5s",
    detail: "Par 5 holes where the score was bogey or worse.",
    emptyTitle: "No par-5 damage found",
    emptyText: "The selected round sample has hole-by-hole data, but no tracked par 5s over par.",
    tracks: (hole) => hole.par === 5,
    matches: (hole) => hole.par === 5 && hole.score - hole.par >= 1,
  },
  doubles: {
    title: "Double-bogey prevention",
    trackedLabel: "tracked holes",
    flaggedLabel: "doubles or worse",
    detail: "Holes where the score was double bogey or worse.",
    emptyTitle: "No doubles found",
    emptyText: "The selected round sample has hole-by-hole data, but no doubles or worse.",
    tracks: () => true,
    matches: (hole) => hole.score - hole.par >= 2,
  },
  approach: {
    title: "Stop missing in the wrong spots",
    trackedLabel: "GIR-tracked holes",
    flaggedLabel: "missed-GIR over-par holes",
    detail: "Holes where GIR was missed and the hole finished over par.",
    emptyTitle: "No missed-GIR scoring damage found",
    emptyText: "The selected round sample has no missed-GIR holes that also finished over par.",
    tracks: (hole) => hole.gir !== null && hole.gir !== undefined,
    matches: (hole) => hole.gir === false && hole.score - hole.par >= 1,
  },
  tee: {
    title: "Tee shot club discipline",
    trackedLabel: "tracked driving holes",
    flaggedLabel: "missed fairway or penalty holes",
    detail: "Non-par-3 holes where the fairway was missed or a penalty was recorded.",
    emptyTitle: "No tee-shot damage found",
    emptyText: "The selected round sample has no tracked missed-fairway or penalty holes.",
    tracks: (hole) => hole.par !== 3 && (hole.fairwayHit !== null && hole.fairwayHit !== undefined || Number.isFinite(hole.penaltyStrokes)),
    matches: (hole) => hole.par !== 3 && (hole.fairwayHit === false || (Number.isFinite(hole.penaltyStrokes) && hole.penaltyStrokes > 0)),
  },
  putting: {
    title: "Lag putt speed control",
    trackedLabel: "putting-tracked holes",
    flaggedLabel: "three-putt holes",
    detail: "Holes where putts were tracked and the hole took three or more putts.",
    emptyTitle: "No three-putts found",
    emptyText: "The selected round sample has putting data, but no tracked three-putt holes.",
    tracks: (hole) => Number.isFinite(hole.putts),
    matches: (hole) => Number.isFinite(hole.putts) && hole.putts >= 3,
  },
};

function isScoredHole(hole) {
  return Number.isFinite(hole.score) && hole.score > 0 && Number.isFinite(hole.par);
}

function fairwayLabel(value) {
  if (value === null || value === undefined) return "-";
  return value ? "Hit" : "Miss";
}

function girLabel(value) {
  if (value === null || value === undefined) return "-";
  return value ? "Yes" : "No";
}

function sortRoundsNewest(rounds) {
  return [...rounds].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function buildIssueEvidence(issueKey, rounds) {
  const definition = ISSUE_DEFINITIONS[issueKey] || ISSUE_DEFINITIONS.doubles;
  const rows = [];
  let tracked = 0;

  for (const round of sortRoundsNewest(rounds)) {
    const holes = Array.isArray(round.holes) ? round.holes : [];
    for (const hole of holes) {
      if (!isScoredHole(hole) || !definition.tracks(hole)) continue;
      tracked += 1;
      if (!definition.matches(hole)) continue;
      const vsPar = hole.score - hole.par;
      rows.push({
        id: `${round.id}-${hole.hole}-${rows.length}`,
        round,
        date: round.date,
        course: round.course,
        tee: round.tee,
        roundScore: round.score,
        differential: round.differential,
        hole: hole.hole,
        par: hole.par,
        score: hole.score,
        vsPar,
        putts: hole.putts,
        fairwayHit: hole.fairwayHit,
        gir: hole.gir,
        penaltyStrokes: hole.penaltyStrokes,
      });
    }
  }

  const groupedMap = new Map();
  for (const row of rows) {
    const group = groupedMap.get(row.round.id) || { round: row.round, rows: [] };
    group.rows.push(row);
    groupedMap.set(row.round.id, group);
  }

  const affectedRounds = groupedMap.size;
  const rate = tracked ? Math.round((rows.length / tracked) * 100) : null;
  const avgVsPar = round1(average(rows.map((row) => row.vsPar)));
  const worst = rows.slice().sort((a, b) => b.vsPar - a.vsPar || new Date(b.date).getTime() - new Date(a.date).getTime())[0] || null;

  return {
    issueKey,
    definition,
    tracked,
    rows,
    groupedRounds: Array.from(groupedMap.values()),
    affectedRounds,
    rate,
    avgVsPar,
    worst,
  };
}

export function buildScoringBreakdown(rounds) {
  const counts = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 };
  for (const round of rounds) {
    const holes = Array.isArray(round.holes) ? round.holes : [];
    for (const hole of holes) {
      if (!isScoredHole(hole)) continue;
      const vsPar = hole.score - hole.par;
      if (vsPar <= -2) counts.eagle += 1;
      else if (vsPar === -1) counts.birdie += 1;
      else if (vsPar === 0) counts.par += 1;
      else if (vsPar === 1) counts.bogey += 1;
      else counts.double += 1;
    }
  }
  const total = counts.eagle + counts.birdie + counts.par + counts.bogey + counts.double;
  return { counts, total };
}

const PAR_TYPE_LABELS = { 3: "Par 3s", 4: "Par 4s", 5: "Par 5s" };

export function buildParTypeStats(rounds) {
  const groups = new Map();
  for (const round of rounds) {
    const holes = Array.isArray(round.holes) ? round.holes : [];
    for (const hole of holes) {
      if (!isScoredHole(hole) || !PAR_TYPE_LABELS[hole.par]) continue;
      const group = groups.get(hole.par) || { par: hole.par, holes: 0, totalVsPar: 0, overPar: 0 };
      group.holes += 1;
      group.totalVsPar += hole.score - hole.par;
      if (hole.score > hole.par) group.overPar += 1;
      groups.set(hole.par, group);
    }
  }
  return [3, 4, 5]
    .filter((par) => groups.has(par))
    .map((par) => {
      const group = groups.get(par);
      return {
        par,
        label: PAR_TYPE_LABELS[par],
        holes: group.holes,
        avgVsPar: round1(group.totalVsPar / group.holes),
        overParPct: Math.round((group.overPar / group.holes) * 100),
      };
    });
}

function buildRecords(rounds) {
  const lowestBy = (key) => {
    const candidates = rounds.filter((round) => Number.isFinite(round[key]));
    return candidates.sort((a, b) => a[key] - b[key])[0] || null;
  };
  const highestBy = (key) => {
    const candidates = rounds.filter((round) => Number.isFinite(round[key]));
    return candidates.sort((a, b) => b[key] - a[key])[0] || null;
  };
  return {
    bestScore: lowestBy("score"),
    bestDifferential: lowestBy("differential"),
    fewestPutts: lowestBy("putts"),
    bestGir: highestBy("girPct"),
  };
}

export default function App() {
  const cached = loadCachedRounds();
  const [active, setActive] = useState("overview");
  const [rounds, setRounds] = useState(cached || sampleRounds);
  const [analysisScope, setAnalysisScope] = useState("recent20");
  const [chartMetric, setChartMetric] = useState("differential");
  const [sampleMode, setSampleMode] = useState(!cached);
  const [syncedAt, setSyncedAt] = useState(loadSyncedAt());
  const [syncMeta, setSyncMeta] = useState(loadSyncMeta());
  const [session, setSession] = useState({ authenticated: false });
  const [sessionChecked, setSessionChecked] = useState(false);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [loginForm, setLoginForm] = useState({ emailOrGhin: "", password: "" });
  const [selectedRound, setSelectedRound] = useState(null);
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [selectedIssueKey, setSelectedIssueKey] = useState(null);
  const [theme, setTheme] = useState(loadTheme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  // Persisted only on an explicit pick in Settings, so the "system" default
  // keeps applying until the user actually chooses a theme.
  const handleThemeChange = (value) => {
    setTheme(value);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, value);
    } catch {
      // Persisting the preference is best-effort.
    }
  };

  useEffect(() => {
    if (theme !== "system" || !window.matchMedia) return undefined;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);
  const analysis = useMemo(() => analyzeRecent20(rounds, { scope: analysisScope }), [rounds, analysisScope]);
  const summarizedRounds = useMemo(() => rounds.map(summarizeRound), [rounds]);
  const analysisRounds = useMemo(() => {
    const sorted = sortRoundsNewest(summarizedRounds);
    return analysis.scope.id === "all" ? sorted : sorted.slice(0, 20);
  }, [analysis.scope.id, summarizedRounds]);
  const selectedIssue = selectedIssueKey ? analysis.leaks.find((leak) => leak.key === selectedIssueKey) || null : null;

  useEffect(() => {
    apiGet("/api/session")
      .then((payload) => {
        setSession(payload);
        if (payload.lastSyncDiagnostics) setSyncMeta(payload.lastSyncDiagnostics);
      })
      .catch(() => setSession({ authenticated: false }))
      .finally(() => setSessionChecked(true));
  }, []);

  async function handleLogin(event) {
    event.preventDefault();
    setStatus("logging-in");
    setError("");
    try {
      const nextSession = await apiPost("/api/auth/ghin/login", loginForm);
      setSession({ authenticated: true, ...nextSession });
      await handleSync();
      setActive("overview");
    } catch (err) {
      setError(err.message);
    } finally {
      setStatus("idle");
    }
  }

  async function handleSync() {
    setStatus("syncing");
    setError("");
    try {
      const payload = await apiGet("/api/rounds");
      setRounds(payload.rounds);
      setSampleMode(false);
      setSyncedAt(payload.syncedAt);
      setSyncMeta(payload.syncDiagnostics || null);
      saveCachedRounds(payload.rounds, payload.syncedAt, payload.syncDiagnostics || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setStatus("idle");
    }
  }

  async function handleLogout() {
    await apiPost("/api/auth/logout").catch(() => null);
    setSession({ authenticated: false });
  }

  function handleClearCache() {
    clearCache();
    setRounds(sampleRounds);
    setSampleMode(true);
    setSyncedAt(null);
    setSyncMeta(null);
  }

  const staleCache = sessionChecked && !sampleMode && !session.authenticated;

  const filteredRounds = summarizedRounds.filter((round) => {
    const haystack = `${round.course} ${round.tee} ${round.date}`.toLowerCase();
    return haystack.includes(query.toLowerCase());
  });

  return (
    <ThemeContext.Provider value={resolvedTheme}>
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <FlagTriangleRight size={22} />
          </div>
          <div>
            <div className="brand-name">RoundLab</div>
            <div className="brand-sub">Local GHIN analytics</div>
          </div>
        </div>

        <nav className="nav">
          <button className={active === "connect" ? "nav-item active" : "nav-item"} onClick={() => setActive("connect")}>
            <Shield size={18} />
            <span>Connect</span>
          </button>
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={active === item.id ? "nav-item active" : "nav-item"} onClick={() => setActive(item.id)}>
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sync-box">
            <RefreshCw size={18} />
            <div>
              <div className="sync-title">{sampleMode ? "Sample data" : "Last sync"}</div>
              <div className="sync-sub">{sampleMode ? "Demo rounds loaded" : formatTime(syncedAt)}</div>
            </div>
          </div>
          <div className="profile-pill">
            <div className="avatar">JP</div>
            <div>
              <div className="profile-name">Jacob Pichette</div>
              <div className="profile-sub">{session.authenticated ? `GHIN ${session.ghinNumber || ""}` : "Not connected"}</div>
            </div>
            <ChevronRight size={16} />
          </div>
        </div>
      </aside>

      <main className="workspace">
        <TopBar
          active={active}
          analysisScope={analysis.scope}
          connected={session.authenticated}
          sampleMode={sampleMode}
          staleCache={staleCache}
          syncedAt={syncedAt}
          status={status}
          onSync={handleSync}
          onConnect={() => setActive("connect")}
        />
        {error ? (
          <div className="error-banner">
            <AlertTriangle size={18} />
            {error}
          </div>
        ) : null}

        {active === "connect" && (
          <ConnectScreen
            form={loginForm}
            setForm={setLoginForm}
            status={status}
            connected={session.authenticated}
            error={error}
            onLogin={handleLogin}
            onLogout={handleLogout}
            onUseSample={() => {
              setRounds(sampleRounds);
              setSampleMode(true);
              setActive("overview");
            }}
          />
        )}
        {active === "overview" && (
          <Overview
            analysis={analysis}
            analysisScope={analysisScope}
            setAnalysisScope={setAnalysisScope}
            chartMetric={chartMetric}
            setChartMetric={setChartMetric}
            rounds={summarizedRounds}
            analysisRounds={analysisRounds}
            sampleMode={sampleMode}
            staleCache={staleCache}
            syncedAt={syncedAt}
            syncMeta={syncMeta}
            onConnect={() => setActive("connect")}
            onViewRounds={() => setActive("rounds")}
            onPractice={() => setActive("practice")}
            onRoundSelect={setSelectedRound}
            onCourseSelect={setSelectedCourse}
            onIssueSelect={setSelectedIssueKey}
          />
        )}
        {active === "rounds" && (
          <RoundsScreen
            rounds={filteredRounds}
            allRounds={summarizedRounds}
            query={query}
            setQuery={setQuery}
            onSync={handleSync}
            status={status}
            connected={session.authenticated}
            staleCache={staleCache}
            syncedAt={syncedAt}
            syncMeta={syncMeta}
            onConnect={() => setActive("connect")}
            onRoundSelect={setSelectedRound}
            onCourseSelect={setSelectedCourse}
          />
        )}
        {active === "trends" && <TrendsScreen analysis={analysis} rounds={summarizedRounds} />}
        {active === "practice" && <PracticeScreen analysis={analysis} />}
        {active === "settings" && (
          <SettingsScreen
            connected={session.authenticated}
            sampleMode={sampleMode}
            syncedAt={syncedAt}
            syncMeta={syncMeta}
            roundCount={rounds.length}
            onLogout={handleLogout}
            onClearCache={handleClearCache}
            onSync={handleSync}
            status={status}
            theme={theme}
            onThemeChange={handleThemeChange}
          />
        )}
        {selectedRound ? <RoundScorecardModal round={selectedRound} onClose={() => setSelectedRound(null)} /> : null}
        {selectedCourse ? (
          <CourseDetailModal
            course={selectedCourse}
            rounds={summarizedRounds.filter((round) => courseKey(round.course) === courseKey(selectedCourse))}
            onClose={() => setSelectedCourse(null)}
            onRoundSelect={(round) => {
              setSelectedCourse(null);
              setSelectedRound(round);
            }}
          />
        ) : null}
        {selectedIssue ? (
          <IssueDetailModal
            issue={selectedIssue}
            rounds={analysisRounds}
            scope={analysis.scope}
            onClose={() => setSelectedIssueKey(null)}
            onRoundSelect={(round) => {
              setSelectedIssueKey(null);
              setSelectedRound(round);
            }}
          />
        ) : null}
      </main>
    </div>
    </ThemeContext.Provider>
  );
}

function TopBar({ active, analysisScope, connected, sampleMode, staleCache, syncedAt, status, onSync, onConnect }) {
  const title = active === "connect" ? "Connect GHIN" : nav.find((item) => item.id === active)?.label || "Overview";
  const statusLabel = connected ? "GHIN Connected" : staleCache ? "Cached Only" : sampleMode ? "Sample Mode" : "Connect GHIN";
  const statusSub = connected ? `Synced ${formatTime(syncedAt)}` : staleCache ? "Reconnect to pull stats" : "Local only";
  const overviewSubtitle = analysisScope?.id === "all"
    ? "Your game at a glance. Insights from all imported rounds."
    : "Your game at a glance. Insights from your most recent 20 rounds.";
  return (
    <header className="topbar">
      <div>
        <h1>{title}</h1>
        <p>
          {active === "overview"
            ? overviewSubtitle
            : "Local-only golf improvement analytics from your posted rounds."}
        </p>
      </div>
      <div className="top-actions">
        <button className={connected ? "status-chip connected" : staleCache ? "status-chip stale" : "status-chip"} onClick={onConnect}>
          {connected ? <Check size={17} /> : <Shield size={17} />}
          <span>{statusLabel}</span>
          <small>{statusSub}</small>
        </button>
        <button className="button secondary" onClick={onSync} disabled={!connected || status === "syncing"}>
          <RefreshCw size={16} className={status === "syncing" ? "spin" : ""} />
          Sync Now
        </button>
      </div>
    </header>
  );
}

function Overview({
  analysis,
  analysisScope,
  setAnalysisScope,
  chartMetric,
  setChartMetric,
  rounds,
  analysisRounds,
  sampleMode,
  staleCache,
  syncedAt,
  syncMeta,
  onConnect,
  onViewRounds,
  onPractice,
  onRoundSelect,
  onCourseSelect,
  onIssueSelect,
}) {
  const scope = analysis.scope;
  const metric = CHART_METRICS[chartMetric] || CHART_METRICS.differential;
  const distributionData = analysis[metric.distributionKey] || [];
  const breakdown = useMemo(() => buildScoringBreakdown(analysisRounds), [analysisRounds]);
  const parTypes = useMemo(() => buildParTypeStats(analysisRounds), [analysisRounds]);
  const avgFairwayPct = round1(average(analysisRounds.map((round) => round.fairwayPct)));
  const avgGirPct = round1(average(analysisRounds.map((round) => round.girPct)));
  const avgPutts = round1(average(analysisRounds.map((round) => round.putts)));

  return (
    <div className="screen">
      <div className="screen-control-row">
        <div className="scope-summary">
          <strong>{scope.label}</strong>
          <span>{analysis.recentCount} of {analysis.roundCount} rounds analyzed</span>
        </div>
        <div className="analysis-controls">
          <label className="analysis-select-control chart-metric">
            <span>Metric</span>
            <select value={chartMetric} onChange={(event) => setChartMetric(event.target.value)} aria-label="Chart metric">
              <option value="differential">Differential</option>
              <option value="score">Score</option>
            </select>
          </label>
          <label className="analysis-select-control range">
            <span>Range</span>
            <select value={analysisScope} onChange={(event) => setAnalysisScope(event.target.value)} aria-label="Analysis range">
              <option value="recent20">Most recent 20</option>
              <option value="all">All rounds</option>
            </select>
          </label>
        </div>
      </div>
      <section className="hero-row">
        <HandicapHero analysis={analysis} />
        <section className="metric-grid">
          <Metric label="Avg Score" value={analysis.trends.avgScore20 ?? "n/a"} delta={scope.metricLabel} />
          <Metric label="Rounds Imported" value={analysis.roundCount} delta={`${analysis.recentCount} analyzed`} />
          <Metric label="Volatility" value={analysis.trends.volatility ?? "n/a"} delta="diff stdev" />
          <Metric label="Fairways Hit" value={Number.isFinite(avgFairwayPct) ? `${Math.round(avgFairwayPct)}%` : "n/a"} delta="rounds with stats" good={avgFairwayPct >= 50} />
          <Metric label="Greens in Reg" value={Number.isFinite(avgGirPct) ? `${Math.round(avgGirPct)}%` : "n/a"} delta="rounds with stats" good={avgGirPct >= 50} />
          <Metric label="Putts / Round" value={avgPutts ?? "n/a"} delta="rounds with stats" good={avgPutts <= 32} />
        </section>
      </section>

      <section className="two-col">
        <Panel title={metric.trendTitle} meta={scope.chartMeta}>
          <TrendChart data={analysis.chartData} metricKey={metric.key} label={`${scope.label} ${metric.ariaLabel}`} />
        </Panel>
        <Panel title={metric.distributionTitle} meta={scope.shortLabel}>
          <DistributionChart data={distributionData} />
        </Panel>
      </section>

      <section className="two-col">
        <Panel title="Scoring Breakdown" meta={`${breakdown.total} holes tracked`}>
          {breakdown.total ? (
            <ScoringBreakdown breakdown={breakdown} />
          ) : (
            <EmptyState title="No hole-by-hole data yet" text="Sync GHIN rounds with hole rows to see your eagle-to-double mix." />
          )}
        </Panel>
        <Panel title="Par 3 / 4 / 5 Performance" meta="Avg vs par by hole type">
          {parTypes.length ? (
            <ParTypeList rows={parTypes} />
          ) : (
            <EmptyState title="No par data yet" text="Sync GHIN rounds with hole rows to compare your par 3, 4, and 5 scoring." />
          )}
        </Panel>
      </section>

      <section className="three-col">
        <Panel title="Scoring Leaks" meta="By expected strokes">
          <LeakList leaks={analysis.leaks.slice(0, 5)} onIssueSelect={onIssueSelect} />
        </Panel>
        <Panel title="Top Recommendations" meta="Course management">
          <RecommendationList recommendations={analysis.topRecommendations} onIssueSelect={onIssueSelect} />
        </Panel>
        <Panel title="Drill Prescriptions" meta="This week">
          <DrillList drills={analysis.drillPlan} />
          <button className="link-button" onClick={onPractice}>
            View full practice plan <ArrowRight size={15} />
          </button>
        </Panel>
      </section>

      {staleCache ? (
        <div className="notice critical">
          <AlertTriangle size={18} />
          <span>
            You are viewing cached rounds from {formatTime(syncedAt)}. Reconnect GHIN and sync again to pull the stats feed.
          </span>
          <button className="button tiny" onClick={onConnect}>Connect</button>
        </div>
      ) : null}

      <SyncDiagnostics meta={syncMeta} sampleMode={sampleMode} />

      {analysis.limitedData.enabled || sampleMode ? (
        <div className="notice">
          <AlertTriangle size={18} />
          <span>{sampleMode ? "Sample data is loaded until you connect GHIN." : analysis.limitedData.message}</span>
        </div>
      ) : null}

      <Panel title="Recent Rounds" meta="Most recent 20" action={<button className="button tiny" onClick={onViewRounds}>View all rounds</button>}>
        <RoundsTable rounds={rounds.slice(0, 8)} compact onRoundSelect={onRoundSelect} onCourseSelect={onCourseSelect} />
      </Panel>
    </div>
  );
}

function ConnectScreen({ form, setForm, status, connected, onLogin, onLogout, onUseSample }) {
  return (
    <div className="connect-layout">
      <section className="connect-card">
        <div className="connect-icon">
          <Shield size={28} />
        </div>
        <h2>{connected ? "GHIN is connected" : "Connect your GHIN account"}</h2>
        <p>
          Credentials are sent only to the local RoundLab backend, then forwarded to GHIN. RoundLab stores a local session token,
          not your password.
        </p>
        {connected ? (
          <div className="connect-actions">
            <button className="button" onClick={onLogout}>
              <LogOut size={16} />
              Logout
            </button>
          </div>
        ) : (
          <form className="login-form" onSubmit={onLogin}>
            <label>
              GHIN number or email
              <input
                value={form.emailOrGhin}
                onChange={(event) => setForm((current) => ({ ...current, emailOrGhin: event.target.value }))}
                placeholder="GHIN # or email"
                autoComplete="username"
              />
            </label>
            <label>
              Password
              <input
                value={form.password}
                onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                placeholder="GHIN password"
                type="password"
                autoComplete="current-password"
              />
            </label>
            <button className="button" disabled={status === "logging-in"}>
              {status === "logging-in" ? "Connecting..." : "Connect and Sync"}
            </button>
          </form>
        )}
        <button className="button ghost" onClick={onUseSample}>
          Use sample rounds
        </button>
      </section>
      <section className="privacy-panel">
        <h3>Local integration notes</h3>
        <ul>
          <li>Runs on localhost with a Node proxy.</li>
          <li>Bearer token remains server-side in memory.</li>
          <li>Imported rounds are cached in local browser storage.</li>
          <li>No score posting, editing, leaderboard submission, or external AI calls.</li>
        </ul>
      </section>
    </div>
  );
}

function RoundsScreen({
  rounds,
  allRounds,
  query,
  setQuery,
  onSync,
  status,
  connected,
  staleCache,
  syncedAt,
  syncMeta,
  onConnect,
  onRoundSelect,
  onCourseSelect,
}) {
  const courseCount = new Set(allRounds.map((round) => courseKey(round.course))).size;
  return (
    <div className="screen">
      {staleCache ? (
        <div className="notice critical">
          <AlertTriangle size={18} />
          <span>These are cached rounds from {formatTime(syncedAt)}. Connect GHIN again before re-syncing stats.</span>
          <button className="button tiny" onClick={onConnect}>Connect</button>
        </div>
      ) : null}
      <SyncDiagnostics meta={syncMeta} sampleMode={false} />
      <div className="toolbar">
        <div className="search-box">
          <Search size={16} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search course, tee, or date" />
        </div>
        <button className="button secondary">
          <ListFilter size={16} />
          Filters
        </button>
        <button className="button" onClick={onSync} disabled={!connected || status === "syncing"}>
          <RefreshCw size={16} className={status === "syncing" ? "spin" : ""} />
          Re-sync
        </button>
      </div>
      <Panel title="All Rounds" meta={`${rounds.length} matching rounds`}>
        <div className="table-context">
          <span>{courseCount} courses imported</span>
          <span>Click a score for the GHIN scorecard, or a course for course history.</span>
        </div>
        <RoundsTable rounds={rounds} onRoundSelect={onRoundSelect} onCourseSelect={onCourseSelect} />
      </Panel>
    </div>
  );
}

function SyncDiagnostics({ meta, sampleMode }) {
  if (sampleMode || !meta) return null;

  const statusText =
    meta.statsFetchStatus === "ok"
      ? "GHIN stats feed returned rows"
      : meta.statsFetchStatus === "failed"
        ? "GHIN stats feed failed"
        : "GHIN stats feed returned 0 rows";
  const coverageText = `${meta.statsRoundsImported ?? 0}/${meta.roundsImported ?? 0} rounds enriched`;
  const detail =
    meta.statsFetchStatus === "failed"
      ? meta.statsError?.message || "Stats request failed."
      : `${meta.statsScoreRows ?? 0} stats rows, ${meta.summaryScoreRows ?? 0} score rows, ${meta.statsCoveragePct ?? 0}% coverage.`;

  return (
    <div className={meta.statsFetchStatus === "ok" ? "diagnostic-strip ok" : "diagnostic-strip"}>
      <Activity size={17} />
      <div>
        <strong>{statusText}</strong>
        <span>{coverageText}. {detail}</span>
      </div>
    </div>
  );
}

function TrendsScreen({ analysis, rounds }) {
  const chartColors = CHART_COLORS[useContext(ThemeContext)];
  const statsRounds = rounds.filter((round) => round.sourceHasStats);
  const girData = statsRounds.slice(0, 20).reverse().map((round, index) => ({
    index: index + 1,
    gir: round.girPct ?? 0,
    fairways: round.fairwayPct ?? 0,
  }));
  const records = useMemo(() => buildRecords(rounds), [rounds]);

  return (
    <div className="screen">
      <Panel title="Personal Records" meta="All imported rounds">
        <div className="records-grid">
          <RecordCard
            label="Lowest Round"
            value={records.bestScore ? records.bestScore.score : "n/a"}
            meta={records.bestScore ? `${records.bestScore.course} - ${formatDate(records.bestScore.date)}` : "No scored rounds yet"}
          />
          <RecordCard
            label="Best Differential"
            value={records.bestDifferential ? records.bestDifferential.differential : "n/a"}
            meta={records.bestDifferential ? `${records.bestDifferential.course} - ${formatDate(records.bestDifferential.date)}` : "No differentials yet"}
          />
          <RecordCard
            label="Fewest Putts"
            value={records.fewestPutts ? records.fewestPutts.putts : "n/a"}
            meta={records.fewestPutts ? `${records.fewestPutts.course} - ${formatDate(records.fewestPutts.date)}` : "No putting stats yet"}
          />
          <RecordCard
            label="Best GIR Round"
            value={records.bestGir ? `${records.bestGir.girPct}%` : "n/a"}
            meta={records.bestGir ? `${records.bestGir.course} - ${formatDate(records.bestGir.date)}` : "No GIR stats yet"}
          />
        </div>
      </Panel>
      <section className="two-col">
        <Panel title="Differential Trend" meta="Recent form">
          <TrendChart data={analysis.chartData} />
        </Panel>
        <Panel title="Fairways and GIR" meta="Rounds with stats">
          {girData.length ? (
            <ResponsiveContainer height={280}>
              <LineChart data={girData}>
                <CartesianGrid stroke={chartColors.grid} vertical={false} />
                <XAxis dataKey="index" tickLine={false} axisLine={false} tick={{ fill: chartColors.tick, fontWeight: 550, fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} domain={[0, 100]} tick={{ fill: chartColors.tick, fontWeight: 550, fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    borderColor: chartColors.tooltipBorder,
                    background: chartColors.tooltipBg,
                    color: chartColors.tooltipInk,
                  }}
                />
                <Line type="monotone" dataKey="fairways" stroke={chartColors.blue} strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="gir" stroke={chartColors.green} strokeWidth={2.2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState title="No tracked stats yet" text="Sync hole-by-hole GHIN rounds or keep using score-only trend analysis." />
          )}
        </Panel>
      </section>
      <Panel title="Trend Diagnosis" meta="Recent 20">
        <div className="diagnosis-grid">
          <Diagnosis label="Recent form delta" value={signed(analysis.trends.recentFormDelta)} text="Negative is improving; positive means your last 10 are worse than the prior 10." />
          <Diagnosis label="Best 8 estimate" value={analysis.currentHandicapEstimate ?? "n/a"} text="Approximation from the best differentials in your recent sample." />
          <Diagnosis label="Limited stats" value={analysis.limitedData.count} text={analysis.limitedData.message} />
        </div>
      </Panel>
    </div>
  );
}

function PracticeScreen({ analysis }) {
  return (
    <div className="screen">
      <section className="practice-grid">
        {analysis.topRecommendations.map((rec) => (
          <article className="practice-card" key={rec.title}>
            <div className="practice-rank">{rec.rank}</div>
            <div>
              <h3>{rec.title}</h3>
              <p>{rec.evidence}</p>
              <div className="payoff">{rec.payoff}</div>
              <div className="drill-stack">
                {rec.drills.map((drill) => (
                  <div className="drill-row" key={`${rec.title}-${drill.title}`}>
                    <Flag size={17} />
                    <div>
                      <strong>{drill.title}</strong>
                      <span>{drill.detail}</span>
                    </div>
                    <em>{drill.frequency}</em>
                  </div>
                ))}
              </div>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}

const THEME_OPTIONS = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
];

function SettingsScreen({ connected, sampleMode, syncedAt, syncMeta, roundCount, status, onLogout, onClearCache, onSync, theme, onThemeChange }) {
  return (
    <div className="screen narrow">
      <Panel title="Appearance" meta="Theme">
        <div className="theme-options">
          {THEME_OPTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={theme === id ? "button secondary active" : "button secondary"}
              aria-pressed={theme === id}
              onClick={() => onThemeChange(id)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="Local Data" meta="Privacy and sync">
        <div className="settings-list">
          <SettingRow label="GHIN session" value={connected ? "Connected" : "Not connected"} />
          <SettingRow label="Round cache" value={`${roundCount} rounds ${sampleMode ? "(sample)" : "(local cache)"}`} />
          <SettingRow label="Last sync" value={formatTime(syncedAt)} />
          <SettingRow label="Stats feed" value={syncMeta ? syncMeta.statsFetchStatus : "No live sync yet"} />
          <SettingRow
            label="Stats coverage"
            value={syncMeta ? `${syncMeta.statsRoundsImported}/${syncMeta.roundsImported} rounds` : "n/a"}
          />
          {syncMeta?.statsEndpoint ? <SettingRow label="Stats endpoint" value={syncMeta.statsEndpoint} /> : null}
          {syncMeta?.statsError ? <SettingRow label="Stats error" value={syncMeta.statsError.message} /> : null}
        </div>
        <div className="settings-actions">
          <button className="button" onClick={onSync} disabled={!connected || status === "syncing"}>
            <RefreshCw size={16} />
            Re-sync GHIN
          </button>
          <button className="button secondary" onClick={onLogout}>
            <LogOut size={16} />
            Logout
          </button>
          <button className="button danger" onClick={onClearCache}>
            Clear local cache
          </button>
        </div>
      </Panel>
    </div>
  );
}

function Metric({ label, value, delta, good }) {
  return (
    <div className="metric">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      <div className={good ? "metric-delta good" : "metric-delta"}>{delta}</div>
    </div>
  );
}

function HandicapHero({ analysis }) {
  const delta = analysis.trends.recentFormDelta;
  const best = analysis.trends.bestRound;
  const hasDelta = Number.isFinite(delta) && delta !== 0;
  const trendClass = !hasDelta ? "hero-trend flat" : delta < 0 ? "hero-trend" : "hero-trend worse";
  const TrendIcon = !hasDelta ? Minus : delta < 0 ? TrendingDown : TrendingUp;

  return (
    <div className="hero-card">
      <div className="hero-label">Handicap estimate</div>
      <div className="hero-value-row">
        <div className="hero-value">{analysis.currentHandicapEstimate ?? "n/a"}</div>
        <span className={trendClass}>
          <TrendIcon size={14} />
          {signed(delta)} form
        </span>
      </div>
      <div className="hero-sub">
        Best 8 differentials from your recent sample. A negative form delta means your last 10 rounds beat the 10 before them.
      </div>
      <Sparkline data={analysis.chartData} />
      <div className="hero-foot">
        <div className="hero-foot-item">
          <span>Avg Diff</span>
          <strong>{analysis.trends.avgDifferential20 ?? "n/a"}</strong>
        </div>
        <div className="hero-foot-item">
          <span>Best Round</span>
          <strong>{best ? best.score : "n/a"}</strong>
        </div>
        <div className="hero-foot-item">
          <span>Best Diff</span>
          <strong>{best ? best.differential : "n/a"}</strong>
        </div>
      </div>
    </div>
  );
}

function Sparkline({ data, metricKey = "differential" }) {
  const values = data.map((item) => item[metricKey]).filter(Number.isFinite);
  if (values.length < 2) return null;

  const width = 320;
  const height = 64;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.001, max - min);
  const points = values.map((value, index) => [
    (index / (values.length - 1)) * width,
    height - 5 - ((value - min) / span) * (height - 10),
  ]);
  const line = points.map(([x, y]) => `${x},${y}`).join(" ");
  const area = `M0,${height} L${points.map(([x, y]) => `${x},${y}`).join(" L")} L${width},${height} Z`;

  return (
    <div className="hero-spark" aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(143, 214, 174, 0.35)" />
            <stop offset="100%" stopColor="rgba(143, 214, 174, 0)" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#spark-fill)" className="spark-area" />
        <polyline points={line} className="spark-line" />
      </svg>
    </div>
  );
}

const BREAKDOWN_SEGMENTS = [
  { key: "eagle", label: "Eagles or better", className: "eagle", segClass: "seg-eagle" },
  { key: "birdie", label: "Birdies", className: "birdie", segClass: "seg-birdie" },
  { key: "par", label: "Pars", className: "par", segClass: "seg-par" },
  { key: "bogey", label: "Bogeys", className: "bogey", segClass: "seg-bogey" },
  { key: "double", label: "Doubles or worse", className: "double", segClass: "seg-double" },
];

function ScoringBreakdown({ breakdown }) {
  const { counts, total } = breakdown;
  return (
    <div>
      <div className="breakdown-bar" role="img" aria-label="Share of holes by score vs par">
        {BREAKDOWN_SEGMENTS.map((segment) =>
          counts[segment.key] ? (
            <div key={segment.key} className={segment.segClass} style={{ width: `${(counts[segment.key] / total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <div className="breakdown-legend">
        {BREAKDOWN_SEGMENTS.map((segment) => (
          <div className={`breakdown-legend-row ${segment.className}`} key={segment.key}>
            <i />
            <span>{segment.label}</span>
            <strong>{counts[segment.key]}</strong>
            <em>{Math.round((counts[segment.key] / total) * 100)}%</em>
          </div>
        ))}
      </div>
    </div>
  );
}

function ParTypeList({ rows }) {
  return (
    <div className="partype-list">
      {rows.map((row) => (
        <div className="partype-row" key={row.par}>
          <strong>{row.label}</strong>
          <div className="partype-detail">
            <span>{row.holes} holes tracked &middot; over par on {row.overParPct}%</span>
            <div className="partype-track">
              <div style={{ width: `${Math.min(100, Math.max(4, row.overParPct))}%` }} />
            </div>
          </div>
          <VsParBadge value={row.avgVsPar} perHole />
        </div>
      ))}
    </div>
  );
}

function VsParBadge({ value, perHole = false }) {
  if (!Number.isFinite(value)) return <span className="score-badge">n/a</span>;
  let tone;
  if (value < 0) tone = "under";
  else if (value === 0) tone = "even";
  else if (perHole ? value < 0.5 : value <= 8) tone = "over";
  else tone = "blow";
  const label = perHole ? signedAverage(value) : relativeScoreLabel(value);
  return <span className={`score-badge ${tone}`}>{label}</span>;
}

function RecordCard({ label, value, meta }) {
  return (
    <div className="record-card">
      <span>
        <Trophy size={13} />
        {label}
      </span>
      <strong>{value}</strong>
      <em>{meta}</em>
    </div>
  );
}

function SummaryChip({ label, value, detail, good }) {
  return (
    <div className={good ? "summary-chip good" : "summary-chip"}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail ? <em>{detail}</em> : null}
    </div>
  );
}

function Panel({ title, meta, action, children }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {meta ? <span>{meta}</span> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function TrendChart({ data, metricKey = "differential", label = "Score differential trend" }) {
  const width = 640;
  const height = 280;
  const pad = { top: 22, right: 18, bottom: 34, left: 42 };
  const values = data.map((item) => item[metricKey]).filter(Number.isFinite);
  const metricLabel = metricKey === "score" ? "score" : "differential";
  if (!values.length) {
    return <EmptyState title={`No ${metricLabel} data`} text={`This range does not have ${metricLabel} values to chart.`} />;
  }

  const minValue = metricKey === "differential" ? Math.min(0, ...values) : Math.min(...values);
  const maxValue = metricKey === "differential" ? Math.max(10, ...values) : Math.max(...values);
  let minY = Math.floor(minValue - 2);
  let maxY = Math.ceil(maxValue + 2);
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  const maxIndex = Math.max(...data.map((item) => item.index), 20);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xFor = (index) => pad.left + ((index - 1) / Math.max(1, maxIndex - 1)) * plotW;
  const yFor = (value) => pad.top + ((maxY - value) / Math.max(1, maxY - minY)) * plotH;
  const pointData = data.filter((item) => Number.isFinite(item[metricKey]));
  const points = pointData.map((item) => `${xFor(item.index)},${yFor(item[metricKey])}`).join(" ");
  const yTicks = Array.from({ length: 5 }, (_, index) => minY + ((maxY - minY) / 4) * index);
  const xTicks = maxIndex <= 20
    ? [1, 5, 10, 15, 20].filter((tick) => tick <= maxIndex)
    : Array.from(new Set([
        1,
        Math.round(1 + (maxIndex - 1) * 0.25),
        Math.round(1 + (maxIndex - 1) * 0.5),
        Math.round(1 + (maxIndex - 1) * 0.75),
        maxIndex,
      ]));
  const pointFor = (item) => ({
    item,
    x: xFor(item.index),
    y: yFor(item[metricKey]),
  });

  const baselineY = height - pad.bottom;
  const areaPath = pointData.length >= 2
    ? `M${xFor(pointData[0].index)},${baselineY} L${pointData
        .map((item) => `${xFor(item.index)},${yFor(item[metricKey])}`)
        .join(" L")} L${xFor(pointData[pointData.length - 1].index)},${baselineY} Z`
    : null;

  return (
    <div className="svg-chart" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="trend-fill-start" />
            <stop offset="100%" className="trend-fill-end" />
          </linearGradient>
        </defs>
        {yTicks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="grid-line" />
              <text x={pad.left - 10} y={y + 4} textAnchor="end" className="axis-label">
                {Math.round(tick)}
              </text>
            </g>
          );
        })}
        {xTicks.map((tick) => (
          <text key={tick} x={xFor(tick)} y={height - 8} textAnchor="middle" className="axis-label">
            {tick}
          </text>
        ))}
        {areaPath ? <path d={areaPath} className="trend-area" /> : null}
        <polyline points={points} className="trend-line" />
        {pointData.map((item) => {
          const point = pointFor(item);
          return (
            <g key={`${metricKey}-${item.index}-${item.date}`} className="trend-point">
              <circle cx={point.x} cy={point.y} r="3.8" className="trend-dot" />
            </g>
          );
        })}
      </svg>
      {pointData.map((item) => {
        const point = pointFor(item);
        const alignLeft = point.x > width * 0.62;
        return (
          <span
            key={`hit-${metricKey}-${item.index}-${item.date}`}
            className={alignLeft ? "chart-point-button tooltip-left" : "chart-point-button"}
            style={{
              left: `${(point.x / width) * 100}%`,
              top: `${(point.y / height) * 100}%`,
            }}
            aria-hidden="true"
          >
            <RoundTooltip item={item} />
          </span>
        );
      })}
    </div>
  );
}

function RoundTooltip({ item }) {
  const vsPar = item.score !== null && item.score !== undefined && item.par ? item.score - item.par : null;

  return (
    <span className="chart-tooltip">
      <span className="tooltip-course">{item.course}</span>
      <span className="tooltip-meta">
        {formatDate(item.date)} - {displayValue(item.tee)} tee
      </span>
      <span className="tooltip-grid">
        <span>{item.scoreWasNormalized ? "18H score" : "Score"}</span>
        <strong>{displayValue(item.score)}</strong>
        {item.scoreWasNormalized ? (
          <>
            <span>Posted 9H</span>
            <strong>{displayValue(item.postedScore)}</strong>
          </>
        ) : null}
        <span>Differential</span>
        <strong>{displayValue(item.differential)}</strong>
        <span>Vs par</span>
        <strong>{signed(vsPar)}</strong>
        <span>Rating / slope</span>
        <strong>{displayValue(item.rating)} / {displayValue(item.slope)}</strong>
        <span>Fairways</span>
        <strong>{item.fairwaysHit !== null && item.fairwaysHit !== undefined ? `${item.fairwaysHit} / ${displayValue(item.fairwaysTotal)}` : "n/a"}</strong>
        <span>GIR</span>
        <strong>{item.gir !== null && item.gir !== undefined ? `${item.gir} / ${displayValue(item.holesPlayed)}` : "n/a"}</strong>
        <span>Putts / pen</span>
        <strong>{displayValue(item.putts)} / {displayValue(item.penalties)}</strong>
      </span>
      <span className={item.sourceHasStats ? "tooltip-status" : "tooltip-status limited"}>
        {item.sourceHasStats ? "Hole stats included" : "Score-only round"}
      </span>
    </span>
  );
}

function DistributionChart({ data }) {
  const chartColors = CHART_COLORS[useContext(ThemeContext)];
  return (
    <ResponsiveContainer height={280}>
      <BarChart data={data}>
        <CartesianGrid stroke={chartColors.grid} vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: chartColors.tick, fontWeight: 550, fontSize: 12 }} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: chartColors.tick, fontWeight: 550, fontSize: 12 }} />
        <Tooltip
          cursor={{ fill: chartColors.cursor }}
          contentStyle={{ borderRadius: 10, borderColor: chartColors.tooltipBorder, background: chartColors.tooltipBg, color: chartColors.tooltipInk }}
        />
        <Bar dataKey="count" fill={chartColors.green} radius={[5, 5, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function LeakList({ leaks, onIssueSelect }) {
  const max = Math.max(...leaks.map((leak) => leak.score), 1);
  return (
    <div className="leak-list">
      {leaks.map((leak, index) => (
        <button className="leak-item" key={leak.key} type="button" onClick={() => onIssueSelect(leak.key)} aria-label={`View evidence for ${leak.label}`}>
          <span>{index + 1}</span>
          <strong>{leak.label}</strong>
          <em>-{leak.score}</em>
          <div className="bar-track">
            <div style={{ width: `${Math.max(8, (leak.score / max) * 100)}%` }} />
          </div>
        </button>
      ))}
    </div>
  );
}

function RecommendationList({ recommendations, onIssueSelect }) {
  const icons = [Target, Gauge, FlagTriangleRight];
  return (
    <div className="recommendations">
      {recommendations.map((rec, index) => {
        const Icon = icons[index] || Target;
        return (
          <button className="rec" key={rec.title} type="button" onClick={() => onIssueSelect(rec.key)} aria-label={`View evidence for ${rec.title}`}>
            <div className="rec-icon">
              <Icon size={20} />
            </div>
            <div>
              <h3>{rec.title}</h3>
              <p>{rec.evidence}</p>
            </div>
            <span>{rec.impact}</span>
          </button>
        );
      })}
    </div>
  );
}

function DrillList({ drills }) {
  return (
    <div className="drills">
      {drills.slice(0, 4).map((drill) => (
        <div className="drill" key={drill.title}>
          <div className="drill-icon">
            <CircleGauge size={17} />
          </div>
          <div>
            <strong>{drill.title}</strong>
            <span>{drill.detail}</span>
          </div>
          <em>{drill.frequency}</em>
        </div>
      ))}
    </div>
  );
}

const ROUND_SORTS = {
  date: (round) => new Date(round.date).getTime(),
  course: (round) => courseKey(round.course),
  score: (round) => round.score,
  differential: (round) => round.differential,
  vsPar: (round) => round.vsPar,
  putts: (round) => round.putts,
};

function SortHeader({ label, sortKey, sort, onSort }) {
  const active = sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      className={active ? "th-sort sorted" : "th-sort"}
      onClick={() => onSort(sortKey)}
      aria-label={`Sort by ${label}${active ? (sort.dir === "asc" ? ", currently ascending" : ", currently descending") : ""}`}
    >
      {label}
      <Icon size={12} />
    </button>
  );
}

function RoundsTable({ rounds, compact = false, onRoundSelect, onCourseSelect }) {
  const [sort, setSort] = useState({ key: "date", dir: "desc" });

  const sortedRounds = useMemo(() => {
    const getter = ROUND_SORTS[sort.key] || ROUND_SORTS.date;
    const factor = sort.dir === "asc" ? 1 : -1;
    return [...rounds].sort((a, b) => {
      const aValue = getter(a);
      const bValue = getter(b);
      const aMissing = aValue === null || aValue === undefined || (typeof aValue === "number" && !Number.isFinite(aValue));
      const bMissing = bValue === null || bValue === undefined || (typeof bValue === "number" && !Number.isFinite(bValue));
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      if (typeof aValue === "string") return aValue.localeCompare(bValue) * factor;
      return (aValue - bValue) * factor;
    });
  }, [rounds, sort]);

  function toggleSort(key) {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "date" ? "desc" : "asc" },
    );
  }

  if (!rounds.length) return <EmptyState title="No rounds found" text="Connect GHIN or adjust your search filters." />;
  return (
    <div className="table-wrap">
      <table className={compact ? "rounds-table compact" : "rounds-table"}>
        <thead>
          <tr>
            <th><SortHeader label="Date" sortKey="date" sort={sort} onSort={toggleSort} /></th>
            <th><SortHeader label="Course" sortKey="course" sort={sort} onSort={toggleSort} /></th>
            <th>Tee</th>
            <th><SortHeader label="Score" sortKey="score" sort={sort} onSort={toggleSort} /></th>
            <th><SortHeader label="Diff" sortKey="differential" sort={sort} onSort={toggleSort} /></th>
            <th><SortHeader label="Vs Par" sortKey="vsPar" sort={sort} onSort={toggleSort} /></th>
            <th>Fairways</th>
            <th>GIR</th>
            <th><SortHeader label="Putts" sortKey="putts" sort={sort} onSort={toggleSort} /></th>
            <th>Pen</th>
            <th>Data</th>
          </tr>
        </thead>
        <tbody>
          {sortedRounds.map((round) => (
            <tr key={round.id}>
              <td>{formatDate(round.date)}</td>
              <td>
                {onCourseSelect ? (
                  <button
                    className="table-link course-link"
                    onClick={() => onCourseSelect(round.course)}
                    aria-label={`View course history for ${round.course}`}
                  >
                    {round.course}
                  </button>
                ) : (
                  round.course
                )}
              </td>
              <td>{round.tee}</td>
              <td className="num">
                {onRoundSelect ? (
                  <button
                    className="table-link score-link"
                    onClick={() => onRoundSelect(round)}
                    aria-label={`View scorecard for ${round.course} on ${formatDate(round.date)}, score ${round.score}`}
                  >
                    <span className="score-cell-value">
                      {round.score}
                      {round.scoreWasNormalized ? <small>{displayValue(round.postedScore)} 9H</small> : null}
                    </span>
                  </button>
                ) : (
                  <span className="score-cell-value">
                    {round.score}
                    {round.scoreWasNormalized ? <small>{displayValue(round.postedScore)} 9H</small> : null}
                  </span>
                )}
              </td>
              <td className="num">{round.differential ?? "n/a"}</td>
              <td className="num"><VsParBadge value={round.vsPar} /></td>
              <td>{round.fairwaysHit !== null ? `${round.fairwaysHit} / ${round.fairwaysTotal}` : "-"}</td>
              <td>{round.gir !== null ? `${round.gir} / ${round.holesPlayed}` : "-"}</td>
              <td>{round.putts ?? "-"}</td>
              <td>{round.penalties ?? "-"}</td>
              <td>
                <span className={round.sourceHasStats ? "data-pill" : "data-pill limited"}>{round.statsLabel}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoundScorecardModal({ round, onClose }) {
  const holes = Array.isArray(round.holes) ? round.holes : [];
  const summary = (
    <div className="round-score-banner">
      <div className="round-score-meta">
        <span><strong>{displayValue(round.differential)}</strong> differential</span>
        <span><strong>{displayValue(round.rating)} / {displayValue(round.slope)}</strong> rating - par {displayValue(round.par)}</span>
        {round.scoreWasNormalized ? <span>{normalizedScoreDetail(round)}</span> : null}
        {!round.sourceHasStats ? <span className="data-pill limited">Score only</span> : null}
      </div>
      <div className="round-score-main">
        <span>{round.scoreWasNormalized ? "18H Score" : "Score"}</span>
        <div>
          <strong>{round.score ?? "n/a"}</strong>
          <VsParBadge value={round.vsPar} />
        </div>
      </div>
    </div>
  );

  return (
    <ModalFrame title={round.course} subtitle={`${formatDate(round.date)} - ${displayValue(round.tee)} tee`} summary={summary} onClose={onClose}>
      <section className="modal-section">
        <div className="modal-section-head">
          <div>
            <h3>Hole-by-hole scorecard</h3>
            <span>{holes.length ? `${holes.length} GHIN hole rows imported` : "No hole rows imported"}</span>
          </div>
        </div>
        {holes.length ? <ScorecardGrid holes={holes} /> : <EmptyState title="No scorecard rows returned" text="GHIN returned summary stats for this round, but not the hole-by-hole scorecard rows." />}
      </section>
    </ModalFrame>
  );
}

function CourseDetailModal({ course, rounds, onClose, onRoundSelect }) {
  const [showAverageScorecard, setShowAverageScorecard] = useState(false);
  const sorted = useMemo(() => [...rounds].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()), [rounds]);
  const averageScorecard = useMemo(() => buildAverageScorecard(sorted), [sorted]);
  const scoreAvg = round1(average(sorted.map((round) => round.score)));
  const diffAvg = round1(average(sorted.map((round) => round.differential)));
  const vsParAvg = round1(average(sorted.map((round) => round.vsPar)));
  const bestScore = sorted.map((round) => round.score).filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null;
  const statsRounds = sorted.filter((round) => round.sourceHasStats).length;
  const teeRows = Array.from(
    sorted.reduce((map, round) => {
      const key = round.tee || "Unknown tee";
      const group = map.get(key) || [];
      group.push(round);
      map.set(key, group);
      return map;
    }, new Map()),
  ).map(([tee, teeRounds]) => ({
    tee,
    rounds: teeRounds.length,
    avgScore: round1(average(teeRounds.map((round) => round.score))),
    bestScore: teeRounds.map((round) => round.score).filter(Number.isFinite).sort((a, b) => a - b)[0] ?? null,
    avgDiff: round1(average(teeRounds.map((round) => round.differential))),
  }));
  const primaryTee = [...teeRows].sort((a, b) => b.rounds - a.rounds)[0];
  const summary = (
    <>
      <SummaryChip label="Rounds" value={sorted.length} detail={`${statsRounds} with stats`} />
      <SummaryChip label="Avg Score" value={scoreAvg ?? "n/a"} detail={`Best ${displayValue(bestScore)}`} />
      <SummaryChip label="Avg Diff" value={diffAvg ?? "n/a"} detail="all imported" />
      <SummaryChip label="Avg Vs Par" value={signed(vsParAvg)} detail={primaryTee ? `${primaryTee.tee} tee most played` : ""} good={Number.isFinite(vsParAvg) && vsParAvg <= 0} />
      {primaryTee ? (
        <SummaryChip label={`${primaryTee.tee} Tee`} value={primaryTee.avgScore ?? "n/a"} detail={`${primaryTee.rounds} rounds avg`} />
      ) : null}
    </>
  );

  return (
    <ModalFrame title={course} subtitle={`${sorted.length} imported rounds - ${teeRows.length} tee${teeRows.length === 1 ? "" : "s"} used`} summary={summary} onClose={onClose}>
      <section className="modal-section">
        <div className="modal-section-head">
          <div>
            <h3>Scorecards</h3>
            <span>Click a score to open that round, or average the course by hole.</span>
          </div>
          <button className={showAverageScorecard ? "button tiny secondary active" : "button tiny secondary"} onClick={() => setShowAverageScorecard((current) => !current)}>
            <BarChart3 size={14} />
            {showAverageScorecard ? "Hide average scorecard" : "Average scorecard"}
          </button>
        </div>
        <div className="tee-summary-row">
          {teeRows.map((row) => (
            <div className="tee-summary-chip" key={row.tee}>
              <strong>{row.tee}</strong>
              <span>{row.rounds} rounds</span>
              <span>{displayValue(row.avgScore)} avg / {displayValue(row.bestScore)} best</span>
            </div>
          ))}
        </div>
        {showAverageScorecard ? <AverageScorecardPanel scorecard={averageScorecard} course={course} /> : null}
        <div className="scorecard-list course-scorecards">
          {sorted.slice(0, 12).map((round) => (
            <button key={round.id} className="scorecard-list-item" onClick={() => onRoundSelect(round)}>
              <span>{formatDate(round.date)}</span>
              <strong>{round.score}</strong>
              <em>{displayValue(round.differential)} diff</em>
              <small>{round.tee}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="modal-section">
        <div className="modal-section-head">
          <div>
            <h3>Round history</h3>
            <span>All imported scores at {course}</span>
          </div>
        </div>
        <div className="table-wrap">
          <table className="compact-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Tee</th>
                <th>Score</th>
                <th>Diff</th>
                <th>Vs Par</th>
                <th>Fairways</th>
                <th>GIR</th>
                <th>Putts</th>
                <th>Data</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((round) => (
                <tr key={round.id}>
                  <td>{formatDate(round.date)}</td>
                  <td>{round.tee}</td>
                  <td>
                    <button className="table-link score-link" onClick={() => onRoundSelect(round)}>
                      {round.score}
                    </button>
                  </td>
                  <td>{round.differential ?? "n/a"}</td>
                  <td><VsParBadge value={round.vsPar} /></td>
                  <td>{round.fairwaysHit !== null ? `${round.fairwaysHit} / ${round.fairwaysTotal}` : "-"}</td>
                  <td>{round.gir !== null ? `${round.gir} / ${round.holesPlayed}` : "-"}</td>
                  <td>{round.putts ?? "-"}</td>
                  <td><span className={round.sourceHasStats ? "data-pill" : "data-pill limited"}>{round.statsLabel}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </ModalFrame>
  );
}

function AverageScorecardPanel({ scorecard, course }) {
  const [selectedHoleNumber, setSelectedHoleNumber] = useState(null);

  if (!scorecard.holes.length) {
    return (
      <div className="average-scorecard-panel">
        <EmptyState
          title="No average scorecard yet"
          text={`GHIN has not returned hole-by-hole rows for ${course}, so RoundLab cannot average this course by hole.`}
        />
      </div>
    );
  }

  const front = scorecard.holes.filter((hole) => hole.hole <= 9);
  const back = scorecard.holes.filter((hole) => hole.hole > 9);
  const selectedHole = scorecard.holes.find((hole) => hole.hole === selectedHoleNumber) || null;

  return (
    <div className="average-scorecard-panel">
      <div className="average-scorecard-head">
        <div>
          <strong>Average scorecard</strong>
          <span>{scorecard.rounds} rounds with hole-by-hole rows at this course</span>
        </div>
        <div className="average-scorecard-totals">
          <SummaryChip label="Avg Total" value={formatAverage(scorecard.scoreTotal)} detail={signedAverage(scorecard.vsParTotal)} good={Number.isFinite(scorecard.vsParTotal) && scorecard.vsParTotal <= 0} />
          <SummaryChip label="Course Par" value={scorecard.parTotal ?? "n/a"} detail="from GHIN rows" />
        </div>
      </div>
      <div className="average-scorecard-note">Averages are calculated by hole number from imported scorecards only. Click any hole number or average score for score counts.</div>
      {scorecard.excludedHoleRows ? (
        <div className="average-scorecard-warning">
          Excluded {scorecard.excludedHoleRows} impossible zero-score hole row{scorecard.excludedHoleRows === 1 ? "" : "s"} from averages and score counts.
        </div>
      ) : null}
      {selectedHole ? (
        <HoleScoreBreakdown hole={selectedHole} onClear={() => setSelectedHoleNumber(null)} />
      ) : (
        <div className="hole-breakdown-hint">Select a hole to see how often you made birdie, par, bogey, double, and each raw score.</div>
      )}
      <div className="scorecard-nines average-scorecard-nines">
        <AverageNineScorecard
          title={back.length ? "Front 9 Average" : "Course Average"}
          holes={front}
          selectedHoleNumber={selectedHoleNumber}
          onHoleSelect={setSelectedHoleNumber}
        />
        {back.length ? (
          <AverageNineScorecard
            title="Back 9 Average"
            holes={back}
            selectedHoleNumber={selectedHoleNumber}
            onHoleSelect={setSelectedHoleNumber}
          />
        ) : null}
      </div>
    </div>
  );
}

function HoleScoreBreakdown({ hole, onClear }) {
  const mostCommon = hole.relativeCounts.reduce((best, item) => (item.count > (best?.count || 0) ? item : best), null);

  return (
    <section className="hole-breakdown-card">
      <div className="hole-breakdown-head">
        <div>
          <h4>Hole {hole.hole} score breakdown</h4>
          <span>Par {displayValue(hole.par)} - {hole.samples} tracked rounds</span>
        </div>
        <button className="table-link" onClick={onClear}>Clear</button>
      </div>
      <div className="hole-breakdown-stats">
        <SummaryChip label="Avg Score" value={formatAverage(hole.avgScore)} detail={signedAverage(hole.avgVsPar)} good={Number.isFinite(hole.avgVsPar) && hole.avgVsPar <= 0} />
        <SummaryChip label="Most Common" value={mostCommon ? `${relativeScoreLabel(mostCommon.vsPar)} (${mostCommon.count})` : "n/a"} detail="vs par" />
        <SummaryChip label="FWY" value={formatPercent(hole.fairwayPct)} detail="hit rate" />
        <SummaryChip label="GIR" value={formatPercent(hole.girPct)} detail="hit rate" />
        {hole.excludedScores ? <SummaryChip label="Excluded" value={hole.excludedScores} detail="unplayed rows" /> : null}
      </div>
      <div className="breakdown-chip-group">
        <span>Vs par</span>
        <div>
          {hole.relativeCounts.map((item) => (
            <strong className={item.vsPar <= 0 ? "breakdown-chip good" : item.vsPar >= 2 ? "breakdown-chip bad" : "breakdown-chip"} key={`rel-${hole.hole}-${item.vsPar}`}>
              {relativeScoreLabel(item.vsPar)} ({item.count})
            </strong>
          ))}
        </div>
      </div>
      <div className="breakdown-chip-group">
        <span>Raw score</span>
        <div>
          {hole.scoreCounts.map((item) => (
            <strong className="breakdown-chip" key={`score-${hole.hole}-${item.score}`}>
              {item.score} ({item.count})
            </strong>
          ))}
        </div>
      </div>
    </section>
  );
}

function averageCellClass(hole) {
  if (!Number.isFinite(hole.avgVsPar)) return "";
  if (hole.avgVsPar >= 1) return "bad-cell";
  if (hole.avgVsPar <= 0) return "good-cell";
  return "";
}

function sampleRange(holes) {
  const samples = holes.map((hole) => hole.samples).filter(Number.isFinite);
  if (!samples.length) return "-";
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  return min === max ? String(min) : `${min}-${max}`;
}

function AverageNineScorecard({ title, holes, selectedHoleNumber, onHoleSelect }) {
  const totalScore = holes.every((hole) => Number.isFinite(hole.avgScore))
    ? round1(holes.reduce((sum, hole) => sum + hole.avgScore, 0))
    : null;
  const totalPar = holes.every((hole) => Number.isFinite(hole.par))
    ? holes.reduce((sum, hole) => sum + hole.par, 0)
    : null;
  const totalVsPar = Number.isFinite(totalScore) && Number.isFinite(totalPar) ? round1(totalScore - totalPar) : null;
  const totalPutts = holes.every((hole) => Number.isFinite(hole.avgPutts))
    ? round1(holes.reduce((sum, hole) => sum + hole.avgPutts, 0))
    : null;
  const fairwayAvg = round1(average(holes.map((hole) => hole.fairwayPct)));
  const girAvg = round1(average(holes.map((hole) => hole.girPct)));
  const cellClass = (hole, base = "") => [base, selectedHoleNumber === hole.hole ? "selected-hole-cell" : ""].filter(Boolean).join(" ");

  return (
    <section className="scorecard-nine average-nine">
      <div className="scorecard-nine-head">
        <h4>{title}</h4>
        <span>{holes.length} holes</span>
      </div>
      <div className="scorecard-wrap">
        <table className="scorecard-grid average-scorecard-grid">
          <thead>
            <tr>
              <th>Hole</th>
              {holes.map((hole) => (
                <th className={cellClass(hole)} key={`avg-h-${hole.hole}`}>
                  <button
                    className="hole-select-button"
                    onClick={() => onHoleSelect(hole.hole)}
                    aria-pressed={selectedHoleNumber === hole.hole}
                  >
                    {hole.hole}
                  </button>
                </th>
              ))}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Par</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-p-${hole.hole}`}>{hole.par ?? "-"}</td>)}
              <td>{totalPar ?? "-"}</td>
            </tr>
            <tr>
              <th>Avg Score</th>
              {holes.map((hole) => (
                <td key={`avg-s-${hole.hole}`} className={cellClass(hole, averageCellClass(hole))}>
                  <button
                    className="hole-score-button"
                    onClick={() => onHoleSelect(hole.hole)}
                    aria-label={`Show score breakdown for hole ${hole.hole}`}
                    aria-pressed={selectedHoleNumber === hole.hole}
                  >
                    {formatAverage(hole.avgScore)}
                  </button>
                </td>
              ))}
              <td>{formatAverage(totalScore)}</td>
            </tr>
            <tr>
              <th>Avg +/-</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-v-${hole.hole}`}>{signedAverage(hole.avgVsPar)}</td>)}
              <td>{signedAverage(totalVsPar)}</td>
            </tr>
            <tr>
              <th>Rounds</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-r-${hole.hole}`}>{hole.samples}</td>)}
              <td>{sampleRange(holes)}</td>
            </tr>
            <tr>
              <th>Putts</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-pt-${hole.hole}`}>{formatAverage(hole.avgPutts)}</td>)}
              <td>{formatAverage(totalPutts)}</td>
            </tr>
            <tr>
              <th>FWY</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-f-${hole.hole}`}>{formatPercent(hole.fairwayPct)}</td>)}
              <td>{formatPercent(fairwayAvg)}</td>
            </tr>
            <tr>
              <th>GIR</th>
              {holes.map((hole) => <td className={cellClass(hole)} key={`avg-g-${hole.hole}`}>{formatPercent(hole.girPct)}</td>)}
              <td>{formatPercent(girAvg)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function IssueDetailModal({ issue, rounds, scope, onClose, onRoundSelect }) {
  const evidence = useMemo(() => buildIssueEvidence(issue.key, rounds), [issue.key, rounds]);
  const summary = (
    <>
      <SummaryChip label="Flagged holes" value={evidence.rows.length} detail={evidence.definition.flaggedLabel} />
      <SummaryChip label="Tracked sample" value={evidence.tracked} detail={evidence.definition.trackedLabel} />
      <SummaryChip label="Rate" value={evidence.rate !== null ? `${evidence.rate}%` : "n/a"} detail="of tracked holes" />
      <SummaryChip label="Rounds hit" value={evidence.affectedRounds} detail={`${rounds.length} analyzed`} />
      <SummaryChip label="Avg damage" value={signedAverage(evidence.avgVsPar)} detail="per flagged hole" />
    </>
  );

  return (
    <ModalFrame title={issue.label} subtitle={`${scope.label} evidence - ${issue.confidence} confidence`} summary={summary} onClose={onClose}>
      <section className="modal-section issue-detail-section">
        <div className="modal-section-head">
          <div>
            <h3>What backs this up</h3>
            <span>{evidence.definition.detail}</span>
          </div>
        </div>
        <div className="issue-explainer">
          <p>{issue.evidence}</p>
          <p>{issue.payoff}</p>
        </div>
        {evidence.worst ? (
          <div className="issue-worst">
            <strong>Worst example</strong>
            <span>
              Hole {evidence.worst.hole} at {evidence.worst.course}: {evidence.worst.score} on a par {evidence.worst.par} ({relativeScoreLabel(evidence.worst.vsPar)}).
            </span>
          </div>
        ) : null}
      </section>

      <section className="modal-section issue-detail-section">
        <div className="modal-section-head">
          <div>
            <h3>Round evidence</h3>
            <span>{evidence.rows.length} flagged hole{evidence.rows.length === 1 ? "" : "s"} across {evidence.affectedRounds} round{evidence.affectedRounds === 1 ? "" : "s"}</span>
          </div>
        </div>
        {evidence.groupedRounds.length ? (
          <div className="evidence-round-list">
            {evidence.groupedRounds.map((group) => (
              <article className="evidence-round-card" key={group.round.id}>
                <header className="evidence-round-head">
                  <div>
                    <strong>{formatDate(group.round.date)}</strong>
                    <span>{group.round.course} - {displayValue(group.round.tee)} tee</span>
                  </div>
                  <button className="button tiny secondary" type="button" onClick={() => onRoundSelect(group.round)}>
                    Score {displayValue(group.round.score)}
                  </button>
                </header>
                <div className="evidence-hole-grid">
                  {group.rows.map((row) => (
                    <IssueEvidenceHole row={row} key={row.id} />
                  ))}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title={evidence.definition.emptyTitle} text={evidence.tracked ? evidence.definition.emptyText : "GHIN did not return enough hole-by-hole rows for this issue in the selected sample."} />
        )}
      </section>
    </ModalFrame>
  );
}

function IssueEvidenceHole({ row }) {
  return (
    <div className={row.vsPar >= 2 ? "evidence-hole bad" : "evidence-hole"}>
      <div className="evidence-hole-head">
        <strong>Hole {row.hole}</strong>
        <span>Par {row.par}</span>
      </div>
      <div className="evidence-hole-score">
        <strong>{row.score}</strong>
        <span>{relativeScoreLabel(row.vsPar)}</span>
      </div>
      <div className="evidence-hole-stats">
        <span>Putts <strong>{displayValue(row.putts)}</strong></span>
        <span>FWY <strong>{fairwayLabel(row.fairwayHit)}</strong></span>
        <span>GIR <strong>{girLabel(row.gir)}</strong></span>
        <span>Pen <strong>{displayValue(row.penaltyStrokes)}</strong></span>
      </div>
    </div>
  );
}

function ModalFrame({ title, subtitle, summary, children, onClose }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="modal-panel" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <div className="modal-title-block">
            <div>
              <h2>{title}</h2>
              <span>{subtitle}</span>
            </div>
            {summary ? <div className="modal-summary">{summary}</div> : null}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}

function ScorecardGrid({ holes }) {
  const sorted = [...holes].sort((a, b) => (a.hole || 0) - (b.hole || 0));
  const front = sorted.slice(0, 9);
  const back = sorted.slice(9, 18);
  const totals = scorecardTotals(sorted);

  return (
    <div className="scorecard-layout">
      <div className={back.length ? "scorecard-nines" : "scorecard-nines single"}>
        <NineScorecard title={back.length ? "Front 9" : "Scorecard"} holes={front} />
        {back.length ? <NineScorecard title="Back 9" holes={back} roundTotals={totals} /> : null}
      </div>
    </div>
  );
}

function scorecardTotals(holes) {
  const sumFinite = (key) => {
    const values = holes.map((hole) => hole[key]).filter(Number.isFinite);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  const par = sumFinite("par");
  const yards = sumFinite("yards");
  const score = sumFinite("score");
  const putts = sumFinite("putts");
  const penalties = sumFinite("penaltyStrokes");
  const fairwayRows = holes.filter((hole) => hole.fairwayHit !== null && hole.fairwayHit !== undefined);
  const girRows = holes.filter((hole) => hole.gir !== null && hole.gir !== undefined);

  return {
    par,
    yards,
    score,
    putts,
    penalties,
    fairwaysHit: fairwayRows.filter((hole) => hole.fairwayHit === true).length,
    fairwaysTotal: fairwayRows.length,
    gir: girRows.filter((hole) => hole.gir === true).length,
    girTotal: girRows.length,
    vsPar: Number.isFinite(score) && Number.isFinite(par) ? score - par : null,
  };
}

function NineScorecard({ title, holes, roundTotals = null }) {
  const totals = scorecardTotals(holes);
  const cell = (value) => (value === null || value === undefined ? "-" : value);
  const vsParFor = (hole) => (Number.isFinite(hole.score) && Number.isFinite(hole.par) ? hole.score - hole.par : null);
  const hasYards = holes.some((hole) => Number.isFinite(hole.yards));
  const statDot = (value, key) =>
    value === null || value === undefined ? (
      <td key={key} className="stat-na">-</td>
    ) : (
      <td key={key}>
        <span className={value ? "stat-dot hit" : "stat-dot miss"} role="img" aria-label={value ? "yes" : "no"} />
      </td>
    );

  return (
    <section className="scorecard-nine">
      <div className="scorecard-nine-head">
        <h4>{title}</h4>
        <span>{holes.length} holes</span>
      </div>
      <div className="scorecard-wrap">
        <table className="scorecard-grid">
          <thead>
            <tr className="hole-row">
              <th>Hole</th>
              {holes.map((hole) => <th key={`h-${hole.hole}`}>{hole.hole}</th>)}
              <th>Total</th>
              {roundTotals ? <th className="round-col">Round</th> : null}
            </tr>
            <tr className="par-row">
              <th>Par</th>
              {holes.map((hole) => <th key={`p-${hole.hole}`}>{cell(hole.par)}</th>)}
              <th>{cell(totals.par)}</th>
              {roundTotals ? <th className="round-col">{cell(roundTotals.par)}</th> : null}
            </tr>
            {hasYards ? (
              <tr className="yds-row">
                <th>Yds</th>
                {holes.map((hole) => <th key={`y-${hole.hole}`}>{cell(hole.yards)}</th>)}
                <th>{cell(totals.yards)}</th>
                {roundTotals ? <th className="round-col">{cell(roundTotals.yards)}</th> : null}
              </tr>
            ) : null}
          </thead>
          <tbody>
            <tr className="score-row">
              <th>Score</th>
              {holes.map((hole) => (
                <td key={`s-${hole.hole}`} className={scoreMarkClass(vsParFor(hole))}>
                  {cell(hole.score)}
                </td>
              ))}
              <td className="score-total">
                <span>{cell(totals.score)}</span>
                {Number.isFinite(totals.vsPar) ? <small>{signed(totals.vsPar)}</small> : null}
              </td>
              {roundTotals ? (
                <td className="score-total round-col">
                  <span>{cell(roundTotals.score)}</span>
                  {Number.isFinite(roundTotals.vsPar) ? <small>{signed(roundTotals.vsPar)}</small> : null}
                </td>
              ) : null}
            </tr>
            <tr className="stat-row">
              <th>Putts</th>
              {holes.map((hole) => (
                <td key={`pt-${hole.hole}`} className={Number.isFinite(hole.putts) && hole.putts >= 3 ? "stat-warn" : ""}>
                  {cell(hole.putts)}
                </td>
              ))}
              <td>{cell(totals.putts)}</td>
              {roundTotals ? <td className="round-col">{cell(roundTotals.putts)}</td> : null}
            </tr>
            <tr className="stat-row">
              <th>Fwy</th>
              {holes.map((hole) => statDot(hole.fairwayHit, `f-${hole.hole}`))}
              <td>{totals.fairwaysTotal ? `${totals.fairwaysHit}/${totals.fairwaysTotal}` : "-"}</td>
              {roundTotals ? (
                <td className="round-col">{roundTotals.fairwaysTotal ? `${roundTotals.fairwaysHit}/${roundTotals.fairwaysTotal}` : "-"}</td>
              ) : null}
            </tr>
            <tr className="stat-row">
              <th>GIR</th>
              {holes.map((hole) => statDot(hole.gir, `g-${hole.hole}`))}
              <td>{totals.girTotal ? `${totals.gir}/${totals.girTotal}` : "-"}</td>
              {roundTotals ? (
                <td className="round-col">{roundTotals.girTotal ? `${roundTotals.gir}/${roundTotals.girTotal}` : "-"}</td>
              ) : null}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Diagnosis({ label, value, text }) {
  return (
    <div className="diagnosis">
      <span>{label}</span>
      <strong>{value}</strong>
      <p>{text}</p>
    </div>
  );
}

function SettingRow({ label, value }) {
  return (
    <div className="setting-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EmptyState({ title, text }) {
  return (
    <div className="empty-state">
      <Activity size={22} />
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}
