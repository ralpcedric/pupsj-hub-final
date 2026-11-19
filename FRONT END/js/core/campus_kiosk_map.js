/**
 * PUP San Juan CIAS — Architectural Digital Kiosk Wayfinding Engine (1F–4F)
 * Data-driven from /data/campus_floorplans.json (matched to the official Emergency Evacuation Plans).
 * Animation always starts at the Ground Floor Main Entrance (center directly above the green assembly triangle).
 */

let _floorplanPromise = null;
let _floorplanCache = null;

export async function loadFloorplans() {
  if (_floorplanCache) return _floorplanCache;
  if (!_floorplanPromise) {
    _floorplanPromise = fetch('/data/campus_floorplans.json?v=20261113_v23')
      .then(r => {
        if (!r.ok) throw new Error('Failed to load campus floorplans');
        return r.json();
      })
      .then(data => {
        _floorplanCache = data;
        return data;
      });
  }
  return _floorplanPromise;
}

function getAllRooms(fp) {
  return Object.values(fp.floors).flatMap(fl => fl.rooms || []);
}

function findRoomById(fp, id) {
  return getAllRooms(fp).find(r => r.id === id) || getAllRooms(fp)[0];
}

function computeDijkstraPath(fp, startId, goalId, accessibleOnly = false) {
  const { nodes, edges } = fp.graph;
  const dist = {};
  const prev = {};
  const visited = new Set();
  const q = new Set(Object.keys(nodes));
  for (const id of q) dist[id] = Infinity;
  dist[startId] = 0;

  while (q.size) {
    let u = null;
    let best = Infinity;
    for (const id of q) {
      if (dist[id] < best) { best = dist[id]; u = id; }
    }
    if (!u || best === Infinity || u === goalId) break;
    q.delete(u);
    visited.add(u);

    for (const e of edges) {
      if (e.from !== u || visited.has(e.to)) continue;
      if (accessibleOnly && e.kind === 'stairs') continue;
      if (!accessibleOnly && e.kind === 'elevator') continue;
      const alt = dist[u] + e.cost;
      if (alt < dist[e.to]) {
        dist[e.to] = alt;
        prev[e.to] = { id: u, kind: e.kind };
      }
    }
  }

  if (dist[goalId] === Infinity) return [];
  const path = [];
  let cur = goalId;
  while (cur) {
    path.unshift({ node: nodes[cur], via: prev[cur]?.kind || null });
    cur = prev[cur]?.id;
  }
  return path;
}

function splitPathByFloor(fp, room, accessibleOnly = false) {
  const nodePath = computeDijkstraPath(fp, fp.startNodeId, room.corridorNodeId, accessibleOnly);
  const perFloor = {};
  for (const f of [1, 2, 3, 4]) perFloor[f] = [];

  for (const step of nodePath) {
    perFloor[step.node.floor].push({ x: step.node.x, y: step.node.y, kind: step.node.kind, label: step.node.label });
  }
  // Append door and destination point inside destination room
  if (room.doorPt) perFloor[room.floor].push({ x: room.doorPt.x, y: room.doorPt.y, kind: 'door' });
  const finalPt = room.beaconPt || room.centerPt;
  if (finalPt) perFloor[room.floor].push({ x: finalPt.x, y: finalPt.y, kind: 'dest' });

  const activeFloors = [1, 2, 3, 4].filter(f => perFloor[f].length >= 2 || (f === room.floor && perFloor[f].length >= 1));
  const transitionStep = nodePath.find(s => s.via === 'stairs' || s.via === 'elevator');

  return { perFloor, activeFloors, nodePath, transitionStep };
}

function pointsLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

function pointAtFraction(pts, t) {
  if (!pts.length) return { x: 460, y: 342 };
  if (pts.length === 1 || t <= 0) return pts[0];
  if (t >= 1) return pts[pts.length - 1];
  const total = pointsLength(pts);
  let target = total * t;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (target <= seg || i === pts.length - 1) {
      const ratio = seg > 0 ? Math.min(1, target / seg) : 0;
      return {
        x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * ratio,
        y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * ratio,
      };
    }
    target -= seg;
  }
  return pts[pts.length - 1];
}

