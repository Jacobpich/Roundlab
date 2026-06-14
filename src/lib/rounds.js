function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function toNumber(value, fallback = null) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toDateString(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toISOString().slice(0, 10);
}

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasObjectKeys(value) {
  return isRecord(value) && Object.keys(value).length > 0;
}

function firstArray(...values) {
  return values.find((value) => Array.isArray(value) && value.length) || values.find(Array.isArray) || [];
}

function collectScoresPayload(payload) {
  if (Array.isArray(payload)) return payload;
  return [
    payload?.scores,
    payload?.golfer_scores,
    payload?.data?.scores,
    payload?.data?.golfer_scores,
    payload?.recent_scores?.scores,
    payload?.revision_scores?.scores,
    payload?.["9_hole_score"]?.scores,
    payload?.data?.recent_scores?.scores,
    payload?.data?.revision_scores?.scores,
    payload?.data?.["9_hole_score"]?.scores,
  ]
    .filter(Array.isArray)
    .flat();
}

export function countScoreRows(payload) {
  return collectScoresPayload(payload).length;
}

function scoreIdentity(score, index) {
  const direct = firstDefined(score.id, score.score_id, score.scoreId, score.ScoreID, score.ghin_score_id, score.ghinScoreId);
  if (direct !== undefined && direct !== null && direct !== "") return `score:${direct}`;

  const date = toDateString(firstDefined(score.played_at, score.date_played, score.playedAt, score.date, score.DatePlayed));
  const course = firstDefined(score.course_name, score.facility_name, score.course?.name, score.CourseName, "");
  const scoreValue = firstDefined(score.adjusted_gross_score, score.score, score.gross_score, score.total_score, score.Score, "");
  if (date || course || scoreValue) return `round:${date || ""}:${String(course).toLowerCase()}:${scoreValue || ""}`;

  return `index:${index}`;
}

function mergeDefined(base = {}, update = {}) {
  const merged = { ...(base || {}) };
  for (const [key, value] of Object.entries(update || {})) {
    if (value !== undefined && value !== null && value !== "") merged[key] = value;
  }
  return merged;
}

function mergeScoreRows(base = {}, update = {}) {
  const merged = mergeDefined(base, update);

  for (const field of ["statistics", "stats", "tee_set", "tee", "course"]) {
    if (isRecord(base[field]) || isRecord(update[field])) {
      merged[field] = mergeDefined(base[field], update[field]);
    }
  }

  for (const field of ["hole_details", "holes", "hole_scores", "hbh_scores"]) {
    if (Array.isArray(update[field]) && update[field].length) {
      merged[field] = update[field];
    } else if (Array.isArray(base[field]) && base[field].length) {
      merged[field] = base[field];
    }
  }

  return merged;
}

export function mergeScorePayloads(primaryPayload, statsPayload) {
  const merged = new Map();

  for (const [index, score] of collectScoresPayload(primaryPayload).entries()) {
    merged.set(scoreIdentity(score, index), score);
  }

  for (const [index, score] of collectScoresPayload(statsPayload).entries()) {
    const key = scoreIdentity(score, index);
    merged.set(key, mergeScoreRows(merged.get(key), score));
  }

  return { scores: Array.from(merged.values()) };
}

function toBoolean(value, fallback = null) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value > 0;

  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return fallback;
  if (["1", "true", "t", "yes", "y", "hit", "fairway", "green", "gir", "on", "on green"].includes(normalized)) {
    return true;
  }
  if (
    [
      "0",
      "false",
      "f",
      "no",
      "n",
      "miss",
      "left",
      "right",
      "short",
      "long",
      "rough",
      "bunker",
      "sand",
      "penalty",
      "water",
      "trees",
      "other",
    ].includes(normalized)
  ) {
    return false;
  }

  return fallback;
}

