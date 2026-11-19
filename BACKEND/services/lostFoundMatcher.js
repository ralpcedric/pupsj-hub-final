const { AI_SIDECAR_URL, getSidecarHeaders } = require('../utils/sidecarClient');
const { resolveUploadDiskPath } = require('../utils/uploadPaths');
const MATCH_PANEL_MIN_SCORE = 35;

const STOP_WORDS = new Set([
  'a','an','and','ang','at','by','can','did','do','for','from','had','has','have','he',
  'her','his','i','in','is','it','its','ko','me','my','na','ng','not','of','on','or',
  'our','sa','she','that','the','their','they','this','to','was','we','were','will','with'
]);

// Descriptive AI-vision caption boilerplate words that frequently co-occur across completely
// unrelated items ("featuring ...", "resting on ...", "matte finish", "lower edge", etc.).
const CAPTION_FILLER_WORDS = new Set([
  'against','appearance','area','around','attached','back','beneath','body','border','bright',
  'center','close','colored','comes','coming','condition','dark','designed','detail','detailing',
  'details','edge','equipped','feature','features','featuring','finish','front','glossy','good',
  'holding','include','included','includes','inside','item','items','large','left','light',
  'looks','lower','made','material','medium','metal','middle','minimalist','modern','near',
  'normal','object','objects','overall','paper','pastel','pattern','patterned','photo','placed',
  'plastic','prominent','protective','rectangular','regular','resting','right','rounded',
  'scheme','section','setup','shape','shaped','showing','shows','side','sides','sleek','small',
  'smooth','standard','style','subtle','surface','table','textured','tiny','top','traditional',
  'type','unknown','upper','upright','usage','used','vibrant','visible','wooden'
]);

const COLOR_WORDS = new Set([
  'aqua','beige','black','blue','brown','charcoal','clear','cream','cyan','gold','gray',
  'green','grey','indigo','khaki','lavender','magenta','maroon','navy','orange','pink',
  'purple','red','silver','tan','teal','transparent','turquoise','violet','white','yellow'
]);

const COLOR_FAMILY_MAP = {
  teal: 'blue_teal', aqua: 'blue_teal', cyan: 'blue_teal', turquoise: 'blue_teal',
  blue: 'blue_teal', navy: 'blue_teal', indigo: 'blue_teal',
  gray: 'gray_silver', grey: 'gray_silver', silver: 'gray_silver', charcoal: 'gray_silver',
  red: 'red_maroon', maroon: 'red_maroon',
  purple: 'purple_violet', violet: 'purple_violet', lavender: 'purple_violet',
  beige: 'earth_tan', tan: 'earth_tan', khaki: 'earth_tan', brown: 'earth_tan', cream: 'earth_tan',
  clear: 'clear_white', transparent: 'clear_white', white: 'clear_white',
};

const BRAND_WORDS = new Set([
  'acer','adidas','anker','apple','aquaflask','asus','bavin','casio','coach','corsair',
  'dell','hp','hydroflask','hyperx','jansport','kleankanteen','lenovo','logitech','nike',
  'oppo','puma','razer','realme','romoss','samsung','stanley','starbucks','steelseries',
  'tiger','tupperware','tyeso','ugreen','vivo'
]);