const CAT_COLORS = {
  academic: { fill: 'var(--kiosk-rm-academic, #f8fafc)', stroke: 'var(--kiosk-wall, #334155)' },
  office:   { fill: 'var(--kiosk-rm-office, #fff7ed)',   stroke: 'var(--kiosk-wall, #334155)' },
  lab:      { fill: 'var(--kiosk-rm-lab, #eff6ff)',      stroke: 'var(--kiosk-wall, #334155)' },
  service:  { fill: 'var(--kiosk-rm-service, #f0fdf4)',  stroke: 'var(--kiosk-wall, #334155)' },
  restroom: { fill: 'var(--kiosk-rm-restroom, #f1f5f9)', stroke: 'var(--kiosk-wall, #334155)' },
  common:   { fill: 'var(--kiosk-rm-common, #faf5ff)',   stroke: 'var(--kiosk-wall, #334155)' },
};

function renderBasketballCourt(room) {
  // Orient court inside East Wing Gymnasium (+45 deg)
  const cx = room.centerPt.x;
  const cy = room.centerPt.y;
  return `
    <g transform="translate(${cx},${cy}) rotate(45)" class="kiosk-court-lines" pointer-events="none">
      <rect x="-105" y="-50" width="210" height="100" rx="2" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.6"/>
      <line x1="0" y1="-50" x2="0" y2="50" stroke="rgba(255,255,255,0.45)" stroke-width="1.6"/>
      <circle cx="0" cy="0" r="18" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.6"/>
      <path d="M -105 -28 L -75 -28 A 28 28 0 0 1 -75 28 L -105 28" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="1.4"/>
      <path d="M 105 -28 L 75 -28 A 28 28 0 0 0 75 28 L 105 28" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="1.4"/>
    </g>
  `;
}

function renderShaftSvg(s) {
  const c = s.centerPt;
  const isElev = s.kind === 'elevator';
  return `
    <g class="kiosk-shaft kiosk-shaft-${s.kind}">
      <polygon points="${s.points}" fill="${isElev ? 'rgba(14,165,233,0.16)' : 'rgba(100,116,139,0.14)'}" stroke="var(--kiosk-wall, #334155)" stroke-width="1.6"/>
      ${isElev ? `
        <rect x="${c.x - 10}" y="${c.y - 10}" width="20" height="20" rx="4" fill="#0284c7" stroke="#fff" stroke-width="1.2"/>
        <text x="${c.x}" y="${c.y + 3.5}" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="800">EL</text>
      ` : `
        <g transform="translate(${c.x},${c.y})">
          <path d="M -9,6 L -3,6 L -3,1 L 3,1 L 3,-4 L 9,-4" fill="none" stroke="#16a34a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <text x="0" y="16" text-anchor="middle" class="kiosk-shaft-label">STAIRS</text>
        </g>
      `}
    </g>
  `;
}