function normalizeHole(hole, index) {
  const par = toNumber(firstDefined(hole.par, hole.hole_par, hole.Par), null);
  const rawScore = toNumber(firstDefined(hole.score, hole.hole_score, hole.adjusted_gross_score, hole.gross_score, hole.Score), null);
  const unplayed = Number.isFinite(rawScore) && rawScore <= 0;
  const score = unplayed ? null : rawScore;
  const fairwayHit =
    toBoolean(firstDefined(hole.fairway_hit, hole.fairwayHit, hole.fir, hole.fairway, null), null) ??
    toBoolean(firstDefined(hole.drive_accuracy, hole.driving_accuracy, hole.driveAccuracy, null), null);
  const gir =
    toBoolean(firstDefined(hole.gir, hole.green_in_regulation, hole.greenInRegulation, hole.green_hit, null), null) ??
    toBoolean(firstDefined(hole.approach_shot_accuracy, hole.approachAccuracy, null), null);

  return {
    hole: toNumber(firstDefined(hole.hole, hole.hole_number, hole.number), index + 1),
    par,
    yards: toNumber(firstDefined(hole.yardage, hole.yards, hole.length, hole.Length), null),
    score,
    putts: unplayed ? null : toNumber(firstDefined(hole.putts, hole.number_of_putts), null),
    fairwayHit: unplayed ? null : fairwayHit,
    gir: unplayed ? null : gir,
    penaltyStrokes: unplayed ? null : toNumber(firstDefined(hole.penalty_strokes, hole.penalties, hole.penaltyStrokes), null),
    unplayed,
  };
}

function normalizeHoles(score) {
  const source = firstArray(
    score.hole_details,
    score.holes,
    score.hole_scores,
    score.hbh_scores,
    score.statistics?.hole_details,
    score.statistics?.holes,
    score.stats?.hole_details,
    score.stats?.holes,
  );
  return Array.isArray(source) ? source.map(normalizeHole) : [];
}

function deriveStatsFromHoles(holes) {
  const puttValues = holes.map((hole) => hole.putts).filter(Number.isFinite);
  const fairwayRows = holes.filter((hole) => hole.fairwayHit !== null && hole.fairwayHit !== undefined && hole.par !== 3);
  const girRows = holes.filter((hole) => hole.gir !== null && hole.gir !== undefined);
  const penaltyValues = holes.map((hole) => hole.penaltyStrokes).filter(Number.isFinite);

  return {
    putts: puttValues.length ? puttValues.reduce((sum, value) => sum + value, 0) : null,
    fairwaysHit: fairwayRows.length ? fairwayRows.filter((hole) => hole.fairwayHit).length : null,
    fairwaysTotal: fairwayRows.length ? fairwayRows.length : null,
    gir: girRows.length ? girRows.filter((hole) => hole.gir).length : null,
    penalties: penaltyValues.length ? penaltyValues.reduce((sum, value) => sum + value, 0) : null,
  };
}

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function inferHolesPlayed(scoreValue, explicitHolesPlayed, holes) {
  if (Number.isFinite(scoreValue) && scoreValue < 55) return 9;
  if (explicitHolesPlayed === 9 || explicitHolesPlayed === 18) return explicitHolesPlayed;
  if (holes.length === 9 || holes.length === 18) return holes.length;
  return 18;
}

function normalizeNineHoleScore(scoreValue, holesPlayed) {
  return holesPlayed === 9 && Number.isFinite(scoreValue) ? round1(scoreValue * 2) : scoreValue;
}

function normalizeNineHolePar(par, holesPlayed) {
  if (holesPlayed !== 9 || !Number.isFinite(par)) return par;
  return par <= 45 ? round1(par * 2) : par;
}

