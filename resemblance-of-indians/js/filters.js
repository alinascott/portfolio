// Filter bar: theme chips (any-of), one person, verified-only.
// Events that don't match are dimmed in place so the timeline keeps its shape.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createFilters(root, data, { onChange }) {
  const state = { themes: new Set(), person: null, verified: false };

  const flaggedCount = data.events.filter((e) => e.status === 'flagged').length;

  root.innerHTML = `
    <div class="f-row">
      <div class="f-person">
        <label for="f-person-input">Person</label>
        <input id="f-person-input" type="search" list="f-people" placeholder="Search people…" autocomplete="off">
        <datalist id="f-people">
          ${data.people.filter((p) => p.eventIds.length || data.quotes.some((q) => q.speaker === p.id))
            .map((p) => `<option value="${esc(p.name)}"></option>`).join('')}
        </datalist>
        <span class="f-person-chip" id="f-person-chip" hidden></span>
        <span class="f-msg" id="f-person-msg" role="status"></span>
      </div>
      <label class="f-switch">
        <input type="checkbox" id="f-verified">
        <span class="f-switch-track" aria-hidden="true"></span>
        Verified dates only
      </label>
      <p class="f-count" id="f-count" role="status" aria-live="polite"></p>
      <button type="button" class="f-clear" id="f-clear" hidden>Clear filters</button>
    </div>
    <fieldset class="f-themes">
      <legend>Themes <span class="f-hint">(show events with any selected theme)</span></legend>
      <div class="f-chips">
        ${data.themes.map((t) => `
          <button type="button" class="f-chip" aria-pressed="false" data-theme="${esc(t.id)}" title="${esc(t.description)}">${esc(t.label)}</button>`).join('')}
      </div>
    </fieldset>
    <p class="f-flag-note"><span class="flag" aria-hidden="true">⚑</span> ${flaggedCount} events are flagged: their date or attribution still needs checking. Each flag's note is in the event panel.</p>
  `;

  const input = root.querySelector('#f-person-input');
  const chip = root.querySelector('#f-person-chip');
  const msg = root.querySelector('#f-person-msg');
  const count = root.querySelector('#f-count');
  const clear = root.querySelector('#f-clear');
  const verified = root.querySelector('#f-verified');

  const involves = (e, pid) => e.people.includes(pid) || e.quotes.some((q) => q.speaker === pid);

  function predicate() {
    const { themes, person, verified: v } = state;
    if (!themes.size && !person && !v) return null;
    return (e) =>
      (!themes.size || e.themes.some((t) => themes.has(t))) &&
      (!person || involves(e, person)) &&
      (!v || e.status === 'verified');
  }

  function update() {
    root.querySelectorAll('.f-chip').forEach((b) =>
      b.setAttribute('aria-pressed', String(state.themes.has(b.dataset.theme))));
    verified.checked = state.verified;

    const p = state.person && data.personById.get(state.person);
    chip.hidden = !p;
    input.hidden = Boolean(p);
    if (p) {
      chip.innerHTML = `<span>${esc(p.name)}</span>
        <button type="button" aria-label="Remove person filter: ${esc(p.name)}">×</button>`;
    }

    const active = Boolean(predicate());
    clear.hidden = !active;
    const n = onChange(predicate());
    count.textContent = active ? `Showing ${n} of ${data.events.length} events` : `${data.events.length} events`;
  }

  root.querySelectorAll('.f-chip').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.theme;
    if (state.themes.has(id)) state.themes.delete(id); else state.themes.add(id);
    update();
  }));

  verified.addEventListener('change', () => { state.verified = verified.checked; update(); });

  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  function choose(p) {
    state.person = p.id; input.value = ''; msg.textContent = '';
    update();
    chip.querySelector('button')?.focus();
  }
  /** People whose name contains every typed word ("hazel oakley" → Hazel A. Oakley). */
  function candidates(text) {
    const words = norm(text).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return data.people.filter((p) => {
      const n = norm(p.name);
      return words.every((w) => n.includes(w));
    });
  }
  // Datalist picks fire 'input' with the full name; typed text resolves on Enter.
  input.addEventListener('input', () => {
    msg.textContent = '';
    const exact = data.people.find((p) => p.name === input.value);
    if (exact) choose(exact);
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !input.value.trim()) return;
    ev.preventDefault();
    const c = candidates(input.value);
    if (c.length === 1) choose(c[0]);
    else if (c.length > 1) msg.textContent = `${c.length} matches: ${c.map((p) => p.name).join(', ')}. Type more of the name.`;
    else msg.textContent = `No one named “${input.value.trim()}” in the data.`;
  });
  chip.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) { state.person = null; update(); input.focus(); }
  });

  clear.addEventListener('click', () => {
    state.themes.clear(); state.person = null; state.verified = false; update(); input.focus();
  });

  update();

  return {
    /** Turn a theme on (from the panel). */
    addTheme(id) { if (data.themeById.has(id)) { state.themes.add(id); update(); } },
    setPerson(id) { if (data.personById.has(id)) { state.person = id; update(); } },
  };
}