function buildFloorSvg(fp, floorNum, targetRoom, pathPts, uid, interactive = true) {
  const fl = fp.floors[String(floorNum)];
  const vb = fp.viewBox;
  const isTargetFloor = targetRoom.floor === floorNum;
  const polyD = pathPts.length >= 2 ? pathPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') : '';
  const totalLen = Math.max(1, pointsLength(pathPts));

  const roomsHtml = fl.rooms.map(r => {
    const isTarget = r.id === targetRoom.id;
    const cat = CAT_COLORS[r.category] || CAT_COLORS.academic;
    const fill = isTarget
      ? 'url(#kioskTargetGrad-' + uid + ')'
      : (r.isOpenSpace ? 'rgba(226, 232, 240, 0.26)' : cat.fill);
    const stroke = isTarget ? '#880808' : (r.isOpenSpace ? 'rgba(100, 116, 139, 0.45)' : cat.stroke);
    const sw = isTarget ? '2.8' : (r.isOpenSpace ? '1.1' : '1.4');
    const dashAttr = !isTarget && r.isOpenSpace ? 'stroke-dasharray="4 3"' : '';
    const fontSize = (r.id === 'gymnasium' || r.id === 'mph' || r.id === 'library') ? '10.5' : (r.isOpenSpace ? '6.8' : (r.code.length > 10 ? '5.9' : '6.8'));
    const wingTxt = (r.wing || '').toLowerCase();
    const labelAngle = wingTxt.includes('west') ? -45 : (wingTxt.includes('east') ? 45 : 0);
    const showAngle = !r.isOpenSpace && !(r.id === 'gymnasium' || r.id === 'mph' || r.id === 'library' || r.id === 'cr_1f_male' || r.id === 'cr_1f_female') && labelAngle !== 0;
    const doorMark = !r.isOpenSpace && r.doorPt
      ? `<circle cx="${r.doorPt.x}" cy="${r.doorPt.y}" r="${isTarget ? 2.6 : 1.8}" fill="${isTarget ? '#880808' : '#64748b'}" opacity="${isTarget ? 0.95 : 0.55}"/>`
      : '';
    return `
      <g class="kiosk-room ${isTarget ? 'is-target' : ''} ${r.isOpenSpace ? 'is-open-space' : ''}" ${interactive ? `data-room-id="${r.id}"` : ''}>
        <polygon points="${r.points}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${dashAttr} stroke-linejoin="round"/>
        ${r.id === 'gymnasium' ? renderBasketballCourt(r) : ''}
        ${doorMark}
        <text x="${r.labelPt.x}" y="${r.labelPt.y}"
          ${showAngle ? `transform="rotate(${labelAngle} ${r.labelPt.x} ${r.labelPt.y})"` : ''}
          text-anchor="middle" dominant-baseline="central"
          font-size="${fontSize}" font-weight="${isTarget ? '800' : '700'}"
          class="kiosk-room-label ${isTarget ? 'is-target' : ''}">${r.code}</text>
      </g>
    `;
  }).join('');

  const corridorsHtml = (fl.corridors || []).map(c =>
    `<polygon points="${c.points}" class="kiosk-corridor" stroke="none"/>`
  ).join('');

  const shaftsHtml = (fl.shafts || []).map(renderShaftSvg).join('');

  const exitsHtml = (fl.exits || []).map(ex => `
    <g transform="translate(${ex.pt.x},${ex.pt.y})" pointer-events="none">
      <rect x="-18" y="-8" width="36" height="15" rx="3" fill="${ex.label === 'MAIN ENTRANCE' ? '#880808' : '#16a34a'}" stroke="#fff" stroke-width="1"/>
      <text x="0" y="1" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="6.5" font-weight="800">${ex.label}</text>
    </g>
  `).join('');

  const startNode = fp.graph.nodes[fp.startNodeId];
  const assemblyHtml = floorNum === 1 ? `
    <g class="kiosk-assembly" pointer-events="none">
      <polygon points="${fp.assemblyTriangle.points}" fill="rgba(22,163,74,0.18)" stroke="#16a34a" stroke-width="2" stroke-dasharray="5 3"/>
      <text x="${fp.assemblyTriangle.labelPt.x}" y="${fp.assemblyTriangle.labelPt.y - 6}" text-anchor="middle" fill="#15803d" font-size="9" font-weight="800">EMERGENCY ASSEMBLY</text>
      <text x="${fp.assemblyTriangle.labelPt.x}" y="${fp.assemblyTriangle.labelPt.y + 7}" text-anchor="middle" fill="#15803d" font-size="8" font-weight="700">POINT</text>
      <circle cx="${startNode.x}" cy="${startNode.y}" r="8" fill="#0284c7" stroke="#fff" stroke-width="2.5"/>
      <text x="${startNode.x}" y="${startNode.y + 20}" text-anchor="middle" fill="#0284c7" font-size="8.5" font-weight="800">START (1F ENTRANCE)</text>
    </g>
  ` : '';

  const endPt = pathPts.length ? pathPts[pathPts.length - 1] : (targetRoom.beaconPt || targetRoom.centerPt);

  return `
    <svg viewBox="0 0 ${vb.width} ${vb.height}" class="campus-kiosk-svg" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <pattern id="kioskGrid-${uid}" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" class="kiosk-grid-line" stroke-width="0.7"/>
        </pattern>
        <linearGradient id="kioskTargetGrad-${uid}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#991b1b"/>
          <stop offset="100%" stop-color="#dc2626"/>
        </linearGradient>
        <filter id="kioskBuildingShadow-${uid}" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="rgba(15,23,42,0.12)"/>
        </filter>
      </defs>

      <rect width="${vb.width}" height="${vb.height}" fill="url(#kioskGrid-${uid})"/>

      <!-- Floor Watermark -->
      <text x="36" y="54" class="kiosk-floor-watermark" font-size="24" font-weight="800">${fl.label}</text>
      <text x="36" y="74" class="kiosk-floor-submark" font-size="11" font-weight="600">${fl.name}</text>

      <!-- Building Footprint -->
      <polygon points="${fl.shellPoints}" class="kiosk-building-shell" stroke-width="4" stroke-linejoin="round" filter="url(#kioskBuildingShadow-${uid})"/>
      ${corridorsHtml}
      ${roomsHtml}
      ${shaftsHtml}
      ${exitsHtml}
      ${assemblyHtml}

      <!-- Animated Route Path -->
      ${polyD ? `
        <path d="${polyD}" fill="none" stroke="rgba(220,38,38,0.22)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
        <path id="kioskPath-${uid}" d="${polyD}" fill="none" stroke="#dc2626" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"
          stroke-dasharray="${totalLen}" stroke-dashoffset="${totalLen}"/>
        <circle id="kioskWalker-${uid}" cx="${pathPts[0].x}" cy="${pathPts[0].y}" r="7" fill="#0284c7" stroke="#fff" stroke-width="2.5" style="display:none;"/>
      ` : ''}

      <!-- Destination Beacon -->
      ${isTargetFloor ? `
        <g transform="translate(${endPt.x},${endPt.y})" class="kiosk-dest-beacon">
          <circle r="14" fill="rgba(220,38,38,0.2)" class="kiosk-beacon-pulse"/>
          <circle r="6.5" fill="#dc2626" stroke="#fff" stroke-width="2"/>
        </g>
      ` : ''}
    </svg>
  `;
}

