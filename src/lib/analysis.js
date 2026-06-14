const DRILLS = {
  approachTargets: {
    title: "25% Middle - Approach Target Drill",
    frequency: "3x / week",
    detail: "For 30-60 approach reps, aim only at the middle 25% of the green. Score a rep only if the start line ignores the flag.",
  },
  teeDiscipline: {
    title: "Driver Only When Miss Is Playable",
    frequency: "On course",
    detail: "Before every tee shot, name the worst miss. If it is penalty, blocked, or short-sided trouble, club down.",
  },
  wedgeMatrix: {
    title: "Wedge Carry Matrix",
    frequency: "2x / week",
    detail: "Hit 30, 50, 70, and 90-yard carries with three wedges. Record carry windows, not total distance.",
  },
  lagPutting: {
    title: "Lag Putt Ladder",
    frequency: "3x / week",
    detail: "Roll 20, 30, 40, and 50-foot ladders. Goal is every first putt inside a 3-foot finish zone.",
  },
  doubles: {
    title: "Double-Bogey Prevention",
    frequency: "On course",
    detail: "Play three recovery scenarios per practice round where bogey is the target and hero shots are banned.",
  },
  par5: {
    title: "Par-5 Restraint",
    frequency: "1x / week",
    detail: "Build go/no-go rules using lie, carry, trouble, and wedge layup zone. Rehearse the layup decision.",
  },
};

