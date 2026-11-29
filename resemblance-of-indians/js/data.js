// Loads /data and joins it into one model. All content comes from the JSON
// files; this module only parses dates and builds lookups.

const FILES = ['events', 'tribal_status', 'people', 'quotes', 'themes'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const STATUS_LABEL = {
  verified: 'Verified',
  essay: 'From the essay',
  flagged: 'Flagged',
};

export const PRECISION_LABEL = {
  day: 'Exact day',
  month: 'Month known',
  year: 'Year known',
  approx: 'Approximate date',
  decade: 'Span of decades',
};

export const GROUP_LABEL = {
  mashpee: 'Mashpee',
  gay_head: 'Aquinnah / Gay Head',
  vineyard: "Martha's Vineyard",
  state: 'Commonwealth officials',
  race_science: 'Race science',
  trial: 'Trial counsel',
  media: 'Press & media',
};

/** "1869-02-09" -> {y:1869, m:2, d:9}; missing parts are null. */
export function parseISO(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return { y, m: m || null, d: d || null };
}

/** Milliseconds (UTC) -> decimal year, e.g. 1869.11 */
function toDecimal(ms) {
  const yr = new Date(ms).getUTCFullYear();
  const a = Date.UTC(yr, 0, 1);
  const b = Date.UTC(yr + 1, 0, 1);
  return yr + (ms - a) / (b - a);
}

/** Start of the period a partial date names, as a decimal year. */
export function startOf(p) {
  return toDecimal(Date.UTC(p.y, p.m ? p.m - 1 : 0, p.d || 1));
}

/** End (exclusive) of the period a partial date names, as a decimal year. */
export function endOf(p) {
  if (p.d) return toDecimal(Date.UTC(p.y, p.m - 1, p.d + 1));
  if (p.m) return toDecimal(Date.UTC(p.y, p.m, 1));
  return p.y + 1;
}

export function formatPart(p) {
  if (p.d) return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
  if (p.m) return `${MONTHS[p.m - 1]} ${p.y}`;
  return String(p.y);
}

/** Human date label for an event or quote. */
export function formatDate(date, endDate, precision) {
  const a = parseISO(date);
  let label;
  if (endDate) {
    const b = parseISO(endDate);
    if (a.y === b.y && a.m && b.m && !a.d && !b.d) {
      label = `${MONTHS[a.m - 1]}–${MONTHS[b.m - 1]} ${a.y}`;
    } else {
      label = `${formatPart(a)}–${formatPart(b)}`;
    }
  } else {
    label = formatPart(a);
  }
  return precision === 'approx' ? `c. ${label}` : label;
}

/**
 * Paired reading: earliest-year quotes form the left column ("the record"),
 * later quotes the right ("read again"). If all quotes share a year, the
 * left column is the earlier events their events echo.
 */
function buildPairs(config, quotes, eventById) {
  const byStart = (a, b) => a.start - b.start || Number(b.featured) - Number(a.featured);
  return config.map((p) => {
    const qs = quotes.filter((q) => q.pair_id === p.id).sort(byStart);
    const years = [...new Set(qs.map((q) => q.year))];
    let left;
    let right;
    if (years.length >= 2) {
      const y0 = Math.min(...years);
      left = qs.filter((q) => q.year === y0).map((q) => ({ kind: 'quote', q, start: q.start }));
      right = qs.filter((q) => q.year !== y0).map((q) => ({ kind: 'quote', q, start: q.start }));
    } else {
      const firstStart = qs.length ? qs[0].start : Infinity;
      const earlier = new Map();
      for (const q of qs) {
        for (const id of eventById.get(q.event_id)?.echoIds || []) {
          const e = eventById.get(id);
          if (e && e.start < firstStart) earlier.set(e.id, e);
        }
      }
      left = [...earlier.values()].sort((a, b) => a.start - b.start)
        .map((e) => ({ kind: 'event', e, start: e.start }));
      right = qs.map((q) => ({ kind: 'quote', q, start: q.start }));
    }

    // Guard: the heading must be verbatim from the named source.
    const src = p.heading_quote ? quotes.find((q) => q.id === p.heading_quote)?.text
      : p.heading_event ? eventById.get(p.heading_event)?.title : '';
    if (!src || !src.includes(p.heading)) {
      console.warn(`pairs.json: heading for "${p.id}" is not found verbatim in its source.`);
    }
    const headingSource = p.heading_quote
      ? quotes.find((q) => q.id === p.heading_quote)
      : eventById.get(p.heading_event);

    const gap = left.length && right.length ? Math.round(right[0].start - left[0].start) : null;
    return { ...p, left, right, gapYears: gap, headingSource };
  }).filter((p) => p.left.length && p.right.length);
}

async function fetchJSON(base, name) {
  const res = await fetch(`${base}${name}.json`);
  if (!res.ok) throw new Error(`Could not load ${name}.json (${res.status})`);
  return res.json();
}

export async function loadData(base = 'data/') {
  const [ev, status, ppl, qs, th] = await Promise.all(FILES.map((f) => fetchJSON(base, f)));
  // Optional: background maps. The site works without them.
  const mapsFile = await fetchJSON(base, 'maps').catch(() => ({ maps: [] }));
  const maps = mapsFile.maps.map((m) => ({
    ...m,
    dateLabel: m.date ? formatDate(m.date, null, null) : 'Date to confirm',
  }));

  const categories = th.categories;
  const themes = th.themes;
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const themeById = new Map(themes.map((t) => [t.id, t]));
  const personById = new Map(ppl.people.map((p) => [p.id, { ...p, eventIds: [] }]));

  const events = ev.events.map((raw) => {
    const a = parseISO(raw.date);
    const b = raw.end_date ? parseISO(raw.end_date) : null;
    return {
      ...raw,
      start: startOf(a),
      end: b ? endOf(b) : endOf(a),
      isSpan: Boolean(b),
      dateLabel: formatDate(raw.date, raw.end_date, raw.precision),
      quotes: [],
      echoIds: new Set(),
    };
  });
  events.sort((x, y) => x.start - y.start);
  const eventById = new Map(events.map((e) => [e.id, e]));

  // Echoes are stored one-way in the data; treat them as connections both ways.
  // `echoPairs` keeps one entry per connected pair for drawing arcs.
  const pairKeys = new Set();
  const echoPairs = [];
  for (const e of events) {
    for (const otherId of e.echoes || []) {
      const other = eventById.get(otherId);
      if (!other) continue;
      e.echoIds.add(otherId);
      other.echoIds.add(e.id);
      const key = [e.id, otherId].sort().join('|');
      if (!pairKeys.has(key)) {
        pairKeys.add(key);
        const [early, late] = e.start <= other.start ? [e, other] : [other, e];
        echoPairs.push({ key, source: early, target: late });
      }
    }
    for (const pid of e.people || []) personById.get(pid)?.eventIds.push(e.id);
  }

  const quotes = qs.quotes.map((q) => ({
    ...q,
    start: startOf(parseISO(q.date)),
    year: parseISO(q.date).y,
    dateLabel: formatDate(q.date, null, null),
    speakerObj: q.speaker ? personById.get(q.speaker) || null : null,
  }));
  for (const q of quotes) eventById.get(q.event_id)?.quotes.push(q);
  for (const e of events) e.quotes.sort((x, y) => Number(y.featured) - Number(x.featured));

  const tribalStatus = {
    ...status,
    // Citation is carried in the file's _about line ("Source: ...").
    source: (String(status._about || '').match(/Source:\s*(.+?)\.?$/) || [])[1] || null,
    questions: status.questions.map((q) => ({
      ...q,
      start: startOf(parseISO(q.date)),
      dateLabel: formatDate(q.date, null, 'day'),
    })),
  };
  tribalStatus.byEventId = new Map(tribalStatus.questions.map((q) => [q.event_id, q]));

  const pairs = buildPairs(
    (await fetchJSON(base, 'pairs').catch(() => ({ pairs: [] }))).pairs,
    quotes, eventById,
  );

  return {
    pairs,
    events, eventById, echoPairs,
    categories, categoryById,
    themes, themeById,
    people: [...personById.values()], personById,
    quotes, tribalStatus,
    maps,
  };
}
