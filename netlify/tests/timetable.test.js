const assert = require('node:assert/strict');
const { handler, _internals } = require('../functions/timetable');
const hash = '6821e4c5a06c3c71c57efbd4030b8eed1fcf57e6';
const school = `<iframe src="https://www.easistent.com/urniki/${hash}"></iframe>`;

// Public eAsistent markup: nested presentation tables, collapsed parallel groups,
// per-activity times and status badges must survive conversion into day cards.
function timetable(date = '2026-11-23') {
  const dates = Array.from({ length: 5 }, (_, i) => {
    const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + i);
    return value.toISOString().slice(0, 10);
  });
  return `<div id="seznam_ur_teden"><div><table><tr><td>OPOMBE:</td><td>Obvestilo<br>Druga vrstica</td></tr></table></div>
  <table class="ednevnik-seznam_ur_teden"><thead><tr><th></th>${dates.map((d, i) =>
    `<th id="urnik-dan-${d}"><div class="days">${['Ponedeljek','Torek','Sreda','Četrtek','Petek'][i]}</div><div class="date">${d}</div></th>`).join('')}</tr></thead>
  <tbody><tr><th><div class="naziv-ure">1. ura</div><div class="potek-ure">7:30 - 8:15</div></th>
  ${dates.map((d, i) => `<td id="ednevnik-seznam_ur_teden-td-1-${d}">${i ? '' : `
    <span class="public-urnik-sr-only">Dostopen opis</span>
    <div class="ednevnik-seznam_ur_teden-blok-wrap"><table><tr><td class="ednevnik-title"><span>MAT</span></td>
    <td><span class="wl-tag-xs" title="Nadomeščanje">NAD</span></td></tr></table>
    <div class="ednevnik-subtitle">Učitelj, 24</div><span class="wl-tag-xs" title="Več skupin">2</span></div>
    <div class="hidden"><div class="ednevnik-seznam_ur_teden-blok-wrap"><table><tr>
    <td class="ednevnik-title">Delavnica <span class="ednevnik-subtitle">Učiteljica (12)</span>
    <span class="ednevnik-subtitle">7:40 - 8:00</span></td></tr></table>
    <span class="wl-tag-xs" title="Odpadla ura">ODP</span></div></div>`}</td>`).join('')}
  </tr></tbody></table></div>`;
}

function page(view = 'razredi', entity = '830002') {
  return `<select id="prikaz"><option value="${view}" selected>${view}</option></select>
    <select id="id_parameter"><option value="830002" ${entity === '830002' ? 'selected' : ''}>1.a</option>
    <option value="829882" ${entity === '829882' ? 'selected' : ''}>5.b</option></select>
    <div id="tedni-toggle-list"><a data-teden="13">Teden 13</a><a data-teden="14">Teden 14</a></div>
    <script>var teden = '13'; var id_razred = '${entity}'; var id_profesor = '0'; var id_ucilnica = '0'; var id_interesna_dejavnost = '0';</script>
    ${timetable()}`;
}

async function run() {
  assert.equal(_internals.discoverSource(school), `https://urniki.easistent.com/urniki/${hash}`);
  assert.throws(() => _internals.discoverSource(`<iframe src="https://evil.example/urniki/${hash}"></iframe>`));
  const parsed = _internals.parseTimetable(page());
  assert.equal(parsed.days.length, 5);
  assert.equal(parsed.days[0].date, '2026-11-23');
  assert.equal(parsed.days[0].lessons.length, 2);
  assert.equal(parsed.days[0].lessons[0].subject, 'MAT');
  assert.deepEqual(parsed.days[0].lessons[0].badges, ['Nadomeščanje']);
  assert.equal(parsed.days[0].lessons[1].time, '7:40 - 8:00');
  assert.deepEqual(parsed.days[0].lessons[1].details, ['Učiteljica (12)']);
  assert.deepEqual(parsed.days[0].lessons[1].badges, ['Odpadla ura']);
  assert.deepEqual(parsed.days[1].lessons, []);
  assert.equal(parsed.notes, 'Obvestilo\nDruga vrstica');
  assert.throws(() => _internals.parseTimetable('<table><tr><td>Login page</td></tr></table>'));
  const originalFetch = global.fetch;
  const calls = [];
  const installFetch = (ajaxWeek = '14', invalidSource = false, wrongDates = false) => {
    calls.length = 0;
    global.fetch = async (url) => {
      calls.push(url);
      const body = url.includes('ostrbovlje.si') ? (invalidSource ? '<p>No iframe</p>' : school) :
        url.includes('ajax_urnik') ? [ajaxWeek,'30. 11. 2026','6. 12. 2026',timetable(wrongDates ? '2026-11-23' : '2026-11-30'),'1'].join('\x1f') :
        page(url.includes('/ucilnice/') ? 'ucilnice' : 'razredi', url.endsWith('/829882') ? '829882' : '830002');
      return { ok: true, text: async () => body };
    };
  };
  try {
    installFetch();
    for (const query of [{view:'constructor'},{entity:'https://evil.example'},{entity:'1/2'},{week:'999'}]) {
      assert.equal((await handler({queryStringParameters:query})).statusCode, 400);
    }
    assert.equal(calls.length, 0);
    const current = JSON.parse((await handler()).body);
    assert.equal(current.success, true);
    assert.equal(current.selected.name, '1.a');
    assert.equal(current.week.id, '13');
    assert.equal(calls.length, 2);
    assert.equal(current.ids, undefined);
    installFetch();
    const next = JSON.parse((await handler({queryStringParameters:{entity:'829882',week:'14'}})).body);
    assert.equal(next.success, true);
    assert.equal(next.selected.name, '5.b');
    assert.equal(next.days[0].date, '2026-11-30');
    assert.equal(next.week.id, '14');
    assert.ok(calls[2].endsWith('/829882/0/0/0/14/0/1'));
    installFetch('13');
    const wrongWeek = await handler({queryStringParameters:{week:'14'}});
    assert.equal(wrongWeek.statusCode, 502);
    assert.equal(JSON.parse(wrongWeek.body).success, false);
    installFetch('14', false, true);
    const wrongDates = await handler({queryStringParameters:{week:'14'}});
    assert.equal(wrongDates.statusCode, 502);
    assert.match(JSON.parse(wrongDates.body).error, /ne ustreza izbranemu tednu/);
    installFetch();
    assert.equal((await handler({queryStringParameters:{week:'99'}})).statusCode, 400);
    assert.equal((await handler({queryStringParameters:{entity:'9999'}})).statusCode, 400);
    installFetch('14', true);
    assert.equal((await handler()).statusCode, 502);
    assert.equal(calls.length, 1);
    global.fetch = async () => { throw new Error('offline'); };
    const offline = await handler();
    assert.equal(offline.statusCode, 502);
    assert.equal(JSON.parse(offline.body).success, false);
  } finally { global.fetch = originalFetch; }
  console.log('All timetable parser and API tests passed.');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
