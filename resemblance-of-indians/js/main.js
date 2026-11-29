import { loadData, STATUS_LABEL } from './data.js';
import { createTimeline } from './timeline.js';
import { createPanel } from './panel.js';
import { ERAS } from './scale.js';
import { createPaired } from './paired.js';
import { createFilters } from './filters.js';

// Theme switch: Auto follows the system; Light/Dark are remembered per viewer.
function initThemeSwitch() {
  let saved = 'auto';
  try { saved = localStorage.getItem('rv-theme') || 'auto'; } catch (e) { /* no storage */ }
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === saved;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const v = input.value;
      if (v === 'auto') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', v);
      try { localStorage.setItem('rv-theme', v); } catch (e) { /* no storage */ }
    });
  });
}
initThemeSwitch();

const $ = (sel) => document.querySelector(sel);

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

function createTooltip(el) {
  function place(nodes, x, y, wide = false) {
    el.replaceChildren(...nodes);
    el.classList.toggle('is-wide', wide);
    el.hidden = false;
    const r = el.getBoundingClientRect();
    const left = Math.min(Math.max(8, x - r.width / 2), window.innerWidth - r.width - 8);
    const top = y - r.height - 12 < 8 ? y + 18 : y - r.height - 12;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }
  return {
    show(d, x, y) {
      place([
        span('t-date', `${d.dateLabel} · ${STATUS_LABEL[d.status]}${d.status === 'flagged' ? ' ⚑' : ''}`),
        span('t-title', d.title),
      ], x, y);
    },
    /** Jury question: finding plus the definition the jury was given. */
    showStatus(q, ts, x, y) {
      place([
        span('t-date', `${q.dateLabel} · Jury question`),
        span('t-title', q.label),
        span(`t-verdict ${q.tribe ? 'is-tribe' : 'not-tribe'}`,
          `${q.tribe ? '✓' : '✕'} Jury found: ${q.tribe ? 'a tribe' : 'not a tribe'} on this date`),
        span('t-def-label', 'Definition given to the 1977–78 jury'),
        span('t-def', `“${ts.jury_definition}”`),
        span('t-src', ts.source || ''),
      ], x, y, true);
    },
    hide() { el.hidden = true; },
  };
}

function announce(text) {
  const live = $('#live');
  live.textContent = '';
  requestAnimationFrame(() => { live.textContent = text; });
}

async function init() {
  let data;
  try {
    data = await loadData('data/');
  } catch (err) {
    $('#timeline').innerHTML = `<p class="error">The timeline data could not be loaded. ${err.message}. If you opened this file directly, serve the folder over HTTP instead.</p>`;
    throw err;
  }

  $('#lede').textContent = data.tribalStatus.thesis_note || '';

  const tooltip = createTooltip($('#tooltip'));

  let timeline;
  const panel = createPanel($('#panel'), data, {
    onNavigate: (id) => {
      select(id, { focusPanel: true });
      timeline.reveal(id);
    },
    onClose: () => {
      const prev = timeline.selectedId;
      select(null);
      if (prev) timeline.focusEvent(prev);
    },
    onPerson: (id) => filters.setPerson(id),
    onTheme: (id) => filters.addTheme(id),
    onPair: (id) => {
      // On narrow screens the panel is a bottom sheet; close it so the pair is visible.
      if (window.matchMedia('(max-width: 1080px)').matches) select(null);
      paired.open(id);
    },
  });

  const paired = createPaired($('#paired'), data, {
    // "On the timeline": open the event, bring the timeline into view, focus it.
    onShowEvent: (id) => {
      select(id);
      timeline.reveal(id);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      $('.viz').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      timeline.focusEvent(id);
    },
  });

  function select(id, { focusPanel = false } = {}) {
    timeline.select(id);
    panel.show(id, { focus: focusPanel });
    const url = id ? `#e=${encodeURIComponent(id)}` : `${location.pathname}${location.search}`;
    history.replaceState(null, '', url);
    if (id) announce(`Opened: ${data.eventById.get(id).title}`);
  }

  function selectMap(id) {
    timeline.select(null);
    panel.showMap(id, { focus: true });
    history.replaceState(null, '', `#m=${encodeURIComponent(id)}`);
    const m = data.maps.find((x) => x.id === id);
    if (m) announce(`Opened map: ${m.title}`);
  }

  timeline = createTimeline($('#timeline'), data, {
    onSelect: (id) => select(id),
    onMap: selectMap,
    tooltip,
  });

  // Labels are fitted by measuring text; redo it once the web fonts arrive.
  document.fonts?.ready.then(() => timeline.refresh());

  const filters = createFilters($('#filters'), data, {
    onChange: (pred) => timeline.setFilter(pred),
  });

  // Toolbar
  document.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const z = btn.dataset.zoom;
      if (z === 'in') timeline.zoomBy(2);
      else if (z === 'out') timeline.zoomBy(0.5);
      else timeline.reset();
    });
  });
  document.querySelectorAll('input[name="arcs"]').forEach((input) => {
    input.addEventListener('change', () => { if (input.checked) timeline.setArcMode(input.value); });
  });

  const eras = $('#era-buttons');
  for (const era of ERAS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = era.label;
    b.setAttribute('aria-label', `Zoom to ${era.label}`);
    b.addEventListener('click', () => timeline.zoomTo(era.from, era.to));
    eras.append(b);
  }

  // Deep link: #e=<event-id>
  const fromHash = decodeURIComponent((location.hash.match(/^#e=(.+)$/) || [])[1] || '');
  if (fromHash && data.eventById.has(fromHash)) {
    select(fromHash);
    timeline.reveal(fromHash);
  }
  const mapHash = decodeURIComponent((location.hash.match(/^#m=(.+)$/) || [])[1] || '');
  if (mapHash) selectMap(mapHash);
}

init();
