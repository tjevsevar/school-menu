const cheerio = require('cheerio');

const SCHOOL_URL = 'https://www.ostrbovlje.si/ucenci/urniki';
const PROVIDER_ORIGIN = 'https://urniki.easistent.com';
const VIEWS = { razredi: 'Oddelki', ucilnice: 'Učilnice', interesne_dejavnosti: 'Dejavnosti' };
const clean = (value = '') => value.replace(/\s+/g, ' ').trim();

class TimetableError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

function discoverSource(html) {
  const $ = cheerio.load(html);
  for (const frame of $('iframe[src]').toArray()) {
    const url = new URL($(frame).attr('src'), SCHOOL_URL);
    const match = url.pathname.match(/^\/urniki\/([a-f0-9]{40})\/?$/i);
    if (['www.easistent.com', 'urniki.easistent.com'].includes(url.hostname) && match) {
      return `${PROVIDER_ORIGIN}/urniki/${match[1]}`;
    }
  }
  throw new TimetableError('Šola trenutno ne objavlja povezave do javnega urnika.');
}

function parseMetadata(html, view) {
  const $ = cheerio.load(html);
  const script = $('script:not([src])').map((_, node) => $(node).text()).get().join('\n');
  const variable = (name) => script.match(new RegExp(`var ${name}\\s*=\\s*'([0-9]+)'`))?.[1];
  const options = $('#id_parameter option').map((_, node) => ({
    id: $(node).attr('value'), name: clean($(node).text()),
  })).get().filter((option) => /^(\d{1,10}|vse)$/.test(option.id));
  const weeks = $('#tedni-toggle-list a[data-teden]').map((_, node) => ({
    id: $(node).attr('data-teden'), label: clean($(node).text()),
  })).get();
  const entityId = $('#id_parameter').val();
  if (!options.length || !weeks.length || !variable('teden') || $('#prikaz').val() !== view) {
    throw new TimetableError('Oblika uradnega urnika se je spremenila. Odpri izvirni urnik.');
  }
  return {
    options, weeks, selected: options.find((option) => option.id === entityId),
    current_week: variable('teden'),
    ids: ['id_razred', 'id_profesor', 'id_ucilnica', 'id_interesna_dejavnost']
      .map((name) => variable(name) || '0'),
  };
}

function parseTimetable(html) {
  const $ = cheerio.load(html);
  const table = $('table.ednevnik-seznam_ur_teden').first();
  const days = table.find('thead th[id^="urnik-dan-"]').map((_, node) => ({
    date: $(node).attr('id').replace('urnik-dan-', ''),
    name: clean($(node).find('.days').text()),
    label: clean($(node).find('.date').text()),
    lessons: [],
  })).get();
  if (!table.length || days.length !== 5 || days.some((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day.date))) {
    throw new TimetableError('Urnika za izbrani teden ni mogoče prebrati. Odpri izvirni urnik.');
  }
  table.children('tbody').children('tr').each((_, row) => {
    const heading = $(row).children('th').first();
    const periodNode = heading.find('.naziv-ure').clone();
    periodNode.find('br').replaceWith(' ');
    const period = clean(periodNode.text());
    const time = clean(heading.find('.potek-ure').text());
    $(row).children('td[id]').each((_, cell) => {
      const date = $(cell).attr('id').match(/\d{4}-\d{2}-\d{2}$/)?.[0];
      const day = days.find((candidate) => candidate.date === date);
      if (!day) return;
      $(cell).find('.ednevnik-seznam_ur_teden-blok-wrap').each((_, block) => {
        const title = $(block).find('.ednevnik-title').first().clone();
        title.find('.ednevnik-subtitle, .wl-tag-xs, script, style').remove();
        const subject = clean(title.text());
        if (!subject) return;
        const details = $(block).find('.ednevnik-subtitle').map((_, node) => clean($(node).text()))
          .get().filter(Boolean);
        const badges = [...new Set($(block).find('.wl-tag-xs[title]').map((_, node) =>
          clean($(node).attr('title'))).get().filter((label) => label && label !== 'Več skupin'))];
        const specificTime = details.find((detail) => /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(detail));
        day.lessons.push({ period, time: specificTime || time, subject,
          details: details.filter((detail) => detail !== specificTime), badges });
      });
    });
  });
  const notesCell = $('#seznam_ur_teden > div').first().find('td').last();
  const notesCopy = notesCell.clone();
  notesCopy.find('br').replaceWith('\n');
  const notes = notesCopy.text().split('\n').map((line) => line.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  return { days, notes: notesCell.closest('div').hasClass('hidden') ? '' : notes };
}

async function read(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': 'SchoolLunchChecker/1.0 (public school timetable)' },
  });
  if (!response.ok) throw new TimetableError('Uradni urnik trenutno ni dosegljiv. Poskusi znova.');
  return response.text();
}