// Multi-word patterns MUST be checked before single words so e.g. "laptop power adapter" resolves
// to "charger" rather than colliding with "laptop".
const MULTI_WORD_ITEM_TYPES = [
  [/\b(?:laptop\s+(?:power\s+)?adapter|power\s+adapter|laptop\s+charger|phone\s+charger|wall\s+charger)\b/gi, 'charger'],
  [/\b(?:power\s+bank|powerbank)\b/gi, 'powerbank'],
  [/\b(?:water\s+bottle|insulated\s+tumbler|travel\s+tumbler|tumbler\s+bottle)\b/gi, 'bottle_tumbler'],
  [/\b(?:alarm\s+clock|digital\s+clock)\b/gi, 'clock'],
  [/\b(?:wrist\s+watch|analog\s+watch|digital\s+watch|smart\s+watch|smartwatch)\b/gi, 'watch'],
  [/\b(?:smartphone\s+case|phone\s+case|protective\s+case)\b/gi, 'phone'],
  [/\b(?:pencil\s+case|pencil\s+pouch)\b/gi, 'pencilcase'],
  [/\b(?:flash\s+drive|thumb\s+drive|usb\s+drive)\b/gi, 'usb'],
  [/\b(?:wireless\s+mouse|gaming\s+mouse|computer\s+mouse|optical\s+mouse)\b/gi, 'mouse'],
  [/\b(?:student\s+id|id\s+card|atm\s+card)\b/gi, 'id_card'],
];

const SINGLE_WORD_ITEM_TYPES = {
  mouse: 'mouse',
  keyboard: 'keyboard',
  tumbler: 'bottle_tumbler',
  bottle: 'bottle_tumbler',
  flask: 'bottle_tumbler',
  hydroflask: 'bottle_tumbler',
  aquaflask: 'bottle_tumbler',
  thermos: 'bottle_tumbler',
  jug: 'bottle_tumbler',
  powerbank: 'powerbank',
  charger: 'charger',
  adapter: 'charger',
  cable: 'cable',
  cord: 'cable',
  wallet: 'wallet',
  purse: 'wallet',
  coinpurse: 'wallet',
  watch: 'watch',
  smartwatch: 'watch',
  clock: 'clock',
  smartphone: 'phone',
  phone: 'phone',
  cellphone: 'phone',
  iphone: 'phone',
  backpack: 'bag',
  bag: 'bag',
  knapsack: 'bag',
  rucksack: 'bag',
  tote: 'bag',
  satchel: 'bag',
  pouch: 'bag',
  headphones: 'audio',
  earphones: 'audio',
  earbuds: 'audio',
  airpods: 'audio',
  headset: 'audio',
  eyeglasses: 'glasses',
  glasses: 'glasses',
  spectacles: 'glasses',
  sunglasses: 'glasses',
  umbrella: 'umbrella',
  key: 'keys',
  keys: 'keys',
  keychain: 'keys',
  laptop: 'laptop',
  macbook: 'laptop',
  tablet: 'tablet',
  ipad: 'tablet',
  calculator: 'calculator',
  camera: 'camera',
  flashdrive: 'usb',
  usb: 'usb',
  notebook: 'book_paper',
  book: 'book_paper',
  planner: 'book_paper',
  binder: 'book_paper',
  folder: 'book_paper',
  envelope: 'book_paper',
  document: 'book_paper',
  documents: 'book_paper',
  paper: 'book_paper',
  id: 'id_card',
  card: 'id_card',
  lanyard: 'id_card',
  pencilcase: 'pencilcase',
  jacket: 'clothing',
  hoodie: 'clothing',
  sweater: 'clothing',
  cap: 'hat',
  hat: 'hat',
  shoes: 'footwear',
  sandals: 'footwear',
  slippers: 'footwear',
  sneakers: 'footwear',
  ring: 'jewelry',
  necklace: 'jewelry',
  bracelet: 'jewelry',
  earring: 'jewelry',
  earrings: 'jewelry',
  fan: 'fan',
};

const ITEM_TYPE_WORDS = new Set(Object.keys(SINGLE_WORD_ITEM_TYPES));
const ATTRIBUTE_WORDS = new Set([...COLOR_WORDS, ...BRAND_WORDS, ...ITEM_TYPE_WORDS, ...CAPTION_FILLER_WORDS]);

function normalizeStem(word) {
  if (!word || word.length <= 4) return word;
  if (word.endsWith('ical') && word.length > 6) return word.slice(0, -2); // topographical -> topographic
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length > 6) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 5 && !word.endsWith('red')) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us')) return word.slice(0, -1);
  return word;
}

