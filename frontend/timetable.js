(function timetableFactory(globalScope) {
  const viewLabels = { razredi: 'Oddelek', ucilnice: 'Učilnica', interesne_dejavnosti: 'Dejavnost' };
  const dayNames = ['Pon', 'Tor', 'Sre', 'Čet', 'Pet'];

  function create(documentRef, fetchImpl, windowRef = globalScope) {
    const byId = (id) => documentRef.getElementById(id);
    const element = (tag, className, text) => {
      const node = documentRef.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const clear = (node) => { node.textContent = ''; };
    const now = new Date();
    const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Ljubljana', weekday: 'short' }).format(now)) + 1;
    const state = { view: 'razredi', entity: null, week: null, data: null,
      day: weekday <= 5 ? weekday - 1 : 0, wholeWeek: false, requestId: 0, opened: false };
    try {
      const saved = JSON.parse(windowRef.localStorage?.getItem('school-timetable-selection') || 'null');
      if (saved && Object.hasOwn(viewLabels, saved.view) && /^(\d{1,10}|vse)$/.test(saved.entity)) {
        state.view = saved.view;
        state.entity = saved.entity;
      }
    } catch {}

    function setOptions(select, options, selected) {
      clear(select);
      options.forEach((option) => {
        const node = element('option', null, option.name || option.label);
        node.value = option.id;
        select.appendChild(node);
      });
      select.value = selected;
    }

    function sourceLink(url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' && ['urniki.easistent.com', 'www.easistent.com'].includes(parsed.hostname)) {
          byId('timetableSource').href = url;
          return;
        }
      } catch {}
      byId('timetableSource').href = 'https://www.ostrbovlje.si/ucenci/urniki';
    }

    function renderDay(day, weekly) {
      const section = element('section', 'timetable-day');
      const heading = element(weekly ? 'h3' : 'h2', 'timetable-day-title',
        `${day.name}, ${day.label}`);
      section.appendChild(heading);
      if (!day.lessons.length) {
        section.appendChild(element('p', 'day-menu-message', 'Za ta dan ni objavljenih ur.'));
        return section;
      }
      const list = element('ol', 'timetable-lessons');
      day.lessons.forEach((lesson) => {
        const row = element('li', 'timetable-lesson');
        const when = element('div', 'lesson-when');
        when.appendChild(element('span', 'lesson-period', lesson.period));
        when.appendChild(element('span', 'lesson-time', lesson.time));
        const what = element('div', 'lesson-what');
        what.appendChild(element(weekly ? 'h4' : 'h3', 'lesson-subject', lesson.subject));
        lesson.details.forEach((detail) => what.appendChild(element('p', 'lesson-detail', detail)));
        if (lesson.badges.length) {
          const badges = element('div', 'lesson-badges');
          lesson.badges.forEach((badge) => badges.appendChild(element('span', 'lesson-badge', badge)));
          what.appendChild(badges);
        }
        row.appendChild(when);
        row.appendChild(what);
        list.appendChild(row);
      });
      section.appendChild(list);
      return section;
    }

    function render() {
      const data = state.data;
      if (!data) return;
      const weekdays = byId('timetableWeekdays');
      weekdays.hidden = false;
      clear(weekdays);
      data.days.forEach((day, index) => {
        const button = element('button', index === state.day && !state.wholeWeek ? 'is-selected' : '', dayNames[index]);
        button.type = 'button';
        button.setAttribute('aria-label', `${day.name}, ${day.label}`);
        button.setAttribute('aria-pressed', String(index === state.day && !state.wholeWeek));
        button.appendChild(element('span', 'timetable-day-date', day.label));
        button.addEventListener('click', () => {
          state.day = index;
          state.wholeWeek = false;
          render();
        });
        weekdays.appendChild(button);
      });
      const content = byId('timetableContent');
      clear(content);
      content.className = state.wholeWeek ? 'timetable-week-grid' : 'timetable-daily';
      (state.wholeWeek ? data.days : [data.days[state.day]]).forEach((day) =>
        content.appendChild(renderDay(day, state.wholeWeek)));
      byId('timetableOverview').setAttribute('aria-pressed', String(state.wholeWeek));
      byId('timetableOverview').textContent = state.wholeWeek ? 'Prikaži en dan' : 'Ves teden';
      const weekIndex = data.weeks.findIndex((week) => week.id === data.week.id);
      byId('timetablePrevious').disabled = weekIndex <= 0;
      byId('timetableNext').disabled = weekIndex >= data.weeks.length - 1;
    }

    async function load() {
      const requestId = ++state.requestId;
      state.data = null;
      clear(byId('timetableContent'));
      clear(byId('timetableWeekdays'));
      byId('timetableWeekdays').hidden = true;
      byId('timetableContent').setAttribute('aria-busy', 'true');
      byId('timetableStatus').textContent = 'Pridobivam svež urnik...';
      byId('timetableNotes').hidden = true;
      byId('timetablePrevious').disabled = true;
      byId('timetableNext').disabled = true;
      byId('timetableWeek').disabled = true;
      const params = new URLSearchParams({ view: state.view });
      if (state.entity) params.set('entity', state.entity);
      if (state.week) params.set('week', state.week);
      try {
        const response = await fetchImpl(`/api/timetable?${params}`, { cache: 'no-store' });
        const data = await response.json();
        if (requestId !== state.requestId) return;
        if (!response.ok || !data.success) {
          sourceLink(data.source_url);
          if (response.status === 400) {
            state.entity = null;
            state.week = null;
          }
          throw new Error(data.error || 'Urnika trenutno ni mogoče naložiti.');
        }
        if (!data.selected || !Array.isArray(data.days) || data.days.length !== 5) {
          throw new Error('Urnika ni mogoče prebrati. Odpri izvirni urnik.');
        }
        state.data = data;
        state.entity = data.selected.id;
        state.week = data.week.id;
        byId('timetableViewType').value = state.view;
        byId('timetableEntityLabel').textContent = viewLabels[state.view];
        setOptions(byId('timetableEntity'), data.options, data.selected.id);
        byId('timetableEntity').disabled = false;
        setOptions(byId('timetableWeek'), data.weeks, data.week.id);
        byId('timetableWeek').disabled = false;
        byId('timetableStatus').textContent = `${data.selected.name} · ${data.week.label}`;
        byId('timetableNotesText').textContent = data.notes || '';
        byId('timetableNotes').hidden = !data.notes;
        sourceLink(data.source_url);
        byId('lastUpdate').textContent = new Date().toLocaleTimeString('sl-SI', { hour: '2-digit', minute: '2-digit' });
        try { windowRef.localStorage?.setItem('school-timetable-selection', JSON.stringify({ view: state.view, entity: state.entity })); } catch {}
        render();
      } catch (error) {
        if (requestId !== state.requestId) return;
        byId('timetableStatus').textContent = `${error.message} Za ponoven poskus pritisni Osveži.`;
      } finally {
        if (requestId === state.requestId) byId('timetableContent').setAttribute('aria-busy', 'false');
      }
    }

    function showTab(timetable) {
      byId('menuView').hidden = timetable;
      byId('timetableView').hidden = !timetable;
      byId('menuTab').setAttribute('aria-selected', String(!timetable));
      byId('timetableTab').setAttribute('aria-selected', String(timetable));
      byId('menuTab').tabIndex = timetable ? -1 : 0;
      byId('timetableTab').tabIndex = timetable ? 0 : -1;
      byId('appTitle').textContent = timetable ? 'Urniki' : 'Jedilnik';
      documentRef.title = timetable ? 'Urniki - OŠ Trbovlje' : 'Dnevni šolski jedilnik - OŠ Trbovlje';
      if (windowRef.location?.href && windowRef.history?.replaceState) {
        const url = new URL(windowRef.location.href);
        url.hash = timetable ? 'urniki' : '';
        windowRef.history.replaceState(null, '', url);
      }
      if (timetable && !state.opened) {
        state.opened = true;
        return load();
      }
    }

    function init() {
      byId('timetableViewType').value = state.view;
      byId('menuTab').addEventListener('click', () => showTab(false));
      byId('timetableTab').addEventListener('click', () => showTab(true));
      ['menuTab', 'timetableTab'].forEach((id) => byId(id).addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const timetable = event.key === 'End' || (event.key !== 'Home' && id === 'menuTab');
        showTab(timetable);
        byId(timetable ? 'timetableTab' : 'menuTab').focus();
      }));
      byId('timetableViewType').addEventListener('change', () => {
        state.view = byId('timetableViewType').value;
        state.entity = null;
        clear(byId('timetableEntity'));
        byId('timetableEntity').disabled = true;
        byId('timetableEntityLabel').textContent = viewLabels[state.view];
        return load();
      });
      byId('timetableEntity').addEventListener('change', () => {
        state.entity = byId('timetableEntity').value;
        return load();
      });
      byId('timetableWeek').addEventListener('change', () => {
        state.week = byId('timetableWeek').value;
        return load();
      });
      const moveWeek = (offset) => {
        if (!state.data) return;
        const index = state.data.weeks.findIndex((week) => week.id === state.week);
        const week = state.data.weeks[index + offset];
        if (!week) return;
        state.week = week.id;
        return load();
      };
      byId('timetablePrevious').addEventListener('click', () => moveWeek(-1));
      byId('timetableNext').addEventListener('click', () => moveWeek(1));
      byId('timetableCurrent').addEventListener('click', () => { state.week = null; return load(); });
      byId('timetableRefresh').addEventListener('click', load);
      byId('timetableOverview').addEventListener('click', () => { state.wholeWeek = !state.wholeWeek; render(); });
      if (windowRef.location?.hash === '#urniki') return showTab(true);
    }
    return { init, load, showTab };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () =>
    create(document, fetch, globalScope).init());
  globalScope.SchoolTimetableApp = api;
})(typeof window !== 'undefined' ? window : globalThis);
