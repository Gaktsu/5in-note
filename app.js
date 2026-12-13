/* 5인노트 UI 로직 */
(function () {
  'use strict';
  var E = window.NomuCheck;
  var won = E.won;

  var state = {
    month: '2026-12',
    days: [],
    fiveResult: null,
    payResult: null,
    payInputs: null,
    auditResult: null,
    answers: {},
    unlocked: false,
    docHTML: '',
    docTitle: ''
  };
  var DEMO_CODE = E.makeCode('1201');

  // ---------- 공통 ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text != null) { n.textContent = text; }
    return n;
  }
  function showTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) {
      var on = t.getAttribute('data-tab') === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.panel').forEach(function (p) {
      p.classList.toggle('is-active', p.id === 'tab-' + name);
    });
    // 리포트는 다른 탭에서 바꾼 판정·검산 결과를 항상 반영해 다시 그립니다.
    if (name === 'report') { renderReport(); }
  }
  function save() {
    try {
      localStorage.setItem('nomucheck.v1', JSON.stringify({
        month: state.month, days: state.days, answers: state.answers, unlocked: state.unlocked,
        payInputs: state.payInputs
      }));
    } catch (e) { /* 저장 불가 환경 무시 */ }
  }
  function load() {
    try {
      var raw = localStorage.getItem('nomucheck.v1');
      if (!raw) { return; }
      var s = JSON.parse(raw);
      if (s.month) { state.month = s.month; }
      if (Array.isArray(s.days)) { state.days = s.days; }
      if (s.answers) { state.answers = s.answers; }
      if (s.unlocked) { state.unlocked = true; }
      if (s.payInputs) { state.payInputs = s.payInputs; }
    } catch (e) { /* 무시 */ }
  }

  // ---------- 1) 5인 판정 ----------
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function renderGrid() {
    var grid = $('dayGrid');
    grid.innerHTML = '';
    state.days.forEach(function (d) {
      var cell = el('div', 'day' + (d.open ? '' : ' is-closed') + (d.dow === 0 ? ' sun' : d.dow === 6 ? ' sat' : ''));
      cell.dataset.date = d.date;
      var head = el('div', 'day-head');
      head.appendChild(el('span', 'day-num', String(d.day)));
      head.appendChild(el('span', 'day-dow', DOW[d.dow]));
      cell.appendChild(head);

      var input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '99';
      input.value = d.count;
      input.className = 'day-count';
      input.setAttribute('aria-label', d.date + ' 근로자 수');
      input.addEventListener('input', function () {
        d.count = Math.max(0, Number(input.value) || 0);
        recomputeFive();
      });
      cell.appendChild(input);

      var label = el('label', 'day-open');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = d.open;
      cb.addEventListener('change', function () {
        d.open = cb.checked;
        cell.classList.toggle('is-closed', !d.open);
        recomputeFive();
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode('영업'));
      cell.appendChild(label);
      grid.appendChild(cell);
    });
  }

  function buildDaysFromInputs() {
    var monthVal = $('monthInput').value || '2026-12';
    var parts = monthVal.split('-');
    state.month = monthVal;
    state.days = E.buildMonth(Number(parts[0]), Number(parts[1]), {
      weekday: Number($('defWeekday').value) || 0,
      saturday: Number($('defSat').value) || 0,
      sunday: Number($('defSun').value) || 0
    });
    renderGrid();
    recomputeFive();
    save();
  }

  function recomputeFive() {
    var r = E.judgeFiveIn(state.days);
    state.fiveResult = r;
    var box = $('fiveResult');
    var stats = $('fiveStats');
    box.innerHTML = '';
    stats.innerHTML = '';
    if (!r.ok) {
      box.appendChild(el('p', 'muted', r.message));
      return;
    }
    var big = el('div', 'verdict-big ' + (r.fiveOrMore ? 'v-five' : 'v-under'));
    big.appendChild(el('strong', null, r.fiveOrMore ? '5인 이상 사업장' : '5인 미만 사업장'));
    big.appendChild(el('span', 'verdict-sub', r.fiveOrMore
      ? '가산수당·연차 의무가 생깁니다'
      : '가산수당·연차 의무는 없지만 주휴·최저임금은 그대로'));
    box.appendChild(big);
    box.appendChild(el('p', 'reason', r.reason));

    var rows = [
      ['연인원', won(r.totalWorkers) + '명'],
      ['가동일수', r.workDays + '일'],
      ['평균 상시근로자', E.round1(r.average) + '명'],
      ['5명 이상인 날', r.atLeast5 + '일 (' + Math.round(r.fiveShare * 100) + '%)']
    ];
    rows.forEach(function (row) {
      var dt = el('dt', null, row[0]);
      var dd = el('dd', null, row[1]);
      stats.appendChild(dt); stats.appendChild(dd);
    });

    if (r.fiveDays.length) {
      var p = el('p', 'hint', '5명 이상인 날: ' + r.fiveDays.slice(0, 8).join(', ') + (r.fiveDays.length > 8 ? ' 외 ' + (r.fiveDays.length - 8) + '일' : ''));
      box.appendChild(p);
    }

    var cb = $('fiveOrMore');
    cb.checked = r.fiveOrMore;
    cb.dataset.auto = 'true';
    save();
  }

  // ---------- 2) 급여 검산 ----------
  function readPayInputs() {
    return {
      wageType: $('wageType').value,
      hourlyWage: Number($('hourlyWage').value) || 0,
      monthlyWage: Number($('monthlyWage').value) || 0,
      monthlyHours: Number($('monthlyHours').value) || 209,
      weeklyHours: Number($('weeklyHours').value) || 0,
      overtimeHours: Number($('otHours').value) || 0,
      nightHours: Number($('nightHours').value) || 0,
      holidayHours: Number($('holidayHours').value) || 0,
      fiveOrMore: $('fiveOrMore').checked,
      deduction: $('deduction').value,
      incomeTax: Number($('incomeTax').value) || 0
    };
  }

  function calcPay() {
    var o = readPayInputs();
    state.payInputs = o;
    var p = E.payroll(o);
    var mw = E.minimumWageCheck({
      wageType: o.wageType, hourlyWage: o.hourlyWage, monthlyWage: o.monthlyWage,
      weeklyHours: o.weeklyHours, monthlyHours: o.monthlyHours, asOf: state.month
    });
    state.payResult = p;
    state.minWage = mw;
    renderPay(p, mw, o);
    save();
    return p;
  }

  function renderPay(p, mw, o) {
    var box = $('payResult');
    box.innerHTML = '';

    var mwCard = el('div', 'mw ' + (mw.violation ? 'mw-bad' : 'mw-good'));
    mwCard.appendChild(el('strong', null, mw.violation ? '최저임금 미달' : '최저임금 통과'));
    mwCard.appendChild(el('p', null, mw.comparison));
    mwCard.appendChild(el('p', 'hint', mw.year + '년 최저임금 시급 ' + won(mw.base) + '원' + (mw.violation ? ' · 부족 ' + won(mw.shortfall) + '원/시간' : '')));
    if (mw.notes.length) { mw.notes.forEach(function (n) { mwCard.appendChild(el('p', 'hint', n)); }); }
    box.appendChild(mwCard);

    var table = el('table', 'pay-table');
    var thead = el('thead');
    var hr = el('tr');
    ['항목', '시간', '단가', '금액', '계산'].forEach(function (h) { hr.appendChild(el('th', null, h)); });
    thead.appendChild(hr); table.appendChild(thead);

    var tbody = el('tbody');
    p.lines.forEach(function (l) {
      var tr = el('tr');
      tr.appendChild(el('td', null, l.label));
      tr.appendChild(el('td', 'num', l.hours ? E.round2(l.hours) : '-'));
      tr.appendChild(el('td', 'num', l.rate ? won(l.rate) : '-'));
      tr.appendChild(el('td', 'num strong', won(l.amount)));
      tr.appendChild(el('td', 'note', l.note || ''));
      tbody.appendChild(tr);
    });
    var trG = el('tr', 'total');
    trG.appendChild(el('td', null, '지급 합계'));
    trG.appendChild(el('td')); trG.appendChild(el('td'));
    trG.appendChild(el('td', 'num strong', won(p.gross)));
    trG.appendChild(el('td', 'note', '세전'));
    tbody.appendChild(trG);

    if (p.deductions.length) {
      p.deductions.forEach(function (d) {
        var tr = el('tr', 'deduct');
        tr.appendChild(el('td', null, d.label));
        tr.appendChild(el('td', 'num', '-'));
        tr.appendChild(el('td', 'num', '-'));
        tr.appendChild(el('td', 'num', '-' + won(d.amount)));
        tr.appendChild(el('td', 'note', d.note || ''));
        tbody.appendChild(tr);
      });
    }
    var trD = el('tr', 'total');
    trD.appendChild(el('td', null, '공제 합계'));
    trD.appendChild(el('td')); trD.appendChild(el('td'));
    trD.appendChild(el('td', 'num strong', '-' + won(p.deductionTotal)));
    trD.appendChild(el('td'));
    tbody.appendChild(trD);

    var trN = el('tr', 'net');
    trN.appendChild(el('td', null, '실수령액'));
    trN.appendChild(el('td')); trN.appendChild(el('td'));
    trN.appendChild(el('td', 'num strong', won(p.net)));
    trN.appendChild(el('td'));
    tbody.appendChild(trN);
    table.appendChild(tbody);
    box.appendChild(table);

    var notes = [];
    if (!p.overtimePremiumApplied) {
      notes.push('5인 미만이라 연장·야간·휴일 가산 50%를 넣지 않았습니다. 실제 근무시간 임금은 지급해야 합니다.');
    } else {
      notes.push('5인 이상 기준으로 가산 50%를 적용했습니다(휴일 8시간 초과분은 별도 100%).');
    }
    if (o.deduction === 'four') {
      notes.push('4대보험은 2026년 요율(국민연금 4.75%, 건강 3.595%, 장기요양 건보료의 13.14%, 고용 0.9%)로 계산했습니다. 실제 고지는 보수월액 기준이며 근로소득세는 직접 입력해야 합니다.');
    }
    if (o.wageType === 'hourly' && o.weeklyHours >= 15) {
      notes.push('주휴수당은 개근을 전제로 계산했습니다. 결근한 주는 빼야 합니다.');
    }
    var ul = el('ul', 'calc-notes');
    notes.forEach(function (n) { ul.appendChild(el('li', null, n)); });
    box.appendChild(ul);
  }

  // ---------- 3) 노무 점검 ----------
  function renderQuestions() {
    var box = $('auditQuestions');
    box.innerHTML = '';
    E.CHECK_ITEMS.forEach(function (item, i) {
      var row = el('div', 'audit-row');
      var head = el('div', 'audit-head');
      head.appendChild(el('span', 'qnum', String(i + 1)));
      var title = el('div', 'qtext');
      title.appendChild(el('strong', null, item.title));
      title.appendChild(el('span', 'lawtag', item.law));
      head.appendChild(title);
      var sel = document.createElement('select');
      sel.className = 'audit-answer';
      sel.setAttribute('aria-label', item.title);
      [['unknown', '모르겠음'], ['yes', '예'], ['no', '아니오'], ['na', '해당 없음']].forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt[0]; o.textContent = opt[1];
        if ((state.answers[item.id] || 'unknown') === opt[0]) { o.selected = true; }
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        state.answers[item.id] = sel.value;
        save();
      });
      head.appendChild(sel);
      row.appendChild(head);
      box.appendChild(row);
    });
  }

  function runAudit() {
    var facts = {};
    if (state.minWage) { facts.minWageViolation = state.minWage.violation; }
    if (state.payResult) {
      var o = state.payInputs || {};
      var hasHoliday = state.payResult.lines.some(function (l) { return l.label.indexOf('주휴') === 0; });
      facts.weeklyHolidayMissing = o.wageType === 'hourly' && Number(o.weeklyHours) >= 15 && !hasHoliday;
      facts.fiveOrMore = !!state.payResult.fiveOrMore;
    }
    if (state.fiveResult && state.fiveResult.ok) { facts.fiveOrMore = state.fiveResult.fiveOrMore; }
    var r = E.audit(state.answers, facts);
    state.auditResult = r;
    renderAudit(r);
    renderReport();
  }

  function statusClass(s) {
    return s === '위험' ? 'st-bad' : s === '주의' ? 'st-warn' : s === '양호' ? 'st-good' : s === '해당없음' ? 'st-na' : 'st-check';
  }

  function renderAudit(r) {
    $('auditResultCard').hidden = false;
    var sum = $('auditSummary');
    sum.innerHTML = '';
    var grade = el('div', 'grade ' + (r.grade === '위험' ? 'g-bad' : r.grade === '주의' ? 'g-warn' : 'g-good'));
    grade.appendChild(el('strong', null, '위험도 ' + r.grade));
    grade.appendChild(el('span', null, '점수 ' + r.score + '/100'));
    sum.appendChild(grade);
    var counts = el('div', 'counts');
    ['위험', '주의', '확인', '양호', '해당없음'].forEach(function (k) {
      var chip = el('span', 'chip ' + statusClass(k), k + ' ' + r.counts[k]);
      counts.appendChild(chip);
    });
    sum.appendChild(counts);

    // 무료 모드에서는 위험·주의 상위 2개만 상세 공개
    var locked = !state.unlocked;
    var openIds = {};
    if (locked) {
      r.sorted.filter(function (x) { return x.status === '위험' || x.status === '주의'; })
        .slice(0, 2).forEach(function (x) { openIds[x.id] = true; });
    }

    var list = $('auditList');
    list.innerHTML = '';
    r.sorted.forEach(function (item) {
      var card = el('div', 'audit-item ' + statusClass(item.status));
      var h = el('div', 'audit-item-head');
      h.appendChild(el('span', 'status', item.status));
      h.appendChild(el('strong', null, item.title));
      card.appendChild(h);
      var open = !locked || openIds[item.id];
      if (open) {
        card.appendChild(el('p', 'meta', item.law + ' · ' + item.sanction));
        card.appendChild(el('p', 'why', item.why));
        card.appendChild(el('p', 'action', '→ ' + item.action));
        if (item.note) { card.appendChild(el('p', 'hint', item.note)); }
      } else {
        card.appendChild(el('p', 'locked-inline', '근거 조문·제재·조치와 나머지 항목은 전체 리포트에서 볼 수 있습니다.'));
      }
      list.appendChild(card);
    });
  }

  // ---------- 4) 서류 ----------
  function ensurePrintArea() {
    if (!$('printArea')) {
      var d = el('div');
      d.id = 'printArea';
      document.body.appendChild(d);
    }
    return $('printArea');
  }

  function docHeaderDoc(title) {
    return '<div class="print-title">' + title + '</div>';
  }

  function makePayslip() {
    var p = state.payResult || calcPay();
    var o = state.payInputs || readPayInputs();
    var name = $('empName').value || '○○○';
    var shop = $('shopName').value || '○○사업장';
    var period = ($('periodStart').value || '') + ' ~ ' + ($('periodEnd').value || '');
    var payDate = $('payDate').value || '매월 ○일';
    var weekly = Number(o.weeklyHours) || 0;

    var rows = p.lines.map(function (l) {
      return '<tr><td>' + l.label + '</td><td class="num">' + (l.hours ? E.round2(l.hours) : '') + '</td>' +
        '<td class="num">' + (l.rate ? won(l.rate) + '원' : '') + '</td><td class="num">' + won(l.amount) + '원</td>' +
        '<td class="small">' + (l.note || '') + '</td></tr>';
    }).join('');

    var deds = p.deductions.map(function (d) {
      return '<tr><td>' + d.label + '</td><td class="num">' + won(d.amount) + '원</td><td class="small">' + (d.note || '') + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="small">공제 없음</td></tr>';

    var hoursLine = '소정근로 주 ' + weekly + '시간 · 연장 ' + (o.overtimeHours || 0) + '시간 · 야간 ' + (o.nightHours || 0) + '시간 · 휴일 ' + (o.holidayHours || 0) + '시간';

    var html = docHeaderDoc('임금명세서') +
      '<table class="doc-meta"><tr><th>사업장</th><td>' + esc(shop) + '</td><th>근로자</th><td>' + esc(name) + '</td></tr>' +
      '<tr><th>귀속 기간</th><td>' + esc(period) + '</td><th>지급일</th><td>' + esc(payDate) + '</td></tr>' +
      '<tr><th>근로시간</th><td colspan="3">' + esc(hoursLine) + '</td></tr></table>' +
      '<h4>지급 내역</h4><table class="doc-table"><thead><tr><th>항목</th><th>시간</th><th>단가</th><th>금액</th><th>계산방법</th></tr></thead><tbody>' +
      rows + '<tr class="doc-total"><td colspan="3">지급 총액</td><td class="num">' + won(p.gross) + '원</td><td></td></tr></tbody></table>' +
      '<h4>공제 내역</h4><table class="doc-table"><thead><tr><th>항목</th><th>금액</th><th>계산방법</th></tr></thead><tbody>' +
      deds + '<tr class="doc-total"><td>공제 합계</td><td class="num">' + won(p.deductionTotal) + '원</td><td></td></tr></tbody></table>' +
      '<p class="doc-net">실지급액 <strong>' + won(p.net) + '원</strong></p>' +
      '<p class="small">위 금액을 ' + esc(payDate) + ' 지급하였습니다. 지급 방법: 계좌이체.</p>' +
      '<p class="doc-sign">사업주: ____________________ (서명 또는 인) &nbsp;&nbsp; 근로자: ____________________ (서명 또는 인)</p>';

    state.docHTML = html;
    state.docTitle = '임금명세서';
    $('docPreview').innerHTML = html;
    $('docPreview').classList.toggle('is-locked', !state.unlocked);
    $('printDoc').disabled = false;
  }

  function makeContract() {
    var name = $('empName').value || '○○○';
    var shop = $('shopName').value || '○○사업장';
    var hire = $('hireDate').value || '';
    var schedule = $('workSchedule').value || '주 ○일, ○○:○○~○○:○○';
    var breakTime = $('breakTime').value || '근무 중 ○분';
    var job = $('jobDesc').value || '○○';
    var place = $('workPlace').value || '○○';
    var payDate = $('payDate').value || '매월 ○일';
    var p = state.payResult;
    var o = state.payInputs || readPayInputs();
    var wageLine = o.wageType === 'monthly'
      ? '월급 ' + won(o.monthlyWage) + '원(주휴수당 포함)'
      : '시급 ' + won(o.hourlyWage) + '원';
    var weekly = Number(o.weeklyHours) || 0;
    var five = state.fiveResult && state.fiveResult.fiveOrMore;

    var html = docHeaderDoc('근로계약서') +
      '<p class="small">' + esc(shop) + '(이하 "사용자")와 ' + esc(name) + '(이하 "근로자")는 다음과 같이 근로계약을 체결한다.</p>' +
      '<table class="doc-table contract"><tbody>' +
      '<tr><th>1. 근로계약기간</th><td>' + esc(hire || '○○년 ○월 ○일') + '부터 (기간의 정함이 없는 경우: 기간을 정하지 않음)</td></tr>' +
      '<tr><th>2. 근무 장소</th><td>' + esc(place) + '</td></tr>' +
      '<tr><th>3. 업무 내용</th><td>' + esc(job) + '</td></tr>' +
      '<tr><th>4. 소정근로시간</th><td>' + esc(schedule) + ' (주 ' + weekly + '시간)</td></tr>' +
      '<tr><th>5. 휴게시간</th><td>' + esc(breakTime) + '</td></tr>' +
      '<tr><th>6. 휴일</th><td>주 1회 유급휴일(주휴일): ○요일 / 근로자의 날</td></tr>' +
      '<tr><th>7. 임금</th><td>' + wageLine + '<br>구성: 기본급' + (weekly >= 15 ? ' + 주휴수당' : '') + (five ? ' + 연장·야간·휴일 가산수당' : '') +
      '<br>계산방법: 근로시간 × 시급' + (weekly >= 15 ? ', 주휴수당은 주 소정근로시간 ÷ 40 × 8시간 × 시급' : '') +
      '<br>지급일: ' + esc(payDate) + ' / 지급방법: 계좌이체</td></tr>' +
      '<tr><th>8. 연차유급휴가</th><td>' + (five ? '근로기준법 제60조에 따름' : '상시 5인 미만 사업장으로 근로기준법 제60조의 연차유급휴가가 법정 의무로 적용되지 않음(회사 규정에 따름)') + '</td></tr>' +
      '<tr><th>9. 사회보험</th><td>주 15시간 이상 근무 시 4대보험 가입 대상</td></tr>' +
      '<tr><th>10. 기타</th><td>이 계약에 정하지 않은 사항은 근로기준법 등 관계 법령에 따름</td></tr>' +
      '</tbody></table>' +
      '<p class="small">위 계약 내용을 확인하고 서명합니다.</p>' +
      '<p class="doc-sign">' + esc(hire || '○○년 ○월 ○일') + '<br><br>사용자: ____________________ (서명 또는 인)<br><br>근로자: ____________________ (서명 또는 인)</p>';

    state.docHTML = html;
    state.docTitle = '근로계약서';
    $('docPreview').innerHTML = html;
    $('docPreview').classList.toggle('is-locked', !state.unlocked);
    $('printDoc').disabled = false;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function printDoc() {
    if (!state.docHTML) { return; }
    if (!state.unlocked) {
      $('docMsg').textContent = '인쇄·PDF 저장은 이용권(1,000원)이 필요합니다. ⑤ 점검 리포트 탭에서 코드를 적용하세요.';
      $('docMsg').className = 'hint bad';
      return;
    }
    $('docMsg').textContent = '';
    var area = ensurePrintArea();
    area.innerHTML = state.docHTML;
    window.print();
  }

  // ---------- 5) 리포트 ----------
  function buildReportHTML(full) {
    var r = state.auditResult;
    if (!r) { return '<p class="muted">먼저 ③ 노무 점검에서 결과를 만들어 주세요.</p>'; }
    var five = state.fiveResult;
    var pay = state.payResult;
    var h = '<h3>' + (full ? '전체 점검 리포트' : '무료 미리보기') + '</h3>';
    h += '<table class="doc-table"><tbody>' +
      '<tr><th>상시근로자 판정</th><td>' + (five && five.ok ? (five.fiveOrMore ? '5인 이상' : '5인 미만') + ' (평균 ' + E.round1(five.average) + '명)' : '미계산') + '</td></tr>' +
      '<tr><th>급여 검산</th><td>' + (pay ? '지급 ' + won(pay.gross) + '원 / 실수령 ' + won(pay.net) + '원' : '미계산') + '</td></tr>' +
      '<tr><th>위험도</th><td>' + r.grade + ' (' + r.score + '/100) · 위험 ' + r.counts['위험'] + ' · 주의 ' + r.counts['주의'] + '</td></tr>' +
      '</tbody></table>';

    var items = full ? r.sorted : r.sorted.filter(function (x) { return x.status === '위험' || x.status === '주의'; }).slice(0, 2);
    h += '<h4>우선 조치</h4><ol class="report-actions">';
    (r.top.length ? r.top : items).forEach(function (t) {
      h += '<li><strong>' + t.title + '</strong><br><span class="small">' + t.action + '</span></li>';
    });
    h += '</ol>';

    h += '<h4>항목별 결과</h4>';
    items.forEach(function (item) {
      h += '<div class="report-item ' + statusClass(item.status) + '">' +
        '<div class="audit-item-head"><span class="status">' + item.status + '</span><strong>' + item.title + '</strong></div>' +
        '<p class="meta">' + item.law + ' · ' + item.sanction + '</p>' +
        '<p class="why">' + item.why + '</p>' +
        '<p class="action">→ ' + item.action + '</p></div>';
    });
    if (!full && r.results.length > items.length) {
      h += '<p class="locked">나머지 ' + (r.results.length - items.length) + '개 항목은 전체 리포트에서 볼 수 있습니다.</p>';
    }
    return h;
  }

  function renderReport() {
    var full = state.unlocked;
    $('reportBody').innerHTML = buildReportHTML(full);
    var sum = $('reportSummary');
    sum.innerHTML = '';
    if (state.auditResult) {
      var r = state.auditResult;
      var g = el('div', 'grade ' + (r.grade === '위험' ? 'g-bad' : r.grade === '주의' ? 'g-warn' : 'g-good'));
      g.appendChild(el('strong', null, r.grade));
      g.appendChild(el('span', null, '위험 ' + r.counts['위험'] + ' · 주의 ' + r.counts['주의'] + ' · 확인 ' + r.counts['확인']));
      sum.appendChild(g);
    } else {
      sum.appendChild(el('p', 'muted', '노무 점검을 실행하면 요약이 표시됩니다.'));
    }
    $('paywall').hidden = full;
    $('planBadge').textContent = full ? '전체 리포트' : '무료 모드';
    $('planBadge').className = 'badge ' + (full ? 'badge-paid' : 'badge-free');
  }

  function unlock() {
    var code = $('licenseInput').value;
    if (E.validateLicense(code)) {
      state.unlocked = true;
      $('unlockMsg').textContent = '적용되었습니다. 전체 리포트와 인쇄가 열렸습니다.';
      $('unlockMsg').className = 'hint ok';
      save();
      if (state.auditResult) { renderAudit(state.auditResult); }
      renderReport();
      $('docPreview').classList.remove('is-locked');
      if (state.docHTML) { $('docMsg').textContent = '이용권이 적용되었습니다. 인쇄·PDF 저장이 가능합니다.'; $('docMsg').className = 'hint ok'; }
    } else {
      $('unlockMsg').textContent = '코드를 확인해 주세요. (예: ' + DEMO_CODE + ')';
      $('unlockMsg').className = 'hint bad';
    }
  }

  // ---------- 초기화 ----------
  function init() {
    load();
    $('monthInput').value = state.month;
    if (!state.days.length) {
      var parts = state.month.split('-');
      state.days = E.buildMonth(Number(parts[0]), Number(parts[1]), { weekday: 3, saturday: 0, sunday: 0 });
    }
    renderGrid();
    recomputeFive();

    $('applyDefaults').addEventListener('click', buildDaysFromInputs);
    $('monthInput').addEventListener('change', buildDaysFromInputs);

    $('wageType').addEventListener('change', function () {
      var monthly = $('wageType').value === 'monthly';
      $('rowHourly').hidden = monthly;
      $('rowMonthly').hidden = !monthly;
    });
    $('calcPay').addEventListener('click', calcPay);

    renderQuestions();
    $('runAudit').addEventListener('click', runAudit);

    $('makePayslip').addEventListener('click', makePayslip);
    $('makeContract').addEventListener('click', makeContract);
    $('printDoc').addEventListener('click', printDoc);
    $('fillFromCalc').addEventListener('click', function () {
      calcPay();
      $('empName').value = $('empName').value || '';
      if (!$('payDate').value) { $('payDate').value = '매월 10일'; }
      makePayslip();
    });

    $('unlockBtn').addEventListener('click', unlock);
    $('licenseInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { unlock(); } });
    $('demoCode').textContent = DEMO_CODE;

    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { showTab(t.getAttribute('data-tab')); });
    });

    // 저장된 급여 입력 복원
    if (state.payInputs) {
      var o = state.payInputs;
      $('wageType').value = o.wageType || 'hourly';
      $('wageType').dispatchEvent(new Event('change'));
      if (o.hourlyWage != null) { $('hourlyWage').value = o.hourlyWage; }
      if (o.monthlyWage != null) { $('monthlyWage').value = o.monthlyWage; }
      if (o.weeklyHours != null) { $('weeklyHours').value = o.weeklyHours; }
      if (o.overtimeHours != null) { $('otHours').value = o.overtimeHours; }
      if (o.nightHours != null) { $('nightHours').value = o.nightHours; }
      if (o.deduction) { $('deduction').value = o.deduction; }
      calcPay();
    }
    renderReport();
  }

  // 테스트에서 쓰도록 노출
  window.NomuApp = {
    state: state, calcPay: calcPay, runAudit: runAudit, renderReport: renderReport,
    makePayslip: makePayslip, makeContract: makeContract, unlock: unlock,
    recomputeFive: recomputeFive, DEMO_CODE: DEMO_CODE, buildDaysFromInputs: buildDaysFromInputs
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