function mean(values) {
  const clean = values.filter((v) => Number.isFinite(v));
  if (!clean.length) return null;
  return clean.reduce((sum, v) => sum + v, 0) / clean.length;
}

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function round2(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function standardDeviation(values) {
  const avg = mean(values);
  if (avg === null) return null;
  const variance = mean(values.map((value) => (value - avg) ** 2));
  return Math.sqrt(variance);
}

function bestEightDifferential(rounds) {
  const diffs = rounds.map((round) => round.differential).filter((value) => Number.isFinite(value));
  if (!diffs.length) return null;
  return mean(diffs.sort((a, b) => a - b).slice(0, Math.min(8, diffs.length)));
}

function holeStats(rounds) {
  const holes = rounds.flatMap((round) => round.holes || []);
  const scored = holes.filter((hole) => Number.isFinite(hole.score) && Number.isFinite(hole.par));
  const doubles = scored.filter((hole) => hole.score - hole.par >= 2).length;
  const par5 = scored.filter((hole) => hole.par === 5);
  const par5Bad = par5.filter((hole) => hole.score - hole.par >= 1).length;
  const penalties = scored.reduce((sum, hole) => sum + (hole.penaltyStrokes || 0), 0);
  const threePutts = scored.filter((hole) => Number.isFinite(hole.putts) && hole.putts >= 3).length;

  return {
    holes: scored.length,
    doubleRate: scored.length ? doubles / scored.length : null,
    par5BadRate: par5.length ? par5Bad / par5.length : null,
    penaltyPerRound: rounds.length ? penalties / rounds.length : null,
    threePuttRate: scored.length ? threePutts / scored.length : null,
  };
}

function statCoverage(rounds) {
  if (!rounds.length) return 0;
  return rounds.filter((round) => round.sourceHasStats).length / rounds.length;
}

function makeLeak({ key, label, score, evidence, payoff, confidence, drills }) {
  return {
    key,
    label,
    score: round2(score),
    evidence,
    payoff,
    confidence,
    drills,
  };
}

function buildLeaks(rounds) {
  const coverage = statCoverage(rounds);
  const confidence = coverage >= 0.6 ? "High" : coverage >= 0.25 ? "Medium" : "Low";
  const scores = rounds.map((round) => round.score).filter(Number.isFinite);
  const diffs = rounds.map((round) => round.differential).filter(Number.isFinite);
  const scoreAvg = mean(scores) || 0;
  const diffAvg = mean(diffs) || 0;
  const volatility = standardDeviation(diffs.length ? diffs : scores) || 0;
  const hole = holeStats(rounds);
  const fairwayPct = mean(
    rounds
      .filter((round) => Number.isFinite(round.fairwaysHit) && round.fairwaysTotal)
      .map((round) => round.fairwaysHit / round.fairwaysTotal),
  );
  const girPct = mean(
    rounds
      .filter((round) => Number.isFinite(round.gir))
      .map((round) => round.gir / (round.holesPlayed || 18)),
  );
  const puttsAvg = mean(rounds.map((round) => round.putts).filter(Number.isFinite));
  const penaltiesAvg = mean(rounds.map((round) => round.penalties).filter(Number.isFinite));

  const leaks = [];

  leaks.push(
    makeLeak({
      key: "approach",
      label: "Stop missing in the wrong spots",
      score: Math.max(0.2, ((0.5 - (girPct ?? 0.36)) * 4) + (diffAvg > 8 ? 0.4 : 0)),
      evidence:
        girPct !== null
          ? `${Math.round(girPct * 100)}% GIR over rounds with stats; target selection is likely costing approaches.`
          : `Average differential ${round1(diffAvg)} with limited hole stats; approach discipline is inferred from scoring pattern.`,
      payoff: "Likely 0.7-1.4 strokes if you aim away from short-side misses.",
      confidence,
      drills: [DRILLS.approachTargets, DRILLS.wedgeMatrix],
    }),
  );

  leaks.push(
    makeLeak({
      key: "tee",
      label: "Tee shot club discipline",
      score: Math.max(0.15, ((0.56 - (fairwayPct ?? 0.45)) * 3) + ((penaltiesAvg ?? hole.penaltyPerRound ?? 0.4) * 0.55)),
      evidence:
        fairwayPct !== null
          ? `${Math.round(fairwayPct * 100)}% fairways and ${round1(penaltiesAvg ?? 0)} penalties per round where tracked.`
          : `Limited driving stats; score volatility of ${round1(volatility)} suggests tee-shot damage control may matter.`,
      payoff: "Likely 0.5-1.2 strokes by avoiding blocked-out and penalty-side misses.",
      confidence,
      drills: [DRILLS.teeDiscipline, DRILLS.doubles],
    }),
  );

  leaks.push(
    makeLeak({
      key: "doubles",
      label: "Double-bogey prevention",
      score: Math.max(0.2, ((hole.doubleRate ?? 0.18) * 4) + (volatility * 0.08)),
      evidence:
        hole.doubleRate !== null
          ? `${Math.round(hole.doubleRate * 100)}% of tracked holes are doubles or worse.`
          : `Recent scores average ${round1(scoreAvg)} with ${round1(volatility)} differential volatility.`,
      payoff: "Likely 0.8-1.8 strokes by choosing bogey-safe recovery lines.",
      confidence,
      drills: [DRILLS.doubles, DRILLS.teeDiscipline],
    }),
  );

  leaks.push(
    makeLeak({
      key: "putting",
      label: "Lag putt speed control",
      score: Math.max(0.1, ((puttsAvg ?? 33) - 31) * 0.32 + ((hole.threePuttRate ?? 0.07) * 2.5)),
      evidence:
        puttsAvg !== null
          ? `${round1(puttsAvg)} putts per tracked round; three-putt risk is the fastest putting leak to remove.`
          : "Putting stats are sparse; keep this as a secondary checkpoint until more stats are available.",
      payoff: "Likely 0.3-0.9 strokes if long putts finish inside three feet more often.",
      confidence: puttsAvg !== null ? confidence : "Low",
      drills: [DRILLS.lagPutting],
    }),
  );

  leaks.push(
    makeLeak({
      key: "par5",
      label: "Par-5 restraint",
      score: Math.max(0.1, (hole.par5BadRate ?? 0.25) * 2.2),
      evidence:
        hole.par5BadRate !== null
          ? `${Math.round(hole.par5BadRate * 100)}% of tracked par 5s are over par.`
          : "Par-5 hole detail is unavailable; use this as a course-management audit item.",
      payoff: "Likely 0.4-1.0 strokes by turning risky second shots into wedge opportunities.",
      confidence: hole.par5BadRate !== null ? confidence : "Low",
      drills: [DRILLS.par5, DRILLS.wedgeMatrix],
    }),
  );

  return leaks.sort((a, b) => b.score - a.score);
}

function distribution(rounds, metric = "differential") {
  const values = rounds.map((round) => round[metric]).filter(Number.isFinite);
  const bins = [
    ...(metric === "score"
      ? [
          { label: "< 70", min: -Infinity, max: 70 },
          { label: "70-74", min: 70, max: 75 },
          { label: "75-79", min: 75, max: 80 },
          { label: "80-84", min: 80, max: 85 },
          { label: "85+", min: 85, max: Infinity },
        ]
      : [
          { label: "< 0", min: -Infinity, max: 0 },
          { label: "0-4", min: 0, max: 4 },
          { label: "4-8", min: 4, max: 8 },
          { label: "8-12", min: 8, max: 12 },
          { label: "12+", min: 12, max: Infinity },
        ]),
  ];
  return bins.map((bin) => ({
    label: bin.label,
    count: values.filter((value) => value >= bin.min && value < bin.max).length,
  }));
}

export function analyzeRecent20(allRounds, options = {}) {
  const rounds = [...allRounds].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const currentWindow = rounds.slice(0, 20);
  const selectedRounds = options.scope === "all" ? rounds : currentWindow;
  const scope = options.scope === "all"
    ? {
        id: "all",
        label: "All rounds",
        shortLabel: "All",
        metricLabel: "all rounds",
        chartMeta: "All rounds",
      }
    : {
        id: "recent20",
        label: "Most recent 20",
        shortLabel: "Last 20",
        metricLabel: "last 20",
        chartMeta: "Last 20 rounds",
      };
  const recent10 = currentWindow.slice(0, 10);
  const prior10 = currentWindow.slice(10, 20);
  const avg20 = mean(selectedRounds.map((round) => round.differential).filter(Number.isFinite));
  const avg10 = mean(recent10.map((round) => round.differential).filter(Number.isFinite));
  const avgPrior10 = mean(prior10.map((round) => round.differential).filter(Number.isFinite));
  const bestRound = selectedRounds
    .filter((round) => Number.isFinite(round.differential))
    .sort((a, b) => a.differential - b.differential)[0];
  const leaks = buildLeaks(selectedRounds);
  const topRecommendations = leaks.slice(0, 3).map((leak, index) => ({
    key: leak.key,
    rank: index + 1,
    title: leak.label,
    evidence: leak.evidence,
    payoff: leak.payoff,
    confidence: leak.confidence,
    drills: leak.drills,
    impact: leak.score >= 1 ? "High Impact" : leak.score >= 0.55 ? "Medium" : "Watch",
  }));
  const limitedStatsCount = selectedRounds.filter((round) => !round.sourceHasStats).length;
  const drillPlan = [];
  const drillTitles = new Set();
  for (const recommendation of topRecommendations) {
    for (const drill of recommendation.drills) {
      if (drillTitles.has(drill.title)) continue;
      drillTitles.add(drill.title);
      drillPlan.push(drill);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    roundCount: rounds.length,
    recentCount: selectedRounds.length,
    scope,
    currentHandicapEstimate: round1(bestEightDifferential(currentWindow)),
    trends: {
      avgDifferential20: round1(avg20),
      avgDifferential10: round1(avg10),
      avgPrior10: round1(avgPrior10),
      recentFormDelta: round1(avg10 !== null && avgPrior10 !== null ? avg10 - avgPrior10 : null),
      volatility: round1(standardDeviation(selectedRounds.map((round) => round.differential).filter(Number.isFinite))),
      bestRound,
      avgScore20: round1(mean(selectedRounds.map((round) => round.score).filter(Number.isFinite))),
    },
    chartData: selectedRounds
      .slice()
      .reverse()
      .map((round, index) => ({
        index: index + 1,
        date: round.date,
        course: round.course,
        tee: round.tee,
        score: round.score,
        postedScore: round.postedScore,
        scoreWasNormalized: round.scoreWasNormalized,
        differential: round.differential,
        par: round.par,
        postedPar: round.postedPar,
        rating: round.rating,
        slope: round.slope,
        holesPlayed: round.holesPlayed,
        fairwaysHit: round.fairwaysHit,
        fairwaysTotal: round.fairwaysTotal,
        gir: round.gir,
        putts: round.putts,
        penalties: round.penalties,
        sourceHasStats: round.sourceHasStats,
      })),
    distribution: distribution(selectedRounds),
    scoreDistribution: distribution(selectedRounds, "score"),
    leaks,
    topRecommendations,
    drillPlan: drillPlan.slice(0, 5),
    limitedData: {
      enabled: limitedStatsCount > 0,
      count: limitedStatsCount,
      message:
        limitedStatsCount > 0
          ? `${limitedStatsCount} of the selected ${selectedRounds.length} rounds are missing hole-by-hole stats, so those recommendations are lower confidence.`
          : "All selected rounds include usable stats.",
    },
    ghinStats: options.ghinStats || null,
  };
}

export { DRILLS };