function extractKeywords(text, { stem = false } = {}) {
  if (!text) return [];
  const rawTokens = String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w));
  return stem ? rawTokens.map(normalizeStem) : rawTokens;
}

// Descriptor keywords stripped of color/brand/type/caption-boilerplate words
function extractContentKeywords(text) {
  return extractKeywords(text, { stem: false })
    .filter(w => !ATTRIBUTE_WORDS.has(w))
    .map(normalizeStem);
}

function intersection(arr1, arr2) {
  const set2 = new Set(arr2);
  return arr1.filter(w => set2.has(w));
}

function diceSimilarity(arr1, arr2) {
  const s1 = new Set(arr1);
  const s2 = new Set(arr2);
  if (!s1.size || !s2.size) return 0;
  let common = 0;
  for (const t of s1) {
    if (s2.has(t)) common += 1;
  }
  return (2 * common) / (s1.size + s2.size);
}

function normalizeLooseText(value) {
  return String(value || '').trim().toLowerCase();
}

function daysBetween(left, right) {
  if (!left || !right) return null;
  const leftDate = new Date(left);
  const rightDate = new Date(right);
  if (Number.isNaN(leftDate.getTime()) || Number.isNaN(rightDate.getTime())) return null;
  return Math.abs(leftDate.getTime() - rightDate.getTime()) / 86400000;
}

function stripBackgroundClauses(text) {
  // Ignore trailing photo backdrop mentions ("resting on a silver laptop", "next to a laptop")
  return String(text || '').replace(/\b(resting\s+on|placed\s+on|sitting\s+on|on\s+top\s+of|next\s+to|beside\s+a)\b[^.]*/gi, ' ');
}

function extractCanonicalTypesFromText(text) {
  const types = new Set();
  if (!text) return types;
  let cleaned = String(text).toLowerCase();
  for (const [re, canonical] of MULTI_WORD_ITEM_TYPES) {
    if (re.test(cleaned)) {
      types.add(canonical);
      cleaned = cleaned.replace(re, ' ');
    }
  }
  const tokens = cleaned
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of tokens) {
    const mapped = SINGLE_WORD_ITEM_TYPES[tok];
    if (mapped) types.add(mapped);
  }
  return types;
}

function extractCanonicalItemTypes(item) {
  // Title is the primary identity of the item; only inspect description if title omits item type.
  const nameTypes = extractCanonicalTypesFromText(item?.item_name || '');
  if (nameTypes.size > 0) return nameTypes;
  return extractCanonicalTypesFromText(stripBackgroundClauses(item?.description || ''));
}

function extractAttributeTokens(item, vocabulary, { titleOnly = false } = {}) {
  const tokens = titleOnly
    ? extractKeywords(item?.item_name || '')
    : [
        ...extractKeywords(item?.item_name || ''),
        ...extractKeywords(stripBackgroundClauses(item?.description || '')),
        ...extractKeywords(item?.category || ''),
      ];
  return new Set(tokens.filter(token => vocabulary.has(token)));
}

function evaluateColorMatch(item1, item2) {
  const t1 = extractAttributeTokens(item1, COLOR_WORDS, { titleOnly: true });
  const t2 = extractAttributeTokens(item2, COLOR_WORDS, { titleOnly: true });

  // Strongest check: if both titles state colors, compare them directly so incidental trim
  // colors in descriptions ("white collar section" vs "white accents") cannot spoof a match.
  if (t1.size && t2.size) {
    for (const c of t1) {
      if (t2.has(c)) return { score: 14, clash: false };
    }
    const f1 = new Set([...t1].map(c => COLOR_FAMILY_MAP[c] || c));
    const f2 = new Set([...t2].map(c => COLOR_FAMILY_MAP[c] || c));
    for (const f of f1) {
      if (f2.has(f)) return { score: 8, clash: false };
    }
    return { score: -22, clash: true };
  }

  const a1 = extractAttributeTokens(item1, COLOR_WORDS);
  const a2 = extractAttributeTokens(item2, COLOR_WORDS);
  if (!a1.size || !a2.size) return { score: 0, clash: false };
  for (const c of a1) {
    if (a2.has(c)) return { score: 8, clash: false };
  }
  const f1 = new Set([...a1].map(c => COLOR_FAMILY_MAP[c] || c));
  const f2 = new Set([...a2].map(c => COLOR_FAMILY_MAP[c] || c));
  for (const f of f1) {
    if (f2.has(f)) return { score: 4, clash: false };
  }
  return { score: -10, clash: false };
}

