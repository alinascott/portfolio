// Paired reading: an earlier record set beside how it was read later.
// Built entirely from quotes.json (pair_id), events.json and pairs.json.
import { STATUS_LABEL } from './data.js';
import { speakerName } from './panel.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const yearSpan = (items) => {
  const ys = items.map((it) => Math.floor(it.start));
  const a = Math.min(...ys), b = Math.max(...ys);
  return a === b ? String(a) : `${a}–${b}`;
};

function quoteCard({ q }, data) {
  const ev = data.eventById.get(q.event_id);
  return `
    <figure class="pr-card pr-quote${q.featured ? ' is-featured' : ''}">
      <blockquote><p>“${esc(q.text)}”</p></blockquote>
      <figcaption>
        <span class="q-speaker">${esc(speakerName(q))}</span>,
        <time datetime="${esc(q.date)}">${esc(q.dateLabel)}</time>
        <span class="q-source">· <cite>${esc(q.source)}</cite></span>
      </figcaption>
      ${ev ? `<button type="button" class="pr-goto" data-goto="${esc(ev.id)}">
        <span aria-hidden="true">↑</span> On the timeline: ${esc(ev.title)}${ev.status === 'flagged' ? ' <span class="flag" aria-label="flagged">⚑</span>' : ''}
      </button>` : ''}
    </figure>`;
}

function eventCard({ e }) {
  return `
    <article class="pr-card pr-record">
      <p class="pr-kicker">The record · <time datetime="${esc(e.date)}">${esc(e.dateLabel)}</time>
        · ${esc(STATUS_LABEL[e.status] || e.status)}${e.status === 'flagged' ? ' <span class="flag" aria-hidden="true">⚑</span>' : ''}</p>
      <h4>${esc(e.title)}</h4>
      <p>${esc(e.description)}</p>
      ${e.note ? `<p class="pr-note${e.status === 'flagged' ? ' is-flagged' : ''}"><strong>${e.status === 'flagged' ? 'Flagged:' : 'Note:'}</strong> ${esc(e.note)}</p>` : ''}
      <p class="pr-src">Source: ${esc(e.source)}</p>
      <button type="button" class="pr-goto" data-goto="${esc(e.id)}"><span aria-hidden="true">↑</span> On the timeline</button>
    </article>`;
}

export function createPaired(root, data, { onShowEvent }) {
  const pairs = data.pairs || [];
  if (!pairs.length) { root.hidden = true; return { open() {} }; }

  root.innerHTML = `
    <header class="pr-head">
      <h2 id="pr-title">Paired reading</h2>
      <p class="pr-intro">An earlier record set beside the way it was read again later. Quotations appear with speaker, date and source.</p>
    </header>
    <div class="pr-tabs" role="tablist" aria-labelledby="pr-title">
      ${pairs.map((p, i) => `
        <button type="button" role="tab" id="pr-tab-${esc(p.id)}" aria-controls="pr-panel-${esc(p.id)}"
          aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-pair="${esc(p.id)}">
          <span class="pr-tab-h">“${esc(p.heading)}”</span>
          <span class="pr-tab-d">${esc(yearSpan(p.left))} ↔ ${esc(yearSpan(p.right))}</span>
        </button>`).join('')}
    </div>
    ${pairs.map((p, i) => `
      <section class="pr-panel" role="tabpanel" id="pr-panel-${esc(p.id)}" aria-labelledby="pr-tab-${esc(p.id)}" ${i ? 'hidden' : ''}>
        <p class="pr-heading-src">Heading from:
          ${p.heading_quote
            ? `${esc(speakerName(p.headingSource))}, ${esc(p.headingSource.dateLabel)} · <cite>${esc(p.headingSource.source)}</cite>`
            : `${esc(p.headingSource?.title)} (${esc(p.headingSource?.dateLabel)})`}
        </p>
        <div class="pr-cols">
          <div class="pr-col">
            <h3><span class="pr-col-label">The record</span> <span class="pr-col-date">${esc(yearSpan(p.left))}</span></h3>
            ${p.left.map((it) => (it.kind === 'quote' ? quoteCard(it, data) : eventCard(it))).join('')}
          </div>
          <div class="pr-gap" aria-hidden="true">
            <span class="pr-gap-line"></span>
            ${p.gapYears != null ? `<span class="pr-gap-n">${p.gapYears} years</span>` : ''}
            <span class="pr-gap-arrow">→</span>
          </div>
          <div class="pr-col">
            <h3><span class="pr-col-label">Read again</span> <span class="pr-col-date">${esc(yearSpan(p.right))}</span>
              ${p.gapYears != null ? `<span class="visually-hidden">, ${p.gapYears} years later</span>` : ''}</h3>
            ${p.right.map((it) => (it.kind === 'quote' ? quoteCard(it, data) : eventCard(it))).join('')}
          </div>
        </div>
      </section>`).join('')}
  `;

  const tabs = [...root.querySelectorAll('[role="tab"]')];

  function activate(id, { focus = false } = {}) {
    for (const t of tabs) {
      const on = t.dataset.pair === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      root.querySelector(`#pr-panel-${CSS.escape(t.dataset.pair)}`).hidden = !on;
      if (on && focus) t.focus();
    }
  }

  root.addEventListener('click', (ev) => {
    const tab = ev.target.closest('[role="tab"]');
    if (tab) { activate(tab.dataset.pair); return; }
    const go = ev.target.closest('[data-goto]');
    if (go) onShowEvent(go.dataset.goto);
  });

  // Standard tabs keyboard pattern: arrows move between tabs.
  root.querySelector('[role="tablist"]').addEventListener('keydown', (ev) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (ev.key === 'ArrowRight') j = (i + 1) % tabs.length;
    else if (ev.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    else if (ev.key === 'Home') j = 0;
    else if (ev.key === 'End') j = tabs.length - 1;
    if (j != null) { ev.preventDefault(); activate(tabs[j].dataset.pair, { focus: true }); }
  });

  return {
    /** Show one pair and bring the section into view. */
    open(id) {
      if (!pairs.some((p) => p.id === id)) return;
      activate(id);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      root.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      root.querySelector(`#pr-tab-${CSS.escape(id)}`).focus({ preventScroll: true });
    },
  };
}
