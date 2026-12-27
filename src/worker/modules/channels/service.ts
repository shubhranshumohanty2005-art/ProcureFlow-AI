import type { z } from 'zod';
import type { DEFAULT_CATEGORIES, Priority } from '@shared/constants.ts';
import type { aiVoicePrSchema } from '@shared/schemas.ts';
import { constantTimeEqual } from '../../lib/crypto.ts';

export type ParsedVoicePr = z.infer<typeof aiVoicePrSchema>;

export interface TelegramCallbackPayload {
  action: 'approve' | 'reject';
  stepId: string;
}

export interface TelegramCommand {
  command: 'start' | 'pending' | 'help' | 'unknown';
  arg: string | null;
}

/**
 * Verifies Telegram webhook secret header (`X-Telegram-Bot-Api-Secret-Token`).
 * When `options.requireSecret` is true (production), missing `expectedSecret` fails closed.
 * Otherwise, if `TELEGRAM_WEBHOOK_SECRET` is unset, verification passes (dev mode).
 */
export function verifyTelegramWebhookSecret(
  providedHeader: string | undefined | null,
  expectedSecret: string | undefined | null,
  options?: { requireSecret?: boolean },
): boolean {
  const expected = expectedSecret?.trim();
  if (!expected) return !options?.requireSecret;
  if (!providedHeader) return false;
  return constantTimeEqual(providedHeader.trim(), expected);
}

/**
 * Parses inline button callback_data payloads of the form `approve:<stepId>` or `reject:<stepId>`.
 */
export function parseTelegramCallbackData(data: string | undefined | null): TelegramCallbackPayload | null {
  if (!data || typeof data !== 'string') return null;
  const trimmed = data.trim();
  const match = trimmed.match(/^(approve|reject):([a-zA-Z0-9_-]{4,80})$/);
  if (!match) return null;
  const action = match[1];
  const stepId = match[2];
  if ((action !== 'approve' && action !== 'reject') || !stepId) return null;
  return { action, stepId };
}

/**
 * Parses Telegram bot commands like `/start PF8K2M9A`, `/start@MyBot CODE`, `/pending`, `/help`.
 */
export function parseTelegramCommand(text: string | undefined | null): TelegramCommand {
  if (!text || typeof text !== 'string') return { command: 'unknown', arg: null };
  const trimmed = text.trim();
  const match = trimmed.match(/^\/([a-zA-Z_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+(.+))?$/);
  if (!match) return { command: 'unknown', arg: null };
  const cmd = (match[1] ?? '').toLowerCase();
  const arg = match[2]?.trim() || null;
  if (cmd === 'start' || cmd === 'pending' || cmd === 'help') {
    return { command: cmd, arg };
  }
  return { command: 'unknown', arg };
}

const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates an unambiguous 8-character uppercase link code for Telegram `/start <code>`.
 */
export function generateTelegramLinkCode(length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    const idx = (bytes[i] ?? 0) % LINK_CODE_ALPHABET.length;
    out += LINK_CODE_ALPHABET[idx];
  }
  return out;
}

/**
 * Escapes HTML special characters for safe Telegram `parse_mode: 'HTML'` messages.
 */
export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================================
// Deterministic Voice & Text Purchase Request Parser Fallback
// ============================================================