function normalizeRound(score, index = 0) {
  const holes = normalizeHoles(score);
  const derived = deriveStatsFromHoles(holes);
  const scoreValue = toNumber(
    firstDefined(score.adjusted_gross_score, score.score, score.gross_score, score.total_score, score.Score),
    null,
  );
  const explicitHolesPlayed = toNumber(firstDefined(score.number_of_holes, score.holes_played), null);
  const holesPlayed = inferHolesPlayed(scoreValue, explicitHolesPlayed, holes);
  const sourcePar = toNumber(firstDefined(score.course_par, score.par, score.tee_set?.par, score.tee?.par), holes.reduce((sum, h) => sum + (h.par || 0), 0) || null);
  const normalizedScore = normalizeNineHoleScore(scoreValue, holesPlayed);
  const par = normalizeNineHolePar(sourcePar, holesPlayed);
  const scoreWasNormalized = holesPlayed === 9 && Number.isFinite(scoreValue) && normalizedScore !== scoreValue;
  const fairwaysHit = toNumber(
    firstDefined(
      score.fairways_hit,
      score.fairway_hits,
      score.fairwaysHit,
      score.stats?.fairways_hit,
      score.stats?.fairway_hits,
      score.statistics?.fairways_hit,
      score.statistics?.fairway_hits,
      score.statistics?.fairwaysHit,
      score.statistics?.fairways?.hit,
      score.statistics?.driving?.fairways_hit,
    ),
    derived.fairwaysHit,
  );
  const fairwaysTotal = toNumber(
    firstDefined(
      score.fairways_total,
      score.fairways_possible,
      score.possible_fairways,
      score.stats?.fairways_total,
      score.stats?.fairways_possible,
      score.statistics?.fairways_total,
      score.statistics?.fairways_possible,
      score.statistics?.possible_fairways,
      score.statistics?.fairways?.total,
      score.statistics?.driving?.fairways_total,
    ),
    derived.fairwaysTotal,
  );
  const gir = toNumber(
    firstDefined(
      score.gir,
      score.green_in_regulation,
      score.greens_in_regulation,
      score.greens_hit,
      score.stats?.gir,
      score.stats?.greens_in_regulation,
      score.statistics?.gir,
      score.statistics?.gir_total,
      score.statistics?.green_in_regulation,
      score.statistics?.greens_in_regulation,
      score.statistics?.greens_hit,
    ),
    derived.gir,
  );
  const putts = toNumber(
    firstDefined(
      score.putts,
      score.total_putts,
      score.putts_total,
      score.number_of_putts,
      score.stats?.putts,
      score.stats?.total_putts,
      score.statistics?.putts,
      score.statistics?.total_putts,
      score.statistics?.putts_total,
      score.statistics?.number_of_putts,
    ),
    derived.putts,
  );
  const penalties = toNumber(
    firstDefined(
      score.penalties,
      score.penalty_strokes,
      score.penalties_total,
      score.stats?.penalties,
      score.stats?.penalty_strokes,
      score.statistics?.penalties,
      score.statistics?.penalty_strokes,
      score.statistics?.penalties_total,
    ),
    derived.penalties,
  );

  return {
    id: String(firstDefined(score.id, score.score_id, score.ScoreID, `round-${index}`)),
    date: toDateString(firstDefined(score.played_at, score.date_played, score.playedAt, score.date, score.DatePlayed)),
    course: firstDefined(score.course_name, score.facility_name, score.course?.name, score.CourseName, "Unknown Course"),
    courseId: firstDefined(score.course_id, score.courseId, score.CourseId, score.course?.id) ?? null,
    tee: firstDefined(score.tee_name, score.tee_set_name, score.tee?.name, score.tee_set?.name, "Unknown tee"),
    teeSetId: firstDefined(score.tee_set_id, score.teeSetId, score.tee_set?.id, score.tee_set_rating_id, score.TeeSetRatingId) ?? null,
    score: normalizedScore,
    postedScore: scoreValue,
    scoreWasNormalized,
    scoreNormalization: scoreWasNormalized ? "doubled" : null,
    differential: toNumber(firstDefined(score.differential, score.score_differential, score.hcp_differential), null),
    rating: toNumber(firstDefined(score.course_rating, score.rating, score.tee_set?.rating), null),
    slope: toNumber(firstDefined(score.slope_rating, score.slope, score.tee_set?.slope), null),
    par,
    postedPar: sourcePar,
    holesPlayed,
    fairwaysHit,
    fairwaysTotal,
    gir,
    putts,
    penalties,
    sourceHasStats: Boolean(
      holes.length ||
        hasObjectKeys(score.statistics) ||
        hasObjectKeys(score.stats) ||
        fairwaysHit !== null ||
        gir !== null ||
        putts !== null ||
        penalties !== null,
    ),
    holes,
    raw: score,
  };
}

