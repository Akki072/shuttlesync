/**
 * ShuttleSync Mobile Web App Controller (Multi-Court + Manual Score Edition)
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'shuttlesync_state_v2';
  const S = window.ShuttleScheduler;

  const DEFAULT_NAMES = [
    'Alex', 'Maya', 'Sam', 'Jordan',
    'Priya', 'Liam', 'Chloe', 'Devon',
    'Rohan', 'Elena', 'Noah', 'Zara',
    'Kai', 'Nina', 'Omar', 'Tessa',
  ];

  // ==================== APP STATE ====================
  let state = {
    theme: 'light',
    soundEnabled: true,
    activeTab: 'setup',
    config: {
      courts: 1,
      players: [
        { id: 'p1', name: 'Alex', color: S.PLAYER_COLORS[0] },
        { id: 'p2', name: 'Maya', color: S.PLAYER_COLORS[1] },
        { id: 'p3', name: 'Sam', color: S.PLAYER_COLORS[2] },
        { id: 'p4', name: 'Jordan', color: S.PLAYER_COLORS[3] },
      ],
      mode: 'doubles',
      totalMinutes: 90,
      roundMinutes: 15,
      breakMinutes: 0,
    },
    schedule: null,
    currentRoundIndex: 0,
    selectedCourtIndex: 0,
    timerRemainingSec: 15 * 60,
    timerRunning: false,
  };

  let timerInterval = null;
  let toastTimeout = null;

  // ==================== PERSISTENCE ====================
  function saveState() {
    try {
      const toSave = {
        ...state,
        timerRunning: false,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.config &&
        Array.isArray(parsed.config.players) &&
        parsed.config.players.length >= 2 &&
        parsed.schedule &&
        Array.isArray(parsed.schedule.rounds)
      ) {
        state = {
          ...state,
          ...parsed,
          config: {
            courts: 1,
            ...parsed.config,
          },
          timerRunning: false,
        };
        return true;
      }
    } catch (_) {
      // Ignore corrupt storage
    }
    return false;
  }

  // ==================== AUDIO CHIME ====================
  function playChime(type = 'done') {
    if (!state.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const notes = type === 'done' ? [587.33, 880, 1174.66] : [660, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.2, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.38);
      });
    } catch (_) {}
  }

  // ==================== TOAST ====================
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.classList.remove('show');
    }, 2400);
  }

  // ==================== HELPERS ====================
  function getPlayerById(id) {
    if (!state.schedule) return null;
    return state.schedule.players.find((p) => p.id === id) || null;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTimer(sec) {
    const clamped = Math.max(0, Math.floor(sec));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateHeaderSubtitle() {
    const n = state.config.players.length;
    const mode = state.config.mode === 'doubles' && n >= 4 ? 'doubles' : 'singles';
    const effCourts = S.getEffectiveCourts(state.config.courts, n, mode);
    const modeLabel = mode === 'doubles' ? 'Doubles' : 'Singles';
    const courtLabel = effCourts === 1 ? '1 Court' : `${effCourts} Courts`;
    document.getElementById('headerSubtitle').textContent = `${n} Players · ${courtLabel} · ${state.config.totalMinutes} min · ${modeLabel}`;
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    const isDark = state.theme === 'dark';
    document.getElementById('iconMoon').classList.toggle('hidden', isDark);
    document.getElementById('iconSun').classList.toggle('hidden', !isDark);
  }

  function applySoundIcon() {
    document.getElementById('iconSoundOn').classList.toggle('hidden', !state.soundEnabled);
    document.getElementById('iconSoundOff').classList.toggle('hidden', state.soundEnabled);
  }

  function addPlayersUpTo(targetCount) {
    const cfg = state.config;
    const maxP = 16;
    const goal = Math.min(maxP, targetCount);
    while (cfg.players.length < goal) {
      const usedNames = new Set(cfg.players.map((p) => p.name.toLowerCase()));
      const nextName =
        DEFAULT_NAMES.find((name) => !usedNames.has(name.toLowerCase())) ||
        `Player ${cfg.players.length + 1}`;
      const newId = `p${Date.now().toString(36).slice(-4)}${cfg.players.length}`;
      cfg.players.push({
        id: newId,
        name: nextName,
        color: S.PLAYER_COLORS[cfg.players.length % S.PLAYER_COLORS.length],
      });
    }
  }

  // ==================== NAVIGATION ====================
  function switchTab(tabName) {
    state.activeTab = tabName;
    ['setup', 'live', 'schedule', 'fairness'].forEach((t) => {
      document.getElementById(`view-${t}`).classList.toggle('hidden', t !== tabName);
      document.getElementById(`nav-${t}`).classList.toggle('active', t === tabName);
    });
    document.getElementById('appMain').scrollTop = 0;

    if (tabName === 'live') renderLiveView();
    if (tabName === 'schedule') renderScheduleView();
    if (tabName === 'fairness') renderFairnessView();
    saveState();
  }

  // ==================== SCHEDULE GENERATION ====================
  function buildNewSchedule(seedOverride) {
    stopTimer();
    const cfg = state.config;
    const effectiveMode = cfg.players.length < 4 ? 'singles' : cfg.mode;
    cfg.mode = effectiveMode;

    state.schedule = S.generateSchedule({
      courts: cfg.courts,
      players: cfg.players,
      mode: effectiveMode,
      totalMinutes: cfg.totalMinutes,
      roundMinutes: cfg.roundMinutes,
      breakMinutes: cfg.breakMinutes,
      seed: typeof seedOverride === 'number' ? seedOverride : Math.floor(Math.random() * 1e7),
    });

    state.currentRoundIndex = 0;
    state.selectedCourtIndex = 0;
    const firstRound = state.schedule.rounds[0];
    state.timerRemainingSec = (firstRound ? firstRound.durationMin : cfg.roundMinutes) * 60;

    updateHeaderSubtitle();
    saveState();
  }

  // ==================== SETUP VIEW ====================
  function renderSetupView() {
    const cfg = state.config;
    const effectiveMode = cfg.players.length < 4 ? 'singles' : cfg.mode;
    const perCourt = effectiveMode === 'doubles' ? 4 : 2;
    const effCourts = S.getEffectiveCourts(cfg.courts, cfg.players.length, effectiveMode);

    // Courts chips
    document.getElementById('courtsDisplay').textContent =
      cfg.courts === 1 ? '1 court' : `${cfg.courts} courts`;
    document.querySelectorAll('#courtChips .pill-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.courts) === cfg.courts);
    });

    // Court capacity helper banner if user picked more courts than current players can fill
    const neededForRequested = cfg.courts * perCourt;
    const capBanner = document.getElementById('courtCapacityBanner');
    if (cfg.courts > 1 && cfg.players.length < neededForRequested) {
      const missing = neededForRequested - cfg.players.length;
      capBanner.classList.remove('hidden');
      document.getElementById('courtCapacityText').textContent =
        `Need ${neededForRequested}+ players to fill ${cfg.courts} ${effectiveMode === 'doubles' ? 'Doubles' : 'Singles'} courts (${effCourts} active now).`;
      document.getElementById('btnAutoFillPlayers').textContent = `+ Add ${missing}`;
    } else {
      capBanner.classList.add('hidden');
    }

    // Players list
    const listEl = document.getElementById('setupPlayerList');
    listEl.innerHTML = '';

    cfg.players.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'player-row';

      const initials = S.getInitials(p.name);
      row.innerHTML = `
        <span class="avatar-dot" style="background:${p.color}">${escapeHtml(initials)}</span>
        <input type="text" class="player-input" value="${escapeHtml(p.name)}" maxlength="18" aria-label="Player ${idx + 1} name" data-pid="${p.id}" placeholder="Player ${idx + 1}" />
        ${
          cfg.players.length > 2
            ? `<button type="button" class="player-remove-btn" data-remove="${p.id}" aria-label="Remove ${escapeHtml(p.name)}">&times;</button>`
            : ''
        }
      `;
      listEl.appendChild(row);
    });

    listEl.querySelectorAll('.player-input').forEach((input) => {
      input.addEventListener('input', (e) => {
        const pid = e.target.getAttribute('data-pid');
        const player = cfg.players.find((x) => x.id === pid);
        if (player) {
          player.name = e.target.value;
          const dot = e.target.parentElement.querySelector('.avatar-dot');
          if (dot) dot.textContent = S.getInitials(player.name || '?');
          updateSetupPreview();
          saveState();
        }
      });
    });

    listEl.querySelectorAll('.player-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-remove');
        if (cfg.players.length <= 2) return;
        cfg.players = cfg.players.filter((x) => x.id !== pid);
        if (cfg.players.length < 4 && cfg.mode === 'doubles') {
          cfg.mode = 'singles';
        }
        renderSetupView();
        saveState();
      });
    });

    document.getElementById('btnAddPlayer').disabled = cfg.players.length >= 16;
    const spotsPerRound = effCourts * perCourt;
    const restingCount = Math.max(0, cfg.players.length - spotsPerRound);
    document.getElementById('playerCountHint').textContent =
      restingCount === 0
        ? `${cfg.players.length} players · All on court across ${effCourts} ${effCourts === 1 ? 'court' : 'courts'}`
        : `${cfg.players.length} players · ${spotsPerRound} playing, ${restingCount} resting per round`;

    // Mode toggle
    const doublesBtn = document.getElementById('modeDoubles');
    const singlesBtn = document.getElementById('modeSingles');
    const doublesDisabled = cfg.players.length < 4;
    doublesBtn.disabled = doublesDisabled;
    if (doublesDisabled) cfg.mode = 'singles';
    doublesBtn.classList.toggle('active', cfg.mode === 'doubles');
    singlesBtn.classList.toggle('active', cfg.mode === 'singles');
    document.getElementById('doublesHint').classList.toggle('hidden', !doublesDisabled);

    // Duration controls
    document.getElementById('durationDisplay').textContent = `${cfg.totalMinutes} min`;
    document.getElementById('durationSlider').value = cfg.totalMinutes;
    document.querySelectorAll('#durationChips .pill-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.duration) === cfg.totalMinutes);
    });

    // Round length controls
    document.getElementById('roundDisplay').textContent = `${cfg.roundMinutes} min / round`;
    document.querySelectorAll('#roundChips .pill-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.round) === cfg.roundMinutes);
    });

    // Break controls
    document.getElementById('breakDisplay').textContent =
      cfg.breakMinutes === 0 ? 'None' : `${cfg.breakMinutes} min between rounds`;
    document.querySelectorAll('#breakChips .pill-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.break) === cfg.breakMinutes);
    });

    renderSmartPresets();
    updateSetupPreview();
    updateHeaderSubtitle();
  }

  function renderSmartPresets() {
    const cfg = state.config;
    const box = document.getElementById('smartPresets');
    const row = document.getElementById('smartPresetBtns');
    const effCourts = S.getEffectiveCourts(cfg.courts, cfg.players.length, cfg.mode);

    if (cfg.totalMinutes === 90 && effCourts === 1 && cfg.players.length === 4 && cfg.mode === 'doubles') {
      box.classList.remove('hidden');
      const presets = [
        { label: '6 × 15m (Every combo 2×)', round: 15, brk: 0 },
        { label: '8 × 11m (Equal 2 serves each)', round: 11, brk: 0 },
        { label: '9 × 10m (Every combo 3×)', round: 10, brk: 0 },
      ];
      row.innerHTML = '';
      presets.forEach((pr) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'smart-btn' + (cfg.roundMinutes === pr.round && cfg.breakMinutes === pr.brk ? ' active' : '');
        b.textContent = pr.label;
        b.addEventListener('click', () => {
          cfg.roundMinutes = pr.round;
          cfg.breakMinutes = pr.brk;
          renderSetupView();
          saveState();
        });
        row.appendChild(b);
      });
    } else {
      box.classList.add('hidden');
    }
  }

  function updateSetupPreview() {
    const cfg = state.config;
    const timing = S.computeTiming({
      totalMinutes: cfg.totalMinutes,
      roundMinutes: cfg.roundMinutes,
      breakMinutes: cfg.breakMinutes,
    });

    const n = cfg.players.length;
    const mode = n < 4 ? 'singles' : cfg.mode;
    const perCourt = mode === 'doubles' ? 4 : 2;
    const effCourts = S.getEffectiveCourts(cfg.courts, n, mode);
    const totalMatches = timing.roundCount * effCourts;

    const headline =
      effCourts === 1
        ? `${timing.roundCount} ${timing.roundCount === 1 ? 'match' : 'matches'} · ${timing.roundMinutes} min each`
        : `${timing.roundCount} rounds · ${effCourts} courts (${totalMatches} matches)`;

    let balanceNote = '';
    if (effCourts === 1 && mode === 'doubles' && n === 4) {
      if (timing.roundCount % 3 === 0) {
        balanceNote = `All 3 team combos play ${timing.roundCount / 3}× each`;
      } else if (timing.roundCount % 4 === 0) {
        balanceNote = `Exact ${timing.roundCount / 4} first-serves per player`;
      } else {
        balanceNote = `Balanced partnerships & serves`;
      }
    } else {
      const avgGames = ((totalMatches * perCourt) / n).toFixed(1).replace(/\.0$/, '');
      balanceNote =
        n > effCourts * perCourt
          ? `~${avgGames} games each · balanced courts & rest`
          : `${avgGames} games each · rotating courts & teams`;
    }

    const usedNote =
      timing.leftoverMinutes > 0
        ? `${timing.usedMinutes}/${timing.totalMinutes} min`
        : `Full ${timing.totalMinutes} min used`;

    document.getElementById('previewHeadline').textContent = headline;
    document.getElementById('previewSubline').textContent = `${balanceNote} · ${usedNote}`;
  }

  // ==================== LIVE VIEW ====================
  function renderLiveView() {
    if (!state.schedule || !state.schedule.rounds || !state.schedule.rounds.length) {
      buildNewSchedule();
    }

    const sch = state.schedule;
    const rIdx = Math.max(0, Math.min(state.currentRoundIndex, sch.rounds.length - 1));
    state.currentRoundIndex = rIdx;
    const round = sch.rounds[rIdx];

    const cIdx = Math.max(0, Math.min(state.selectedCourtIndex, round.games.length - 1));
    state.selectedCourtIndex = cIdx;
    const game = round.games[cIdx];
    const isMultiCourt = round.games.length > 1;

    // Header progress
    const roundWord = isMultiCourt ? 'ROUND' : 'MATCH';
    document.getElementById('liveMatchBadge').textContent = `${roundWord} ${round.roundNumber} OF ${sch.rounds.length}`;
    document.getElementById('liveTimeSlot').textContent = S.formatMinutesRange(round.startMin, round.endMin);
    const pct = ((rIdx + 1) / sch.rounds.length) * 100;
    document.getElementById('sessionProgressFill').style.width = `${pct}%`;

    // Multi-court selector pills
    const courtTabsEl = document.getElementById('liveCourtTabs');
    const courtLabelTag = document.getElementById('liveCourtLabelTag');
    if (isMultiCourt) {
      courtTabsEl.classList.remove('hidden');
      courtLabelTag.classList.remove('hidden');
      courtLabelTag.textContent = `COURT ${game.courtNumber}`;
      courtTabsEl.innerHTML = round.games
        .map(
          (g, idx) => `
          <button type="button" class="court-tab-btn ${idx === cIdx ? 'active' : ''}" data-cidx="${idx}" role="tab" aria-selected="${idx === cIdx}">
            <span class="ct-name">Court ${g.courtNumber}</span>
            <span class="ct-score">${g.scoreA} – ${g.scoreB}</span>
          </button>
        `
        )
        .join('');
      courtTabsEl.querySelectorAll('.court-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedCourtIndex = Number(btn.dataset.cidx);
          saveState();
          renderLiveView();
        });
      });
    } else {
      courtTabsEl.classList.add('hidden');
      courtLabelTag.classList.add('hidden');
    }

    const teamANames = game.teamA.map((id) => getPlayerById(id)?.name || id).join(' & ');
    const teamBNames = game.teamB.map((id) => getPlayerById(id)?.name || id).join(' & ');

    document.getElementById('courtTeamALabel').textContent = `Team 1: ${teamANames}`;
    document.getElementById('courtTeamBLabel').textContent = `Team 2: ${teamBNames}`;

    // Serve rule & court side
    const server = getPlayerById(game.firstServerId);
    const receiver = getPlayerById(game.receiverId);
    const servingTeamScore = game.servingTeam === 'A' ? game.scoreA : game.scoreB;
    const isEvenScore = servingTeamScore % 2 === 0;
    const serveBoxText = isEvenScore ? 'Right service court' : 'Left service court';

    document.getElementById('serveTitle').textContent = `${server ? server.name : ''} serves first`;
    document.getElementById('serveSub').textContent = `${serveBoxText}${receiver ? ` → to ${receiver.name}` : ''}`;

    // Render SVG Court
    renderCourtSvg(game, isEvenScore);

    // Resting strip
    const restStrip = document.getElementById('liveRestStrip');
    const restChips = document.getElementById('liveRestChips');
    if (round.resting && round.resting.length > 0) {
      restStrip.classList.remove('hidden');
      restChips.innerHTML = round.resting
        .map((id) => {
          const p = getPlayerById(id);
          if (!p) return '';
          return `<span class="mini-pill"><span class="avatar-dot sm" style="background:${p.color}">${escapeHtml(p.initials)}</span>${escapeHtml(p.name)}</span>`;
        })
        .join('');
    } else {
      restStrip.classList.add('hidden');
    }

    // Manual Scoreboard
    document.getElementById('scoreCardTitle').innerHTML = isMultiCourt
      ? `Court ${game.courtNumber} Score <span class="muted-tag">Type score · 0–30</span>`
      : `Match Score <span class="muted-tag">Type score · 0–30</span>`;
    document.getElementById('scoreTeamAName').textContent = teamANames;
    document.getElementById('scoreTeamBName').textContent = teamBNames;

    const inputA = document.getElementById('inputScoreA');
    const inputB = document.getElementById('inputScoreB');
    if (document.activeElement !== inputA) inputA.value = game.scoreA;
    if (document.activeElement !== inputB) inputB.value = game.scoreB;

    document.getElementById('serviceRuleHint').textContent =
      `Score ${game.scoreA}–${game.scoreB} (${isEvenScore ? 'Even' : 'Odd'}) · ${server ? server.name : 'Server'} on ${serveBoxText}`;

    // All Courts Overview Card (only when >1 court)
    const allCourtsCard = document.getElementById('liveAllCourtsCard');
    const allCourtsList = document.getElementById('liveAllCourtsList');
    if (isMultiCourt) {
      allCourtsCard.classList.remove('hidden');
      allCourtsList.innerHTML = round.games
        .map((g, idx) => {
          const tA = g.teamA.map((id) => getPlayerById(id)?.name || id).join(' & ');
          const tB = g.teamB.map((id) => getPlayerById(id)?.name || id).join(' & ');
          const srv = getPlayerById(g.firstServerId)?.name || '';
          return `
            <div class="mini-court-row ${idx === cIdx ? 'active' : ''}" data-cidx="${idx}">
              <div class="mini-court-info">
                <span class="mini-court-title">Court ${g.courtNumber} · 🏸 ${escapeHtml(srv)}</span>
                <span class="mini-court-teams">${escapeHtml(tA)} vs ${escapeHtml(tB)}</span>
              </div>
              <span class="mini-court-score">${g.scoreA} – ${g.scoreB}</span>
            </div>
          `;
        })
        .join('');
      allCourtsList.querySelectorAll('.mini-court-row').forEach((row) => {
        row.addEventListener('click', () => {
          state.selectedCourtIndex = Number(row.dataset.cidx);
          saveState();
          renderLiveView();
          document.getElementById('appMain').scrollTop = 0;
        });
      });
    } else {
      allCourtsCard.classList.add('hidden');
    }

    // Timer UI
    renderTimerUI();

    // Next Round button label
    const isLast = rIdx >= sch.rounds.length - 1;
    document.getElementById('nextMatchBtnLabel').textContent = isLast
      ? 'Finish Session'
      : isMultiCourt
      ? 'Next Round'
      : 'Next Match';

    // Up Next Card
    const upNextCard = document.getElementById('upNextCard');
    if (!isLast) {
      const next = sch.rounds[rIdx + 1];
      upNextCard.classList.remove('hidden');
      document.getElementById('upNextTime').textContent =
        `${isMultiCourt ? 'Round' : 'Match'} ${next.roundNumber} · ${S.formatMinutesRange(next.startMin, next.endMin)}`;
      document.getElementById('upNextBody').innerHTML = next.games
        .map((ng) => {
          const nA = ng.teamA.map((id) => getPlayerById(id)?.name || id).join(' & ');
          const nB = ng.teamB.map((id) => getPlayerById(id)?.name || id).join(' & ');
          const nSrv = getPlayerById(ng.firstServerId)?.name || '';
          const prefix = isMultiCourt ? `<strong>C${ng.courtNumber}:</strong> ` : '';
          return `
            <div style="margin-bottom:4px;">
              <div>${prefix}${escapeHtml(nA)} <span style="color:var(--text-muted);font-weight:500;">vs</span> ${escapeHtml(nB)}</div>
              <div style="font-size:0.76rem;color:var(--emerald);">🏸 First serve: ${escapeHtml(nSrv)}</div>
            </div>
          `;
        })
        .join('');
    } else {
      upNextCard.classList.remove('hidden');
      document.getElementById('upNextTime').textContent = 'Final Round';
      document.getElementById('upNextBody').innerHTML = `
        <div>Last round of the ${sch.timing.totalMinutes}-minute session!</div>
        <div style="font-size:0.78rem;color:var(--text-muted);">Check the Fairness tab to view everyone's stats.</div>
      `;
    }
  }

  /**
   * Lightweight update when user is actively typing a score so input focus isn't disturbed.
   */
  function updateLiveScoreVisualsOnly() {
    const sch = state.schedule;
    if (!sch) return;
    const round = sch.rounds[state.currentRoundIndex];
    const game = round.games[state.selectedCourtIndex];
    const server = getPlayerById(game.firstServerId);
    const receiver = getPlayerById(game.receiverId);
    const servingTeamScore = game.servingTeam === 'A' ? game.scoreA : game.scoreB;
    const isEvenScore = servingTeamScore % 2 === 0;
    const serveBoxText = isEvenScore ? 'Right service court' : 'Left service court';

    document.getElementById('serveSub').textContent = `${serveBoxText}${receiver ? ` → to ${receiver.name}` : ''}`;
    document.getElementById('serviceRuleHint').textContent =
      `Score ${game.scoreA}–${game.scoreB} (${isEvenScore ? 'Even' : 'Odd'}) · ${server ? server.name : 'Server'} on ${serveBoxText}`;

    renderCourtSvg(game, isEvenScore);

    // Update multi-court tab badge & overview score if multi-court
    if (round.games.length > 1) {
      const tabScore = document.querySelector(`.court-tab-btn[data-cidx="${state.selectedCourtIndex}"] .ct-score`);
      if (tabScore) tabScore.textContent = `${game.scoreA} – ${game.scoreB}`;
      const rowScore = document.querySelector(`.mini-court-row[data-cidx="${state.selectedCourtIndex}"] .mini-court-score`);
      if (rowScore) rowScore.textContent = `${game.scoreA} – ${game.scoreB}`;
    }
  }

  function renderCourtSvg(game, isEvenScore) {
    const wrap = document.getElementById('courtSvgWrap');
    const isDoubles = game.teamA.length === 2;

    const pA0 = getPlayerById(game.teamA[0]);
    const pA1 = game.teamA[1] ? getPlayerById(game.teamA[1]) : null;
    const pB0 = getPlayerById(game.teamB[0]);
    const pB1 = game.teamB[1] ? getPlayerById(game.teamB[1]) : null;

    const nodes = [];
    const positions = {};

    if (isDoubles) {
      const aRightX = isEvenScore ? 105 : 255;
      const aLeftX = isEvenScore ? 255 : 105;
      const bRightX = isEvenScore ? 255 : 105;
      const bLeftX = isEvenScore ? 105 : 255;

      if (pA0) { positions[pA0.id] = { x: aRightX, y: 64 }; nodes.push({ p: pA0, ...positions[pA0.id], team: 'A' }); }
      if (pA1) { positions[pA1.id] = { x: aLeftX, y: 64 }; nodes.push({ p: pA1, ...positions[pA1.id], team: 'A' }); }
      if (pB0) { positions[pB0.id] = { x: bRightX, y: 186 }; nodes.push({ p: pB0, ...positions[pB0.id], team: 'B' }); }
      if (pB1) { positions[pB1.id] = { x: bLeftX, y: 186 }; nodes.push({ p: pB1, ...positions[pB1.id], team: 'B' }); }
    } else {
      const aX = isEvenScore ? 115 : 245;
      const bX = isEvenScore ? 245 : 115;
      if (pA0) { positions[pA0.id] = { x: aX, y: 64 }; nodes.push({ p: pA0, ...positions[pA0.id], team: 'A' }); }
      if (pB0) { positions[pB0.id] = { x: bX, y: 186 }; nodes.push({ p: pB0, ...positions[pB0.id], team: 'B' }); }
    }

    const srvPos = positions[game.firstServerId];
    const rcvPos = positions[game.receiverId];

    let serveBoxRect = '';
    if (srvPos) {
      const bx = srvPos.x < 180 ? 22 : 180;
      const by = srvPos.y < 125 ? 16 : 125;
      serveBoxRect = `<rect x="${bx}" y="${by}" width="158" height="109" fill="#C8F135" fill-opacity="0.12" />`;
    }

    let arrowSvg = '';
    if (srvPos && rcvPos) {
      const dx = rcvPos.x - srvPos.x;
      const dy = rcvPos.y - srvPos.y;
      const dist = Math.hypot(dx, dy) || 1;
      const startOffset = 28;
      const endOffset = 35;
      const x1 = srvPos.x + (dx / dist) * startOffset;
      const y1 = srvPos.y + (dy / dist) * startOffset;
      const x2 = rcvPos.x - (dx / dist) * endOffset;
      const y2 = rcvPos.y - (dy / dist) * endOffset;

      arrowSvg = `
        <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
              stroke="#C8F135" stroke-width="2.6" stroke-dasharray="6 5" stroke-linecap="round"
              marker-end="url(#serveArrow)" />
      `;
    }

    const playersSvg = nodes
      .map(({ p, x, y, team }) => {
        const isSrv = p.id === game.firstServerId;
        const ringColor = isSrv ? '#C8F135' : team === 'A' ? '#34D399' : '#FB8C72';
        const shortName = p.name.length > 10 ? p.name.slice(0, 9) + '…' : p.name;

        return `
          <g transform="translate(${x}, ${y})">
            ${isSrv ? `<circle r="27" fill="#C8F135" fill-opacity="0.22"/>` : ''}
            <circle r="21" fill="${p.color}" stroke="${ringColor}" stroke-width="${isSrv ? '3.5' : '2.5'}"/>
            <text y="5" text-anchor="middle" fill="#FFFFFF" font-size="12.5" font-weight="800" font-family="Plus Jakarta Sans, sans-serif">${escapeHtml(p.initials)}</text>
            ${
              isSrv
                ? `<g transform="translate(17, -17)">
                     <circle r="10.5" fill="#C8F135" stroke="#084C3B" stroke-width="1.5"/>
                     <text y="3.8" text-anchor="middle" font-size="10.5">🏸</text>
                   </g>`
                : ''
            }
            <rect x="-42" y="25" width="84" height="19" rx="9.5" fill="rgba(7, 36, 26, 0.82)"/>
            <text y="38" text-anchor="middle" fill="${isSrv ? '#C8F135' : '#FFFFFF'}" font-size="10.5" font-weight="700" font-family="Plus Jakarta Sans, sans-serif">${escapeHtml(shortName)}</text>
          </g>
        `;
      })
      .join('');

    wrap.innerHTML = `
      <svg viewBox="0 0 360 250" role="img" aria-label="Badminton court showing team sides and server">
        <defs>
          <linearGradient id="courtGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0D765B"/>
            <stop offset="50%" stop-color="#0A644D"/>
            <stop offset="100%" stop-color="#0D765B"/>
          </linearGradient>
          <marker id="serveArrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto">
            <polygon points="0 0.8, 8 4.5, 0 8.2" fill="#C8F135"/>
          </marker>
        </defs>

        <rect x="0" y="0" width="360" height="250" fill="url(#courtGrad)"/>
        ${serveBoxRect}

        <rect x="22" y="16" width="316" height="218" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2"/>
        <line x1="38" y1="16" x2="38" y2="234" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="322" y1="16" x2="322" y2="234" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="22" y1="30" x2="338" y2="30" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="22" y1="220" x2="338" y2="220" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="22" y1="96" x2="338" y2="96" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <line x1="22" y1="154" x2="338" y2="154" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <line x1="180" y1="16" x2="180" y2="96" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <line x1="180" y1="154" x2="180" y2="234" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>

        ${arrowSvg}

        <line x1="14" y1="125" x2="346" y2="125" stroke="#FFFFFF" stroke-width="3" stroke-dasharray="5 3"/>
        <rect x="155" y="116" width="50" height="18" rx="9" fill="#074435" stroke="rgba(255,255,255,0.45)" stroke-width="1"/>
        <text x="180" y="128.5" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="800" letter-spacing="1.2" font-family="Plus Jakarta Sans, sans-serif">NET</text>

        ${playersSvg}
      </svg>
    `;
  }

  // ==================== TIMER CONTROLS ====================
  function renderTimerUI() {
    const round = state.schedule?.rounds[state.currentRoundIndex];
    const totalSec = (round ? round.durationMin : state.config.roundMinutes) * 60;
    const rem = state.timerRemainingSec;
    const pct = totalSec > 0 ? Math.max(0, Math.min(100, (rem / totalSec) * 100)) : 0;
    const ending = rem <= 60;

    const readout = document.getElementById('timerReadout');
    readout.textContent = formatTimer(rem);
    readout.classList.toggle('ending', ending);

    const bar = document.getElementById('timerBarFill');
    bar.style.width = `${pct}%`;
    bar.classList.toggle('ending', ending);

    const btn = document.getElementById('btnTimerToggle');
    btn.classList.toggle('running', state.timerRunning);
    document.getElementById('iconPlay').classList.toggle('hidden', state.timerRunning);
    document.getElementById('iconPause').classList.toggle('hidden', !state.timerRunning);
    const labelUnit = (state.schedule?.activeCourts || 1) > 1 ? 'Round' : 'Match';
    document.getElementById('timerToggleLabel').textContent = state.timerRunning
      ? 'Pause'
      : rem < totalSec && rem > 0
      ? 'Resume'
      : `Start ${labelUnit}`;
  }

  function startTimer() {
    if (state.timerRunning) return;
    if (state.timerRemainingSec <= 0) {
      const r = state.schedule.rounds[state.currentRoundIndex];
      state.timerRemainingSec = (r ? r.durationMin : state.config.roundMinutes) * 60;
    }
    state.timerRunning = true;
    renderTimerUI();
    timerInterval = setInterval(() => {
      state.timerRemainingSec--;
      if (state.timerRemainingSec <= 0) {
        state.timerRemainingSec = 0;
        stopTimer();
        playChime('done');
        showToast(`Round ${state.currentRoundIndex + 1} time is up!`);
      }
      renderTimerUI();
    }, 1000);
  }

  function stopTimer() {
    state.timerRunning = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    renderTimerUI();
  }

  function jumpToRound(roundIdx, courtIdx = 0) {
    if (!state.schedule) return;
    stopTimer();
    const clampedR = Math.max(0, Math.min(roundIdx, state.schedule.rounds.length - 1));
    state.currentRoundIndex = clampedR;
    state.selectedCourtIndex = Math.max(
      0,
      Math.min(courtIdx, state.schedule.rounds[clampedR].games.length - 1)
    );
    state.schedule.rounds.forEach((r, i) => {
      if (i < clampedR) r.status = 'completed';
      else if (i === clampedR) r.status = 'live';
      else if (r.status === 'live') r.status = 'upcoming';
    });
    state.timerRemainingSec = state.schedule.rounds[clampedR].durationMin * 60;
    state.schedule.stats = S.computeStats(
      state.schedule.players,
      state.schedule.rounds,
      state.schedule.mode,
      state.schedule.activeCourts
    );
    saveState();
    switchTab('live');
  }

  function advanceNextRound() {
    if (!state.schedule) return;
    stopTimer();
    const cur = state.schedule.rounds[state.currentRoundIndex];
    if (cur) cur.status = 'completed';

    if (state.currentRoundIndex < state.schedule.rounds.length - 1) {
      state.currentRoundIndex++;
      state.selectedCourtIndex = 0;
      const next = state.schedule.rounds[state.currentRoundIndex];
      next.status = 'live';
      state.timerRemainingSec = next.durationMin * 60;
      playChime('next');
      state.schedule.stats = S.computeStats(
        state.schedule.players,
        state.schedule.rounds,
        state.schedule.mode,
        state.schedule.activeCourts
      );
      saveState();
      renderLiveView();
      showToast(`Now playing ${state.schedule.activeCourts > 1 ? 'Round' : 'Match'} ${next.roundNumber}!`);
    } else {
      state.schedule.stats = S.computeStats(
        state.schedule.players,
        state.schedule.rounds,
        state.schedule.mode,
        state.schedule.activeCourts
      );
      saveState();
      playChime('done');
      showToast('Session complete! Great games 🏸');
      switchTab('fairness');
    }
  }

  // ==================== SCHEDULE VIEW ====================
  function renderScheduleView() {
    if (!state.schedule || !state.schedule.rounds) buildNewSchedule();
    const sch = state.schedule;
    const isMulti = sch.activeCourts > 1;
    const modeLabel = sch.mode === 'doubles' ? 'Doubles' : 'Singles';
    const courtLabel = isMulti ? `${sch.activeCourts} courts` : '1 court';
    document.getElementById('scheduleMeta').textContent =
      `${sch.rounds.length} ${isMulti ? 'rounds' : 'matches'} · ${courtLabel} · ${sch.timing.totalMinutes} min · ${modeLabel}`;

    const container = document.getElementById('matchTimeline');
    container.innerHTML = '';

    const renderTeamLines = (ids, serverId) =>
      ids
        .map((id) => {
          const p = getPlayerById(id);
          if (!p) return '';
          const isSrv = p.id === serverId;
          return `
            <div class="team-player-line">
              <span class="avatar-dot sm" style="background:${p.color}">${escapeHtml(p.initials)}</span>
              <span>${escapeHtml(p.name)}${isSrv ? ' 🏸' : ''}</span>
            </div>
          `;
        })
        .join('');

    sch.rounds.forEach((r, rIdx) => {
      const card = document.createElement('div');
      card.className = `match-card ${r.status}`;

      const statusLabel = r.status === 'live' ? 'Live' : r.status === 'completed' ? 'Done' : 'Up Next';

      const courtsHtml = r.games
        .map((g, cIdx) => {
          const srv = getPlayerById(g.firstServerId);
          const hasScore = g.scoreA > 0 || g.scoreB > 0;
          return `
            <div class="court-sub-block" data-ridx="${rIdx}" data-cidx="${cIdx}">
              ${
                isMulti
                  ? `<div class="court-sub-header">
                       <span class="court-sub-label">Court ${g.courtNumber}</span>
                       <span class="court-sub-score">${hasScore ? `Score: ${g.scoreA} – ${g.scoreB}` : `🏸 ${escapeHtml(srv ? srv.name : '')} serves`}</span>
                     </div>`
                  : ''
              }
              <div class="match-teams-row">
                <div class="team-pill-box">${renderTeamLines(g.teamA, g.firstServerId)}</div>
                <span class="vs-chip">VS</span>
                <div class="team-pill-box team-b">${renderTeamLines(g.teamB, g.firstServerId)}</div>
              </div>
              ${
                !isMulti
                  ? `<div class="match-card-footer">
                       <span class="server-tag">🏸 First serve: ${escapeHtml(srv ? srv.name : '')}</span>
                       ${
                         r.resting.length
                           ? `<span class="rest-inline">Rest: ${r.resting.map((id) => escapeHtml(getPlayerById(id)?.name || id)).join(', ')}</span>`
                           : hasScore
                           ? `<span class="rest-inline">Score: ${g.scoreA} – ${g.scoreB}</span>`
                           : `<span class="rest-inline">${r.durationMin} min</span>`
                       }
                     </div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');

      const multiFooter = isMulti
        ? `<div class="match-card-footer">
             <span class="rest-inline">${
               r.resting.length
                 ? `Rest: ${r.resting.map((id) => escapeHtml(getPlayerById(id)?.name || id)).join(', ')}`
                 : 'All players active'
             }</span>
             <span class="rest-inline">${r.durationMin} min</span>
           </div>`
        : '';

      card.innerHTML = `
        <div class="match-card-top">
          <div class="match-card-meta">
            <span class="match-num-badge">${isMulti ? `Round ${r.roundNumber}` : `Match ${r.roundNumber}`}</span>
            <span class="match-time-txt">${S.formatMinutesRange(r.startMin, r.endMin)}</span>
          </div>
          <span class="status-badge ${r.status}">${statusLabel}</span>
        </div>
        ${courtsHtml}
        ${multiFooter}
      `;

      card.addEventListener('click', (e) => {
        const sub = e.target.closest('.court-sub-block');
        const cIdx = sub ? Number(sub.dataset.cidx) : 0;
        jumpToRound(rIdx, cIdx);
      });
      container.appendChild(card);
    });
  }

  // ==================== FAIRNESS VIEW ====================
  function renderFairnessView() {
    if (!state.schedule || !state.schedule.rounds) buildNewSchedule();
    const sch = state.schedule;
    sch.stats = S.computeStats(sch.players, sch.rounds, sch.mode, sch.activeCourts);
    const st = sch.stats;

    document.getElementById('fairnessPct').textContent = `${st.fairnessScore}%`;
    document.getElementById('fairnessTitle').textContent =
      st.fairnessScore >= 98 ? 'Perfectly Balanced' : st.fairnessScore >= 85 ? 'Highly Balanced' : 'Balanced Rotation';

    const checks = [];
    if (st.isPerfectPlay) {
      checks.push(`✓ Equal play time: everyone plays ${st.maxPlay} matches`);
    } else {
      checks.push(`✓ Play range: ${st.minPlay}–${st.maxPlay} matches per player`);
    }
    if (sch.activeCourts > 1) {
      checks.push(`✓ Rotated across ${sch.activeCourts} courts (${st.totalGames} total matches)`);
    } else if (sch.mode === 'doubles') {
      if (st.isPerfectPairs) {
        const each = st.pairList[0]?.together || 0;
        checks.push(`✓ Every doubles team pair plays ${each}× together`);
      } else {
        checks.push(`✓ Varied partnerships (max spread ${st.pairSpread})`);
      }
    } else {
      checks.push(`✓ Rotated 1v1 matchups across all players`);
    }
    if (st.serveSpread === 0) {
      checks.push(`✓ Exact ${st.maxServe} first-serves for every player`);
    } else {
      checks.push(`✓ First serves balanced (${st.minServe}–${st.maxServe} each)`);
    }

    document.getElementById('fairnessChecks').innerHTML = checks.map((c) => `<li>${escapeHtml(c)}</li>`).join('');
    document.getElementById('fairnessTotalMin').textContent = `${sch.timing.usedMinutes} min · ${sch.activeCourts} ${sch.activeCourts === 1 ? 'court' : 'courts'}`;

    const statsList = document.getElementById('playerStatsList');
    const maxMin = Math.max(1, ...st.playerStats.map((ps) => ps.playMinutes));

    statsList.innerHTML = st.playerStats
      .map((ps) => {
        const pct = Math.round((ps.playMinutes / maxMin) * 100);
        const courtSplit =
          sch.activeCourts > 1
            ? `<span class="stat-chip">${ps.courtCounts.map((cnt, i) => `C${i + 1}:${cnt}`).join(' ')}</span>`
            : '';
        return `
          <div class="stat-row">
            <div class="stat-row-top">
              <div class="stat-player-id">
                <span class="avatar-dot" style="background:${ps.player.color}">${escapeHtml(ps.player.initials)}</span>
                <span>${escapeHtml(ps.player.name)}</span>
              </div>
              <div class="stat-badges">
                <span class="stat-chip">${ps.matchesPlayed} games · ${ps.playMinutes}m</span>
                <span class="stat-chip serve">🏸 ${ps.firstServes} ${ps.firstServes === 1 ? 'serve' : 'serves'}</span>
                ${courtSplit}
                ${ps.restMatches > 0 ? `<span class="stat-chip">${ps.restMatches} rest</span>` : ''}
                ${ps.wins > 0 ? `<span class="stat-chip">${ps.wins}W</span>` : ''}
              </div>
            </div>
            <div class="stat-bar-track">
              <div class="stat-bar-fill" style="width:${pct}%;background:${ps.player.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    document.getElementById('pairingsTitle').textContent =
      sch.mode === 'doubles' ? 'Team Combinations' : 'Head-to-Head Matchups';
    document.getElementById('pairingsSubtitle').textContent =
      sch.mode === 'doubles' ? 'Teammates & opponents' : 'Times faced each other';

    // Show pairs sorted by active pairings first (especially neat for 8–16 players)
    const displayPairs = st.pairList.filter((p) => p.together > 0 || p.against > 0 || sch.players.length <= 6);
    document.getElementById('pairingsGrid').innerHTML = displayPairs
      .map((pair) => {
        return `
          <div class="pair-row">
            <div class="pair-names">
              <span class="avatar-dot sm" style="background:${pair.a.color}">${escapeHtml(pair.a.initials)}</span>
              <span>${escapeHtml(pair.a.name)}</span>
              <span style="color:var(--text-muted);font-weight:500;">&amp;</span>
              <span class="avatar-dot sm" style="background:${pair.b.color}">${escapeHtml(pair.b.initials)}</span>
              <span>${escapeHtml(pair.b.name)}</span>
            </div>
            <div class="pair-counts">
              ${sch.mode === 'doubles' ? `<span class="pair-pill">${pair.together}× team</span>` : ''}
              <span class="pair-pill vs">${pair.against}× vs</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('btnThemeToggle').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      saveState();
    });

    document.getElementById('btnSoundToggle').addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      applySoundIcon();
      if (state.soundEnabled) playChime('next');
      showToast(state.soundEnabled ? 'Timer chime on' : 'Timer chime muted');
      saveState();
    });

    // Courts chips
    document.querySelectorAll('#courtChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.courts = Number(chip.dataset.courts);
        renderSetupView();
        saveState();
      });
    });

    // Auto-fill players helper for multi-court
    document.getElementById('btnAutoFillPlayers').addEventListener('click', () => {
      const perCourt = state.config.mode === 'doubles' && state.config.players.length >= 4 ? 4 : state.config.mode === 'doubles' ? 4 : 2;
      addPlayersUpTo(state.config.courts * perCourt);
      renderSetupView();
      saveState();
    });

    // Add single player
    document.getElementById('btnAddPlayer').addEventListener('click', () => {
      if (state.config.players.length >= 16) return;
      addPlayersUpTo(state.config.players.length + 1);
      if (state.config.players.length === 4) state.config.mode = 'doubles';
      renderSetupView();
      saveState();
    });

    document.getElementById('modeDoubles').addEventListener('click', () => {
      if (state.config.players.length < 4) return;
      state.config.mode = 'doubles';
      renderSetupView();
      saveState();
    });
    document.getElementById('modeSingles').addEventListener('click', () => {
      state.config.mode = 'singles';
      renderSetupView();
      saveState();
    });

    document.querySelectorAll('#durationChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.totalMinutes = Number(chip.dataset.duration);
        renderSetupView();
        saveState();
      });
    });
    document.getElementById('durationSlider').addEventListener('input', (e) => {
      state.config.totalMinutes = Number(e.target.value);
      renderSetupView();
      saveState();
    });

    document.querySelectorAll('#roundChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.roundMinutes = Number(chip.dataset.round);
        renderSetupView();
        saveState();
      });
    });

    document.querySelectorAll('#breakChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.breakMinutes = Number(chip.dataset.break);
        renderSetupView();
        saveState();
      });
    });

    document.getElementById('btnGenerateSchedule').addEventListener('click', () => {
      state.config.players.forEach((p, idx) => {
        if (!p.name || !p.name.trim()) p.name = `Player ${idx + 1}`;
        else p.name = p.name.trim();
      });
      buildNewSchedule();
      const sch = state.schedule;
      const msg =
        sch.activeCourts > 1
          ? `Fair ${sch.rounds.length}-round schedule across ${sch.activeCourts} courts ready!`
          : `Fair ${sch.rounds.length}-match schedule ready!`;
      showToast(msg);
      switchTab('live');
    });

    // Live: Cycle starting server for active court
    document.getElementById('btnCycleServer').addEventListener('click', () => {
      if (!state.schedule) return;
      const round = state.schedule.rounds[state.currentRoundIndex];
      const g = round.games[state.selectedCourtIndex];
      const active = [...g.teamA, ...g.teamB];
      const pos = active.indexOf(g.firstServerId);
      const nextSrv = active[(pos + 1) % active.length];
      g.firstServerId = nextSrv;
      g.servingTeam = g.teamA.includes(nextSrv) ? 'A' : 'B';
      const opp = g.servingTeam === 'A' ? g.teamB : g.teamA;
      g.receiverId = opp[0];

      if (g.servingTeam === 'A' && g.teamA.length === 2 && g.teamA[1] === nextSrv) {
        g.teamA = [g.teamA[1], g.teamA[0]];
      }
      if (g.servingTeam === 'B' && g.teamB.length === 2 && g.teamB[1] === nextSrv) {
        g.teamB = [g.teamB[1], g.teamB[0]];
      }

      state.schedule.stats = S.computeStats(
        state.schedule.players,
        state.schedule.rounds,
        state.schedule.mode,
        state.schedule.activeCourts
      );
      saveState();
      renderLiveView();
    });

    // Live: Timer
    document.getElementById('btnTimerToggle').addEventListener('click', () => {
      if (state.timerRunning) stopTimer();
      else startTimer();
    });
    document.getElementById('btnTimerReset').addEventListener('click', () => {
      stopTimer();
      const r = state.schedule?.rounds[state.currentRoundIndex];
      state.timerRemainingSec = (r ? r.durationMin : state.config.roundMinutes) * 60;
      renderTimerUI();
      saveState();
    });
    document.getElementById('btnTimerPlus1').addEventListener('click', () => {
      state.timerRemainingSec += 60;
      renderTimerUI();
      saveState();
    });
    document.getElementById('btnNextMatch').addEventListener('click', advanceNextRound);

    // Live: Manual Score Input (Team A & Team B)
    const bindScoreInput = (inputEl, teamKey) => {
      inputEl.addEventListener('focus', () => {
        inputEl.select();
      });
      inputEl.addEventListener('input', () => {
        if (!state.schedule) return;
        const round = state.schedule.rounds[state.currentRoundIndex];
        const game = round.games[state.selectedCourtIndex];
        const raw = inputEl.value.trim();
        let num = raw === '' ? 0 : parseInt(raw, 10);
        if (Number.isNaN(num)) num = 0;
        if (num < 0) num = 0;
        if (num > 30) {
          num = 30;
          inputEl.value = '30';
        }
        if (teamKey === 'A') game.scoreA = num;
        else game.scoreB = num;
        saveState();
        updateLiveScoreVisualsOnly();
      });
      inputEl.addEventListener('blur', () => {
        if (!state.schedule) return;
        const round = state.schedule.rounds[state.currentRoundIndex];
        const game = round.games[state.selectedCourtIndex];
        const val = teamKey === 'A' ? game.scoreA : game.scoreB;
        inputEl.value = String(val);
      });
    };

    bindScoreInput(document.getElementById('inputScoreA'), 'A');
    bindScoreInput(document.getElementById('inputScoreB'), 'B');

    document.getElementById('btnResetScore').addEventListener('click', () => {
      if (!state.schedule) return;
      const round = state.schedule.rounds[state.currentRoundIndex];
      const game = round.games[state.selectedCourtIndex];
      game.scoreA = 0;
      game.scoreB = 0;
      document.getElementById('inputScoreA').value = '0';
      document.getElementById('inputScoreB').value = '0';
      saveState();
      updateLiveScoreVisualsOnly();
    });

    // Schedule: Shuffle & Copy
    document.getElementById('btnShuffleSchedule').addEventListener('click', () => {
      buildNewSchedule();
      renderScheduleView();
      showToast('Shuffled rotation — still fair across courts!');
    });
    document.getElementById('btnShareSchedule').addEventListener('click', async () => {
      if (!state.schedule) return;
      const text = S.formatShareText(state.schedule);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          showToast('Schedule copied! Paste in WhatsApp or chat.');
        } else {
          throw new Error('Clipboard unavailable');
        }
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast('Schedule copied to clipboard!');
      }
    });
  }

  // ==================== INIT ====================
  function init() {
    const restored = loadState();
    if (!restored || !state.schedule) {
      buildNewSchedule(424242);
      state.activeTab = 'setup';
    }
    applyTheme();
    applySoundIcon();
    bindEvents();
    renderSetupView();
    switchTab(state.activeTab || 'setup');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