function animateFloorRoute(uid, pts, durationMs = 1750, onDone) {
  const pathEl = document.getElementById(`kioskPath-${uid}`);
  const walkerEl = document.getElementById(`kioskWalker-${uid}`);
  if (!pathEl || !walkerEl || pts.length < 2) {
    if (onDone) onDone();
    return () => {};
  }
  const len = Math.max(1, pointsLength(pts));
  pathEl.style.strokeDasharray = `${len}`;
  pathEl.style.strokeDashoffset = `${len}`;
  walkerEl.style.display = 'block';

  let rafId = null;
  const start = performance.now();
  const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  const step = (now) => {
    const raw = Math.min(1, (now - start) / durationMs);
    const t = easeInOut(raw);
    pathEl.style.strokeDashoffset = `${len * (1 - t)}`;
    const pt = pointAtFraction(pts, t);
    walkerEl.setAttribute('cx', pt.x);
    walkerEl.setAttribute('cy', pt.y);
    if (raw < 1) {
      rafId = requestAnimationFrame(step);
    } else if (onDone) {
      onDone();
    }
  };
  rafId = requestAnimationFrame(step);
  return () => { if (rafId) cancelAnimationFrame(rafId); };
}

function buildStepsSummary(targetRoom, route) {
  const viaElevator = route.transitionStep?.via === 'elevator';
  const rawLabel = route.transitionStep?.node?.label || (viaElevator ? 'Elevator' : 'Staircase');
  const shaftName = rawLabel.replace(/\s*\(\dF\)\s*$/i, '').trim();
  const steps = ['1F Entrance (above triangle)'];
  if (targetRoom.floor > 1) {
    steps.push(`${shaftName} → ${targetRoom.floor}F`);
  }
  steps.push(targetRoom.name);
  return steps;
}

