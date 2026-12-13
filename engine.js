/* =========================================================================
 * 5인노트(NomuCheck) 계산 엔진 — 순수 로직, DOM 의존 없음
 * 5인 미만 사업장(소상공인) 노무·급여 점검 도구
 *
 * 근거 법령(2026-12-13 확인):
 *  - 근로기준법 [시행 2026.12.10. 법률 제21784호]
 *  - 근로기준법 시행령 제7조의2(상시근로자 수 산정), 별표 1(5인 미만 적용 조항)
 *  - 최저임금법, 2026년 최저임금 시급 10,320원 (2027년 10,700원 고시)
 *  - 근로자퇴직급여 보장법
 *  - 2026년 4대보험 근로자 부담: 국민연금 4.75%, 건강보험 3.595%,
 *    장기요양(건강보험료의 13.14%), 고용보험 0.9%
 * ========================================================================= */
(function (global) {
  'use strict';

  // ---- 기준값 -------------------------------------------------------------
  var RATES = {
    minWage2026: 10320,      // 2026년 최저임금 시급
    minWage2027: 10700,      // 2027년 최저임금 시급(2026.8.5 고시)
    probationFloorRate: 0.9, // 수습 감액 하한(최저임금의 90%)
    weeksPerMonth: 4.345,    // 365/7/12
    pension: 0.0475,         // 국민연금 근로자
    health: 0.03595,         // 건강보험 근로자
    careOfHealth: 0.1314,    // 장기요양(건강보험료 대비)
    employment: 0.009,       // 고용보험(실업급여) 근로자
    pensionMin: 410000,      // 기준소득월액 하한(2026.7~2027.6)
    pensionMax: 6590000      // 기준소득월액 상한(2026.7~2027.6)
  };

  /** 해당 월에 적용되는 최저임금 시급. 2027년 이후는 확인 필요 표시. */
  function minWageFor(asOf) {
    var year = Number(String(asOf || '2026-12').slice(0, 4)) || 2026;
    if (year >= 2028) {
      return { wage: RATES.minWage2027, year: year, unconfirmed: true };
    }
    return { wage: year >= 2027 ? RATES.minWage2027 : RATES.minWage2026, year: year, unconfirmed: false };
  }

  // ---- 공통 유틸 ----------------------------------------------------------
  function floor10(x) { return Math.floor(x / 10) * 10; }          // 10원 미만 버림
  function round1(x) { return Math.round(x * 10) / 10; }
  function round2(x) { return Math.round(x * 100) / 100; }
  function won(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function clamp(n, lo, hi) { return Math.min(Math.max(n, lo), hi); }

  // ---- 1) 상시근로자 수(5인) 판정 ----------------------------------------
  /**
   * days: [{date:'2026-12-01', count:3, open:true}, ...]
   *  - count: 그날 실제로 일한 근로자 수(사업주·동거친족 제외, 단시간도 1명)
   *  - open: 영업(가동)일 여부. false면 연인원·가동일수 모두에서 제외
   * 규칙(영 제7조의2):
   *  ① 연인원 ÷ 가동일수 = 평균
   *  ② 5명 미만인 날이 영업일의 절반 이상 → 5인 미만
   *  ③ 5명 이상인 날이 절반을 넘으면 → 5인 이상(평균이 5 미만이어도)
   *  ④ 나머지는 평균 5명 이상 여부로 판정
   */
  function judgeFiveIn(days) {
    var open = (days || []).filter(function (d) { return d.open !== false; });
    var total = 0, under5 = 0, atLeast5 = 0, fiveDays = [];
    open.forEach(function (d) {
      var c = Number(d.count) || 0;
      total += c;
      if (c < 5) { under5++; } else { atLeast5++; fiveDays.push(d.date); }
    });
    var workDays = open.length;
    var average = workDays ? total / workDays : 0;
    var verdict, reason;

    if (!workDays) {
      return {
        ok: false, message: '영업일을 1일 이상 입력해 주세요.',
        totalWorkers: 0, workDays: 0, average: 0, fiveDays: [], under5: 0, atLeast5: 0
      };
    }
    if (under5 / workDays >= 0.5) {
      verdict = 'under5';
      reason = '5명 미만인 날이 영업일의 ' + Math.round(under5 / workDays * 100) + '%로 절반 이상입니다. ' +
        '평균이 5명 이상이어도 5인 미만으로 봅니다(영 제7조의2②).';
    } else if (atLeast5 / workDays > 0.5) {
      verdict = 'fiveOrMore';
      reason = '5명 이상인 날이 영업일의 ' + Math.round(atLeast5 / workDays * 100) + '%로 절반을 넘습니다. ' +
        '평균이 5명 미만이어도 5인 이상으로 봅니다(영 제7조의2②).';
    } else {
      verdict = average >= 5 ? 'fiveOrMore' : 'under5';
      reason = '평균 상시근로자 수 ' + round1(average) + '명 기준으로 판정했습니다.';
    }
    return {
      ok: true,
      verdict: verdict,
      fiveOrMore: verdict === 'fiveOrMore',
      average: average,
      totalWorkers: total,
      workDays: workDays,
      under5: under5,
      atLeast5: atLeast5,
      fiveDays: fiveDays,
      under5Share: under5 / workDays,
      fiveShare: atLeast5 / workDays,
      reason: reason
    };
  }

  /** 그 달 달력 배열 생성(요일별 기본 인원으로 채움) */
  function buildMonth(year, month /*1-12*/, defaults) {
    defaults = defaults || {};
    var weekday = defaults.weekday == null ? 3 : Number(defaults.weekday);
    var saturday = defaults.saturday == null ? 0 : Number(defaults.saturday);
    var sunday = defaults.sunday == null ? 0 : Number(defaults.sunday);
    var closed = defaults.closed || []; // ['2026-12-25']
    var out = [];
    var last = new Date(year, month, 0).getDate();
    for (var d = 1; d <= last; d++) {
      var date = new Date(year, month - 1, d);
      var dow = date.getDay();
      var count = dow === 0 ? sunday : (dow === 6 ? saturday : weekday);
      var iso = year + '-' + String(month).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      out.push({
        date: iso,
        day: d,
        dow: dow,
        count: count,
        open: closed.indexOf(iso) === -1
      });
    }
    return out;
  }

  // ---- 2) 주휴수당 -------------------------------------------------------
  /**
   * weeklyHours: 4주 평균 1주 소정근로시간
   * attended: 개근 여부(소정근로일 모두 출근)
   */
  function weeklyHoliday(hourlyWage, weeklyHours, attended) {
    var h = Number(weeklyHours) || 0;
    if (h < 15) {
      return { eligible: false, hours: 0, amount: 0, reason: '주 소정근로시간이 15시간 미만이라 주휴수당이 발생하지 않습니다.' };
    }
    if (!attended) {
      return { eligible: false, hours: 0, amount: 0, reason: '그 주 소정근로일을 개근하지 않아 이번 주 주휴수당은 발생하지 않습니다.' };
    }
    var hours = Math.min(h, 40) / 40 * 8;
    return {
      eligible: true,
      hours: round2(hours),
      amount: Math.round(hours * Number(hourlyWage || 0)),
      reason: '주 ' + h + '시간 ÷ 40 × 8 = ' + round2(hours) + '시간분'
    };
  }

  // ---- 3) 최저임금 검사 ---------------------------------------------------
  /**
   * opts: { wageType:'hourly'|'monthly', hourlyWage, monthlyWage,
   *         weeklyHours, monthlyHours(직접 입력 시), isProbation, contractMonths, probationMonths }
   */
  function minimumWageCheck(opts) {
    opts = opts || {};
    var mw = minWageFor(opts.asOf);
    var base = mw.wage;
    var allowed = base;
    var notes = [];
    var probationApplied = false;
    if (mw.unconfirmed) {
      notes.push(mw.year + '년 최저임금은 아직 고시 전입니다. 2027년 기준(' + won(base) + '원)으로 계산했으니 확인이 필요합니다.');
    }
    if (mw.year >= 2027) {
      notes.push('2027년 1월부터 최저임금이 시급 ' + won(base) + '원으로 오릅니다.');
    }

    if (opts.isProbation) {
      var months = Number(opts.contractMonths || 0);
      var pMonths = Number(opts.probationMonths || 0);
      // 최저임금법 제5조②: 1년 이상 근로계약 + 수습 3개월 이내 → 10% 감액 가능
      if (months >= 12 && pMonths > 0 && pMonths <= 3) {
        allowed = Math.round(base * RATES.probationFloorRate);
        probationApplied = true;
        notes.push('1년 이상 계약 + 수습 3개월 이내라 최저임금의 90%(' + won(allowed) + '원)까지 감액할 수 있습니다.');
      } else {
        notes.push('수습 감액 요건(1년 이상 계약, 수습 3개월 이내)을 채우지 못해 10% 감액을 쓸 수 없습니다.');
      }
    }

    var comparison, monthlyHours, wage;
    if (opts.wageType === 'monthly') {
      var wh = Number(opts.weeklyHours || 40);
      var holidayHours = wh >= 15 ? Math.min(wh, 40) / 40 * 8 : 0;
      monthlyHours = Number(opts.monthlyHours) || round2((wh + holidayHours) * RATES.weeksPerMonth);
      wage = Number(opts.monthlyWage || 0) / monthlyHours;
      comparison = '월급 ' + won(opts.monthlyWage || 0) + '원 ÷ 최저임금 기준 시간수 ' + round2(monthlyHours) + '시간 = 시급 ' + won(wage) + '원';
    } else {
      wage = Number(opts.hourlyWage || 0);
      comparison = '시급 ' + won(wage) + '원';
    }

    var ok = wage + 0.001 >= allowed;
    return {
      ok: ok,
      violation: !ok,
      wage: wage,
      allowed: allowed,
      base: base,
      year: mw.year,
      probationApplied: probationApplied,
      comparison: comparison,
      shortfall: ok ? 0 : Math.round(allowed - wage),
      notes: notes
    };
  }

  // ---- 4) 급여 계산 -------------------------------------------------------
  /**
   * opts: { wageType, hourlyWage, monthlyWage, weeklyHours, monthlyHours,
   *         overtimeHours, nightHours, holidayHours, fiveOrMore,
   *         deduction:'four'|'freelance'|'none', incomeTax }
   */
  function payroll(opts) {
    opts = opts || {};
    var five = !!opts.fiveOrMore;
    var wh = Number(opts.weeklyHours || 0);
    var basicWage = opts.wageType === 'monthly'
      ? Number(opts.monthlyWage || 0)
      : Number(opts.hourlyWage || 0);

    var lines = [];
    var normalHourly; // 통상시급

    if (opts.wageType === 'monthly') {
      var mh = Number(opts.monthlyHours) || 209;
      normalHourly = basicWage / mh;
      lines.push({ label: '기본급(월급)', hours: mh, rate: normalHourly, amount: basicWage, note: '월급 ' + won(basicWage) + '원' });
    } else {
      normalHourly = basicWage;
      var baseHours = wh * RATES.weeksPerMonth;
      lines.push({
        label: '기본급(소정근로)', hours: round2(baseHours), rate: basicWage,
        amount: Math.round(baseHours * basicWage),
        note: '주 ' + wh + '시간 × 4.345주'
      });
      var hol = weeklyHoliday(basicWage, wh, true);
      if (hol.eligible) {
        lines.push({
          label: '주휴수당', hours: round2(hol.hours * RATES.weeksPerMonth), rate: basicWage,
          amount: Math.round(hol.hours * RATES.weeksPerMonth * basicWage),
          note: hol.reason + ' × 4.345주'
        });
      }
    }

    var ot = Number(opts.overtimeHours || 0);
    var night = Number(opts.nightHours || 0);
    var holidayWork = Number(opts.holidayHours || 0);
    var premium = five ? 1.5 : 1;

    if (ot > 0) {
      lines.push({
        label: '연장근로' + (five ? '(가산 50%)' : '(가산 없음)'), hours: ot, rate: normalHourly * premium,
        amount: Math.round(ot * normalHourly * premium),
        note: five ? ot + '시간 × ' + won(normalHourly) + '원 × 1.5' : ot + '시간 × ' + won(normalHourly) + '원 (5인 미만은 가산 의무 없음)'
      });
    }
    if (night > 0) {
      lines.push({
        label: '야간근로' + (five ? '(가산 50%)' : '(가산 없음)'), hours: night, rate: normalHourly * premium,
        amount: Math.round(night * normalHourly * premium),
        note: five ? '22~06시 ' + night + '시간 × ' + won(normalHourly) + '원 × 1.5' : '22~06시 ' + night + '시간 × ' + won(normalHourly) + '원 (5인 미만은 가산 의무 없음)'
      });
    }
    if (holidayWork > 0) {
      lines.push({
        label: '휴일근로' + (five ? '(가산 50%)' : '(가산 없음)'), hours: holidayWork, rate: normalHourly * premium,
        amount: Math.round(holidayWork * normalHourly * premium),
        note: five ? holidayWork + '시간(8시간 이내) × 1.5' : '5인 미만은 휴일 가산 의무 없음'
      });
    }

    var gross = lines.reduce(function (s, l) { return s + l.amount; }, 0);

    // 공제
    var deductions = [];
    if (opts.deduction === 'four') {
      var pensionBase = clamp(gross, RATES.pensionMin, RATES.pensionMax);
      var pension = floor10(pensionBase * RATES.pension);
      var health = floor10(gross * RATES.health);
      var care = floor10(health * RATES.careOfHealth);
      var employ = floor10(gross * RATES.employment);
      deductions.push({ label: '국민연금(4.75%)', amount: pension, note: '기준소득월액 ' + won(pensionBase) + '원' });
      deductions.push({ label: '건강보험(3.595%)', amount: health, note: '보수월액 ' + won(gross) + '원' });
      deductions.push({ label: '장기요양(건보료의 13.14%)', amount: care, note: '건강보험료 ' + won(health) + '원 기준' });
      deductions.push({ label: '고용보험(0.9%)', amount: employ, note: '실업급여분' });
    } else if (opts.deduction === 'freelance') {
      var it = floor10(gross * 0.03);
      var lt = floor10(it * 0.1);
      deductions.push({ label: '소득세(3%)', amount: it, note: '사업소득 원천징수' });
      deductions.push({ label: '지방소득세(0.3%)', amount: lt, note: '소득세의 10%' });
    }
    var userTax = Math.round(Number(opts.incomeTax || 0));
    if (userTax > 0) {
      deductions.push({ label: '근로소득세(직접 입력)', amount: userTax, note: '간이세액표에서 확인한 금액' });
      deductions.push({ label: '지방소득세(10%)', amount: floor10(userTax * 0.1), note: '근로소득세의 10%' });
    }

    var deductTotal = deductions.reduce(function (s, l) { return s + l.amount; }, 0);
    var net = gross - deductTotal;

    return {
      lines: lines,
      gross: gross,
      deductions: deductions,
      deductionTotal: deductTotal,
      net: net,
      normalHourly: normalHourly,
      fiveOrMore: five,
      overtimePremiumApplied: five
    };
  }

  // ---- 5) 노무 점검 항목 --------------------------------------------------
  // sanction: 확인된 제재만 구체 금액 표기, 그 외는 '제재 위험'으로 표기
  var CHECK_ITEMS = [
    {
      id: 'contract', title: '근로계약서를 서면으로 작성해 교부했나요?',
      law: '근로기준법 제17조',
      sanction: '500만원 이하 벌금(제114조 제1호)',
      severity: '치명',
      why: '임금 구성항목·계산방법·지급방법, 소정근로시간, 휴일, 연차를 서면으로 명시해 첫 출근 전에 줘야 합니다.',
      action: '표준 근로계약서를 작성해 서명본을 교부하고 3년간 보관하세요. 이 도구의 [서류 만들기]에서 초안을 만들 수 있습니다.'
    },
    {
      id: 'payslip', title: '임금을 줄 때마다 임금명세서를 교부하나요?',
      law: '근로기준법 제48조 제2항',
      sanction: '500만원 이하 과태료(제116조 제2항 제2호, 1차 30만원)',
      severity: '치명',
      why: '2021년 11월부터 모든 사업장(5인 미만 포함)이 의무입니다. 구성항목·계산방법·공제내역을 적어 줘야 합니다.',
      action: '매월 급여일마다 명세서를 발행해 카카오톡·메일로 보내고 발행 기록을 남기세요.'
    },
    {
      id: 'minwage', title: '모든 직원의 시급이 최저임금 이상인가요?',
      law: '최저임금법 제6조',
      sanction: '3년 이하 징역 또는 2천만원 이하 벌금(제28조)',
      severity: '치명',
      why: '2026년 최저임금은 시급 10,320원입니다. 월급제는 주휴시간을 포함한 시간수로 나눠 비교합니다.',
      action: '급여 검산 탭에서 시급을 확인하고, 미달이면 다음 급여일부터 올려 지급하세요(소급분은 3년).'
    },
    {
      id: 'weekly', title: '주 15시간 이상 근무자에게 주휴수당을 주고 있나요?',
      law: '근로기준법 제55조 제1항',
      sanction: '임금체불 시 3년 이하 징역 또는 3천만원 이하 벌금(제109조)',
      severity: '치명',
      why: '5인 미만 사업장에도 적용됩니다. 4주 평균 주 15시간 이상 + 소정근로일 개근이면 발생합니다.',
      action: '주휴시간(주 시간÷40×8)을 계산해 급여에 포함하고, 명세서에 따로 표시하세요.'
    },
    {
      id: 'break', title: '휴게시간을 근무시간 중에 주고 있나요?',
      law: '근로기준법 제54조',
      sanction: '벌칙 조항 있음(제110조)',
      severity: '주의',
      why: '4시간 근무에 30분, 8시간 근무에 1시간 이상을 근무 도중에 줘야 합니다(무급 가능).',
      action: '타임카드에 휴게 시간을 별도로 기록하고, 휴게 없이 일한 시간은 임금에 반영하세요.'
    },
    {
      id: 'premium', title: '연장·야간·휴일근로에 가산수당을 계산하나요?',
      law: '근로기준법 제56조',
      sanction: '임금체불 시 3년 이하 징역 또는 3천만원 이하 벌금(제109조)',
      severity: '주의',
      why: '상시 5인 이상이면 각 50% 가산이 의무입니다. 5인 미만이면 가산 의무는 없지만 실제 근무시간 임금은 지급해야 합니다.',
      action: '상시근로자 수를 매달 확인하고, 5인 이상이 되는 달에는 가산수당을 반영하세요.'
    },
    {
      id: 'annual', title: '5인 이상이 된 달부터 연차유급휴가를 관리하나요?',
      law: '근로기준법 제60조',
      severity: '주의',
      sanction: '미사용 연차수당 지급 의무(임금체불 위험)',
      why: '5인 이상 사업장은 1년 미만 월 개근 시 1일, 1년 이상 15일의 연차가 발생합니다.',
      action: '입사일 기준으로 연차 발생일을 기록하고, 미사용분은 수당으로 정산하세요.'
    },
    {
      id: 'notice', title: '해고할 때 30일 전 예고 또는 해고예고수당을 지급하나요?',
      law: '근로기준법 제26조',
      severity: '주의',
      sanction: '30일분 통상임금(해고예고수당) 지급',
      why: '계속 근로 3개월 이상이면 30일 전 예고가 필요하고, 못 하면 30일분 통상임금을 줘야 합니다. 5인 미만도 적용됩니다.',
      action: '해고 시 서면 통지와 30일 예고를 지키고, 즉시 해고 시 수당을 계산하세요.'
    },
    {
      id: 'severance', title: '1년 이상 근무자에게 퇴직금을 준비하나요?',
      law: '근로자퇴직급여 보장법 제4조',
      severity: '주의',
      sanction: '미지급 시 3년 이하 징역 또는 2천만원 이하 벌금',
      why: '1년 이상 계속 근무 + 4주 평균 주 15시간 이상이면 퇴직금(30일분 평균임금×근속연수)이 발생합니다. 5인 미만도 적용됩니다.',
      action: '퇴직금 적립(사내 적립 또는 퇴직연금)과 급여대장 기록을 유지하세요.'
    },
    {
      id: 'insurance', title: '주 15시간 이상 근무자를 4대보험에 가입시켰나요?',
      law: '국민연금법·국민건강보험법·고용보험법',
      severity: '주의',
      sanction: '미가입 보험료 소급 부과·과태료',
      why: '주 15시간 이상이면 원칙적으로 가입 대상입니다(산재는 시간 무관).',
      action: '4대보험 취득 신고 여부를 확인하고, 급여명세서 공제와 일치시키세요.'
    },
    {
      id: 'payment', title: '임금을 매월 정해진 날에 전액 현금(통화)으로 직접 지급하나요?',
      law: '근로기준법 제43조',
      severity: '주의',
      sanction: '임금체불 시 3년 이하 징역 또는 3천만원 이하 벌금(제109조)',
      why: '매월 1회 이상 일정한 날짜에, 통화로, 전액, 근로자에게 직접 지급해야 합니다.',
      action: '급여일을 계약서에 적고, 계좌이체 내역을 남기세요.'
    },
    {
      id: 'records', title: '근로자 명부와 계약서를 3년간 보관하나요?',
      law: '근로기준법 제41조·제42조',
      severity: '확인',
      sanction: '500만원 이하 과태료(1차 30만~80만원)',
      why: '근로자 명부, 근로계약서, 임금대장은 3년 보존 의무입니다.',
      action: '직원별 폴더에 계약서·명세서·근로자명부를 모아 두세요.'
    },
    {
      id: 'minor', title: '만 18세 미만 근로자를 고용한 경우 보호 절차를 지켰나요?',
      law: '근로기준법 제64조~제70조',
      severity: '확인',
      sanction: '벌칙·과태료 위험',
      why: '친권자 동의서, 근로시간 한도(1일 7시간·주 35시간), 야간·휴일근로 제한이 적용됩니다.',
      action: '연소자 명부와 친권자 동의서를 갖추고 근무표를 조정하세요.'
    },
    {
      id: 'fivein', title: '상시근로자 수가 5인을 넘는 달을 확인하고 있나요?',
      law: '근로기준법 시행령 제7조의2',
      severity: '확인',
      sanction: '가산수당·연차 소급 청구 위험',
      why: '5인이 되는 순간 가산수당과 연차 의무가 생깁니다. 주말 알바가 늘어난 달에 흔들립니다.',
      action: '매달 [5인 판정] 탭에서 연인원÷가동일수를 계산해 기록하세요.'
    }
  ];

  /**
   * answers: { contract:'yes'|'no'|'unknown', ... , employeeCount, fiveVerdict }
   * facts: { minWageViolation:boolean, fiveOrMore:boolean, weeklyHolidayMissing:boolean }
   */
  function audit(answers, facts) {
    answers = answers || {};
    facts = facts || {};
    var results = CHECK_ITEMS.map(function (item) {
      var a = answers[item.id];
      var status, note;
      if (item.id === 'minwage' && facts.minWageViolation) {
        status = '위험';
        note = '입력한 급여가 최저임금에 미달합니다.';
      } else if (item.id === 'weekly' && facts.weeklyHolidayMissing) {
        status = '위험';
        note = '주 15시간 이상인데 주휴수당이 급여에 없습니다.';
      } else if (item.id === 'fivein' && facts.fiveOrMore) {
        status = '주의';
        note = '이번 달 상시근로자 수가 5인 이상으로 계산됩니다.';
      } else if (a === 'yes') {
        status = '양호'; note = '입력 기준으로 지키고 있습니다.';
      } else if (a === 'no') {
        status = '위험'; note = '개선이 필요합니다.';
      } else if (a === 'na') {
        status = '해당없음'; note = '해당 없음으로 표시했습니다.';
      } else {
        status = '확인'; note = '답변하지 않아 확인이 필요합니다.';
      }
      return {
        id: item.id, title: item.title, law: item.law, sanction: item.sanction,
        severity: item.severity, why: item.why, action: item.action,
        status: status, note: note
      };
    });

    var counts = { '위험': 0, '주의': 0, '확인': 0, '양호': 0, '해당없음': 0 };
    results.forEach(function (r) { counts[r.status]++; });

    // 위험도 점수: 위험 12점, 주의 5점, 확인 2점 (100점 만점 캡)
    var score = Math.min(100, counts['위험'] * 12 + counts['주의'] * 5 + counts['확인'] * 2);
    var grade = score >= 60 ? '위험' : (score >= 30 ? '주의' : '양호');
    var order = { '위험': 0, '주의': 1, '확인': 2, '양호': 3, '해당없음': 4 };
    var sorted = results.slice().sort(function (a, b) { return order[a.status] - order[b.status]; });

    return {
      results: results,
      sorted: sorted,
      counts: counts,
      score: score,
      grade: grade,
      top: sorted.filter(function (r) { return r.status === '위험' || r.status === '주의'; }).slice(0, 3)
    };
  }

  // ---- 6) 이용권 코드(프로토타입용) --------------------------------------
  function checkChar(digits) {
    var sum = 0;
    for (var i = 0; i < digits.length; i++) { sum += digits.charCodeAt(i) * (i + 3); }
    return '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'[sum % 36];
  }
  function makeCode(digits) {
    digits = String(digits).replace(/\D/g, '').slice(0, 4).padStart(4, '0');
    return 'NC-' + digits + '-' + checkChar(digits);
  }
  function validateLicense(code) {
    if (!code) { return false; }
    var m = String(code).trim().toUpperCase().match(/^NC-?(\d{4})-?([0-9A-Z])$/);
    if (!m) { return false; }
    return checkChar(m[1]) === m[2];
  }

  // ---- 내보내기 -----------------------------------------------------------
  var Engine = {
    RATES: RATES,
    won: won,
    round1: round1,
    round2: round2,
    buildMonth: buildMonth,
    judgeFiveIn: judgeFiveIn,
    weeklyHoliday: weeklyHoliday,
    minWageFor: minWageFor,
    minimumWageCheck: minimumWageCheck,
    payroll: payroll,
    CHECK_ITEMS: CHECK_ITEMS,
    audit: audit,
    makeCode: makeCode,
    validateLicense: validateLicense
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = Engine; }
  global.NomuCheck = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