const CATEGORY_KEYWORDS: Array<{ category: (typeof DEFAULT_CATEGORIES)[number]; keywords: RegExp }> = [
  {
    category: 'IT Hardware',
    keywords:
      /\b(laptop|laptops|macbook|thinkpad|dell|hp|lenovo|monitor|monitors|keyboard|keyboards|mouse|mice|headset|headsets|webcam|dock|charger|ssd|ram|server|servers|router|switch|tablet|ipad|iphone|phone|desktop|workstation|ups|cable|cables|hdmi|printer|scanner|projector)\b/i,
  },
  {
    category: 'Cloud & SaaS',
    keywords:
      /\b(aws|azure|gcp|cloud|saas|software|license|licenses|licence|licences|subscription|subscriptions|seat|seats|slack|figma|notion|jira|github|copilot|zoom|workspace|adobe|canva|hosting|domain|ssl|api credits)\b/i,
  },
  {
    category: 'Office Supplies',
    keywords:
      /\b(paper|a4|pen|pens|marker|markers|notebook|notebooks|folder|folders|file|files|toner|cartridge|cartridges|ink|stapler|envelope|envelopes|sticky notes|whiteboard|stationery|coffee|tea|tissue|tissues|water|cups|snacks)\b/i,
  },
  {
    category: 'Logistics',
    keywords:
      /\b(courier|freight|shipping|shipment|delivery|transport|truck|tempo|logistics|cargo|dispatch|warehouse|pallet|pallets|packing|packaging|bubble wrap|cardboard|boxes|carton|cartons|tape|airway)\b/i,
  },
  {
    category: 'Facilities',
    keywords:
      /\b(chair|chairs|desk|desks|table|tables|cabinet|furniture|ac|air conditioner|hvac|light|lights|led|bulb|fan|plumbing|cleaning|sanitizer|soap|housekeeping|security|cctv|badge|badges|pest control|repair|maintenance|carpet|paint)\b/i,
  },
  {
    category: 'Professional Services',
    keywords:
      /\b(consulting|consultant|audit|auditor|legal|lawyer|attorney|ca|chartered accountant|accounting|recruitment|agency|training|workshop|trainer|advisory|design service|freelancer|contractor|retainer)\b/i,
  },
  {
    category: 'Manufacturing',
    keywords:
      /\b(steel|aluminum|aluminium|metal|bolt|bolts|nut|nuts|screw|screws|bearing|bearings|valve|valves|pipe|pipes|sheet|raw material|component|components|pcb|sensor|sensors|motor|motors|cnc|weld|welding|lubricant|chemical|resin)\b/i,
  },
  {
    category: 'Marketing',
    keywords:
      /\b(ads|advertising|banner|banners|brochure|brochures|flyer|flyers|poster|posters|merch|merchandise|t-shirt|tshirt|swags|swag|campaign|event|booth|standee|print|branding|sponsorship|giveaway)\b/i,
  },
];

const KNOWN_UNITS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\b(?:pieces?|pcs\.?)\b/i, canonical: 'pcs' },
  { pattern: /\b(?:units?)\b/i, canonical: 'units' },
  { pattern: /\b(?:reams?)\b/i, canonical: 'reams' },
  { pattern: /\b(?:box(?:es)?)\b/i, canonical: 'boxes' },
  { pattern: /\b(?:cartons?)\b/i, canonical: 'cartons' },
  { pattern: /\b(?:packs?|packets?)\b/i, canonical: 'packs' },
  { pattern: /\b(?:sets?)\b/i, canonical: 'sets' },
  { pattern: /\b(?:pairs?)\b/i, canonical: 'pairs' },
  { pattern: /\b(?:rolls?)\b/i, canonical: 'rolls' },
  { pattern: /\b(?:kits?)\b/i, canonical: 'kits' },
  { pattern: /\b(?:licenses?|licences?)\b/i, canonical: 'licenses' },
  { pattern: /\b(?:seats?)\b/i, canonical: 'seats' },
  { pattern: /\b(?:months?)\b/i, canonical: 'months' },
  { pattern: /\b(?:kgs?|kilograms?)\b/i, canonical: 'kg' },
  { pattern: /\b(?:liters?|litres?|ltrs?)\b/i, canonical: 'liters' },
  { pattern: /\b(?:cartridges?)\b/i, canonical: 'cartridges' },
  { pattern: /\b(?:bags?)\b/i, canonical: 'bags' },
  { pattern: /\b(?:bottles?)\b/i, canonical: 'bottles' },
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  hundred: 100,
  dozen: 12,
};

export function detectCategory(text: string): string {
  let bestCategory: string = 'Office Supplies';
  let bestScore = 0;

  for (const entry of CATEGORY_KEYWORDS) {
    const matches = text.match(new RegExp(entry.keywords.source, 'gi'));
    const score = matches?.length ?? 0;
    if (score > bestScore) {
      bestScore = score;
      bestCategory = entry.category;
    }
  }
  return bestScore > 0 ? bestCategory : 'Office Supplies';
}

export function detectPriority(text: string): Priority {
  if (/\b(low priority|no rush|not urgent|non[- ]urgent|whenever|next month|whenever possible)\b/i.test(text)) {
    return 'low';
  }
  if (/\b(urgent|urgently|asap|immediately|emergency|critical|today|right away|p0|p1)\b/i.test(text)) {
    return 'urgent';
  }
  if (/\b(high priority|soon|tomorrow|this week|quickly|fast|priority|rush|important)\b/i.test(text)) {
    return 'high';
  }
  return 'medium';
}