// ── Inline Chat Kiosk Card Renderer ───────────────────────────────────────────
window._renderInlineKiosk = async (containerId, locationId) => {
  const root = document.getElementById(containerId) || document.getElementById(`kioskCard_${containerId}`);
  if (!root) return;
  try {
    const fp = await loadFloorplans();
    const targetRoom = findRoomById(fp, locationId);
    let accessible = false;
    let currentFloor = 1;
    let cancelAnim = () => {};
    const uid = `inl_${containerId.replace(/[^a-zA-Z0-9_]/g, '')}`;

    const canvas = root.querySelector('.chat-inline-kiosk-canvas');
    const floorBtns = root.querySelectorAll('.chat-floor-pill');
    const replayBtn = root.querySelector('.btn-replay, [id^="btnReplay_"]');

    // Inject accessible toggle beside Replay if not already present
    const actionsEl = root.querySelector('.chat-inline-kiosk-actions');
    if (actionsEl && !actionsEl.querySelector('.btn-accessible-toggle')) {
      const accBtn = document.createElement('button');
      accBtn.type = 'button';
      accBtn.className = 'chat-inline-btn btn-accessible-toggle';
      accBtn.title = 'Use Elevator (Accessible Route)';
      accBtn.innerHTML = '<i class="fas fa-wheelchair"></i> Elevator';
      actionsEl.insertBefore(accBtn, actionsEl.firstChild);
      accBtn.onclick = () => {
        accessible = !accessible;
        accBtn.classList.toggle('is-active', accessible);
        playJourney();
      };
    }

    const drawFloor = (f, animate = false) => {
      cancelAnim();
      currentFloor = f;
      floorBtns.forEach(b => b.classList.toggle('active', parseInt(b.dataset.floor, 10) === f));
      const route = splitPathByFloor(fp, targetRoom, accessible);
      const pts = route.perFloor[f] || [];
      if (canvas) {
        canvas.innerHTML = buildFloorSvg(fp, f, targetRoom, pts, uid, false);
        if (animate && pts.length >= 2) {
          cancelAnim = animateFloorRoute(uid, pts, 1450);
        } else if (pts.length >= 2) {
          const p = document.getElementById(`kioskPath-${uid}`);
          if (p) p.style.strokeDashoffset = '0';
        }
      }
    };

    const playJourney = () => {
      cancelAnim();
      const route = splitPathByFloor(fp, targetRoom, accessible);
      if (targetRoom.floor === 1) {
        drawFloor(1, true);
        return;
      }
      // Walk 1F from triangle entrance -> shaft, then auto-transition to target floor!
      currentFloor = 1;
      floorBtns.forEach(b => b.classList.toggle('active', parseInt(b.dataset.floor, 10) === 1));
      const pts1 = route.perFloor[1] || [];
      if (canvas) {
        canvas.innerHTML = buildFloorSvg(fp, 1, targetRoom, pts1, uid, false);
        cancelAnim = animateFloorRoute(uid, pts1, 1300, () => {
          setTimeout(() => {
            if (!document.body.contains(root)) return;
            drawFloor(targetRoom.floor, true);
          }, 320);
        });
      }
    };

    floorBtns.forEach(btn => {
      btn.onclick = () => drawFloor(parseInt(btn.dataset.floor, 10), true);
    });
    if (replayBtn) replayBtn.onclick = () => playJourney();

    playJourney();
  } catch (err) {
    console.error('[CampusKiosk] Inline render error:', err);
  }
};