export function normalizeRounds(payload) {
  return collectScoresPayload(payload)
    .map(normalizeRound)
    .filter((round) => round.date && round.score !== null)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

function courseTeeSets(details) {
  const sets = firstDefined(details?.TeeSets, details?.tee_sets, details?.teeSets, details?.Facility?.TeeSets);
  return Array.isArray(sets) ? sets : [];
}

function teeSetIdOf(teeSet) {
  return firstDefined(teeSet?.TeeSetRatingId, teeSet?.tee_set_rating_id, teeSet?.Id, teeSet?.id) ?? null;
}

function teeSetNameOf(teeSet) {
  const name = firstDefined(teeSet?.TeeSetRatingName, teeSet?.Name, teeSet?.name, "");
  return typeof name === "string" ? name : "";
}

function teeSetYardsByHole(teeSet) {
  const holes = firstDefined(teeSet?.Holes, teeSet?.holes);
  const yardsByHole = new Map();
  if (!Array.isArray(holes)) return yardsByHole;
  for (const hole of holes) {
    const number = toNumber(firstDefined(hole?.Number, hole?.HoleNumber, hole?.number, hole?.hole_number), null);
    const yards = toNumber(firstDefined(hole?.Length, hole?.length, hole?.Yardage, hole?.yardage, hole?.yards), null);
    if (Number.isFinite(number) && Number.isFinite(yards) && yards > 0) yardsByHole.set(number, yards);
  }
  return yardsByHole;
}

function teeSetHolesCount(teeSet) {
  const holes = firstDefined(teeSet?.Holes, teeSet?.holes);
  return Array.isArray(holes) ? holes.length : null;
}

function teeSetTotalRating(teeSet) {
  const ratings = firstDefined(teeSet?.Ratings, teeSet?.ratings);
  if (!Array.isArray(ratings)) return null;
  const total = ratings.find(
    (rating) => String(firstDefined(rating?.RatingType, rating?.rating_type, "")).toLowerCase() === "total",
  );
  if (!total) return null;
  return {
    rating: toNumber(firstDefined(total.CourseRating, total.course_rating), null),
    slope: toNumber(firstDefined(total.SlopeRating, total.slope_rating), null),
  };
}

function matchTeeSet(teeSets, round) {
  const targetId = round.teeSetId !== null && round.teeSetId !== undefined ? String(round.teeSetId) : null;
  if (targetId) {
    const byId = teeSets.find((teeSet) => {
      const id = teeSetIdOf(teeSet);
      return id !== null && String(id) === targetId;
    });
    if (byId) return byId;
  }
  const teeName = typeof round.tee === "string" ? round.tee.trim().toLowerCase() : "";
  if (teeName) {
    const byName = teeSets.find((teeSet) => {
      const name = teeSetNameOf(teeSet).trim().toLowerCase();
      return name && (name === teeName || name.startsWith(teeName) || teeName.startsWith(name));
    });
    if (byName) return byName;
  }
  return null;
}

// Enriches normalized rounds with GHIN course/tee-set details. Fills
// hole.yards for scorecard rows that came back without lengths, and replaces
// the doubled 9-hole score with a differential-based 18-hole projection when
// the nine was played on an 18-hole course (a true 9-hole course keeps the
// played-twice doubling). courseDetailsById maps String(courseId) to the
// /courses/{id}.json payload; rounds without a confident tee match are left
// untouched rather than guessing the wrong tee box.
export function applyCourseDetails(rounds, courseDetailsById) {
  const detailsFor = (courseId) =>
    courseDetailsById instanceof Map ? courseDetailsById.get(String(courseId)) : courseDetailsById?.[String(courseId)];
  return rounds.map((round) => {
    if (round.courseId === null || round.courseId === undefined) return round;
    const details = detailsFor(round.courseId);
    if (!details) return round;
    const teeSet = matchTeeSet(courseTeeSets(details), round);
    if (!teeSet) return round;

    let updated = round;

    if (Array.isArray(round.holes) && round.holes.length && !round.holes.every((hole) => Number.isFinite(hole.yards))) {
      const yardsByHole = teeSetYardsByHole(teeSet);
      if (yardsByHole.size) {
        updated = {
          ...updated,
          holes: updated.holes.map((hole) =>
            Number.isFinite(hole.yards) ? hole : { ...hole, yards: yardsByHole.get(hole.hole) ?? null },
          ),
        };
      }
    }

    // 18-hole equivalent: rating + (slope / 113) * differential, using the
    // tee's full-18 rating. GHIN's posted differential for a 9-hole round is
    // already on the 18-hole scale.
    if (round.holesPlayed === 9 && Number.isFinite(round.differential) && (teeSetHolesCount(teeSet) ?? 0) >= 18) {
      const total = teeSetTotalRating(teeSet);
      if (total && Number.isFinite(total.rating) && Number.isFinite(total.slope)) {
        updated = {
          ...updated,
          score: Math.round(total.rating + (total.slope / 113) * round.differential),
          scoreWasNormalized: true,
          scoreNormalization: "projected",
          rating: total.rating,
          slope: total.slope,
        };
        const teePar = toNumber(firstDefined(teeSet.TotalPar, teeSet.total_par), null);
        if (Number.isFinite(teePar)) updated.par = teePar;
      }
    }

    return updated;
  });
}

export function summarizeRound(round) {
  const vsPar = round.score !== null && round.par ? round.score - round.par : null;
  const fairwayPct =
    round.fairwaysHit !== null && round.fairwaysTotal ? Math.round((round.fairwaysHit / round.fairwaysTotal) * 100) : null;
  const girPct = round.gir !== null ? Math.round((round.gir / (round.holesPlayed || 18)) * 100) : null;
  return {
    ...round,
    vsPar,
    fairwayPct,
    girPct,
    statsLabel: round.sourceHasStats ? "Stats" : "Score only",
  };
}