export function detectNeededByDate(text: string, referenceDate = new Date()): string | null {
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch?.[1]) return isoMatch[1];

  const toDateStr = (d: Date) => d.toISOString().slice(0, 10);

  if (/\btoday\b/i.test(text)) {
    return toDateStr(referenceDate);
  }
  if (/\btomorrow\b/i.test(text)) {
    const d = new Date(referenceDate.getTime() + 86_400_000);
    return toDateStr(d);
  }
  const inDaysMatch = text.match(/\b(?:in|within)\s+(\d{1,3})\s+days?\b/i);
  if (inDaysMatch?.[1]) {
    const days = Number(inDaysMatch[1]);
    if (Number.isFinite(days) && days > 0 && days <= 365) {
      return toDateStr(new Date(referenceDate.getTime() + days * 86_400_000));
    }
  }
  if (/\bnext week\b/i.test(text)) {
    return toDateStr(new Date(referenceDate.getTime() + 7 * 86_400_000));
  }
  if (/\bnext month\b/i.test(text)) {
    return toDateStr(new Date(referenceDate.getTime() + 30 * 86_400_000));
  }
  return null;
}

/**
 * Parses Indian & shorthand currency amounts:
 * "1,20,000" -> 120000, "45k" -> 45000, "1.5 lakh" -> 150000, "2.5L" -> 250000, "1.2 cr" -> 12000000
 */
export function parseInrAmountString(raw: string): number | null {
  const normalized = raw.trim().replace(/,/g, '').toLowerCase();
  const match = normalized.match(/^(\d+(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|lac|lacs|l|cr|crore|crores)?$/i);
  if (!match?.[1]) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base < 0) return null;
  const suffix = (match[2] ?? '').toLowerCase();
  if (suffix === 'k' || suffix === 'thousand') return Math.round(base * 1_000);
  if (suffix === 'lakh' || suffix === 'lakhs' || suffix === 'lac' || suffix === 'lacs' || suffix === 'l') {
    return Math.round(base * 1_00_000);
  }
  if (suffix === 'cr' || suffix === 'crore' || suffix === 'crores') {
    return Math.round(base * 1_00_00_000);
  }
  return Math.round(base);
}

interface ExtractedPrice {
  amountRupees: number;
  isTotal: boolean;
  matchedText: string;
}

function extractPriceFromSegment(segment: string): ExtractedPrice | null {
  // Pattern 1: Currency symbol / code prefix (₹, Rs., Rs, INR)
  const currencyRegex =
    /(?:(?:total|budget|worth|for\s+all|approx\.?|about|around|at|@)\s+)?(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|crores?|cr|l)?(?:\s*(each|per\s+\w+|apiece|total|altogether|all))?/i;
  const m1 = segment.match(currencyRegex);
  if (m1?.[1]) {
    const rawAmt = `${m1[1]}${m1[2] ?? ''}`;
    const amt = parseInrAmountString(rawAmt);
    if (amt !== null && amt > 0) {
      const fullMatch = m1[0];
      const suffix = (m1[3] ?? '').toLowerCase();
      const isEach = /each|per\s+|apiece|@|^at\s+/i.test(fullMatch) || /each|per|apiece/i.test(suffix);
      const isTotal =
        !isEach &&
        (/\b(total|budget|worth|altogether|for\s+all)\b/i.test(fullMatch) ||
          /\b(total|altogether|all)\b/i.test(suffix) ||
          /\bfor\s+(?:₹|rs\.?|inr)/i.test(fullMatch));
      return { amountRupees: amt, isTotal, matchedText: fullMatch };
    }
  }

  // Pattern 2: "@ 65000", "at 45k each", "worth 1.5 lakh" without currency prefix
  const contextualRegex =
    /(@|\b(?:at|for|worth|budget|around|approx\.?))\s+(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|crores?|cr)?(?:\s*(each|per\s+\w+|apiece|total|rupees?))?/i;
  const m2 = segment.match(contextualRegex);
  if (m2?.[2]) {
    const prep = (m2[1] ?? '').toLowerCase();
    const suffix = (m2[4] ?? '').toLowerCase();
    // Avoid mistaking "for 5 days" or "for 3 months" for a price
    if (/\b\d[\d,]*(?:\.\d+)?\s*(?:days?|weeks?|months?|years?|people|members?|staff|employees?|engineers?)\b/i.test(m2[0])) {
      return null;
    }
    const rawAmt = `${m2[2]}${m2[3] ?? ''}`;
    const amt = parseInrAmountString(rawAmt);
    const hasPriceSignal = Boolean(m2[3]) || /each|per|total|rupee|apiece/i.test(suffix) || prep === '@' || amt !== null && amt >= 100;
    if (amt !== null && amt > 0 && hasPriceSignal) {
      const isEach = prep === '@' || prep === 'at' || /each|per|apiece/i.test(suffix);
      const isTotal = !isEach && (prep === 'worth' || prep === 'budget' || prep === 'for' || /total/i.test(suffix));
      return { amountRupees: amt, isTotal, matchedText: m2[0] };
    }
  }

  return null;
}