function attributeOverlapScore(leftTokens, rightTokens, bonus, penalty) {
  if (!leftTokens.size || !rightTokens.size) return { score: 0, matched: false, conflicted: false };
  for (const token of leftTokens) {
    if (rightTokens.has(token)) return { score: bonus, matched: true, conflicted: false };
  }
  return { score: -penalty, matched: false, conflicted: true };
}

function extractCodeTokens(item) {
  const tokens = [
    ...extractKeywords(item?.item_name || ''),
    ...extractKeywords(item?.description || ''),
  ];
  return new Set(tokens.filter(token => /\d/.test(token)));
}

function computeHeuristicMatchScore(item1, item2) {
  const types1 = extractCanonicalItemTypes(item1);
  const types2 = extractCanonicalItemTypes(item2);
  const shareType = types1.size > 0 && types2.size > 0 && [...types1].some(t => types2.has(t));
  const typeMismatch = types1.size > 0 && types2.size > 0 && !shareType;

  let score = 0;

  const category1 = normalizeLooseText(item1?.category);
  const category2 = normalizeLooseText(item2?.category);
  if (category1 && category2) {
    score += category1 === category2 ? 8 : -12;
  }

  // Canonical item type alignment
  if (shareType) score += 16;
  else if (typeMismatch) score -= 40;
  else if (types1.size > 0 || types2.size > 0) score -= 6;

  // Name & meaningful-description similarity (with AI caption boilerplate filtered out)
  const rawName1 = normalizeLooseText(item1?.item_name);
  const rawName2 = normalizeLooseText(item2?.item_name);
  const rawDesc1 = normalizeLooseText(stripBackgroundClauses(item1?.description || ''));
  const rawDesc2 = normalizeLooseText(stripBackgroundClauses(item2?.description || ''));
  const exactNameMatch = Boolean(rawName1 && rawName1 === rawName2);
  const exactDescMatch = Boolean(rawDesc1 && rawDesc1 === rawDesc2);

  const name1 = extractContentKeywords(item1?.item_name || '');
  const name2 = extractContentKeywords(item2?.item_name || '');
  const desc1 = extractContentKeywords(item1?.description || '');
  const desc2 = extractContentKeywords(item2?.description || '');

  const nameSim = diceSimilarity(name1, name2);
  score += Math.round(nameSim * 26);

  const allDesc1 = [...name1, ...desc1];
  const allDesc2 = [...name2, ...desc2];
  const descSim = diceSimilarity(allDesc1, allDesc2);
  score += Math.round(descSim * 32);

  // Small bump only when multiple non-boilerplate descriptor words genuinely overlap
  const uniqueDescCommon = [...new Set(intersection(allDesc1, allDesc2))];
  if (uniqueDescCommon.length >= 2) {
    score += Math.min((uniqueDescCommon.length - 1) * 3, 9);
  }

  // Brand alignment (Starbucks, Nike, Coach, Casio, Acer, etc.)
  const brands1 = extractAttributeTokens(item1, BRAND_WORDS);
  const brands2 = extractAttributeTokens(item2, BRAND_WORDS);
  const brandEval = attributeOverlapScore(brands1, brands2, 14, 20);
  score += brandEval.score;

  // Color alignment (prioritizes title colors)
  const colorEval = evaluateColorMatch(item1, item2);
  score += colorEval.score;

  // Alphanumeric code alignment
  const codes1 = extractCodeTokens(item1);
  const codes2 = extractCodeTokens(item2);
  if (codes1.size && codes2.size) {
    score += attributeOverlapScore(codes1, codes2, 12, 18).score;
  }

  if (item1?.location_found && item2?.location_found) {
    const locCommon = intersection(
      extractKeywords(item1.location_found, { stem: true }),
      extractKeywords(item2.location_found, { stem: true })
    );
    score += Math.min(locCommon.length * 3, 5);
  }

  const date1 = item1?.date_lost_found || item1?.date_reported || item1?.created_at;
  const date2 = item2?.date_lost_found || item2?.date_reported || item2?.created_at;
  const daysApart = daysBetween(date1, date2);
  if (daysApart != null) {
    if (daysApart <= 3) score += 4;
    else if (daysApart <= 7) score += 2;
    else if (daysApart <= 14) score += 1;
  }

  let bounded = Math.max(0, Math.min(Math.round(score), 98));
  if (typeMismatch) {
    // Hard ceiling so clearly different item types (e.g. bottle/tumbler vs mouse) stay low
    bounded = Math.min(Math.round(bounded * 0.2), 12);
  } else if (colorEval.clash && !brandEval.matched && descSim < 0.35) {
    // Differently-colored items without strong shared brand/description stay conservative
    bounded = Math.min(bounded, 28);
  } else if (!exactNameMatch || !exactDescMatch) {
    // Partial description overlap must not saturate to 100%
    const textCeiling = descSim < 0.5 ? 88 : 95;
    bounded = Math.min(bounded, textCeiling);
  }

  return bounded;
}

