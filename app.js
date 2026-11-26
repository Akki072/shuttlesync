/**
 * ShuttleSync Mobile Web App Controller
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'shuttlesync_state_v1';
  const S = window.ShuttleScheduler;

  const DEFAULT_NAMES = ['Alex', 'Maya', 'Sam', 'Jordan', 'Priya', 'Liam', 'Chloe', 'Devon'];

  // ==================== APP STATE ====================
  let state = {
    theme: 'light',
    soundEnabled: true,
    activeTab: 'setup',
    config: {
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
    currentMatchIndex: 0,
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
      if (parsed && parsed.config && Array.isArray(parsed.config.players) && parsed.config.players.length >= 2) {
        state = {
          ...state,
          ...parsed,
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
    } catch (_) {
      // AudioContext may be blocked before gesture
    }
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
    const modeLabel = state.config.mode === 'doubles' && n >= 4 ? 'Doubles' : 'Singles';
    document.getElementById('headerSubtitle').textContent = `${n} Players · ${state.config.totalMinutes} min · ${modeLabel}`;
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
      players: cfg.players,
      mode: effectiveMode,
      totalMinutes: cfg.totalMinutes,
      roundMinutes: cfg.roundMinutes,
      breakMinutes: cfg.breakMinutes,
      seed: typeof seedOverride === 'number' ? seedOverride : Math.floor(Math.random() * 1e7),
    });

    state.currentMatchIndex = 0;
    const firstMatch = state.schedule.matches[0];
    state.timerRemainingSec = (firstMatch ? firstMatch.durationMin : cfg.roundMinutes) * 60;

    updateHeaderSubtitle();
    saveState();
  }

  // ==================== SETUP VIEW ====================
  function renderSetupView() {
    const cfg = state.config;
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

    // Bind player name inputs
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

    // Bind remove buttons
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

    document.getElementById('btnAddPlayer').disabled = cfg.players.length >= 8;
    document.getElementById('playerCountHint').textContent =
      cfg.players.length === 4 && cfg.mode === 'doubles'
        ? '4 players · All on court every match'
        : `${cfg.players.length} players · Auto-rotating on 1 court`;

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
    document.getElementById('roundDisplay').textContent = `${cfg.roundMinutes} min / match`;
    document.querySelectorAll('#roundChips .pill-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.round) === cfg.roundMinutes);
    });

    // Break controls
    document.getElementById('breakDisplay').textContent =
      cfg.breakMinutes === 0 ? 'None' : `${cfg.breakMinutes} min between matches`;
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

    // Offer helpful presets tailored to 4 players & 90 min (or general 90 min)
    if (cfg.totalMinutes === 90 && cfg.players.length === 4 && cfg.mode === 'doubles') {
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
    const headline = `${timing.matchCount} ${timing.matchCount === 1 ? 'match' : 'matches'} · ${timing.roundMinutes} min each`;

    let balanceNote = '';
    if (mode === 'doubles' && n === 4) {
      if (timing.matchCount % 3 === 0) {
        balanceNote = `All 3 team combos play ${timing.matchCount / 3}× each`;
      } else if (timing.matchCount % 4 === 0) {
        balanceNote = `Exact ${timing.matchCount / 4} first-serves per player`;
      } else {
        balanceNote = `Balanced partnerships & serves`;
      }
    } else if (n > perCourt) {
      const avgGames = ((timing.matchCount * perCourt) / n).toFixed(1).replace(/\.0$/, '');
      balanceNote = `~${avgGames} matches each · fair rest rotation`;
    } else {
      balanceNote = `Alternating first serves every game`;
    }

    const usedNote =
      timing.leftoverMinutes > 0
        ? `${timing.usedMinutes}/${timing.totalMinutes} min (${timing.leftoverMinutes}m buffer)`
        : `Full ${timing.totalMinutes} min used`;

    document.getElementById('previewHeadline').textContent = headline;
    document.getElementById('previewSubline').textContent = `${balanceNote} · ${usedNote}`;
  }

  // ==================== LIVE VIEW ====================
  function renderLiveView() {
    if (!state.schedule || !state.schedule.matches.length) {
      buildNewSchedule();
    }

    const sch = state.schedule;
    const idx = Math.max(0, Math.min(state.currentMatchIndex, sch.matches.length - 1));
    state.currentMatchIndex = idx;
    const match = sch.matches[idx];

    // Header progress
    document.getElementById('liveMatchBadge').textContent = `MATCH ${match.matchNumber} OF ${sch.matches.length}`;
    document.getElementById('liveTimeSlot').textContent = S.formatMinutesRange(match.startMin, match.endMin);
    const pct = ((idx + 1) / sch.matches.length) * 100;
    document.getElementById('sessionProgressFill').style.width = `${pct}%`;

    const teamANames = match.teamA.map((id) => getPlayerById(id)?.name || id).join(' & ');
    const teamBNames = match.teamB.map((id) => getPlayerById(id)?.name || id).join(' & ');

    document.getElementById('courtTeamALabel').textContent = `Team 1: ${teamANames}`;
    document.getElementById('courtTeamBLabel').textContent = `Team 2: ${teamBNames}`;

    // Determine active server & court side based on badminton score rules
    const server = getPlayerById(match.firstServerId);
    const receiver = getPlayerById(match.receiverId);
    const servingTeamScore = match.servingTeam === 'A' ? match.scoreA : match.scoreB;
    const isEvenScore = servingTeamScore % 2 === 0;
    const serveBoxText = isEvenScore ? 'Right service court' : 'Left service court';

    document.getElementById('serveTitle').textContent = `${server ? server.name : ''} serves first`;
    document.getElementById('serveSub').textContent = `${serveBoxText}${receiver ? ` → to ${receiver.name}` : ''}`;

    // Render SVG Badminton Court
    renderCourtSvg(match, isEvenScore);

    // Resting strip
    const restStrip = document.getElementById('liveRestStrip');
    const restChips = document.getElementById('liveRestChips');
    if (match.resting && match.resting.length > 0) {
      restStrip.classList.remove('hidden');
      restChips.innerHTML = match.resting
        .map((id) => {
          const p = getPlayerById(id);
          if (!p) return '';
          return `<span class="mini-pill"><span class="avatar-dot sm" style="background:${p.color}">${escapeHtml(p.initials)}</span>${escapeHtml(p.name)}</span>`;
        })
        .join('');
    } else {
      restStrip.classList.add('hidden');
    }

    // Scoreboard
    document.getElementById('scoreTeamAName').textContent = teamANames;
    document.getElementById('scoreTeamBName').textContent = teamBNames;
    document.getElementById('scoreAVal').textContent = match.scoreA;
    document.getElementById('scoreBVal').textContent = match.scoreB;
    document.getElementById('serviceRuleHint').textContent =
      `Score ${match.scoreA}–${match.scoreB} (${isEvenScore ? 'Even' : 'Odd'}) · ${server ? server.name : 'Server'} on ${serveBoxText}`;

    // Timer UI
    renderTimerUI();

    // Next Match Button Label
    const isLast = idx >= sch.matches.length - 1;
    document.getElementById('nextMatchBtnLabel').textContent = isLast ? 'Finish Session' : 'Next Match';

    // Up Next Card
    const upNextCard = document.getElementById('upNextCard');
    if (!isLast) {
      const next = sch.matches[idx + 1];
      const nextA = next.teamA.map((id) => getPlayerById(id)?.name || id).join(' & ');
      const nextB = next.teamB.map((id) => getPlayerById(id)?.name || id).join(' & ');
      const nextSrv = getPlayerById(next.firstServerId)?.name || '';
      upNextCard.classList.remove('hidden');
      document.getElementById('upNextTime').textContent = `Match ${next.matchNumber} · ${S.formatMinutesRange(next.startMin, next.endMin)}`;
      document.getElementById('upNextBody').innerHTML = `
        <div>${escapeHtml(nextA)} <span style="color:var(--text-muted);font-weight:500;">vs</span> ${escapeHtml(nextB)}</div>
        <div style="font-size:0.78rem;color:var(--emerald);">🏸 First serve: ${escapeHtml(nextSrv)}</div>
      `;
    } else {
      upNextCard.classList.remove('hidden');
      document.getElementById('upNextTime').textContent = 'Final Round';
      document.getElementById('upNextBody').innerHTML = `
        <div>Last match of the ${sch.timing.totalMinutes}-minute session!</div>
        <div style="font-size:0.78rem;color:var(--text-muted);">Check the Fairness tab to view everyone's stats.</div>
      `;
    }
  }

  /**
   * Renders an authentic top-down badminton court SVG with players in Left/Right service boxes
   * and a glowing diagonal serve indicator arrow.
   */
  function renderCourtSvg(match, isEvenScore) {
    const wrap = document.getElementById('courtSvgWrap');
    const isDoubles = match.teamA.length === 2;

    // Court coordinate system: viewBox 0 0 360 250
    // Top half = Team A (facing down, so Team A's RIGHT court is viewer's LEFT x=95, LEFT court is viewer's RIGHT x=265)
    // Bottom half = Team B (facing up, so Team B's RIGHT court is viewer's RIGHT x=265, LEFT court is viewer's LEFT x=95)
    // Note: Right court <-> Right court is diagonally opposite! (95,62) <-> (265,188)
    //       Left court <-> Left court is diagonally opposite! (265,62) <-> (95,188)

    const pA0 = getPlayerById(match.teamA[0]);
    const pA1 = match.teamA[1] ? getPlayerById(match.teamA[1]) : null;
    const pB0 = getPlayerById(match.teamB[0]);
    const pB1 = match.teamB[1] ? getPlayerById(match.teamB[1]) : null;

    const nodes = [];
    const positions = {};

    if (isDoubles) {
      // If even score, index 0 (server/receiver) is on Right service court; if odd, flip left/right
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

    const srvPos = positions[match.firstServerId];
    const rcvPos = positions[match.receiverId];

    // Highlight active service box quadrant
    let serveBoxRect = '';
    if (srvPos) {
      const bx = srvPos.x < 180 ? 22 : 180;
      const by = srvPos.y < 125 ? 16 : 125;
      serveBoxRect = `<rect x="${bx}" y="${by}" width="158" height="109" fill="#C8F135" fill-opacity="0.12" />`;
    }

    // Diagonal serve arrow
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
        const isSrv = p.id === match.firstServerId;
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

        <!-- Outer court floor -->
        <rect x="0" y="0" width="360" height="250" fill="url(#courtGrad)"/>

        <!-- Highlight active server quadrant -->
        ${serveBoxRect}

        <!-- Outer Doubles Boundary -->
        <rect x="22" y="16" width="316" height="218" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2"/>
        <!-- Singles Sidelines -->
        <line x1="38" y1="16" x2="38" y2="234" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="322" y1="16" x2="322" y2="234" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <!-- Back Doubles Long Service Lines -->
        <line x1="22" y1="30" x2="338" y2="30" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <line x1="22" y1="220" x2="338" y2="220" stroke="rgba(255,255,255,0.42)" stroke-width="1.4"/>
        <!-- Short Service Lines -->
        <line x1="22" y1="96" x2="338" y2="96" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <line x1="22" y1="154" x2="338" y2="154" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <!-- Center Service Lines -->
        <line x1="180" y1="16" x2="180" y2="96" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>
        <line x1="180" y1="154" x2="180" y2="234" stroke="rgba(255,255,255,0.65)" stroke-width="1.6"/>

        <!-- Serve Arrow -->
        ${arrowSvg}

        <!-- NET -->
        <line x1="14" y1="125" x2="346" y2="125" stroke="#FFFFFF" stroke-width="3" stroke-dasharray="5 3"/>
        <rect x="155" y="116" width="50" height="18" rx="9" fill="#074435" stroke="rgba(255,255,255,0.45)" stroke-width="1"/>
        <text x="180" y="128.5" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="800" letter-spacing="1.2" font-family="Plus Jakarta Sans, sans-serif">NET</text>

        <!-- Players -->
        ${playersSvg}
      </svg>
    `;
  }

  // ==================== TIMER CONTROLS ====================
  function renderTimerUI() {
    const match = state.schedule?.matches[state.currentMatchIndex];
    const totalSec = (match ? match.durationMin : state.config.roundMinutes) * 60;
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
    document.getElementById('timerToggleLabel').textContent = state.timerRunning
      ? 'Pause'
      : rem < totalSec && rem > 0
      ? 'Resume'
      : 'Start Match';
  }

  function startTimer() {
    if (state.timerRunning) return;
    if (state.timerRemainingSec <= 0) {
      const m = state.schedule.matches[state.currentMatchIndex];
      state.timerRemainingSec = (m ? m.durationMin : state.config.roundMinutes) * 60;
    }
    state.timerRunning = true;
    renderTimerUI();
    timerInterval = setInterval(() => {
      state.timerRemainingSec--;
      if (state.timerRemainingSec <= 0) {
        state.timerRemainingSec = 0;
        stopTimer();
        playChime('done');
        showToast(`Match ${state.currentMatchIndex + 1} time is up! Tap Next Match.`);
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

  function jumpToMatch(index) {
    if (!state.schedule) return;
    stopTimer();
    const clamped = Math.max(0, Math.min(index, state.schedule.matches.length - 1));
    state.currentMatchIndex = clamped;
    state.schedule.matches.forEach((m, i) => {
      if (i < clamped) m.status = 'completed';
      else if (i === clamped) m.status = 'live';
      else if (m.status === 'live') m.status = 'upcoming';
    });
    state.timerRemainingSec = state.schedule.matches[clamped].durationMin * 60;
    state.schedule.stats = S.computeStats(state.schedule.players, state.schedule.matches, state.schedule.mode);
    saveState();
    switchTab('live');
  }

  function advanceNextMatch() {
    if (!state.schedule) return;
    stopTimer();
    const cur = state.schedule.matches[state.currentMatchIndex];
    if (cur) cur.status = 'completed';

    if (state.currentMatchIndex < state.schedule.matches.length - 1) {
      state.currentMatchIndex++;
      const next = state.schedule.matches[state.currentMatchIndex];
      next.status = 'live';
      state.timerRemainingSec = next.durationMin * 60;
      playChime('next');
      state.schedule.stats = S.computeStats(state.schedule.players, state.schedule.matches, state.schedule.mode);
      saveState();
      renderLiveView();
      showToast(`Now playing Match ${next.matchNumber}!`);
    } else {
      state.schedule.stats = S.computeStats(state.schedule.players, state.schedule.matches, state.schedule.mode);
      saveState();
      playChime('done');
      showToast('Session complete! Great games 🏸');
      switchTab('fairness');
    }
  }

  // ==================== SCHEDULE VIEW ====================
  function renderScheduleView() {
    if (!state.schedule) buildNewSchedule();
    const sch = state.schedule;
    const modeLabel = sch.mode === 'doubles' ? 'Doubles (2v2)' : 'Singles (1v1)';
    document.getElementById('scheduleMeta').textContent =
      `${sch.matches.length} matches · ${sch.timing.totalMinutes} min · ${modeLabel}`;

    const container = document.getElementById('matchTimeline');
    container.innerHTML = '';

    sch.matches.forEach((m, idx) => {
      const card = document.createElement('div');
      card.className = `match-card ${m.status}`;

      const statusLabel = m.status === 'live' ? 'Live' : m.status === 'completed' ? 'Done' : 'Up Next';
      const srv = getPlayerById(m.firstServerId);
      const hasScore = m.scoreA > 0 || m.scoreB > 0;

      const renderTeamLines = (ids) =>
        ids
          .map((id) => {
            const p = getPlayerById(id);
            if (!p) return '';
            const isSrv = p.id === m.firstServerId;
            return `
              <div class="team-player-line">
                <span class="avatar-dot sm" style="background:${p.color}">${escapeHtml(p.initials)}</span>
                <span>${escapeHtml(p.name)}${isSrv ? ' 🏸' : ''}</span>
              </div>
            `;
          })
          .join('');

      const restHtml =
        m.resting && m.resting.length
          ? `<span class="rest-inline">Rest: ${m.resting.map((id) => escapeHtml(getPlayerById(id)?.name || id)).join(', ')}</span>`
          : hasScore
          ? `<span class="rest-inline">Score: ${m.scoreA} – ${m.scoreB}</span>`
          : `<span class="rest-inline">${m.durationMin} min</span>`;

      card.innerHTML = `
        <div class="match-card-top">
          <div class="match-card-meta">
            <span class="match-num-badge">Match ${m.matchNumber}</span>
            <span class="match-time-txt">${S.formatMinutesRange(m.startMin, m.endMin)}</span>
          </div>
          <span class="status-badge ${m.status}">${statusLabel}</span>
        </div>
        <div class="match-teams-row">
          <div class="team-pill-box">${renderTeamLines(m.teamA)}</div>
          <span class="vs-chip">VS</span>
          <div class="team-pill-box team-b">${renderTeamLines(m.teamB)}</div>
        </div>
        <div class="match-card-footer">
          <span class="server-tag">🏸 First serve: ${escapeHtml(srv ? srv.name : '')}</span>
          ${restHtml}
        </div>
      `;

      card.addEventListener('click', () => jumpToMatch(idx));
      container.appendChild(card);
    });
  }

  // ==================== FAIRNESS VIEW ====================
  function renderFairnessView() {
    if (!state.schedule) buildNewSchedule();
    const sch = state.schedule;
    sch.stats = S.computeStats(sch.players, sch.matches, sch.mode);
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
    if (sch.mode === 'doubles') {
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
    document.getElementById('fairnessTotalMin').textContent = `${sch.timing.usedMinutes} min court time`;

    // Per-player breakdown
    const statsList = document.getElementById('playerStatsList');
    const maxMin = Math.max(1, ...st.playerStats.map((ps) => ps.playMinutes));

    statsList.innerHTML = st.playerStats
      .map((ps) => {
        const pct = Math.round((ps.playMinutes / maxMin) * 100);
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

    // Partnerships / Matchups Grid
    document.getElementById('pairingsTitle').textContent =
      sch.mode === 'doubles' ? 'Team Combinations' : 'Head-to-Head Matchups';
    document.getElementById('pairingsSubtitle').textContent =
      sch.mode === 'doubles' ? 'Teammates & opponents' : 'Times faced each other';

    document.getElementById('pairingsGrid').innerHTML = st.pairList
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
    // Bottom nav
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Theme toggle
    document.getElementById('btnThemeToggle').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      saveState();
    });

    // Sound toggle
    document.getElementById('btnSoundToggle').addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      applySoundIcon();
      if (state.soundEnabled) playChime('next');
      showToast(state.soundEnabled ? 'Timer chime on' : 'Timer chime muted');
      saveState();
    });

    // Add player
    document.getElementById('btnAddPlayer').addEventListener('click', () => {
      const cfg = state.config;
      if (cfg.players.length >= 8) return;
      const usedNames = new Set(cfg.players.map((p) => p.name.toLowerCase()));
      let nextName = DEFAULT_NAMES.find((n) => !usedNames.has(n.toLowerCase())) || `Player ${cfg.players.length + 1}`;
      const newId = `p${Date.now().toString(36).slice(-4)}${cfg.players.length}`;
      cfg.players.push({
        id: newId,
        name: nextName,
        color: S.PLAYER_COLORS[cfg.players.length % S.PLAYER_COLORS.length],
      });
      if (cfg.players.length === 4) {
        cfg.mode = 'doubles';
      }
      renderSetupView();
      saveState();
    });

    // Mode buttons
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

    // Duration chips & slider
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

    // Round length chips
    document.querySelectorAll('#roundChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.roundMinutes = Number(chip.dataset.round);
        renderSetupView();
        saveState();
      });
    });

    // Break chips
    document.querySelectorAll('#breakChips .pill-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.config.breakMinutes = Number(chip.dataset.break);
        renderSetupView();
        saveState();
      });
    });

    // Generate schedule button
    document.getElementById('btnGenerateSchedule').addEventListener('click', () => {
      // Ensure no blank player names
      state.config.players.forEach((p, idx) => {
        if (!p.name || !p.name.trim()) p.name = `Player ${idx + 1}`;
        else p.name = p.name.trim();
      });
      buildNewSchedule();
      showToast(`Fair ${state.schedule.matches.length}-match schedule ready!`);
      switchTab('live');
    });

    // Live: Cycle starting server manually
    document.getElementById('btnCycleServer').addEventListener('click', () => {
      if (!state.schedule) return;
      const m = state.schedule.matches[state.currentMatchIndex];
      const active = [...m.teamA, ...m.teamB];
      const pos = active.indexOf(m.firstServerId);
      const nextSrv = active[(pos + 1) % active.length];
      m.firstServerId = nextSrv;
      m.servingTeam = m.teamA.includes(nextSrv) ? 'A' : 'B';
      const opp = m.servingTeam === 'A' ? m.teamB : m.teamA;
      m.receiverId = opp[0];

      // Put server at position [0] on their team so they start in Right court on even score
      if (m.servingTeam === 'A' && m.teamA.length === 2 && m.teamA[1] === nextSrv) {
        m.teamA = [m.teamA[1], m.teamA[0]];
      }
      if (m.servingTeam === 'B' && m.teamB.length === 2 && m.teamB[1] === nextSrv) {
        m.teamB = [m.teamB[1], m.teamB[0]];
      }

      state.schedule.stats = S.computeStats(state.schedule.players, state.schedule.matches, state.schedule.mode);
      saveState();
      renderLiveView();
    });

    // Live: Timer buttons
    document.getElementById('btnTimerToggle').addEventListener('click', () => {
      if (state.timerRunning) stopTimer();
      else startTimer();
    });
    document.getElementById('btnTimerReset').addEventListener('click', () => {
      stopTimer();
      const m = state.schedule?.matches[state.currentMatchIndex];
      state.timerRemainingSec = (m ? m.durationMin : state.config.roundMinutes) * 60;
      renderTimerUI();
      saveState();
    });
    document.getElementById('btnTimerPlus1').addEventListener('click', () => {
      state.timerRemainingSec += 60;
      renderTimerUI();
      saveState();
    });
    document.getElementById('btnNextMatch').addEventListener('click', advanceNextMatch);

    // Live: Scoreboard
    const changeScore = (team, delta) => {
      if (!state.schedule) return;
      const m = state.schedule.matches[state.currentMatchIndex];
      if (team === 'A') m.scoreA = Math.max(0, Math.min(30, (m.scoreA || 0) + delta));
      else m.scoreB = Math.max(0, Math.min(30, (m.scoreB || 0) + delta));
      saveState();
      renderLiveView();
    };
    document.getElementById('btnScoreAPlus').addEventListener('click', () => changeScore('A', 1));
    document.getElementById('btnScoreAMinus').addEventListener('click', () => changeScore('A', -1));
    document.getElementById('btnScoreBPlus').addEventListener('click', () => changeScore('B', 1));
    document.getElementById('btnScoreBMinus').addEventListener('click', () => changeScore('B', -1));
    document.getElementById('btnResetScore').addEventListener('click', () => {
      if (!state.schedule) return;
      const m = state.schedule.matches[state.currentMatchIndex];
      m.scoreA = 0;
      m.scoreB = 0;
      saveState();
      renderLiveView();
    });

    // Schedule: Shuffle & Copy
    document.getElementById('btnShuffleSchedule').addEventListener('click', () => {
      buildNewSchedule();
      renderScheduleView();
      showToast('Shuffled match order — still 100% fair!');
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