function splitIntoItemSegments(text: string): string[] {
  // Replace commas inside digits (e.g. 1,20,000) temporarily so we can split on list commas safely
  const sentinel = '\u0000';
  const protectedText = text.replace(/(\d),(?=\d)/g, `$1${sentinel}`);

  const rawParts = protectedText
    .split(/(?:\r?\n+|;|\s*,\s*and\s+|\s+and\s+|\s*,\s*|\s*\+\s*)/i)
    .map((part) => part.replaceAll(sentinel, ',').trim())
    .filter((part) => part.length > 0);

  // Merge trailing standalone price/qualifier clauses back onto the previous item
  const merged: string[] = [];
  for (const part of rawParts) {
    const isStandalonePriceOrUrgency =
      /^(?:at|@|for|worth|budget|total|approx\.?|₹|rs\.?|inr|urgent(?:ly)?|asap|needed\s+by|by\s+\w+|please|thanks)/i.test(part) &&
      !/^\d+\s+[a-z]{3,}/i.test(part);
    if (isStandalonePriceOrUrgency && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

function parseSingleItemSegment(segment: string, globalCategory: string): {
  itemName: string;
  quantity: number;
  unit: string;
  estimatedUnitPriceRupees: number;
} | null {
  let cleaned = segment
    .replace(/^(?:and|plus|also)\s+/i, '')
    .replace(
      /^(?:please\s+)?(?:urgently\s+)?(?:can you\s+)?(?:we\s+)?(?:i\s+)?(?:need(?:s|ed)?|order|buy|purchase|procure|get|request(?:ing)?|arrange|renew|restock|replace|upgrade|book)\s+(?:to\s+(?:buy|order|purchase|procure|renew)\s+)?/i,
      '',
    )
    .replace(/\b(?:urgent(?:ly)?|asap|immediately|right away|high priority|low priority|please|thanks|thank you|for our team|for the team|for office|for the office)\b/gi, ' ')
    .replace(/\b(?:needed|required|deliver(?:ed)?)\s+by\s+(?:today|tomorrow|next\s+week|next\s+month|20\d{2}-\d{2}-\d{2})\b/gi, ' ')
    .replace(/\bby\s+(?:today|tomorrow|next\s+week|next\s+month|20\d{2}-\d{2}-\d{2})\b/gi, ' ')
    .replace(/\b(?:in|within)\s+\d{1,3}\s+days?\b/gi, ' ')
    .trim();

  if (!cleaned || cleaned.length < 2) return null;

  const priceInfo = extractPriceFromSegment(cleaned);
  if (priceInfo) {
    cleaned = cleaned.replace(priceInfo.matchedText, ' ').trim();
  }

  // Extract quantity (numeric or word)
  let quantity = 1;
  let qtyMatched = false;

  const numQtyMatch = cleaned.match(/^(?:qty[:\s]*)?(\d{1,6})\s*(?:x|×)?\s+/i);
  if (numQtyMatch?.[1]) {
    const parsedQty = Number(numQtyMatch[1]);
    if (Number.isInteger(parsedQty) && parsedQty > 0 && parsedQty <= 100_000) {
      quantity = parsedQty;
      cleaned = cleaned.slice(numQtyMatch[0].length).trim();
      qtyMatched = true;
    }
  } else {
    const wordQtyRegex = new RegExp(`^(${Object.keys(NUMBER_WORDS).join('|')})\\s+`, 'i');
    const wordMatch = cleaned.match(wordQtyRegex);
    if (wordMatch?.[1]) {
      const val = NUMBER_WORDS[wordMatch[1].toLowerCase()];
      if (val) {
        quantity = val;
        cleaned = cleaned.slice(wordMatch[0].length).trim();
        qtyMatched = true;
      }
    }
  }

  if (!qtyMatched) {
    const trailingQty = cleaned.match(/\b(?:qty|quantity|x|×)\s*[:=]?\s*(\d{1,6})\b/i);
    if (trailingQty?.[1]) {
      quantity = Math.max(1, Number(trailingQty[1]));
      cleaned = cleaned.replace(trailingQty[0], ' ').trim();
    }
  }

  // Extract unit
  let unit = 'units';
  for (const u of KNOWN_UNITS) {
    const match = cleaned.match(new RegExp(`^(${u.pattern.source})\\s+(?:of\\s+)?`, 'i'));
    if (match) {
      unit = u.canonical;
      cleaned = cleaned.slice(match[0].length).trim();
      break;
    }
    const inlineMatch = cleaned.match(u.pattern);
    if (inlineMatch) {
      unit = u.canonical;
      break;
    }
  }

  // Clean trailing punctuation & dangling prepositions
  const itemName = cleaned
    .replace(/\b(?:each|per\s+unit|apiece|total|approx\.?|roughly|about|around)\b/gi, ' ')
    .replace(/^(?:of|for|a|an|the)\s+/i, '')
    .replace(/\s+(?:of|for|at|@|with|in|to|and)$/i, '')
    .replace(/[.,;:!?-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!itemName || itemName.length < 2) {
    if (!priceInfo && !qtyMatched) return null;
    return {
      itemName: `${globalCategory} Item`,
      quantity,
      unit,
      estimatedUnitPriceRupees: priceInfo
        ? priceInfo.isTotal && quantity > 1
          ? Math.round(priceInfo.amountRupees / quantity)
          : priceInfo.amountRupees
        : 0,
    };
  }

  const capitalizedName = itemName.charAt(0).toUpperCase() + itemName.slice(1);
  let estimatedUnitPriceRupees = 0;
  if (priceInfo) {
    estimatedUnitPriceRupees =
      priceInfo.isTotal && quantity > 1
        ? Math.round(priceInfo.amountRupees / quantity)
        : priceInfo.amountRupees;
  }

  return {
    itemName: capitalizedName.slice(0, 200),
    quantity,
    unit,
    estimatedUnitPriceRupees,
  };
}

/**
 * Deterministic regex-based voice/text purchase request parser.
 * Used as a guaranteed fallback whenever Workers AI is unavailable or fails schema validation.
 */
export function parseVoicePrDeterministic(rawText: string, referenceDate = new Date()): ParsedVoicePr {
  const cleanedText = rawText.replace(/\s+/g, ' ').trim();
  const category = detectCategory(cleanedText);
  const priority = detectPriority(cleanedText);
  const neededByDate = detectNeededByDate(cleanedText, referenceDate);

  const segments = splitIntoItemSegments(rawText);
  const items: ParsedVoicePr['items'] = [];

  for (const segment of segments) {
    const parsedItem = parseSingleItemSegment(segment, category);
    if (parsedItem) {
      items.push(parsedItem);
    }
  }

  // Fallback if segment splitting produced nothing usable
  if (items.length === 0) {
    const fallbackPrice = extractPriceFromSegment(cleanedText);
    const shortName = cleanedText.slice(0, 120) || 'Requested Item';
    items.push({
      itemName: shortName,
      quantity: 1,
      unit: 'units',
      estimatedUnitPriceRupees: fallbackPrice?.amountRupees ?? 0,
    });
  }

  const firstItem = items[0]!;
  const title =
    items.length === 1
      ? `${firstItem.quantity}× ${firstItem.itemName}`.slice(0, 200)
      : `${category} Request (${items.length} items) — ${firstItem.itemName}`.slice(0, 200);

  return {
    title,
    category,
    priority,
    justification: cleanedText.slice(0, 600),
    neededByDate,
    items: items.slice(0, 25),
  };
}