function buildCommonKeywords(item1, item2) {
  const tokens = [
    ...intersection(extractContentKeywords(item1?.item_name || ''), extractContentKeywords(item2?.item_name || '')),
    ...intersection(extractContentKeywords(item1?.description || ''), extractContentKeywords(item2?.description || '')),
    ...intersection([...extractAttributeTokens(item1, BRAND_WORDS)], [...extractAttributeTokens(item2, BRAND_WORDS)]),
    ...intersection([...extractAttributeTokens(item1, COLOR_WORDS)], [...extractAttributeTokens(item2, COLOR_WORDS)]),
  ];
  return [...new Set(tokens)].slice(0, 6);
}

function buildMatchText(item) {
  return [
    item.item_name || '',
    item.description || '',
    item.category || '',
    item.location_found || '',
  ].filter(Boolean).join(' | ');
}

function toVisionPath(imageUrl) {
  if (!imageUrl) return null;
  if ((process.env.UPLOAD_DIR || '').trim()) {
    const diskPath = resolveUploadDiskPath(imageUrl);
    if (diskPath) return diskPath;
  }
  const clean = String(imageUrl).replace(/^\/+/, '').replace(/\\/g, '/');
  return clean ? `FRONT END/${clean}` : null;
}

function imagePathsFor(item) {
  const images = Array.isArray(item.images) ? item.images : [];
  return images
    .map(img => toVisionPath(img.image_url))
    .filter(Boolean);
}

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(num, 1));
}

function round4(value) {
  return Math.round(clamp01(value) * 10000) / 10000;
}

let _sidecarUnavailableUntil = 0;

