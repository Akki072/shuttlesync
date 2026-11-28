/**
 * ShuttleSync Fair Badminton Scheduler Engine (Multi-Court Edition)
 * Generates balanced multi-court round rotations, team combinations, court assignments,
 * rest periods, and first-server assignments for Doubles (2v2) and Singles (1v1).
 */
(function (global) {
  'use strict';

  const PLAYER_COLORS = [
    '#0D7A5F', // Emerald
    '#2563EB', // Cobalt
    '#E85D3F', // Coral
    '#8B5CF6', // Violet
    '#D97706', // Amber
    '#DB2777', // Magenta
    '#0891B2', // Cyan
    '#4F46E5', // Indigo
    '#16A34A', // Green
    '#DC2626', // Crimson
    '#0284C7', // Sky
    '#9333EA', // Purple
    '#CA8A04', // Ochre
    '#0F766E', // Teal
    '#E11D48', // Rose
    '#334155', // Slate
  ];

  function getInitials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function pairKey(a, b) {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  function seededRandom(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function shuffleArray(arr, rand) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /**
   * Determine how many courts can actually run simultaneously given player count & mode.
   */
  function getEffectiveCourts(requestedCourts, playerCount, mode) {
    const req = Math.max(1, Math.min(4, Number(requestedCourts) || 1));
    const perCourt = mode === 'doubles' && playerCount >= 4 ? 4 : 2;
    const maxPossible = Math.max(1, Math.floor(playerCount / perCourt));
    return Math.min(req, maxPossible);
  }

  /**
   * Compute timing breakdown given totalMinutes, roundMinutes, breakMinutes.
   */
  function computeTiming({ totalMinutes, roundMinutes, breakMinutes = 0 }) {
    const total = Math.max(15, Math.min(360, Number(totalMinutes) || 90));
    const brk = Math.max(0, Math.min(10, Number(breakMinutes) || 0));
    const round = Math.max(5, Math.min(total, Number(roundMinutes) || 15));

    let roundCount = Math.floor((total + brk) / (round + brk));
    if (roundCount < 1) roundCount = 1;

    const slots = [];
    let cursor = 0;
    for (let i = 0; i < roundCount; i++) {
      const startMin = cursor;
      const endMin = Math.min(total, startMin + round);
      slots.push({
        roundNumber: i + 1,
        startMin,
        endMin,
        durationMin: endMin - startMin,
      });
      cursor = endMin + brk;
    }

    const usedMinutes = slots.length > 0 ? slots[slots.length - 1].endMin : 0;
    const leftoverMinutes = Math.max(0, total - usedMinutes);

    return {
      totalMinutes: total,
      roundMinutes: round,
      breakMinutes: brk,
      roundCount,
      matchCount: roundCount,
      slots,
      usedMinutes,
      leftoverMinutes,
    };
  }

  /**
   * Generate a complete, maximally fair single- or multi-court badminton schedule.
   */
  function generateSchedule(config) {
    const players = (config.players || []).map((p, idx) => ({
      id: p.id || `p${idx + 1}`,
      name: (p.name || `Player ${idx + 1}`).trim() || `Player ${idx + 1}`,
      initials: getInitials(p.name || `P${idx + 1}`),
      color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
    }));

    const n = players.length;
    const mode = config.mode === 'singles' || n < 4 ? 'singles' : 'doubles';
    const perCourt = mode === 'doubles' ? 4 : 2;
    const requestedCourts = Math.max(1, Math.min(4, Number(config.courts) || 1));
    const activeCourts = n >= 2 ? getEffectiveCourts(requestedCourts, n, mode) : 1;

    const seed = typeof config.seed === 'number' ? config.seed : Date.now() & 0xfffffff;
    const rand = seededRandom(seed);

    const timing = computeTiming({
      totalMinutes: config.totalMinutes,
      roundMinutes: config.roundMinutes,
      breakMinutes: config.breakMinutes || 0,
    });

    if (n < 2) {
      return {
        seed,
        mode,
        requestedCourts,
        activeCourts: 1,
        players,
        timing,
        rounds: [],
        stats: computeStats(players, [], mode, 1),
      };
    }

    const slots = timing.slots;
    const rounds = [];

    // Fairness tracking state
    const gamesPlayed = Object.fromEntries(players.map((p) => [p.id, 0]));
    const firstServes = Object.fromEntries(players.map((p) => [p.id, 0]));
    const sideACount = Object.fromEntries(players.map((p) => [p.id, 0]));
    const restStreak = Object.fromEntries(players.map((p) => [p.id, 0]));
    const playStreak = Object.fromEntries(players.map((p) => [p.id, 0]));
    const courtCounts = Object.fromEntries(
      players.map((p) => [p.id, Array(activeCourts).fill(0)])
    );
    const partnerCounts = {};
    const opponentCounts = {};
    let lastRoundServers = new Set();

    const getPartnerCount = (a, b) => partnerCounts[pairKey(a, b)] || 0;
    const incPartnerCount = (a, b) => {
      const k = pairKey(a, b);
      partnerCounts[k] = (partnerCounts[k] || 0) + 1;
    };
    const getOpponentCount = (a, b) => opponentCounts[pairKey(a, b)] || 0;
    const incOpponentCount = (a, b) => {
      const k = pairKey(a, b);
      opponentCounts[k] = (opponentCounts[k] || 0) + 1;
    };

    const playerOrder = shuffleArray(players, rand);
    const tieOrder = {};
    shuffleArray(players, rand).forEach((p, i) => {
      tieOrder[p.id] = i;
    });

    // Exact 3-combination cycle for 1 court, 4-player doubles
    const fourPlayerCombos =
      mode === 'doubles' && activeCourts === 1 && n === 4
        ? shuffleArray(
            [
              {
                teamA: [playerOrder[0].id, playerOrder[1].id],
                teamB: [playerOrder[2].id, playerOrder[3].id],
              },
              {
                teamA: [playerOrder[0].id, playerOrder[2].id],
                teamB: [playerOrder[1].id, playerOrder[3].id],
              },
              {
                teamA: [playerOrder[0].id, playerOrder[3].id],
                teamB: [playerOrder[1].id, playerOrder[2].id],
              },
            ],
            rand
          )
        : null;

    function scorePartition(courtGames) {
      let total = 0;
      for (let cIdx = 0; cIdx < courtGames.length; cIdx++) {
        const { teamA, teamB } = courtGames[cIdx];
        if (teamA.length === 2) {
          const pA = getPartnerCount(teamA[0], teamA[1]);
          const pB = getPartnerCount(teamB[0], teamB[1]);
          total += Math.max(pA, pB) * 110 + (pA + pB) * 40;
        }
        for (const x of teamA) {
          for (const y of teamB) {
            const oc = getOpponentCount(x, y);
            total += oc * oc * 14 + oc * 6;
          }
        }
        // Balance court exposure across players when >1 court
        if (activeCourts > 1) {
          for (const id of [...teamA, ...teamB]) {
            const cc = courtCounts[id][cIdx];
            total += cc * cc * 5 + cc * 3;
          }
        }
        // Balance Side A vs Side B
        const sideDiff = Math.abs(
          teamA.reduce((s, id) => s + sideACount[id], 0) -
            teamB.reduce((s, id) => s + sideACount[id], 0)
        );
        total += sideDiff * 1.5;
      }
      return total + rand() * 0.4;
    }

    function buildBestCourtGames(activeIds, rIdx) {
      // Special exact case: 4-player single-court doubles
      if (fourPlayerCombos) {
        const base = fourPlayerCombos[rIdx % 3];
        const cycleNum = Math.floor(rIdx / 3);
        const teamA = (cycleNum % 2 === 1 ? base.teamB : base.teamA).slice();
        const teamB = (cycleNum % 2 === 1 ? base.teamA : base.teamB).slice();
        return [{ teamA, teamB }];
      }

      // Special exact case: 2-player single-court singles
      if (mode === 'singles' && activeCourts === 1 && n === 2) {
        const flip = rIdx % 2 === 1;
        return [
          {
            teamA: [playerOrder[flip ? 1 : 0].id],
            teamB: [playerOrder[flip ? 0 : 1].id],
          },
        ];
      }

      // Single-court 4-active doubles: exhaustively check all 3 partitions
      if (mode === 'doubles' && activeCourts === 1) {
        const cands = [
          [{ teamA: [activeIds[0], activeIds[1]], teamB: [activeIds[2], activeIds[3]] }],
          [{ teamA: [activeIds[0], activeIds[2]], teamB: [activeIds[1], activeIds[3]] }],
          [{ teamA: [activeIds[0], activeIds[3]], teamB: [activeIds[1], activeIds[2]] }],
        ];
        let best = cands[0];
        let bestScore = Infinity;
        for (const c of cands) {
          const sc = scorePartition(c);
          if (sc < bestScore) {
            bestScore = sc;
            best = c;
          }
        }
        return best;
      }

      // Multi-court or multi-player optimization: sample randomized partitions + greedy court assignment
      const trials = activeCourts === 1 ? 24 : 90;
      let bestGames = null;
      let bestScore = Infinity;

      for (let t = 0; t < trials; t++) {
        const perm = shuffleArray(activeIds, rand);
        const games = [];
        for (let c = 0; c < activeCourts; c++) {
          const slice = perm.slice(c * perCourt, (c + 1) * perCourt);
          if (mode === 'doubles') {
            games.push({
              teamA: [slice[0], slice[1]],
              teamB: [slice[2], slice[3]],
            });
          } else {
            games.push({
              teamA: [slice[0]],
              teamB: [slice[1]],
            });
          }
        }
        const sc = scorePartition(games);
        if (sc < bestScore) {
          bestScore = sc;
          bestGames = games;
        }
      }

      return bestGames;
    }

    for (let rIdx = 0; rIdx < slots.length; rIdx++) {
      const slot = slots[rIdx];
      const needed = activeCourts * perCourt;

      let activeIds = [];
      let resting = [];

      if (n <= needed) {
        activeIds = players.map((p) => p.id);
        resting = [];
      } else {
        // Select players with lowest gamesPlayed, preferring longest restStreak
        const sorted = players.slice().sort((a, b) => {
          if (gamesPlayed[a.id] !== gamesPlayed[b.id]) {
            return gamesPlayed[a.id] - gamesPlayed[b.id];
          }
          if (restStreak[a.id] !== restStreak[b.id]) {
            return restStreak[b.id] - restStreak[a.id];
          }
          if (playStreak[a.id] !== playStreak[b.id]) {
            return playStreak[a.id] - playStreak[b.id];
          }
          return tieOrder[a.id] - tieOrder[b.id];
        });

        // For single-court singles with >2 players, search pairs among min-play pool to avoid repeat matchups
        if (mode === 'singles' && activeCourts === 1) {
          const minG = gamesPlayed[sorted[0].id];
          const pool = sorted.filter((p) => gamesPlayed[p.id] <= minG + 1);
          let bestPair = [sorted[0].id, sorted[1].id];
          let bestSc = Infinity;
          for (let i = 0; i < pool.length; i++) {
            for (let j = i + 1; j < pool.length; j++) {
              const idA = pool[i].id;
              const idB = pool[j].id;
              const sc =
                (gamesPlayed[idA] + gamesPlayed[idB]) * 50 +
                getOpponentCount(idA, idB) * 30 +
                (playStreak[idA] + playStreak[idB]) * 2 -
                (restStreak[idA] + restStreak[idB]) * 3 +
                rand() * 0.5;
              if (sc < bestSc) {
                bestSc = sc;
                bestPair = [idA, idB];
              }
            }
          }
          activeIds = bestPair;
          const activeSet = new Set(activeIds);
          resting = players.filter((p) => !activeSet.has(p.id)).map((p) => p.id);
        } else {
          activeIds = sorted.slice(0, needed).map((p) => p.id);
          resting = sorted.slice(needed).map((p) => p.id);
        }
      }

      const rawGames = buildBestCourtGames(activeIds, rIdx);
      const nextRoundServers = new Set();
      const courtGames = [];

      rawGames.forEach((g, cIdx) => {
        let teamA = g.teamA.slice();
        let teamB = g.teamB.slice();

        // Orient Side A vs Side B to equalize court side exposure (unless exact 4-player cycle already flipped)
        if (!fourPlayerCombos) {
          const aSides = teamA.reduce((s, id) => s + sideACount[id], 0);
          const bSides = teamB.reduce((s, id) => s + sideACount[id], 0);
          if (aSides > bSides) {
            const tmp = teamA;
            teamA = teamB;
            teamB = tmp;
          }
        }

        const courtPlayers = [...teamA, ...teamB];
        const serverCandidates = courtPlayers.slice().sort((a, b) => {
          if (firstServes[a] !== firstServes[b]) {
            return firstServes[a] - firstServes[b];
          }
          const aWasLast = lastRoundServers.has(a) ? 1 : 0;
          const bWasLast = lastRoundServers.has(b) ? 1 : 0;
          if (aWasLast !== bWasLast) return aWasLast - bWasLast;
          return tieOrder[a] - tieOrder[b];
        });

        const firstServerId = serverCandidates[0];
        const servingTeam = teamA.includes(firstServerId) ? 'A' : 'B';
        const oppTeam = servingTeam === 'A' ? teamB : teamA;
        const receiverId = oppTeam[(rIdx + cIdx) % oppTeam.length];

        // Put server & receiver at index 0 (right service box on even score)
        if (servingTeam === 'A' && teamA.length === 2 && teamA[1] === firstServerId) {
          teamA = [teamA[1], teamA[0]];
        }
        if (servingTeam === 'B' && teamB.length === 2 && teamB[1] === firstServerId) {
          teamB = [teamB[1], teamB[0]];
        }
        if (servingTeam === 'A' && teamB.length === 2 && teamB[1] === receiverId) {
          teamB = [teamB[1], teamB[0]];
        }
        if (servingTeam === 'B' && teamA.length === 2 && teamA[1] === receiverId) {
          teamA = [teamA[1], teamA[0]];
        }

        // Update trackers
        firstServes[firstServerId]++;
        nextRoundServers.add(firstServerId);

        for (const id of courtPlayers) {
          gamesPlayed[id]++;
          playStreak[id]++;
          restStreak[id] = 0;
          courtCounts[id][cIdx]++;
        }
        for (const id of teamA) sideACount[id]++;
        if (teamA.length === 2) incPartnerCount(teamA[0], teamA[1]);
        if (teamB.length === 2) incPartnerCount(teamB[0], teamB[1]);
        for (const x of teamA) {
          for (const y of teamB) incOpponentCount(x, y);
        }

        courtGames.push({
          id: `r${slot.roundNumber}_c${cIdx + 1}`,
          courtNumber: cIdx + 1,
          teamA,
          teamB,
          firstServerId,
          servingTeam,
          receiverId,
          scoreA: 0,
          scoreB: 0,
        });
      });

      for (const id of resting) {
        restStreak[id]++;
        playStreak[id] = 0;
      }

      lastRoundServers = nextRoundServers;

      rounds.push({
        id: `r${slot.roundNumber}`,
        roundNumber: slot.roundNumber,
        startMin: slot.startMin,
        endMin: slot.endMin,
        durationMin: slot.durationMin,
        games: courtGames,
        resting,
        status: rIdx === 0 ? 'live' : 'upcoming',
      });
    }

    const stats = computeStats(players, rounds, mode, activeCourts);

    return {
      seed,
      mode,
      requestedCourts,
      activeCourts,
      players,
      timing,
      rounds,
      stats,
    };
  }

  /**
   * Compute full fairness metrics & partnership breakdown across all rounds & courts.
   */
  function computeStats(players, rounds, mode, activeCourts = 1) {
    const playerMap = Object.fromEntries(players.map((p) => [p.id, p]));
    const perPlayer = {};
    for (const p of players) {
      perPlayer[p.id] = {
        player: p,
        matchesPlayed: 0,
        playMinutes: 0,
        restMatches: 0,
        firstServes: 0,
        sideA: 0,
        sideB: 0,
        wins: 0,
        pointsFor: 0,
        courtCounts: Array(activeCourts).fill(0),
      };
    }

    const partnerships = {};
    const matchups = {};
    let totalGames = 0;

    for (const r of rounds) {
      for (const g of r.games || []) {
        totalGames++;
        const cIdx = Math.max(0, (g.courtNumber || 1) - 1);
        for (const id of g.teamA) {
          if (!perPlayer[id]) continue;
          perPlayer[id].matchesPlayed++;
          perPlayer[id].playMinutes += r.durationMin;
          perPlayer[id].sideA++;
          perPlayer[id].pointsFor += g.scoreA || 0;
          if (cIdx < perPlayer[id].courtCounts.length) perPlayer[id].courtCounts[cIdx]++;
          if ((r.status === 'completed' || g.scoreA >= 21) && (g.scoreA || 0) > (g.scoreB || 0)) {
            perPlayer[id].wins++;
          }
        }
        for (const id of g.teamB) {
          if (!perPlayer[id]) continue;
          perPlayer[id].matchesPlayed++;
          perPlayer[id].playMinutes += r.durationMin;
          perPlayer[id].sideB++;
          perPlayer[id].pointsFor += g.scoreB || 0;
          if (cIdx < perPlayer[id].courtCounts.length) perPlayer[id].courtCounts[cIdx]++;
          if ((r.status === 'completed' || g.scoreB >= 21) && (g.scoreB || 0) > (g.scoreA || 0)) {
            perPlayer[id].wins++;
          }
        }
        if (perPlayer[g.firstServerId]) {
          perPlayer[g.firstServerId].firstServes++;
        }
        if (g.teamA.length === 2) {
          const k = pairKey(g.teamA[0], g.teamA[1]);
          partnerships[k] = (partnerships[k] || 0) + 1;
        }
        if (g.teamB.length === 2) {
          const k = pairKey(g.teamB[0], g.teamB[1]);
          partnerships[k] = (partnerships[k] || 0) + 1;
        }
        for (const x of g.teamA) {
          for (const y of g.teamB) {
            const k = pairKey(x, y);
            matchups[k] = (matchups[k] || 0) + 1;
          }
        }
      }
      for (const id of r.resting || []) {
        if (perPlayer[id]) perPlayer[id].restMatches++;
      }
    }

    const playerStats = players.map((p) => perPlayer[p.id]);
    const playCounts = playerStats.map((s) => s.matchesPlayed);
    const serveCounts = playerStats.map((s) => s.firstServes);

    const minPlay = playCounts.length ? Math.min(...playCounts) : 0;
    const maxPlay = playCounts.length ? Math.max(...playCounts) : 0;
    const minServe = serveCounts.length ? Math.min(...serveCounts) : 0;
    const maxServe = serveCounts.length ? Math.max(...serveCounts) : 0;

    const pairList = [];
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        const k = pairKey(a.id, b.id);
        pairList.push({
          key: k,
          a,
          b,
          together: partnerships[k] || 0,
          against: matchups[k] || 0,
        });
      }
    }

    const togetherCounts = pairList.map((p) => p.together);
    const pairSpread = togetherCounts.length
      ? Math.max(...togetherCounts) - Math.min(...togetherCounts)
      : 0;

    const playSpread = maxPlay - minPlay;
    const serveSpread = maxServe - minServe;

    let fairnessScore = 100;
    if (playSpread > 1) fairnessScore -= (playSpread - 1) * 18;
    else if (
      playSpread === 1 &&
      rounds.length > 0 &&
      (totalGames * (mode === 'doubles' ? 4 : 2)) % players.length === 0
    ) {
      fairnessScore -= 10;
    }
    if (serveSpread > 1) fairnessScore -= (serveSpread - 1) * 12;
    if (mode === 'doubles' && pairSpread > 1) fairnessScore -= (pairSpread - 1) * 6;
    fairnessScore = Math.max(0, Math.min(100, fairnessScore));

    return {
      playerStats,
      pairList,
      totalGames,
      minPlay,
      maxPlay,
      minServe,
      maxServe,
      playSpread,
      serveSpread,
      pairSpread,
      fairnessScore,
      isPerfectPlay: playSpread === 0,
      isPerfectPairs: mode === 'doubles' ? pairSpread === 0 : true,
      isBalancedServes: serveSpread <= 1,
      playerMap,
    };
  }

  function formatMinutesRange(startMin, endMin) {
    const fmt = (m) => {
      const hrs = Math.floor(m / 60);
      const mins = m % 60;
      if (hrs === 0) return `0:${String(mins).padStart(2, '0')}`;
      return `${hrs}:${String(mins).padStart(2, '0')}`;
    };
    return `${fmt(startMin)} – ${fmt(endMin)}`;
  }

  function formatShareText(schedule) {
    const pName = (id) => {
      const p = schedule.players.find((x) => x.id === id);
      return p ? p.name : id;
    };
    const modeLabel = schedule.mode === 'doubles' ? 'Doubles (2v2)' : 'Singles (1v1)';
    const courtLabel = schedule.activeCourts === 1 ? '1 Court' : `${schedule.activeCourts} Courts`;
    const lines = [
      `🏸 Badminton Session Plan (${schedule.timing.totalMinutes} min · ${courtLabel} · ${modeLabel})`,
      `Players (${schedule.players.length}): ${schedule.players.map((p) => p.name).join(', ')}`,
      `${schedule.rounds.length} rounds × ${schedule.timing.roundMinutes} min${schedule.timing.breakMinutes ? ` (+${schedule.timing.breakMinutes}m break)` : ''}`,
      '',
    ];

    for (const r of schedule.rounds) {
      if (schedule.activeCourts === 1) {
        const g = r.games[0];
        const tA = g.teamA.map(pName).join(' & ');
        const tB = g.teamB.map(pName).join(' & ');
        const scoreStr = g.scoreA > 0 || g.scoreB > 0 ? ` [${g.scoreA}-${g.scoreB}]` : '';
        const restStr = r.resting.length ? ` | Rest: ${r.resting.map(pName).join(', ')}` : '';
        lines.push(
          `Match ${r.roundNumber} (${formatMinutesRange(r.startMin, r.endMin)}): ${tA} vs ${tB}${scoreStr} — 🏸 Serve: ${pName(g.firstServerId)}${restStr}`
        );
      } else {
        lines.push(`Round ${r.roundNumber} (${formatMinutesRange(r.startMin, r.endMin)}):`);
        for (const g of r.games) {
          const tA = g.teamA.map(pName).join(' & ');
          const tB = g.teamB.map(pName).join(' & ');
          const scoreStr = g.scoreA > 0 || g.scoreB > 0 ? ` [${g.scoreA}-${g.scoreB}]` : '';
          lines.push(`  Court ${g.courtNumber}: ${tA} vs ${tB}${scoreStr} — 🏸 Serve: ${pName(g.firstServerId)}`);
        }
        if (r.resting.length) {
          lines.push(`  Rest: ${r.resting.map(pName).join(', ')}`);
        }
      }
    }
    lines.push('');
    lines.push('Made with ShuttleSync');
    return lines.join('\n');
  }

  global.ShuttleScheduler = {
    PLAYER_COLORS,
    getInitials,
    getEffectiveCourts,
    computeTiming,
    generateSchedule,
    computeStats,
    formatMinutesRange,
    formatShareText,
  };
})(window);
