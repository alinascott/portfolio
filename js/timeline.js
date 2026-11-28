// Swimlane timeline: one lane per category, broken time scale, zoom/pan.
import { brokenScale, SEGMENTS } from './scale.js';
import { STATUS_LABEL } from './data.js';

const d3 = window.d3;

// Must match --serif in style.css: label widths are measured with this font.
const SERIF = '"Spectral", Georgia, serif';
const SANS = '"IBM Plex Sans", "Helvetica Neue", Arial, sans-serif'; // must match --sans
const CFG = {
  labelColWide: 172,
  labelColNarrow: 100,
  padRight: 16,
  padTop: 12,
  arcBand: 104,    // space above the lanes for echo arcs to rise into
  rowH: 24,
  lanePad: 8,
  laneMinH: 40,
  axisH: 40,
  statusH: 66,     // tribal-status track under the axis
  statusR: 8,
  statusGap: 22,   // min px between status markers (dodged if closer)
  bottomPad: 8,
  r: 5.5,
  minGap: 4,       // px between marks sharing a row
  labelGap: 8,     // px kept clear after a label
  labelFont: `12px ${SERIF}`,
  maxK: 40,
};

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let measureCtx;
function textWidth(s, font) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = font;
  return measureCtx.measureText(s).width;
}

function wrapWords(text, maxChars) {
  const lines = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && (line + ' ' + w).length > maxChars) { lines.push(line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}

const mid = (d) => (d.start + d.end) / 2;

/**
 * The arc the essay turns on: one 1859 record's legal afterlife in 1977
 * (named in CLAUDE.md). Drawn heavier and labelled; never dimmed.
 */
const KEY_ECHO = {
  source: 'earle-enumeration-1859',
  targets: new Set(['oakley-cross-1977', 'pocknett-testimony-1977']),
};
const isKeyPair = (p) =>
  (p.source.id === KEY_ECHO.source && KEY_ECHO.targets.has(p.target.id)) ||
  (p.target.id === KEY_ECHO.source && KEY_ECHO.targets.has(p.source.id));

const MIN_LABEL_PX = 64;
/** Longest prefix of `title` (on a word boundary, plus "…") that fits `avail` px. */
function fitText(title, avail) {
  if (avail < MIN_LABEL_PX) return null;
  if (textWidth(title, CFG.labelFont) <= avail) return title;
  const words = title.split(' ');
  for (let n = words.length - 1; n > 0; n--) {
    const s = `${words.slice(0, n).join(' ').replace(/[,;:—–-]$/, '')}…`;
    if (textWidth(s, CFG.labelFont) <= avail) return s;
  }
  return null;
}

export function createTimeline(container, data, { onSelect, onMap, tooltip }) {
  const svg = d3.select(container).append('svg')
    .attr('class', 'tl')
    .attr('role', 'group')
    .attr('aria-label', 'Timeline from 1650 to 2024, one lane per category. Tab through events in date order; press Enter to open one.');

  const defs = svg.append('defs');
  const clipRect = defs.append('clipPath').attr('id', 'tl-clip').append('rect');
  const hatch = defs.append('pattern')
    .attr('id', 'tl-hatch').attr('patternUnits', 'userSpaceOnUse')
    .attr('width', 4).attr('height', 4).attr('patternTransform', 'rotate(45)');
  hatch.append('rect').attr('class', 'hatch-bg').attr('width', 4).attr('height', 4);
  hatch.append('line').attr('class', 'hatch-line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 4);

  const gLaneBg = svg.append('g').attr('class', 'lane-bgs').attr('aria-hidden', 'true');
  const gLaneLabels = svg.append('g').attr('class', 'lane-labels').attr('aria-hidden', 'true');
  // Soft left/right fade for the era maps (in each image's own box).
  const fade = defs.append('linearGradient').attr('id', 'era-fade-grad');
  [[0, 0], [0.16, 1], [0.84, 1], [1, 0]].forEach(([o, a]) =>
    fade.append('stop').attr('offset', o).attr('stop-color', '#fff').attr('stop-opacity', a));
  defs.append('mask').attr('id', 'era-fade')
    .attr('maskContentUnits', 'objectBoundingBox')
    .append('rect').attr('width', 1).attr('height', 1).attr('fill', 'url(#era-fade-grad)');

  const gPlot = svg.append('g').attr('clip-path', 'url(#tl-clip)');
  // Archival maps sit behind everything in the plot, one per era.
  const gMaps = gPlot.append('g').attr('class', 'era-maps');
  const gBreaks = gPlot.append('g').attr('class', 'breaks').attr('aria-hidden', 'true');
  // Arcs are decorative for assistive tech: the same links are listed in
  // the panel under "Connected across time".
  const gArcs = gPlot.append('g').attr('class', 'arcs').attr('aria-hidden', 'true');
  const gAxis = gPlot.append('g').attr('class', 'axis').attr('aria-hidden', 'true');
  const gGuide = gPlot.append('g').attr('class', 'status-guide').attr('aria-hidden', 'true');
  const gMarks = gPlot.append('g').attr('class', 'marks');
  const gStatus = gPlot.append('g').attr('class', 'status-track')
    .attr('role', 'group')
    .attr('aria-label', 'Jury findings: was Mashpee a tribe on each of six dates?');
  const gStatusLabel = svg.append('g').attr('class', 'lane-labels').attr('aria-hidden', 'true');

  let W = 0, H = 0, x0 = 0, x1 = 0, laneBottom = 0;
  let base, lanes = [];
  let t = d3.zoomIdentity;
  let selectedId = null;
  let hoverId = null;
  let arcMode = 'key';           // 'all' | 'key' | 'off'
  let match = null;              // Set of event ids passing the filters, or null = all
  let rovingId = data.events[0]?.id; // the one event in the Tab order
  const passes = (id) => !match || match.has(id);
  const pairs = data.echoPairs.map((p) => ({ ...p, isKey: isKeyPair(p) }));

  const X = (v) => t.applyX(base(v));

  // ---- zoom -------------------------------------------------------------
  const zoom = d3.zoom()
    .scaleExtent([1, CFG.maxK])
    .filter((ev) => (ev.type === 'wheel' ? ev.ctrlKey || ev.metaKey : !ev.button))
    .on('zoom', (ev) => { t = ev.transform; render(); });

  svg.call(zoom).on('dblclick.zoom', null).style('touch-action', 'pan-y');
  // Horizontal trackpad scroll pans; vertical scroll is left to the page.
  svg.on('wheel.pan', (ev) => {
    if (ev.ctrlKey || ev.metaKey) return;
    if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
      ev.preventDefault();
      zoom.translateBy(svg, -ev.deltaX / t.k, 0);
    }
  }, { passive: false });

  function moveTo(transform, animate) {
    const target = animate && !reducedMotion() ? svg.transition().duration(550) : svg;
    target.call(zoom.transform, transform);
  }

  // ---- layout (on load and resize) -------------------------------------
  function layout() {
    W = container.clientWidth;
    const labelCol = W < 640 ? CFG.labelColNarrow : CFG.labelColWide;
    x0 = labelCol;
    x1 = W - CFG.padRight;
    base = brokenScale(SEGMENTS, [x0, x1]);

    const mapTagRoom = loadedMaps.length ? 18 : 0;
    let y = CFG.padTop + (arcMode === 'off' ? mapTagRoom : CFG.arcBand);
    lanes = data.categories.map((c) => {
      const evs = data.events.filter((e) => e.category === c.id);
      const rowEnds = [];
      for (const e of evs) {
        const a = e.isSpan ? base(e.start) : base(mid(e)) - CFG.r;
        const b = e.isSpan ? Math.max(base(e.end), a + 8) : a + 2 * CFG.r;
        let row = rowEnds.findIndex((end) => end + CFG.minGap <= a);
        if (row === -1) { row = rowEnds.length; rowEnds.push(0); }
        rowEnds[row] = b;
        e._row = row;
      }
      const rows = Math.max(1, rowEnds.length);
      const h = Math.max(CFG.laneMinH, CFG.lanePad * 2 + rows * CFG.rowH);
      const top = y + (h - rows * CFG.rowH) / 2;
      for (const e of evs) e._cy = top + CFG.rowH * (e._row + 0.5);
      const lane = { ...c, y, h, rows, events: evs };
      y += h;
      return lane;
    });
    laneBottom = y;
    H = laneBottom + CFG.axisH + CFG.statusH + CFG.bottomPad;

    svg.attr('width', W).attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    clipRect.attr('x', x0).attr('y', 0).attr('width', x1 - x0).attr('height', H);
    zoom.extent([[x0, 0], [x1, H]]).translateExtent([[x0, -Infinity], [x1, Infinity]]);

    drawLanes(labelCol);
  }

  function drawLanes(labelCol) {
    gLaneBg.selectAll('rect').data(lanes, (d) => d.id).join('rect')
      .attr('class', (d, i) => (i % 2 ? 'lane-bg alt' : 'lane-bg'))
      .attr('x', 0).attr('width', W).attr('y', (d) => d.y).attr('height', (d) => d.h);

    const maxChars = labelCol < 150 ? 11 : 20;
    gLaneLabels.selectAll('text').data(lanes, (d) => d.id).join('text')
      .attr('class', 'lane-label')
      .each(function (d) {
        const lines = wrapWords(d.label, maxChars);
        const lh = 14;
        const y0 = d.y + d.h / 2 - ((lines.length - 1) * lh) / 2 + 4;
        d3.select(this).selectAll('tspan').data(lines).join('tspan')
          .attr('x', 12).attr('y', (_, i) => y0 + i * lh).text((s) => s);
      });

    gAxis.selectAll('line.axis-line').data([0]).join('line')
      .attr('class', 'axis-line')
      .attr('x1', x0 - 2000).attr('x2', x1 + 2000)
      .attr('y1', laneBottom + 0.5).attr('y2', laneBottom + 0.5);

    // Status track: band + left-column label.
    const top = statusTop();
    gLaneBg.selectAll('rect.status-bg').data([0]).join('rect')
      .attr('class', 'status-bg')
      .attr('x', 0).attr('width', W)
      .attr('y', top - 4).attr('height', CFG.statusH);
    const lines = labelCol < 150 ? ['Jury: a', 'tribe on', 'this date?'] : ['Jury: a tribe', 'on this date?'];
    gStatusLabel.selectAll('text').data([lines]).join('text')
      .attr('class', 'lane-label status-label')
      .each(function (ls) {
        const y0 = top + 22 - ((ls.length - 1) * 14) / 2;
        d3.select(this).selectAll('tspan').data(ls).join('tspan')
          .attr('x', 12).attr('y', (_, i) => y0 + i * 14).text((s) => s);
      });
  }

  const statusTop = () => laneBottom + CFG.axisH;

  // ---- marks ------------------------------------------------------------
  const ariaLabel = (d) => [
    d.dateLabel,
    d.title,
    data.categoryById.get(d.category)?.label,
    STATUS_LABEL[d.status],
    d.quotes.length ? `${d.quotes.length} quotation${d.quotes.length > 1 ? 's' : ''}` : null,
  ].filter(Boolean).join('. ');

  const marks = gMarks.selectAll('g.ev').data(data.events, (d) => d.id).join((enter) => {
    const g = enter.append('g')
      .attr('class', (d) => `ev prec-${d.precision} status-${d.status}${d.isSpan ? ' is-span' : ''}`)
      .attr('tabindex', (d) => (d.id === rovingId ? 0 : -1))
      .attr('role', 'button')
      .attr('aria-label', ariaLabel)
      .attr('data-id', (d) => d.id);

    g.each(function (d) {
      const s = d3.select(this);
      // Invisible, larger hit target for pointer and touch.
      s.append('rect').attr('class', 'hit');
      if (d.isSpan) s.append('rect').attr('class', 'shape');
      else s.append('circle').attr('class', 'shape').attr('r', CFG.r);
      if (d.status === 'flagged') s.append('text').attr('class', 'flag-glyph').text('⚑');
      s.append('text').attr('class', 'ev-label').text(d.title);
    });

    g.on('click', (ev, d) => onSelect(d.id))
      .on('keydown', (ev, d) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(d.id); return; }
        if (ev.key === 'Escape') { onSelect(null); return; }
        const next = navTarget(d, ev.key);
        if (next !== undefined) {
          ev.preventDefault();
          if (next) focusEvent(next.id);
        }
      })
      .on('pointerenter pointermove', (ev, d) => { setHover(d.id); tooltip.show(d, ev.clientX, ev.clientY); })
      .on('pointerleave', () => { setHover(null); tooltip.hide(); })
      .on('focus', function (ev, d) {
        setRoving(d.id);
        reveal(d.id);
        setHover(d.id);
        const r = this.querySelector('.shape').getBoundingClientRect();
        tooltip.show(d, r.left + r.width / 2, r.top);
      })
      .on('blur', () => { setHover(null); tooltip.hide(); });
    return g;
  });

  // ---- keyboard navigation ---------------------------------------------
  // ←/→ previous/next event in time; ↑/↓ nearest event in the lane above/below;
  // Home/End first/last. Only events passing the filters are visited.
  // Returns undefined for keys it does not handle, null when there is nowhere to go.
  function navTarget(d, key) {
    const visible = data.events.filter((e) => passes(e.id));
    const i = visible.indexOf(d);
    if (key === 'ArrowRight') return visible[i + 1] || null;
    if (key === 'ArrowLeft') return i > 0 ? visible[i - 1] : null;
    if (key === 'Home') return visible[0] || null;
    if (key === 'End') return visible[visible.length - 1] || null;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1;
      const li = lanes.findIndex((l) => l.id === d.category);
      const here = X(mid(d));
      for (let k = li + step; k >= 0 && k < lanes.length; k += step) {
        const cands = lanes[k].events.filter((e) => passes(e.id));
        if (cands.length) {
          return cands.reduce((best, e) =>
            (Math.abs(X(mid(e)) - here) < Math.abs(X(mid(best)) - here) ? e : best));
        }
      }
      return null;
    }
    return undefined;
  }

  function setRoving(id) {
    rovingId = id;
    marks.attr('tabindex', (e) => (e.id === rovingId ? 0 : -1));
  }

  function spanHeight(d) {
    if (d.precision === 'decade') return CFG.rowH - 6;
    return d.precision === 'approx' ? 12 : 9;
  }

  function render() {
    const labelsByRow = new Map();

    marks.each(function (d) {
      const s = d3.select(this);
      let left, right;
      if (d.isSpan) {
        left = X(d.start);
        right = Math.max(X(d.end), left + 8);
        const h = spanHeight(d);
        s.select('.shape')
          .attr('x', left).attr('y', d._cy - h / 2)
          .attr('width', right - left).attr('height', h)
          .attr('rx', d.precision === 'year' || d.precision === 'month' || d.precision === 'day' ? h / 2 : 1);
      } else {
        const cx = X(mid(d));
        s.select('.shape').attr('cx', cx).attr('cy', d._cy);
        left = cx - CFG.r;
        right = cx + CFG.r;
      }
      s.select('.hit')
        .attr('x', left - 4).attr('y', d._cy - CFG.rowH / 2)
        .attr('width', right - left + 8).attr('height', CFG.rowH);

      let labelX = right + 5;
      d._labelLimit = Infinity;
      if (d.precision === 'decade') {
        // Soft band: label sits inside it, starting at the visible left edge.
        labelX = Math.max(left, x0) + 6;
        d._labelLimit = right - 6;
      }
      if (d.status === 'flagged') {
        s.select('.flag-glyph').attr('x', right + 1).attr('y', d._cy - 3);
        if (d.precision !== 'decade') labelX = right + 13;
      }
      s.select('.ev-label').attr('x', labelX).attr('y', d._cy + 4);

      d._left = left;
      d._labelX = labelX;
      const key = `${d.category}:${d._row}`;
      if (!labelsByRow.has(key)) labelsByRow.set(key, []);
      labelsByRow.get(key).push({ d, node: this });
    });

    // Show a label where it fits before the next mark in its row; shorten it
    // with an ellipsis when only part fits (full title is in tooltip/panel).
    for (const items of labelsByRow.values()) {
      items.sort((a, b) => a.d._left - b.d._left);
      items.forEach((it, i) => {
        const next = items[i + 1];
        const limit = Math.min(next ? next.d._left - CFG.labelGap : Infinity, x1, it.d._labelLimit);
        const avail = limit - it.d._labelX;
        const label = it.node.querySelector('.ev-label');
        const text = it.d._labelX >= x0 && passes(it.d.id) ? fitText(it.d.title, avail) : null;
        label.classList.toggle('is-hidden', !text);
        if (text && label.textContent !== text) label.textContent = text;
      });
    }

    renderAxis();
    renderBreaks();
    renderStatus();
    renderArcs();
    renderMaps();
  }

  // ---- era maps ---------------------------------------------------------
  // Only maps whose image actually loads are drawn; missing files are skipped.
  let loadedMaps = [];
  for (const m of data.maps || []) {
    const img = new Image();
    img.onload = () => {
      loadedMaps = [...loadedMaps, m].sort((a, b) => a.era_from - b.era_from);
      layout();   // reserves room for the map tags when arcs are off
      render();
    };
    img.src = m.file;
  }

  function renderMaps() {
    if (!base) return;
    const top = lanesTop();
    const h = laneBottom - top;
    const g = gMaps.selectAll('g.era-map').data(loadedMaps, (m) => m.id).join((enter) => {
      const e = enter.append('g').attr('class', 'era-map');
      e.append('image')
        .attr('href', (m) => m.file)
        .attr('preserveAspectRatio', 'xMidYMid slice')
        .attr('mask', 'url(#era-fade)')
        .attr('aria-hidden', 'true');
      const tag = e.append('text').attr('class', 'era-tag')
        .attr('tabindex', 0).attr('role', 'button')
        .attr('aria-label', (m) => `Background map for ${m.era_from}–${m.era_to}: ${m.maker}, ${m.title}, ${m.dateLabel}. Press Enter for details.`)
        .text((m) => `Map · ${m.short}`);
      tag.on('click', (ev, m) => onMap?.(m.id))
        .on('keydown', (ev, m) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onMap?.(m.id); }
        });
      return e;
    });
    g.each(function (m) {
      const a = X(m.era_from), b = X(m.era_to);
      const s = d3.select(this);
      s.select('image').attr('x', a).attr('width', Math.max(0, b - a)).attr('y', top).attr('height', h);
      // Tag must fit within its own era; fall back to shorter forms.
      const tx = Math.max(a, x0) + 6;
      const room = Math.min(b, x1) - tx - 6;
      const label = [`Map · ${m.short}`, m.short, 'Map']
        .find((s) => textWidth(s, `italic 11.5px ${SERIF}`) <= room);
      const tag = s.select('text')
        .attr('x', tx)
        .attr('y', top - 5)
        .classed('is-hidden', !label);
      if (label) tag.text(label);
    });
  }

  // ---- echo arcs --------------------------------------------------------
  const lanesTop = () => (lanes[0] ? lanes[0].y : CFG.padTop);

  function arcGeometry(p) {
    const ax = X(mid(p.source));
    const bx = X(mid(p.target));
    const ay = p.source._cy - CFG.r - 1;
    const by = p.target._cy - CFG.r - 1;
    const top = Math.min(ay, by);
    const maxH = top - CFG.padTop - (p.isKey ? 22 : 30);
    const dist = Math.abs(bx - ax);
    const h = p.isKey ? maxH : Math.min(maxH, 10 + dist * 0.35);
    // Cubic with both controls at height c peaks at 0.75 of the way to c.
    const c = top - h / 0.75;
    return {
      d: `M${ax},${ay} C${ax},${c} ${bx},${c} ${bx},${by}`,
      apexX: (ax + bx) / 2,
      apexY: (ay + by) / 8 + 0.75 * c,
    };
  }

  function renderArcs() {
    const focusId = hoverId || selectedId;
    const touches = (p) => focusId && (p.source.id === focusId || p.target.id === focusId);
    // 'key' mode: the Earle arc, plus the arcs of whatever is hovered/selected.
    const shown = arcMode === 'off' ? []
      : arcMode === 'key' ? pairs.filter((p) => p.isKey || touches(p))
        : pairs;
    const rank = (p) => (touches(p) ? 2 : p.isKey ? 1 : 0);

    const geo = new Map(shown.map((p) => [p.key, arcGeometry(p)]));
    gArcs.selectAll('path.arc').data(shown, (p) => p.key).join('path')
      .attr('class', 'arc')
      .classed('is-key', (p) => p.isKey)
      .classed('is-active', (p) => touches(p))
      .classed('is-dim', (p) => Boolean(focusId) && !touches(p) && !p.isKey)
      .classed('is-filtered-out', (p) => !passes(p.source.id) || !passes(p.target.id))
      .attr('d', (p) => geo.get(p.key).d)
      .sort((a, b) => rank(a) - rank(b));

    // One label for the key arc(s), at the apex.
    const keyPairs = shown.filter((p) => p.isKey);
    const label = keyPairs.length ? [keyPairs] : [];
    const lbl = gArcs.selectAll('text.key-label').data(label).join((enter) => {
      const tx = enter.append('text').attr('class', 'key-label').attr('text-anchor', 'middle');
      tx.append('tspan').attr('class', 'kl-1');
      tx.append('tspan').attr('class', 'kl-2');
      return tx;
    });
    if (keyPairs.length) {
      const src = data.eventById.get(KEY_ECHO.source);
      const targets = keyPairs.map((p) => (p.source.id === src.id ? p.target : p.source));
      const apexX = d3.mean(keyPairs, (p) => geo.get(p.key).apexX);
      const apexY = d3.min(keyPairs, (p) => geo.get(p.key).apexY);
      const line1 = `${src.dateLabel} → ${targets[0].dateLabel} · ${src.title}`;
      const line2 = targets.map((e) => e.title).join(' · ');
      // Keep the centred label fully inside the plot, using its measured width.
      const half = Math.max(
        textWidth(line1, `italic 13px ${SERIF}`),
        textWidth(line2, `11.5px ${SANS}`),
      ) / 2 + 6;
      const lx = x1 - x0 > 2 * half
        ? Math.min(Math.max(apexX, x0 + half), x1 - half)
        : (x0 + x1) / 2;
      lbl.raise();
      lbl.select('.kl-1').attr('x', lx).attr('y', apexY - 18).text(line1);
      lbl.select('.kl-2').attr('x', lx).attr('y', apexY - 5).text(line2);
    }
  }

  function setHover(id) {
    if (hoverId === id) return;
    hoverId = id;
    renderArcs();
  }

  // ---- tribal-status track ---------------------------------------------
  const ts = data.tribalStatus;
  const statusAria = (q) =>
    `${q.dateLabel}: ${q.label}. The jury found Mashpee ${q.tribe ? 'was' : 'was not'} a tribe on this date. Press Enter to open the event.`;

  const statusMarks = gStatus.selectAll('g.sq').data(ts.questions, (q) => q.date).join((enter) => {
    const g = enter.append('g')
      .attr('class', (q) => `sq ${q.tribe ? 'is-tribe' : 'not-tribe'}`)
      .attr('tabindex', 0)
      .attr('role', 'button')
      .attr('aria-label', statusAria);
    g.append('line').attr('class', 'sq-tick');
    g.append('path').attr('class', 'sq-leader');
    g.append('circle').attr('class', 'sq-dot').attr('r', CFG.statusR);
    g.append('text').attr('class', 'sq-glyph').attr('text-anchor', 'middle').text((q) => (q.tribe ? '✓' : '✕'));
    g.append('text').attr('class', 'sq-year').attr('text-anchor', 'middle').text((q) => q.date.slice(0, 4));

    const show = (el, q, x, y) => { guide(q, true); tooltip.showStatus(q, ts, x, y); };
    g.on('pointerenter pointermove', function (ev, q) { show(this, q, ev.clientX, ev.clientY); })
      .on('pointerleave', (ev, q) => { guide(q, false); tooltip.hide(); })
      .on('focus', function (ev, q) {
        const r = this.querySelector('.sq-dot').getBoundingClientRect();
        show(this, q, r.left + r.width / 2, r.top);
      })
      .on('blur', (ev, q) => { guide(q, false); tooltip.hide(); })
      .on('click', (ev, q) => { onSelect(q.event_id); reveal(q.event_id); })
      .on('keydown', (ev, q) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(q.event_id); reveal(q.event_id); }
      });
    return g;
  });

  function renderStatus() {
    const top = statusTop();
    const lineY = top + 4;
    const cy = top + 22;

    gStatus.selectAll('line.sq-baseline').data([0]).join('line')
      .attr('class', 'sq-baseline')
      .attr('x1', x0 - 2000).attr('x2', x1 + 2000)
      .attr('y1', lineY).attr('y2', lineY)
      .lower();

    // True positions sit on the baseline; markers dodge sideways if crowded.
    const items = ts.questions.map((q) => ({ q, px: X(q.start) })).sort((a, b) => a.px - b.px);
    // Sweep into clusters of markers that would overlap, then centre each
    // cluster on the mean of its true positions.
    const clusters = [];
    for (const it of items) {
      const c = clusters[clusters.length - 1];
      if (c && it.px - c[c.length - 1].px < CFG.statusGap) c.push(it);
      else clusters.push([it]);
    }
    for (const c of clusters) {
      const mean = c.reduce((s, it) => s + it.px, 0) / c.length;
      c.forEach((it, i) => { it.dx = mean + (i - (c.length - 1) / 2) * CFG.statusGap; });
    }
    // Year labels alternate between two rows where they would collide.
    let end0 = -Infinity;
    for (const it of items) {
      if (it.dx - 15 >= end0) { it.lrow = 0; end0 = it.dx + 15; } else it.lrow = 1;
    }
    const pos = new Map(items.map((it) => [it.q.date, it]));

    statusMarks.each(function (q) {
      const it = pos.get(q.date);
      q._px = it.px; q._dx = it.dx; q._cy = cy;
      const s = d3.select(this);
      s.select('.sq-tick').attr('x1', it.px).attr('x2', it.px).attr('y1', lineY - 4).attr('y2', lineY + 4);
      s.select('.sq-leader').attr('d', Math.abs(it.dx - it.px) > 1
        ? `M${it.px},${lineY} L${it.dx},${cy - CFG.statusR}` : null);
      s.select('.sq-dot').attr('cx', it.dx).attr('cy', cy);
      s.select('.sq-glyph').attr('x', it.dx).attr('y', cy + 3.5);
      s.select('.sq-year').attr('x', it.dx).attr('y', cy + CFG.statusR + 13 + it.lrow * 12);
    });
  }

  /** Dashed guide from a status marker up to the event it refers to. */
  function guide(q, on) {
    marks.classed('is-linked', (d) => on && d.id === q.event_id);
    const d = data.eventById.get(q.event_id);
    const path = on && d ? [{ q, d }] : [];
    gGuide.selectAll('path').data(path).join('path')
      .attr('class', 'guide-line')
      .attr('d', ({ q: s, d: e }) =>
        `M${s._dx},${s._cy - CFG.statusR} L${s._px},${statusTop() + 4} L${s._px},${e._cy + CFG.r + 2}`);
  }

  function renderAxis() {
    const boundaries = new Set(SEGMENTS.map((s) => s.from).concat(SEGMENTS[SEGMENTS.length - 1].to));
    const candidates = base.ticks(t.k)
      .map((year) => ({ year, px: X(year), boundary: boundaries.has(year) }))
      .filter((d) => d.px >= x0 - 1 && d.px <= x1 + 1);
    // Boundary years win; drop other ticks that would crowd them.
    const placed = candidates.filter((d) => d.boundary);
    for (const d of candidates) {
      if (!d.boundary && placed.every((p) => Math.abs(p.px - d.px) > 34)) placed.push(d);
    }

    const ticks = gAxis.selectAll('g.tick').data(placed, (d) => d.year).join((enter) => {
      const g = enter.append('g').attr('class', 'tick');
      g.append('line').attr('y1', 0).attr('y2', 6);
      g.append('text').attr('y', 20);
      return g;
    });
    ticks.attr('transform', (d) => `translate(${d.px},${laneBottom})`)
      .classed('is-boundary', (d) => d.boundary);
    ticks.select('text').text((d) => d.year)
      .attr('text-anchor', (d) => (d.px < x0 + 16 ? 'start' : d.px > x1 - 16 ? 'end' : 'middle'));
  }

  function renderBreaks() {
    const inner = SEGMENTS.slice(1).map((s) => ({ year: s.from, px: X(s.from) }));
    const g = gBreaks.selectAll('g.break').data(inner, (d) => d.year).join((enter) => {
      const e = enter.append('g').attr('class', 'break');
      e.append('line').attr('class', 'break-line');
      e.append('path').attr('class', 'break-mark');
      return e;
    });
    g.select('line').attr('x1', (d) => d.px).attr('x2', (d) => d.px)
      .attr('y1', CFG.padTop).attr('y2', laneBottom);
    const y = laneBottom;
    g.select('path').attr('d', (d) =>
      `M${d.px - 5},${y + 5} L${d.px - 1},${y - 5} M${d.px + 1},${y + 5} L${d.px + 5},${y - 5}`);
  }

  // ---- public API -------------------------------------------------------
  function visibleDomain() {
    return [base.invert(t.invertX(x0)), base.invert(t.invertX(x1))];
  }

  function zoomTo(a, b, animate = true) {
    const pa = base(a), pb = base(b);
    const k = Math.min(CFG.maxK, Math.max(1, (x1 - x0) / (pb - pa)));
    moveTo(d3.zoomIdentity.translate(x0 - k * pa, 0).scale(k), animate);
  }

  function zoomBy(factor) {
    const target = reducedMotion() ? svg : svg.transition().duration(300);
    target.call(zoom.scaleBy, factor, [(x0 + x1) / 2, 0]);
  }

  /** Pan so an event is in view, without changing zoom. */
  function reveal(id) {
    const d = data.eventById.get(id);
    if (!d) return;
    const px = X(d.isSpan ? d.start : mid(d));
    if (px < x0 + 24 || px > x1 - 80) {
      const target = reducedMotion() ? svg : svg.transition().duration(400);
      target.call(zoom.translateTo, base(mid(d)), 0, [(x0 + x1) / 2, 0]);
    }
  }

  function select(id) {
    selectedId = id;
    if (id) setRoving(id);
    marks.classed('is-selected', (d) => d.id === id)
      .attr('aria-current', (d) => (d.id === id ? 'true' : null));
    renderArcs();
  }

  function setArcMode(mode) {
    if (mode === arcMode) return;
    arcMode = mode;
    layout();   // the arc band collapses when arcs are off
    render();
  }

  function focusEvent(id) {
    setRoving(id);
    gMarks.select(`g.ev[data-id="${CSS.escape(id)}"]`).node()?.focus();
  }

  /** Dim events that fail `pred` and take them out of keyboard reach. */
  function setFilter(pred) {
    match = pred ? new Set(data.events.filter(pred).map((e) => e.id)) : null;
    marks.classed('is-filtered-out', (d) => !passes(d.id))
      .attr('aria-hidden', (d) => (passes(d.id) ? null : 'true'));
    if (!passes(rovingId)) {
      const first = data.events.find((e) => passes(e.id));
      if (first) setRoving(first.id);
    }
    render();
    return match ? match.size : data.events.length;
  }

  layout();
  render();

  let lastW = W;
  new ResizeObserver(() => {
    if (container.clientWidth === lastW) return;
    lastW = container.clientWidth;
    const [a, b] = visibleDomain();
    layout();
    zoomTo(a, b, false);
    render();
  }).observe(container);

  return {
    select,
    setArcMode,
    setFilter,
    reveal,
    focusEvent,
    zoomTo,
    zoomBy,
    reset: () => moveTo(d3.zoomIdentity, true),
    /** Re-measure and redraw (e.g. once web fonts have loaded). */
    refresh: () => render(),
    get selectedId() { return selectedId; },
  };
}