async function callSidecarJson(path, payload, timeoutMs = 45000) {
  if (Date.now() < _sidecarUnavailableUntil) {
    throw new Error('Sidecar temporarily marked offline');
  }
  try {
    const res = await fetch(`${AI_SIDECAR_URL}${path}`, {
      method: 'POST',
      headers: getSidecarHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Sidecar HTTP ${res.status}`);
    }

    return res.json();
  } catch (err) {
    const msg = String(err?.cause?.code || err?.message || '');
    if (/ECONNREFUSED|fetch failed|ECONNRESET/i.test(msg)) {
      _sidecarUnavailableUntil = Date.now() + 15000;
    }
    throw err;
  }
}

async function rankLostFoundCandidates(target, candidates, options = {}) {
  const minScore = options.minScore ?? MATCH_PANEL_MIN_SCORE;
  const targetImagePaths = imagePathsFor(target);
  const normalizedTarget = {
    ...target,
    image_fingerprints: Array.isArray(target.image_fingerprints) ? target.image_fingerprints : [],
  };
  const normalizedCandidates = (candidates || []).map(candidate => ({
    ...candidate,
    image_fingerprints: Array.isArray(candidate.image_fingerprints) ? candidate.image_fingerprints : [],
  }));

  const mlScores = new Map();
  const visionScores = new Map();
  const imagePairScores = new Map();
  const candidateImageCounts = new Map();

  if (!normalizedCandidates.length) return [];

  try {
    const structured = await callSidecarJson('/lostfound/custom-match', {
      type: normalizedTarget.type || '',
      item_name: normalizedTarget.item_name || '',
      description: normalizedTarget.description || '',
      category: normalizedTarget.category || '',
      location_found: normalizedTarget.location_found || '',
      date_reported: normalizedTarget.date_reported || '',
      image_fingerprints: normalizedTarget.image_fingerprints,
      candidates: normalizedCandidates.map(candidate => ({
        id: String(candidate.id),
        type: candidate.type || '',
        item_name: candidate.item_name || '',
        description: candidate.description || '',
        category: candidate.category || '',
        location_found: candidate.location_found || '',
        date_reported: candidate.date_reported || '',
        image_fingerprints: candidate.image_fingerprints,
      })),
    });

    for (const row of structured.results || []) {
      mlScores.set(String(row.id), clamp01(row.ml_score));
    }
  } catch (err) {
    if (Date.now() >= _sidecarUnavailableUntil) {
      console.warn('[lostfound] Structured matcher unavailable:', err.message);
    }
  }

  try {
    const targetText = buildMatchText(normalizedTarget);
    const candidatesWithSignals = normalizedCandidates.filter(candidate =>
      buildMatchText(candidate) || imagePathsFor(candidate).length
    );
    for (const candidate of normalizedCandidates) {
      candidateImageCounts.set(String(candidate.id), imagePathsFor(candidate).length);
    }

    if ((targetText || targetImagePaths.length) && Date.now() >= _sidecarUnavailableUntil) {
      const vision = await callSidecarJson('/lostfound/vision-match', {
        query_text: targetText,
        query_image_paths: targetImagePaths,
        candidates: candidatesWithSignals.map(candidate => ({
          id: String(candidate.id),
          text: buildMatchText(candidate),
          image_paths: imagePathsFor(candidate),
        })),
      }, 60000);

      for (const row of vision.results || []) {
        visionScores.set(String(row.id), clamp01(row.vision_score));
        imagePairScores.set(String(row.id), clamp01(row.image_to_image));
      }
    }
  } catch (err) {
    if (Date.now() >= _sidecarUnavailableUntil) {
      console.warn('[lostfound] Vision matcher unavailable:', err.message);
    }
  }

  const targetTypes = extractCanonicalItemTypes(normalizedTarget);
  const targetBrands = extractAttributeTokens(normalizedTarget, BRAND_WORDS);

  return normalizedCandidates
    .map(candidate => {
      const heuristicRaw = computeHeuristicMatchScore(normalizedTarget, candidate) / 100;
      const structuredRaw = mlScores.get(String(candidate.id));
      const visionRaw = visionScores.get(String(candidate.id));
      const imagePairRaw = imagePairScores.get(String(candidate.id));
      const bothHaveImages = targetImagePaths.length > 0 && (candidateImageCounts.get(String(candidate.id)) || 0) > 0;
      const imageAnalysisUsed = bothHaveImages && typeof imagePairRaw === 'number' && imagePairRaw > 0;
      const categoryMismatch = normalizeLooseText(normalizedTarget.category)
        && normalizeLooseText(candidate.category)
        && normalizeLooseText(normalizedTarget.category) !== normalizeLooseText(candidate.category);

      const candidateTypes = extractCanonicalItemTypes(candidate);
      const hasTypeMismatch = targetTypes.size > 0 && candidateTypes.size > 0
        && ![...targetTypes].some(t => candidateTypes.has(t));

      const candidateBrands = extractAttributeTokens(candidate, BRAND_WORDS);
      const brandConflict = targetBrands.size > 0 && candidateBrands.size > 0
        && ![...targetBrands].some(b => candidateBrands.has(b));
      const colorEval = evaluateColorMatch(normalizedTarget, candidate);

      // Match description FIRST (70% weight via heuristic text/attributes + structured ML),
      // then picture similarity SECOND (30% weight via baseline-calibrated CLIP image-to-image).
      const textScore = typeof structuredRaw === 'number'
        ? clamp01(heuristicRaw * 0.78 + structuredRaw * 0.22)
        : heuristicRaw;

      // CLIP cosine baseline for unrelated photos is ~0.63-0.75; re-center above 0.65 noise floor
      const calibratedPicScore = imageAnalysisUsed && typeof imagePairRaw === 'number'
        ? clamp01((imagePairRaw - 0.65) / 0.35)
        : 0;

      let combined = imageAnalysisUsed
        ? (textScore * 0.70 + calibratedPicScore * 0.30)
        : textScore;

      if (hasTypeMismatch) {
        combined = Math.min(combined * 0.15, 0.12);
      } else {
        if (brandConflict) combined -= 0.18;
        if (colorEval.clash && (!imageAnalysisUsed || calibratedPicScore < 0.45)) {
          combined -= 0.14;
        }
        if (categoryMismatch && combined < 0.72) {
          combined -= 0.10;
        }
        // Description must match first before photo similarity can pull a weak candidate up
        if (heuristicRaw < 0.35) {
          combined = Math.min(combined, heuristicRaw * 0.90);
        }
      }

      // Never report an artificial 100% score when description or photo differs
      const exactText =
        normalizeLooseText(normalizedTarget.item_name) === normalizeLooseText(candidate.item_name) &&
        normalizeLooseText(normalizedTarget.description) === normalizeLooseText(candidate.description) &&
        Boolean(normalizeLooseText(normalizedTarget.description));
      const samePhoto = imageAnalysisUsed && typeof imagePairRaw === 'number' && imagePairRaw >= 0.985;
      const maxCap = exactText && samePhoto ? 0.98 : exactText ? 0.95 : 0.94;
      combined = Math.min(combined, maxCap);

      const normalizedScore = round4(combined);
      return {
        ...candidate,
        match_score: Math.round(normalizedScore * 100),
        match_score_raw: normalizedScore,
        heuristic_score: round4(heuristicRaw),
        structured_score: typeof structuredRaw === 'number' ? round4(structuredRaw) : null,
        vision_score: typeof visionRaw === 'number' ? round4(visionRaw) : null,
        image_match_score: imageAnalysisUsed ? round4(calibratedPicScore) : null,
        image_analysis_used: imageAnalysisUsed,
        both_have_images: bothHaveImages,
        common_keywords: buildCommonKeywords(normalizedTarget, candidate),
      };
    })
    .filter(candidate => candidate.match_score >= minScore)
    .sort((a, b) => {
      // Match description first, then picture, then overall score
      const descDiff = (b.heuristic_score || 0) - (a.heuristic_score || 0);
      if (Math.abs(descDiff) >= 0.05) return descDiff;
      const picDiff = (b.image_match_score || 0) - (a.image_match_score || 0);
      if (Math.abs(picDiff) >= 0.05) return picDiff;
      return (b.match_score_raw - a.match_score_raw) || descDiff;
    })
    .slice(0, 10);
}

module.exports = {
  AI_SIDECAR_URL,
  MATCH_PANEL_MIN_SCORE,
  buildCommonKeywords,
  computeHeuristicMatchScore,
  extractCanonicalItemTypes,
  extractKeywords,
  intersection,
  rankLostFoundCandidates,
};
