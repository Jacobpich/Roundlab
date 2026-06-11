const courses = [
  ["Oakmont Country Club", "Blue 71.2/138"],
  ["Sewickley Heights", "White 69.1/132"],
  ["Fox Chapel Golf Club", "Blue 70.3/134"],
  ["Highland Park", "White 67.8/125"],
  ["Quicksilver Golf Club", "White 69.3/130"],
  ["Olde Stonewall", "Blue 72.1/140"],
  ["Birdsfoot Golf Club", "White 68.4/126"],
];

function holesFor(score, par = 72, seed = 0) {
  const holes = [];
  let remaining = score - par;
  for (let i = 0; i < 18; i += 1) {
    const holePar = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4][i];
    let over = 0;
    if (remaining > 0 && (i + seed) % 5 === 0) over = 2;
    else if (remaining > 0 && (i + seed) % 2 === 0) over = 1;
    else if (remaining < 0 && (i + seed) % 7 === 0) over = -1;
    remaining -= over;
    holes.push({
      hole: i + 1,
      par: holePar,
      score: Math.max(1, holePar + over),
      putts: 1 + ((i + seed) % 4 === 0 ? 2 : 1),
      fairwayHit: holePar === 3 ? null : (i + seed) % 3 !== 0,
      gir: over <= 0 || (i + seed) % 4 === 0,
      penaltyStrokes: (i + seed) % 11 === 0 ? 1 : 0,
    });
  }
  return holes;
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
    holes: fairwaysHit !== null ? holesFor(score, 72, index) : [],
  };
});
