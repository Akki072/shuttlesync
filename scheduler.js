/**
 * ShuttleSync Fair Badminton Scheduler Engine
 * Generates balanced match rotations, team combinations, court sides,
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
   * Compute timing breakdown given totalMinutes, roundMinutes (or matchCount), breakMinutes.
   */
  function computeTiming({ totalMinutes, roundMinutes, breakMinutes = 0 }) {
    const total = Math.max(15, Math.min(360, Number(totalMinutes) || 90));
    const brk = Math.max(0, Math.min(10, Number(breakMinutes) || 0));
    const round = Math.max(5, Math.min(total, Number(roundMinutes) || 15));

    // Fit as many full rounds (+ breaks between them) as possible into totalMinutes
    let matchCount = Math.floor((total + brk) / (round + brk));
    if (matchCount < 1) matchCount = 1;

    const slots = [];
    let cursor = 0;
    for (let i = 0; i < matchCount; i++) {
      const startMin = cursor;
      const endMin = Math.min(total, startMin + round);
      slots.push({
        matchNumber: i + 1,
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
      matchCount,
      slots,
      usedMinutes,
      leftoverMinutes,
    };
  }

  /**
   * Generate a complete, maximally fair badminton schedule.
   * @param {Object} config
   * @param {Array<{id:string, name:string, color?:string}>} config.players
   * @param {'doubles'|'singles'} config.mode
   * @param {number} config.totalMinutes
   * @param {number} config.roundMinutes
   * @param {number} [config.breakMinutes=0]
   * @param {number} [config.seed]
   */
  function generateSchedule(config) {
    const players = (config.players || []).map((p, idx) => ({
      id: p.id || `p${idx + 1}`,
      name: (p.name || `Player ${idx + 1}`).trim() || `Player ${idx + 1}`,
      initials: getInitials(p.name || `P${idx + 1}`),
      color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
    }));

    const mode = config.mode === 'singles' || players.length < 4 ? 'singles' : 'doubles';
    const seed = typeof config.seed === 'number' ? config.seed : Date.now() & 0xfffffff;
    const rand = seededRandom(seed);

    const timing = computeTiming({
      totalMinutes: config.totalMinutes,
      roundMinutes: config.roundMinutes,
      breakMinutes: config.breakMinutes || 0,
    });

    const n = players.length;
    if (n < 2) {
      return {
        seed,
        mode,
        players,
        timing,
        matches: [],
        stats: computeStats(players, [], mode),
      };
    }

    const slots = timing.slots;
    const matches = [];

    // Tracking matrices for fairness optimization
    const gamesPlayed = Object.fromEntries(players.map((p) => [p.id, 0]));
    const firstServes = Object.fromEntries(players.map((p) => [p.id, 0]));
    const sideACount = Object.fromEntries(players.map((p) => [p.id, 0]));
    const restStreak = Object.fromEntries(players.map((p) => [p.id, 0]));
    const playStreak = Object.fromEntries(players.map((p) => [p.id, 0]));
    const partnerCounts = {};
    const opponentCounts = {};
    let lastServerId = null;

    function getPartnerCount(a, b) {
      return partnerCounts[pairKey(a, b)] || 0;
    }
    function incPartnerCount(a, b) {
      const k = pairKey(a, b);
      partnerCounts[k] = (partnerCounts[k] || 0) + 1;
    }
    function getOpponentCount(a, b) {
      return opponentCounts[pairKey(a, b)] || 0;
    }
    function incOpponentCount(a, b) {
      const k = pairKey(a, b);
      opponentCounts[k] = (opponentCounts[k] || 0) + 1;
    }

    // Special exact cycle for 4-player doubles: 3 unique combinations
    const playerOrder = shuffleArray(players, rand);
    const fourPlayerCombos =
      mode === 'doubles' && n === 4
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

    // Special exact round-robin for singles (all unique pairs cycled cleanly)
    let singlesDeck = [];
    if (mode === 'singles') {
      const allPairs = [];
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          allPairs.push([playerOrder[i].id, playerOrder[j].id]);
        }
      }
      singlesDeck = shuffleArray(allPairs, rand);
    }

    // Randomized tie-breaker priority per player
    const tieOrder = {};
    shuffleArray(players, rand).forEach((p, i) => {
      tieOrder[p.id] = i;
    });

    for (let mIdx = 0; mIdx < slots.length; mIdx++) {
      const slot = slots[mIdx];
      let teamA = [];
      let teamB = [];
      let resting = [];

      if (mode === 'doubles' && n === 4) {
        // Exact 3-combination cycle guarantees 100% balanced partnerships & opponents
        const base = fourPlayerCombos[mIdx % 3];
        const cycleNum = Math.floor(mIdx / 3);
        // Flip court sides on repeat cycles so players get equal North/South court exposure
        if (cycleNum % 2 === 1) {
          teamA = base.teamB.slice();
          teamB = base.teamA.slice();
        } else {
          teamA = base.teamA.slice();
          teamB = base.teamB.slice();
        }
        resting = [];
      } else if (mode === 'doubles' && n > 4) {
        // Pick 4 active players with lowest gamesPlayed, preferring those who rested most recently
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

        const active = sorted.slice(0, 4).map((p) => p.id);
        resting = sorted.slice(4).map((p) => p.id);

        // Evaluate all 3 possible 2v2 partitions of active[0..3]
        const candidates = [
          { a: [active[0], active[1]], b: [active[2], active[3]] },
          { a: [active[0], active[2]], b: [active[1], active[3]] },
          { a: [active[0], active[3]], b: [active[1], active[2]] },
        ];

        let best = candidates[0];
        let bestScore = Infinity;

        for (const cand of candidates) {
          const pCountA = getPartnerCount(cand.a[0], cand.a[1]);
          const pCountB = getPartnerCount(cand.b[0], cand.b[1]);
          const maxPartner = Math.max(pCountA, pCountB);

          let oppSum = 0;
          let maxOpp = 0;
          for (const x of cand.a) {
            for (const y of cand.b) {
              const oc = getOpponentCount(x, y);
              oppSum += oc;
              if (oc > maxOpp) maxOpp = oc;
            }
          }

          // Balance side A vs side B counts
          const sideImbalance = Math.abs(
            sideACount[cand.a[0]] + sideACount[cand.a[1]] - (sideACount[cand.b[0]] + sideACount[cand.b[1]])
          );

          const score =
            maxPartner * 100 +
            (pCountA + pCountB) * 35 +
            maxOpp * 12 +
            oppSum * 4 +
            sideImbalance * 1.5 +
            rand() * 0.5;

          if (score < bestScore) {
            bestScore = score;
            best = cand;
          }
        }

        // Orient sides to equalize court-side exposure
        const aSideTotal = sideACount[best.a[0]] + sideACount[best.a[1]];
        const bSideTotal = sideACount[best.b[0]] + sideACount[best.b[1]];
        if (aSideTotal > bSideTotal) {
          teamA = best.b.slice();
          teamB = best.a.slice();
        } else {
          teamA = best.a.slice();
          teamB = best.b.slice();
        }
      } else {
        // Singles (1v1) for 2..8 players
        if (n === 2) {
          const flip = mIdx % 2 === 1;
          teamA = [playerOrder[flip ? 1 : 0].id];
          teamB = [playerOrder[flip ? 0 : 1].id];
          resting = [];
        } else {
          // Pick 2 active players minimizing gamesPlayed and opponent repeats
          const sorted = players.slice().sort((a, b) => {
            if (gamesPlayed[a.id] !== gamesPlayed[b.id]) {
              return gamesPlayed[a.id] - gamesPlayed[b.id];
            }
            if (restStreak[a.id] !== restStreak[b.id]) {
              return restStreak[b.id] - restStreak[a.id];
            }
            return tieOrder[a.id] - tieOrder[b.id];
          });

          // Search pairs among top candidates (all players with min gamesPlayed or min+1)
          const minGames = gamesPlayed[sorted[0].id];
          const pool = sorted.filter((p) => gamesPlayed[p.id] <= minGames + 1);
          let bestPair = [sorted[0].id, sorted[1].id];
          let bestScore = Infinity;

          for (let i = 0; i < pool.length; i++) {
            for (let j = i + 1; j < pool.length; j++) {
              const idA = pool[i].id;
              const idB = pool[j].id;
              const oppC = getOpponentCount(idA, idB);
              const gpSum = gamesPlayed[idA] + gamesPlayed[idB];
              const streakPen = (playStreak[idA] + playStreak[idB]) * 2;
              const restBonus = (restStreak[idA] + restStreak[idB]) * 3;
              const score = gpSum * 50 + oppC * 30 + streakPen - restBonus + rand() * 0.5;
              if (score < bestScore) {
                bestScore = score;
                bestPair = [idA, idB];
              }
            }
          }

          if (sideACount[bestPair[0]] > sideACount[bestPair[1]]) {
            teamA = [bestPair[1]];
            teamB = [bestPair[0]];
          } else {
            teamA = [bestPair[0]];
            teamB = [bestPair[1]];
          }
          const activeSet = new Set([...teamA, ...teamB]);
          resting = players.filter((p) => !activeSet.has(p.id)).map((p) => p.id);
        }
      }

      const activeIds = [...teamA, ...teamB];

      // Pick the first server among active players with lowest firstServes count,
      // avoiding back-to-back first serves when possible.
      const serverCandidates = activeIds.slice().sort((a, b) => {
        if (firstServes[a] !== firstServes[b]) {
          return firstServes[a] - firstServes[b];
        }
        const aWasLast = a === lastServerId ? 1 : 0;
        const bWasLast = b === lastServerId ? 1 : 0;
        if (aWasLast !== bWasLast) return aWasLast - bWasLast;
        return tieOrder[a] - tieOrder[b];
      });
      const firstServerId = serverCandidates[0];
      const servingTeam = teamA.includes(firstServerId) ? 'A' : 'B';

      // Pick the initial receiver diagonally across (or opponent in singles)
      const oppTeam = servingTeam === 'A' ? teamB : teamA;
      const receiverId = oppTeam[mIdx % oppTeam.length];

      // Order team arrays so firstServer is in right-hand service court position [0]
      if (servingTeam === 'A' && teamA.length === 2 && teamA[1] === firstServerId) {
        teamA = [teamA[1], teamA[0]];
      }
      if (servingTeam === 'B' && teamB.length === 2 && teamB[1] === firstServerId) {
        teamB = [teamB[1], teamB[0]];
      }
      // Put receiver in diagonal right-hand service court position [0]
      if (servingTeam === 'A' && teamB.length === 2 && teamB[1] === receiverId) {
        teamB = [teamB[1], teamB[0]];
      }
      if (servingTeam === 'B' && teamA.length === 2 && teamA[1] === receiverId) {
        teamA = [teamA[1], teamA[0]];
      }

      // Also designate who serves first for the other team (nice detail for players)
      const secondServerTeam = servingTeam === 'A' ? teamB : teamA;
      const secondServerId = secondServerTeam
        .slice()
        .sort((a, b) => firstServes[a] - firstServes[b] || tieOrder[a] - tieOrder[b])[0];

      // Update trackers
      firstServes[firstServerId]++;
      lastServerId = firstServerId;

      for (const id of activeIds) {
        gamesPlayed[id]++;
        playStreak[id]++;
        restStreak[id] = 0;
      }
      for (const id of resting) {
        restStreak[id]++;
        playStreak[id] = 0;
      }
      for (const id of teamA) {
        sideACount[id]++;
      }
      if (teamA.length === 2) incPartnerCount(teamA[0], teamA[1]);
      if (teamB.length === 2) incPartnerCount(teamB[0], teamB[1]);
      for (const x of teamA) {
        for (const y of teamB) {
          incOpponentCount(x, y);
        }
      }

      matches.push({
        id: `m${slot.matchNumber}`,
        matchNumber: slot.matchNumber,
        startMin: slot.startMin,
        endMin: slot.endMin,
        durationMin: slot.durationMin,
        teamA,
        teamB,
        resting,
        firstServerId,
        servingTeam,
        receiverId,
        secondServerId,
        scoreA: 0,
        scoreB: 0,
        status: mIdx === 0 ? 'live' : 'upcoming', // 'upcoming' | 'live' | 'completed'
      });
    }

    const stats = computeStats(players, matches, mode);

    return {
      seed,
      mode,
      players,
      timing,
      matches,
      stats,
    };
  }

  /**
   * Compute full fairness metrics & partnership breakdown from a schedule.
   */
  function computeStats(players, matches, mode) {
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
      };
    }

    const partnerships = {};
    const matchups = {};

    for (const m of matches) {
      for (const id of m.teamA) {
        if (!perPlayer[id]) continue;
        perPlayer[id].matchesPlayed++;
        perPlayer[id].playMinutes += m.durationMin;
        perPlayer[id].sideA++;
        perPlayer[id].pointsFor += m.scoreA || 0;
        if (m.status === 'completed' && (m.scoreA || 0) > (m.scoreB || 0)) {
          perPlayer[id].wins++;
        }
      }
      for (const id of m.teamB) {
        if (!perPlayer[id]) continue;
        perPlayer[id].matchesPlayed++;
        perPlayer[id].playMinutes += m.durationMin;
        perPlayer[id].sideB++;
        perPlayer[id].pointsFor += m.scoreB || 0;
        if (m.status === 'completed' && (m.scoreB || 0) > (m.scoreA || 0)) {
          perPlayer[id].wins++;
        }
      }
      for (const id of m.resting || []) {
        if (perPlayer[id]) perPlayer[id].restMatches++;
      }
      if (perPlayer[m.firstServerId]) {
        perPlayer[m.firstServerId].firstServes++;
      }

      if (m.teamA.length === 2) {
        const k = pairKey(m.teamA[0], m.teamA[1]);
        partnerships[k] = (partnerships[k] || 0) + 1;
      }
      if (m.teamB.length === 2) {
        const k = pairKey(m.teamB[0], m.teamB[1]);
        partnerships[k] = (partnerships[k] || 0) + 1;
      }
      for (const x of m.teamA) {
        for (const y of m.teamB) {
          const k = pairKey(x, y);
          matchups[k] = (matchups[k] || 0) + 1;
        }
      }
    }

    const playerStats = players.map((p) => perPlayer[p.id]);
    const playCounts = playerStats.map((s) => s.matchesPlayed);
    const serveCounts = playerStats.map((s) => s.firstServes);

    const minPlay = playCounts.length ? Math.min(...playCounts) : 0;
    const maxPlay = playCounts.length ? Math.max(...playCounts) : 0;
    const minServe = serveCounts.length ? Math.min(...serveCounts) : 0;
    const maxServe = serveCounts.length ? Math.max(...serveCounts) : 0;

    // Build complete list of all possible pairs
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

    // Fairness score out of 100
    let fairnessScore = 100;
    if (playSpread > 1) fairnessScore -= (playSpread - 1) * 18;
    else if (playSpread === 1 && matches.length > 0 && (matches.length * (mode === 'doubles' ? 4 : 2)) % players.length === 0) {
      fairnessScore -= 10;
    }
    if (serveSpread > 1) fairnessScore -= (serveSpread - 1) * 12;
    if (mode === 'doubles' && pairSpread > 1) fairnessScore -= (pairSpread - 1) * 8;
    fairnessScore = Math.max(0, Math.min(100, fairnessScore));

    const isPerfectPlay = playSpread === 0;
    const isPerfectPairs = mode === 'doubles' ? pairSpread === 0 : true;
    const isBalancedServes = serveSpread <= 1;

    return {
      playerStats,
      pairList,
      minPlay,
      maxPlay,
      minServe,
      maxServe,
      playSpread,
      serveSpread,
      pairSpread,
      fairnessScore,
      isPerfectPlay,
      isPerfectPairs,
      isBalancedServes,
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

  /**
   * Format schedule as clean plain text for WhatsApp / SMS sharing.
   */
  function formatShareText(schedule) {
    const pName = (id) => {
      const p = schedule.players.find((x) => x.id === id);
      return p ? p.name : id;
    };
    const modeLabel = schedule.mode === 'doubles' ? 'Doubles (2v2)' : 'Singles (1v1)';
    const lines = [
      `🏸 Badminton Session Plan (${schedule.timing.totalMinutes} min · ${modeLabel})`,
      `Players: ${schedule.players.map((p) => p.name).join(', ')}`,
      `${schedule.matches.length} matches × ${schedule.timing.roundMinutes} min${schedule.timing.breakMinutes ? ` (+${schedule.timing.breakMinutes}m break)` : ''}`,
      '',
    ];
    for (const m of schedule.matches) {
      const tA = m.teamA.map(pName).join(' & ');
      const tB = m.teamB.map(pName).join(' & ');
      const restStr = m.resting && m.resting.length ? ` | Rest: ${m.resting.map(pName).join(', ')}` : '';
      lines.push(
        `Match ${m.matchNumber} (${formatMinutesRange(m.startMin, m.endMin)}): ${tA} vs ${tB} — 🏸 Serve: ${pName(m.firstServerId)}${restStr}`
      );
    }
    lines.push('');
    lines.push('Made with ShuttleSync');
    return lines.join('\n');
  }

  global.ShuttleScheduler = {
    PLAYER_COLORS,
    getInitials,
    computeTiming,
    generateSchedule,
    computeStats,
    formatMinutesRange,
    formatShareText,
  };
})(window);