function response(body, statusCode = 200) {
  return { statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

exports.handler = async (event = {}) => {
  const query = event.queryStringParameters || {};
  const view = query.view || 'razredi';
  if (!Object.hasOwn(VIEWS, view) ||
      (query.entity !== undefined && !/^(\d{1,10}|vse)$/.test(query.entity)) ||
      (query.week !== undefined && !/^\d{1,2}$/.test(query.week))) {
    return response({ success: false, error: 'Neveljavna izbira urnika.' }, 400);
  }
  let sourceUrl = SCHOOL_URL;
  try {
    const source = discoverSource(await read(SCHOOL_URL));
    sourceUrl = `${source}/${view}/${query.entity || '0'}`;
    // The source decides the first available entity when none is selected.
    const pageUrl = query.entity || view !== 'razredi' ? sourceUrl : source;
    const page = await read(pageUrl);
    const metadata = parseMetadata(page, view);
    if (!metadata.selected || (query.entity && metadata.selected.id !== query.entity)) {
      throw new TimetableError('Izbrani urnik ni več objavljen. Izberi drug oddelek, učilnico ali dejavnost.', 400);
    }
    sourceUrl = `${source}/${view}/${metadata.selected.id}`;
    const week = query.week || metadata.current_week;
    const selectedWeek = metadata.weeks.find((candidate) => candidate.id === week);
    if (!selectedWeek) throw new TimetableError('Izbrani teden ni na voljo.', 400);
    let timetableHtml = page;
    let expectedStart;
    if (week !== metadata.current_week) {
      const [classId, teacherId, roomId, activityId] = metadata.ids;
      const hash = source.split('/').pop();
      const data = (await read(`${PROVIDER_ORIGIN}/urniki/ajax_urnik/${hash}/${classId}/${teacherId}/0/${roomId}/${week}/${activityId}/1`))
        .split(String.fromCharCode(31));
      if (data[0] !== week || data[4]?.trim() !== '1' || !data[3]) {
        throw new TimetableError('Izbrani teden se ni pravilno naložil. Poskusi znova.');
      }
      timetableHtml = `<div id="seznam_ur_teden">${data[3]}</div>`;
      const start = data[1].match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/);
      if (!start) throw new TimetableError('Datum izbranega tedna ni veljaven.');
      expectedStart = `${start[3]}-${start[2].padStart(2, '0')}-${start[1].padStart(2, '0')}`;
    }
    const timetable = parseTimetable(timetableHtml);
    if (expectedStart && timetable.days[0].date !== expectedStart) {
      throw new TimetableError('Prejeti urnik ne ustreza izbranemu tednu. Poskusi znova.');
    }
    const { ids, ...publicMetadata } = metadata;
    return response({ success: true, view, views: VIEWS, ...publicMetadata,
      week: selectedWeek, ...timetable,
      source_url: sourceUrl, school_url: SCHOOL_URL, fetched_at: new Date().toISOString() });
  } catch (error) {
    return response({ success: false, error: error instanceof TimetableError ? error.message :
      'Urnika trenutno ni mogoče naložiti. Preveri povezavo ali odpri izvirni urnik.',
    source_url: sourceUrl, school_url: SCHOOL_URL }, error.status || 502);
  }
};

exports._internals = { discoverSource, parseMetadata, parseTimetable };

// Flask delegates to this same parser so local and public timetable data agree.
if (require.main === module) {
  exports.handler({ queryStringParameters: JSON.parse(process.argv[2] || '{}') })
    .then((result) => process.stdout.write(JSON.stringify(result)))
    .catch(() => { process.exitCode = 1; });
}
