const courses = [
  ["Oakmont Country Club", "Blue 71.2/138"],
  ["Sewickley Heights", "White 69.1/132"],
  ["Fox Chapel Golf Club", "Blue 70.3/134"],
  ["Highland Park", "White 67.8/125"],
  ["Quicksilver Golf Club", "White 69.3/130"],
  ["Olde Stonewall", "Blue 72.1/140"],
  ["Birdsfoot Golf Club", "White 68.4/126"],
];

const HOLE_PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4];
const HOLE_INDEXES = HOLE_PARS.map((_, index) => index);

function createRng(seed) {
  let state = (seed * 2654435761 + 1013904223) >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffled(items, rand) {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Yardages are seeded by course, not round, so repeat visits to the same
// course show the same scorecard lengths.
function yardsForCourse(courseSeed) {
  const rand = createRng(courseSeed * 7 + 101);
  return HOLE_PARS.map((par) => {
    if (par === 3) return 140 + Math.floor(rand() * 75);
    if (par === 4) return 320 + Math.floor(rand() * 115);
    return 470 + Math.floor(rand() * 85);
  });
}

// Spreads a round's summary stats across 18 holes so the generated rows sum
// back to the round-level fairwaysHit, gir, putts, penalties, and score.
function holesFor({ score, par = 72, fairwaysHit, gir, putts, penalties }, seed = 0, courseSeed = seed) {
  const rand = createRng(seed + 1);
  const yards = yardsForCourse(courseSeed);

  const fairwayIndexes = HOLE_INDEXES.filter((i) => HOLE_PARS[i] !== 3);
  const fairwayHitSet = new Set(shuffled(fairwayIndexes, rand).slice(0, fairwaysHit));
  const girSet = new Set(shuffled(HOLE_INDEXES, rand).slice(0, gir));
  const missedGreens = HOLE_INDEXES.filter((i) => !girSet.has(i));

  const penaltyByHole = HOLE_PARS.map(() => 0);
  for (const i of shuffled(missedGreens, rand).slice(0, penalties)) penaltyByHole[i] = 1;

  // Start every hole at two putts, then convert holes to one-putts (scrambles
  // on missed greens first) or three-putts until the round total matches.
  const puttsByHole = HOLE_PARS.map(() => 2);
  let puttsDiff = putts - 36;
  const onePuttOrder = [...shuffled(missedGreens, rand), ...shuffled([...girSet], rand)];
  const threePuttOrder = [...shuffled([...girSet], rand), ...shuffled(missedGreens, rand)];
  for (const i of onePuttOrder) {
    if (puttsDiff >= 0) break;
    puttsByHole[i] = 1;
    puttsDiff += 1;
  }
  for (const i of threePuttOrder) {
    if (puttsDiff <= 0) break;
    puttsByHole[i] = 3;
    puttsDiff -= 1;
  }

  // Per-hole score: missed greens and penalties cost a stroke, putts above or
  // below two move it the rest of the way, then nudge holes by one until the
  // deltas sum exactly to score - par.
  const deltas = HOLE_INDEXES.map((i) => (puttsByHole[i] - 2) + (girSet.has(i) ? 0 : 1) + penaltyByHole[i]);
  let residual = (score - par) - deltas.reduce((sum, delta) => sum + delta, 0);
  const adjustOrder = [...shuffled(missedGreens, rand), ...shuffled([...girSet], rand)];
  while (residual !== 0) {
    let moved = false;
    for (const i of adjustOrder) {
      if (residual === 0) break;
      if (residual > 0 && deltas[i] < 3) {
        deltas[i] += 1;
        residual -= 1;
        moved = true;
      } else if (residual < 0 && deltas[i] > -1) {
        deltas[i] -= 1;
        residual += 1;
        moved = true;
      }
    }
    if (!moved) break;
  }

  return HOLE_INDEXES.map((i) => ({
    hole: i + 1,
    par: HOLE_PARS[i],
    yards: yards[i],
    score: HOLE_PARS[i] + deltas[i],
    putts: puttsByHole[i],
    fairwayHit: HOLE_PARS[i] === 3 ? null : fairwayHitSet.has(i),
    gir: girSet.has(i),
    penaltyStrokes: penaltyByHole[i],
  }));
}

export const sampleRounds = [
  [78, 8.1, "2026-06-02", 7, 14, 9, 32, 1],
  [76, 5.4, "2026-05-28", 8, 14, 11, 31, 0],
  [81, 9.6, "2026-05-25", 5, 14, 7, 34, 2],
  [70, -1.8, "2026-05-18", 10, 14, 13, 29, 0],
  [77, 4.1, "2026-05-14", 7, 14, 10, 31, 1],
  [83, 11.2, "2026-05-10", 4, 14, 6, 35, 2],
  [79, 7.0, "2026-05-02", null, null, null, null, null],
  [75, 3.8, "2026-04-27", 8, 14, 10, 30, 1],
  [82, 10.4, "2026-04-20", 5, 14, 7, 36, 2],
  [74, 2.9, "2026-04-16", 9, 14, 11, 31, 0],
  [80, 8.7, "2026-04-10", 6, 14, 8, 34, 1],
  [78, 6.4, "2026-04-03", 7, 14, 9, 33, 1],
  [84, 12.3, "2026-03-29", 4, 14, 6, 37, 3],
  [76, 4.9, "2026-03-21", 9, 14, 10, 31, 0],
  [79, 7.6, "2026-03-14", null, null, null, null, null],
  [77, 5.8, "2026-03-07", 8, 14, 9, 32, 1],
  [81, 9.1, "2026-02-28", 6, 14, 8, 34, 2],
  [73, 1.8, "2026-02-20", 10, 14, 12, 30, 0],
  [80, 8.5, "2026-02-14", 6, 14, 8, 35, 1],
  [78, 6.8, "2026-02-07", 7, 14, 9, 32, 0],
  [82, 10.7, "2026-01-30", 5, 14, 7, 35, 2],
  [76, 5.2, "2026-01-24", 8, 14, 11, 31, 0],
  [79, 7.4, "2026-01-17", 7, 14, 9, 33, 1],
  [85, 13.5, "2026-01-10", 4, 14, 6, 38, 3],
].map(([score, differential, date, fairwaysHit, fairwaysTotal, gir, putts, penalties], index) => {
  const [course, tee] = courses[index % courses.length];
  return {
    id: `sample-${index + 1}`,
    date,
    course,
    tee,
    score,
    differential,
    rating: 70.8 + ((index % 4) * 0.4),
    slope: 126 + (index % 5) * 4,
    par: 72,
    holesPlayed: 18,
    fairwaysHit,
    fairwaysTotal,
    gir,
    putts,
    penalties,
    sourceHasStats: fairwaysHit !== null,
    holes: fairwaysHit !== null ? holesFor({ score, par: 72, fairwaysHit, gir, putts, penalties }, index, index % courses.length) : [],
  };
});
