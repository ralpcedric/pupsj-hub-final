const fs = require('fs');
require('dotenv').config();

const VALID_CATEGORIES = [
  'Personal Items',
  'School Supplies',
  'Electronics',
  'Clothing',
  'Documents',
  'Others'
];

const FALLBACK_MODELS = [
  process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash'
];

/**
 * Normalizes category to one of the strict 6 campus categories.
 */
function normalizeCategory(cat) {
  if (!cat || typeof cat !== 'string') return 'Others';
  const clean = cat.trim().toLowerCase();
  for (const valid of VALID_CATEGORIES) {
    if (valid.toLowerCase() === clean) return valid;
  }
  // Keyword-based fallback
  if (clean.includes('electr') || clean.includes('phone') || clean.includes('laptop') || clean.includes('charger') || clean.includes('gadget') || clean.includes('headphone')) {
    return 'Electronics';
  }
  if (clean.includes('suppl') || clean.includes('book') || clean.includes('pen') || clean.includes('paper') || clean.includes('calc') || clean.includes('notebook')) {
    return 'School Supplies';
  }
  if (clean.includes('cloth') || clean.includes('jacket') || clean.includes('shirt') || clean.includes('uniform') || clean.includes('shoe') || clean.includes('cap') || clean.includes('hoodie')) {
    return 'Clothing';
  }
  if (clean.includes('doc') || clean.includes('id') || clean.includes('card') || clean.includes('cert') || clean.includes('paper')) {
    return 'Documents';
  }
  if (clean.includes('bottle') || clean.includes('tumbler') || clean.includes('wallet') || clean.includes('bag') || clean.includes('umbrella') || clean.includes('key')) {
    return 'Personal Items';
  }
  return 'Others';
}

/**
 * Analyzes an image of a lost/found item using Gemini Vision API.
 * Returns structured title, category, description, and detected attributes.
 *
 * @param {Object} options
 * @param {Buffer} [options.buffer] Image buffer
 * @param {string} [options.filePath] Path to image file on disk
 * @param {string} [options.mimeType] MIME type (e.g. 'image/jpeg', 'image/png')
 * @returns {Promise<Object>}
 */
async function describeLostFoundImage({ buffer, filePath, mimeType = 'image/jpeg' }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment variables');
  }

  let imgBuffer = buffer;
  if (!imgBuffer && filePath) {
    imgBuffer = fs.readFileSync(filePath);
  }
  if (!imgBuffer || imgBuffer.length === 0) {
    throw new Error('No image data provided for analysis');
  }

  const base64Data = imgBuffer.toString('base64');
  let effectiveMime = mimeType;
  if (effectiveMime === 'image/jpg') effectiveMime = 'image/jpeg';

  const prompt = `You are an expert AI assistant for a university campus Lost and Found office (PUP San Juan).
Analyze this photo of an item reported as lost or found on campus.

Available categories (must match one exactly):
- Personal Items
- School Supplies
- Electronics
- Clothing
- Documents
- Others

Guidelines:
1. item_name: A concise, highly accurate title (e.g. "Navy Blue Hydro Flask 32oz Tumbler", "Casio FX-991EX Scientific Calculator", "Black Leather Bi-Fold Wallet").
2. category: Exactly one from the list above.
3. description: 2-3 detailed sentences specifying primary and secondary colors, brand name / logos, material, visible stickers, scratches, dents, condition, or distinctive marks without guessing.
4. detected_attributes:
   - colors: Array of detected colors (e.g. ["navy blue", "silver", "black"])
   - brand: Brand name if visible or recognizable, or null
   - item_type: General object type (e.g. "tumbler", "calculator", "wallet", "umbrella", "earphones")
   - distinguishing_features: Array of notable attributes (e.g. ["dent on lower rim", "anime sticker on back"])

Respond with valid JSON:
{
  "item_name": "...",
  "category": "...",
  "description": "...",
  "detected_attributes": {
    "colors": ["..."],
    "brand": "...",
    "item_type": "...",
    "distinguishing_features": ["..."]
  }
}`;

  const payload = {
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: effectiveMime,
              data: base64Data
            }
          }
        ]
      }
    ],
    generationConfig: {
      response_mime_type: 'application/json',
      temperature: 0.2
    }
  };

  let lastError = null;
  for (const model of FALLBACK_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      });

      const data = await res.json();
      if (data.error) {
        lastError = new Error(data.error.message || `Gemini API error (${data.error.code})`);
        console.warn(`[LostFoundAi] Model ${model} returned error:`, data.error.message);
        continue;
      }

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        lastError = new Error(`Model ${model} returned empty response`);
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (parseErr) {
        // Strip code block fences if any
        const cleaned = text.replace(/```(?:json)?/g, '').trim();
        parsed = JSON.parse(cleaned);
      }

      return {
        success: true,
        model,
        item_name: String(parsed.item_name || 'Lost & Found Item').trim(),
        category: normalizeCategory(parsed.category),
        description: String(parsed.description || '').trim(),
        detected_attributes: parsed.detected_attributes || {}
      };
    } catch (err) {
      lastError = err;
      console.warn(`[LostFoundAi] Failed with model ${model}:`, err.message);
    }
  }

  throw lastError || new Error('All Gemini vision models failed to analyze the image');
}

module.exports = {
  describeLostFoundImage,
  VALID_CATEGORIES,
  normalizeCategory
};