// ── Fullscreen SM-Kiosk Modal ─────────────────────────────────────────────────
export async function openCampusKioskMap(locationId) {
  const existing = document.getElementById('campusKioskModalBackdrop');
  if (existing) existing.remove();

  const fp = await loadFloorplans();
  let targetRoom = findRoomById(fp, locationId);
  let accessible = false;
  let activeFloor = 1;
  let zoom = 1;
  let cancelAnim = () => {};
  const uid = `modal_${Date.now()}`;

  const backdrop = document.createElement('div');
  backdrop.id = 'campusKioskModalBackdrop';
  backdrop.className = 'campus-kiosk-modal-backdrop';
  backdrop.innerHTML = `
    <div class="campus-kiosk-modal-window">
      <div class="campus-kiosk-header">
        <div class="campus-kiosk-brand">
          <div class="campus-kiosk-badge"><i class="fas fa-map-marked-alt"></i></div>
          <div>
            <div class="campus-kiosk-title" id="kioskModalTitle"></div>
            <div class="campus-kiosk-subtitle" id="kioskModalSubtitle"></div>
          </div>
        </div>
        <div class="campus-kiosk-controls">
          <button type="button" class="kiosk-ctrl-btn" id="kioskAccBtn" title="Accessible / Elevator-Only Route">
            <i class="fas fa-wheelchair"></i> <span>Elevator</span>
          </button>
          <button type="button" class="kiosk-ctrl-btn" id="kioskReplayBtn">
            <i class="fas fa-rotate-right"></i> <span>Replay</span>
          </button>
          <button type="button" class="kiosk-ctrl-btn kiosk-close-btn" id="kioskCloseBtn" title="Close">
            <i class="fas fa-times"></i>
          </button>
        </div>
      </div>

      <div class="campus-kiosk-body">
        <aside class="campus-kiosk-sidebar">
          <div class="kiosk-search-wrap">
            <i class="fas fa-search"></i>
            <input type="text" id="kioskRoomSearch" placeholder="Search room, office, lab...">
          </div>
          <div class="kiosk-dir-list" id="kioskDirList"></div>
        </aside>

        <div class="campus-kiosk-stage">
          <div class="kiosk-stage-toolbar">
            <div class="kiosk-step-banner" id="kioskStepBanner"></div>
            <div class="kiosk-floor-tabs" id="kioskFloorTabs">
              ${[1, 2, 3, 4].map(f => `<button type="button" class="kiosk-floor-tab" data-floor="${f}">${f}F</button>`).join('')}
            </div>
          </div>
          <div class="campus-kiosk-svg-wrapper" id="kioskSvgWrapper"></div>
          <div class="kiosk-zoom-bar">
            <button type="button" class="kiosk-zoom-btn" id="kioskZoomIn" title="Zoom In"><i class="fas fa-plus"></i></button>
            <button type="button" class="kiosk-zoom-btn" id="kioskZoomReset" title="Reset Zoom">100%</button>
            <button type="button" class="kiosk-zoom-btn" id="kioskZoomOut" title="Zoom Out"><i class="fas fa-minus"></i></button>
          </div>
        </div>
      </div>

      <div class="campus-kiosk-map-footer">
        <div class="kiosk-legend-row">
          <span><i class="kiosk-dot start"></i> Start (1F Entrance)</span>
          <span><i class="kiosk-dot target"></i> Destination</span>
          <span><i class="kiosk-dot elev"></i> Elevator</span>
          <span><i class="kiosk-dot stairs"></i> Stairs</span>
          <span><i class="kiosk-dot assembly"></i> Assembly Point</span>
        </div>
        <div class="kiosk-room-desc" id="kioskRoomDesc"></div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const allRooms = getAllRooms(fp);
  const titleEl = document.getElementById('kioskModalTitle');
  const subEl = document.getElementById('kioskModalSubtitle');
  const descEl = document.getElementById('kioskRoomDesc');
  const stepBanner = document.getElementById('kioskStepBanner');
  const svgWrap = document.getElementById('kioskSvgWrapper');
  const dirList = document.getElementById('kioskDirList');
  const searchIn = document.getElementById('kioskRoomSearch');
  const accBtn = document.getElementById('kioskAccBtn');
  const zoomResetBtn = document.getElementById('kioskZoomReset');

  const applyZoom = () => {
    const svg = svgWrap.querySelector('svg');
    if (svg) svg.style.transform = `scale(${zoom})`;
    if (zoomResetBtn) zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
  };

  const renderDir = (filter = '') => {
    const q = filter.trim().toLowerCase();
    const filtered = allRooms.filter(r =>
      !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || r.floorName.toLowerCase().includes(q)
    );
    dirList.innerHTML = filtered.map(r => `
      <button type="button" class="kiosk-dir-item ${r.id === targetRoom.id ? 'active' : ''}" data-room-id="${r.id}">
        <span class="kiosk-dir-floor">${r.floor}F</span>
        <span class="kiosk-dir-info">
          <strong>${r.name}</strong>
          <small>${r.wing}</small>
        </span>
      </button>
    `).join('') || '<div style="padding:14px;font-size:12px;color:var(--text-light);">No matching rooms.</div>';

    dirList.querySelectorAll('.kiosk-dir-item').forEach(btn => {
      btn.onclick = () => {
        targetRoom = findRoomById(fp, btn.dataset.roomId);
        renderDir(searchIn.value);
        playJourney();
      };
    });
  };

  const drawFloor = (f, animate = false, bannerMsg = '') => {
    cancelAnim();
    activeFloor = f;
    backdrop.querySelectorAll('.kiosk-floor-tab').forEach(b => b.classList.toggle('active', parseInt(b.dataset.floor, 10) === f));
    const route = splitPathByFloor(fp, targetRoom, accessible);
    const pts = route.perFloor[f] || [];
    const steps = buildStepsSummary(targetRoom, route);

    titleEl.textContent = targetRoom.name;
    subEl.textContent = `${targetRoom.floorName} · ${targetRoom.wing}`;
    descEl.textContent = targetRoom.desc;
    stepBanner.innerHTML = bannerMsg || steps.map((s, idx) => `${idx > 0 ? '<i class="fas fa-chevron-right"></i>' : ''}<span>${s}</span>`).join(' ');

    svgWrap.innerHTML = buildFloorSvg(fp, f, targetRoom, pts, uid, true);
    applyZoom();

    svgWrap.querySelectorAll('.kiosk-room[data-room-id]').forEach(el => {
      el.onclick = () => {
        targetRoom = findRoomById(fp, el.dataset.roomId);
        renderDir(searchIn.value);
        playJourney();
      };
    });

    if (animate && pts.length >= 2) {
      cancelAnim = animateFloorRoute(uid, pts, 1600);
    } else if (pts.length >= 2) {
      const p = document.getElementById(`kioskPath-${uid}`);
      if (p) p.style.strokeDashoffset = '0';
    }
  };

  const playJourney = () => {
    cancelAnim();
    const route = splitPathByFloor(fp, targetRoom, accessible);
    if (targetRoom.floor === 1) {
      drawFloor(1, true);
      return;
    }
    const rawShaft = route.transitionStep?.node?.label || (accessible ? 'Elevator' : 'Stairs');
    const shaftLabel = rawShaft.replace(/\s*\(\dF\)\s*$/i, '').trim();
    drawFloor(1, false, `<span>Step 1: Walk from 1F Entrance to <strong>${shaftLabel}</strong></span>`);
    const pts1 = route.perFloor[1] || [];
    cancelAnim = animateFloorRoute(uid, pts1, 1350, () => {
      if (!document.body.contains(backdrop)) return;
      stepBanner.innerHTML = `<span><i class="fas fa-elevator"></i> Moving via <strong>${shaftLabel}</strong> to ${targetRoom.floorName}...</span>`;
      setTimeout(() => {
        if (!document.body.contains(backdrop)) return;
        drawFloor(targetRoom.floor, true);
      }, 420);
    });
  };

  backdrop.querySelectorAll('.kiosk-floor-tab').forEach(btn => {
    btn.onclick = () => drawFloor(parseInt(btn.dataset.floor, 10), true);
  });
  accBtn.onclick = () => {
    accessible = !accessible;
    accBtn.classList.toggle('is-active', accessible);
    playJourney();
  };
  document.getElementById('kioskReplayBtn').onclick = () => playJourney();
  document.getElementById('kioskCloseBtn').onclick = () => { cancelAnim(); backdrop.remove(); };
  backdrop.onclick = (e) => { if (e.target === backdrop) { cancelAnim(); backdrop.remove(); } };
  searchIn.oninput = () => renderDir(searchIn.value);
  document.getElementById('kioskZoomIn').onclick = () => { zoom = Math.min(2.2, +(zoom + 0.2).toFixed(1)); applyZoom(); };
  document.getElementById('kioskZoomOut').onclick = () => { zoom = Math.max(0.7, +(zoom - 0.2).toFixed(1)); applyZoom(); };
  zoomResetBtn.onclick = () => { zoom = 1; applyZoom(); };

  renderDir('');
  playJourney();
}

window._openCampusKioskMap = openCampusKioskMap;
