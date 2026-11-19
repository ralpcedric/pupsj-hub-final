const floorplans = require('./campus_floorplans.json');

const { nodes, edges } = floorplans.graph;

function dijkstraRoute(startId, goalId, accessibleOnly = false) {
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

function buildDirections(room) {
  const path = dijkstraRoute(floorplans.startNodeId, room.corridorNodeId, false);
  if (!path.length) {
    return [`Proceed from the Ground Floor Main Entrance to ${room.floorName}, ${room.wing}, ${room.name}.`];
  }
  const steps = ['Start at the **Ground Floor Main Entrance** (center above the Emergency Assembly Point triangle).'];
  const transition = path.find(p => p.via === 'stairs' || p.via === 'elevator');
  if (room.floor === 1) {
    steps.push(`Walk along the **1F ${room.wing}** corridor toward **${room.name}**.`);
  } else if (transition) {
    const shaftLabel = transition.node.label || (transition.via === 'elevator' ? 'Elevator' : 'Stairs');
    steps.push(`Walk to the **${shaftLabel}** (or use the **Elevator** near the North Apex for accessible access).`);
    steps.push(`Go up to the **${room.floorName}**.`);
    steps.push(`Follow the **${room.wing}** corridor directly to **${room.name}**.`);
  }
  return steps;
}

const PUPSJ_LOCATIONS = Object.values(floorplans.floors)
  .flatMap(fl => fl.rooms)
  .map(r => ({
    id: r.id,
    name: r.name,
    floor: r.floor,
    floorName: r.floorName,
    wing: r.wing,
    roomCode: r.code,
    category: r.category,
    description: r.desc,
    directions: buildDirections(r),
    keywords: r.keywords || [],
  }));

function findCampusLocation(queryText) {
  if (!queryText) return null;
  const q = String(queryText).toLowerCase().trim();

  // Specific multi-word or numbered rooms first
  const directRules = [
    [/\b(gym|gymnasium|basketball|covered court|pe court)\b/i, 'gymnasium'],
    [/\b(mph|multi-?purpose hall|assembly hall|auditorium)\b/i, 'mph'],
    [/\b(library|aklatan|reading room)\b/i, 'library'],
    [/\b(clinic|nurse|doctor|first aid|medikal)\b/i, 'clinic'],
    [/\b(security room|guard post|cctv)\b/i, 'security'],
    [/\b(maintenance room|maintenance)\b/i, 'maintenance'],
    [/\b(student assembly|student council office)\b/i, 'student_assembly'],
    [/\b(faculty room|teachers room|professors room|faculty lounge)\b/i, 'faculty_room'],
    [/\b(oss head|head of student affairs|osas head)\b/i, 'oss_head'],
    [/\b(osas|office of student affairs|student affairs)\b/i, 'reception'],
    [/\b(oss|osa|office of student services|student services)\b/i, 'oss'],
    [/\b(records room|records|registrar|registrar'?s office)\b/i, 'records'],
    [/\b(director(?:'?s)?\s+office|campus director|branch director|director)\b/i, 'director_office'],
    [/\b(cashier|bayad|tuition payment|disbursing)\b/i, 'cashier'],
    [/\b(conference room)\b/i, 'conference_room'],
    [/\b(guidance(?:\s+office)?|counseling|counselor)\b/i, 'computer_office'],
    [/\b(comlab\s*2|computer lab(oratory)?\s*2)\b/i, 'comlab2'],
    [/\b(comlab\s*1?|computer lab(oratory)?(\s*1)?)\b/i, 'comlab1'],
    [/\b(avr\s*2|audio visual room\s*2)\b/i, 'avr2'],
    [/\b(avr\s*1?|audio visual room(\s*1)?)\b/i, 'avr1'],
    [/\b(lab(oratory)? room|science lab)\b/i, 'lab_room_3f'],
    [/\b(academic head(?:\s+office)?|acad head(?:\s+office)?)\b/i, 'guidance'],
    [/\b(?:room|rm|mb)\s*201\b/i, 'academic_head'],
    [/\b(?:room|rm|mb)?\s*209\b/i, 'room_209'],
    [/\b(?:room|rm|mb)?\s*208\b/i, 'room_208'],
    [/\b(?:room|rm|mb)?\s*207\b/i, 'room_207'],
    [/\b(?:room|rm|mb)?\s*206\b/i, 'room_206'],
    [/\b(?:room|rm|mb)?\s*205\b/i, 'room_205'],
    [/\b(?:room|rm|mb)?\s*204\b/i, 'room_204'],
    [/\b(?:room|rm|mb)?\s*203\b/i, 'room_203'],
    [/\b(?:room|rm|mb)?\s*202\b/i, 'room_202'],
    [/\b(?:room|rm|mb)?\s*308\b/i, 'mb_308'],
    [/\b(?:room|rm|mb)?\s*307\b/i, 'mb_307'],
    [/\b(?:room|rm|mb)?\s*306\b/i, 'mb_306'],
    [/\b(?:room|rm|mb)?\s*305\b/i, 'mb_305'],
    [/\b(?:room|rm|mb)?\s*304\b/i, 'mb_304'],
    [/\b(?:room|rm|mb)?\s*303\b/i, 'mb_303'],
    [/\b(?:room|rm|mb)?\s*302\b/i, 'mb_302'],
    [/\b(?:room|rm|mb)?\s*301\b/i, 'mb_301'],
    [/\b(4f|fourth\s*floor)\s*(?:east)?\s*male\s*(cr|restroom|toilet)\b/i, 'toilet_4f_east_male'],
    [/\b(4f|fourth\s*floor)\s*(?:east)?\s*female\s*(cr|restroom|toilet)\b/i, 'toilet_4f_east'],
    [/\b(4f|fourth\s*floor)\s*(?:sw|southwest|mph)\s*(cr|restroom|toilet)\b/i, 'toilet_4f_sw'],
    [/\b(4f|fourth\s*floor)\s*(cr|restroom|toilet|comfort room|banyo)\b/i, 'toilet_4f_west'],
    [/\b(3f|third\s*floor)\s*(cr|restroom|toilet|comfort room|banyo)\b/i, 'toilet_3f'],
    [/\b(2f|second\s*floor)\s*(cr|restroom|toilet|comfort room|banyo)\b/i, 'toilet_2f'],
    [/\bfaculty\s*(cr|restroom|toilet|comfort room)\b/i, 'faculty_cr_1f'],
    [/\bfemale\s*(cr|restroom|toilet|comfort room|banyo)\b/i, 'cr_1f_female'],
    [/\b(?:4f|4th\s*floor|fourth\s*floor)\s*(?:lobby|foyer)\b/i, 'lobby_4f'],
    [/\b(?:3f|3rd\s*floor|third\s*floor)\s*(?:lobby|foyer)\b/i, 'lobby_3f'],
    [/\b(?:2f|2nd\s*floor|second\s*floor)\s*(?:lobby|foyer)\b/i, 'lobby_2f'],
    [/\b(1f\s*lobby|main\s*lobby|lobby)\b/i, 'lobby_1f'],
    [/\b(1f\s*hallway|east\s*hallway|hallway)\b/i, 'hallway_1f'],
    [/\beast\s*waiting\s*area\b/i, 'waiting_east'],
    [/\b(cr|restroom|toilet|comfort room|banyo)\b/i, 'cr_1f_male'],
  ];

  for (const [re, id] of directRules) {
    if (re.test(q)) {
      const hit = PUPSJ_LOCATIONS.find(l => l.id === id);
      if (hit) return hit;
    }
  }

  for (const loc of PUPSJ_LOCATIONS) {
    for (const kw of loc.keywords) {
      const esc = String(kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\b`, 'i').test(q)) return loc;
    }
  }
  return null;
}

module.exports = { PUPSJ_LOCATIONS, findCampusLocation, dijkstraRoute };
