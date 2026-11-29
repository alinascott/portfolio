// Side panel: full record for one event. Everything shown comes from /data.
import { STATUS_LABEL, PRECISION_LABEL, GROUP_LABEL } from './data.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS_GLYPH = { verified: '✓', essay: '◦', flagged: '⚑' };

export function speakerName(q) {
  return q.speakerObj ? q.speakerObj.name : 'Unattributed';
}

/** A quotation always carries speaker, date and source. */
export function quoteHTML(q) {
  return `
    <figure class="quote${q.featured ? ' is-featured' : ''}">
      <blockquote><p>“${esc(q.text)}”</p></blockquote>
      <figcaption>
        <span class="q-speaker">${esc(speakerName(q))}</span>,
        <time datetime="${esc(q.date)}">${esc(q.dateLabel)}</time>
        <span class="q-source">· <cite>${esc(q.source)}</cite></span>
      </figcaption>
      ${q.pair_id ? `<button type="button" class="q-pair" data-pair="${esc(q.pair_id)}">Read alongside its pair <span aria-hidden="true">↓</span></button>` : ''}
    </figure>`;
}

export function createPanel(root, data, { onNavigate, onClose, onPair, onPerson, onTheme }) {
  const empty = root.querySelector('#panel-empty');
  const body = root.querySelector('#panel-body');

  function section(title, inner, cls = '') {
    return inner ? `<section class="p-section ${cls}"><h3>${esc(title)}</h3>${inner}</section>` : '';
  }

  function render(e) {
    const cat = data.categoryById.get(e.category);
    const people = (e.people || []).map((id) => data.personById.get(id)).filter(Boolean);
    const themes = (e.themes || []).map((id) => data.themeById.get(id)).filter(Boolean);
    const echoes = [...e.echoIds].map((id) => data.eventById.get(id)).filter(Boolean)
      .sort((a, b) => a.start - b.start);

    const note = e.note ? `
      <aside class="note${e.status === 'flagged' ? ' is-flagged' : ''}">
        <h3>${e.status === 'flagged' ? '<span aria-hidden="true">⚑</span> Flagged for checking' : 'Note'}</h3>
        <p>${esc(e.note)}</p>
      </aside>` : '';

    const jq = data.tribalStatus.byEventId.get(e.id);
    const jury = jq ? `
      <aside class="jury ${jq.tribe ? 'is-tribe' : 'not-tribe'}">
        <h3>Jury question</h3>
        <p class="jury-verdict"><span class="jury-glyph" aria-hidden="true">${jq.tribe ? '✓' : '✕'}</span>
          Was Mashpee a tribe on ${esc(jq.dateLabel)}? The jury found: <strong>${jq.tribe ? 'yes' : 'no'}</strong>.</p>
        <p class="jury-def">Definition given to the 1977–78 jury: “${esc(data.tribalStatus.jury_definition)}”
          ${data.tribalStatus.source ? `<cite>${esc(data.tribalStatus.source)}</cite>` : ''}</p>
      </aside>` : '';

    const quotes = e.quotes.length ? e.quotes.map(quoteHTML).join('') : '';

    const peopleList = people.length ? `<ul class="people">${people.map((p) => `
      <li><button type="button" class="p-name" data-person="${esc(p.id)}"
          aria-label="${esc(p.name)}: filter the timeline to this person">${esc(p.name)}</button>
        <span class="p-group">${esc(GROUP_LABEL[p.group] || p.group)}</span>
        <span class="p-role">${esc(p.role)}</span></li>`).join('')}</ul>` : '';

    const themeList = themes.length ? `<ul class="chips">${themes.map((t) =>
      `<li><button type="button" class="chip" data-theme-filter="${esc(t.id)}" title="${esc(t.description)}"
        aria-label="${esc(t.label)}: filter the timeline to this theme">${esc(t.label)}</button></li>`).join('')}</ul>` : '';

    const echoList = echoes.length ? `<ul class="echoes">${echoes.map((o) => `
      <li><button type="button" class="echo-link" data-goto="${esc(o.id)}">
        <span class="e-date">${esc(o.dateLabel)}</span>
        <span class="e-title">${esc(o.title)}</span>
        ${o.status === 'flagged' ? '<span class="flag" aria-label="flagged">⚑</span>' : ''}
      </button></li>`).join('')}</ul>` : '';

    body.innerHTML = `
      <header class="p-head">
        <button type="button" class="p-close" aria-label="Close event details">×</button>
        <p class="p-meta">
          <span>${esc(cat?.label)}</span>
          <span aria-hidden="true">·</span>
          <time datetime="${esc(e.date)}">${esc(e.dateLabel)}</time>
          ${e.place ? `<span aria-hidden="true">·</span><span>${esc(e.place)}</span>` : ''}
        </p>
        <h2 id="panel-title" tabindex="-1">${esc(e.title)}</h2>
        <p class="p-status status-${esc(e.status)}">
          <span aria-hidden="true">${STATUS_GLYPH[e.status] || ''}</span>
          ${esc(STATUS_LABEL[e.status] || e.status)}
          <span class="p-precision">· ${esc(PRECISION_LABEL[e.precision] || e.precision)}</span>
        </p>
      </header>
      <p class="p-desc">${esc(e.description)}</p>
      ${jury}
      ${note}
      ${section(e.quotes.length > 1 ? 'Quotations' : 'Quotation', quotes, 'p-quotes')}
      ${section('People', peopleList)}
      ${section('Connected across time', echoList)}
      ${section('Themes', themeList)}
      ${section('Source for this date', `<p class="p-source">${esc(e.source)}</p>`)}
    `;
  }

  body.addEventListener('click', (ev) => {
    const go = ev.target.closest('[data-goto]');
    if (go) { onNavigate(go.dataset.goto); return; }
    const pair = ev.target.closest('[data-pair]');
    if (pair) { onPair?.(pair.dataset.pair); return; }
    const person = ev.target.closest('[data-person]');
    if (person) { onPerson?.(person.dataset.person); return; }
    const theme = ev.target.closest('[data-theme-filter]');
    if (theme) { onTheme?.(theme.dataset.themeFilter); return; }
    if (ev.target.closest('.p-close')) onClose();
  });

  root.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !body.hidden) onClose();
  });

  function renderMap(m) {
    body.innerHTML = `
      <header class="p-head">
        <button type="button" class="p-close" aria-label="Close map details">×</button>
        <p class="p-meta">
          <span>Background map</span><span aria-hidden="true">·</span>
          <span>Behind ${esc(m.era_from)}–${esc(m.era_to)}</span>
        </p>
        <h2 id="panel-title" tabindex="-1">${esc(m.title)}</h2>
        <p class="p-status ${m.status === 'flagged' ? 'status-flagged' : ''}">
          ${m.status === 'flagged' ? '<span aria-hidden="true">⚑</span> Flagged' : ''}
          <span class="p-precision">· ${esc(m.maker)}, ${esc(m.dateLabel)}</span>
        </p>
      </header>
      <figure class="p-map">
        <a href="${esc(m.file)}" target="_blank" rel="noopener">
          <img src="${esc(m.file)}" alt="${esc(`${m.title}, ${m.maker}, ${m.dateLabel}`)}">
        </a>
        <figcaption>Opens full size in a new tab.</figcaption>
      </figure>
      ${m.note ? `<aside class="note${m.status === 'flagged' ? ' is-flagged' : ''}">
        <h3>${m.status === 'flagged' ? '<span aria-hidden="true">⚑</span> Flagged for checking' : 'Note'}</h3>
        <p>${esc(m.note)}</p></aside>` : ''}
      ${section('Source', `<p class="p-source">${m.source ? esc(m.source) : '<em>Citation to come.</em>'}</p>`)}
    `;
  }

  function open(focus) {
    body.hidden = false;
    empty.hidden = true;
    root.classList.add('is-open');
    root.scrollTop = 0;
    if (focus) body.querySelector('#panel-title').focus();
  }

  return {
    showMap(id, { focus = false } = {}) {
      const m = (data.maps || []).find((x) => x.id === id);
      if (!m) return;
      renderMap(m);
      open(focus);
    },
    show(id, { focus = false } = {}) {
      const e = id ? data.eventById.get(id) : null;
      if (!e) {
        body.hidden = true;
        empty.hidden = false;
        root.classList.remove('is-open');
        return;
      }
      render(e);
      body.hidden = false;
      empty.hidden = true;
      root.classList.add('is-open');
      root.scrollTop = 0;
      if (focus) body.querySelector('#panel-title').focus();
    },
  };
}
