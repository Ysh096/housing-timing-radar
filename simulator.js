/*
 * Housing Timing Radar :: Pure Client-Side Simulator & Local Profile Injector
 * - 1:1 port of src/analytics/simulator.py (verified by automated parity tests)
 * - Runs 100% locally in browser for GitHub Pages static deployment (zero personal data on server)
 */
(function (root) {
  'use strict';

  var PROFILE_STORAGE_KEY = 'htr_private_profile_v1';

  var SAMPLE_PROFILE = {
    profile_label: '공개 예시 프로필 (샘플)',
    is_sample: true,
    starting_assets: {
      self_financial: 5000,
      wife_financial: 16000,
      rent_deposit: 4000,
      company_loan: 0,
      company_loan_monthly: 0
    },
    cashflow: {
      self_monthly_pay: 420,
      wife_monthly_pay: 380,
      annual_wage_growth: 0.025,
      self_salary_schedule: {
        base_2026_gross: 6000,
        gross_by_year: {
          2027: 6200,
          2028: 6400,
          2029: 7000,
          2030: 7200,
          2031: 7400
        },
        taper_growth_rates: [
          { from_year: 2032, to_year: 2034, rate: 0.022 },
          { from_year: 2035, to_year: 2038, rate: 0.018 },
          { from_year: 2039, to_year: 2050, rate: 0.015 }
        ],
        non_taxable_monthly: 20.0
      },
      job_change_annual_raise: 1000,
      living_monthly: 200,
      rent_monthly: 100,
      austerity_factor: 0.85,
      child_monthly: 100,
      child_months: 240,
      inflation: 0.025,
      return_before_buy: 0.03,
      return_after_buy: 0.05
    },
    family_events: {
      birth_year: 2027,
      birth_month: 8,
      birth_cost: 1000,
      leave_pay_12m: [250, 250, 250, 200, 200, 200, 160, 160, 160, 160, 160, 160],
      parent_benefit: [100, 50],
      child_allowance: 10,
      first_meeting_voucher: 200,
      wife_partial_ratio: 0.60
    },
    housing_policy: {
      default_purchase_year: 2028,
      default_purchase_month: 4,
      emergency_reserve: 3000,
      legal_fee: 150,
      repair_move_old: 2500,
      repair_move_semi_new: 1200,
      newborn_special_max_loan: 40000,
      newborn_special_rate: 0.035,
      bank_mortgage_rate: 0.0498,
      mortgage_months: 360,
      house_growth: 0.025,
      property_tax_rate: 0.00085,
      upkeep_rate: 0.0015,
      prepay_fee_rate: 0.006,
      prepay_fee_months: 36,
      car_replace_cost: 3500,
      car_replace_years: [2033, 2045]
    }
  };

  var INTERIOR_PRESETS = {
    '30py': [
      { id: 'new', label: '신축·올수리완료', man: 1200, desc: '도배·입주청소·이사' },
      { id: 'partial', label: '최소 부분수리', man: 3000, desc: '도배·장판·필름·조명·욕실1' },
      { id: 'full', label: '일반 올수리', man: 5500, desc: '주방·욕실2·바닥·전기 (샷시 제외)' },
      { id: 'full_sash', label: '샷시 포함 풀올수리', man: 7500, desc: '올수리 + 전체 샷시·단열' }
    ],
    '20py': [
      { id: 'new', label: '신축·올수리완료', man: 1000, desc: '도배·입주청소·이사' },
      { id: 'partial', label: '최소 부분수리', man: 2200, desc: '도배·필름·조명·부분 보수' },
      { id: 'full', label: '일반 올수리', man: 4200, desc: '주방·욕실·바닥·도배 (샷시 제외)' },
      { id: 'full_sash', label: '샷시 포함 풀올수리', man: 5800, desc: '올수리 + 전체 샷시 교체' }
    ]
  };

  var GRID_PRICES_BY_BAND = {
    '30py': [65000, 70000, 75000, 78000, 80000, 83000, 85000],
    '20py': [50000, 55000, 60000, 65000, 70000, 75000, 80000]
  };

  var SCENARIO_ORDER = [
    ['A', '맞벌이', 'full', false, false],
    ['C', '복직 60%', 'partial', false, false],
    ['D', '외벌이', 'none', false, false],
    ['D_prime', '외벌이 · 긴축', 'none', true, false],
    ['E', '외벌이 · 긴축 · 이직', 'none', true, true]
  ];

  var VERDICT_SHORT = { SAFE: '생존', CAUTION: '주의', TIGHT: '빠듯', DANGER: '위험' };

  function roundN(v, d) {
    var p = Math.pow(10, d || 0);
    return Math.round((v + Number.EPSILON) * p) / p;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function deepMerge(base, patch) {
    var out = deepClone(base);
    if (!patch || typeof patch !== 'object') return out;
    Object.keys(patch).forEach(function (k) {
      var pv = patch[k];
      if (pv && typeof pv === 'object' && !Array.isArray(pv) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
        out[k] = deepMerge(out[k], pv);
      } else if (pv !== undefined) {
        out[k] = deepClone(pv);
      }
    });
    return out;
  }

  function acquisitionTaxMan(priceMan) {
    var rate;
    if (priceMan <= 60000) rate = 0.01;
    else if (priceMan <= 90000) rate = ((priceMan / 10000.0) * 2.0 / 3.0 - 3.0) / 100.0;
    else rate = 0.03;
    return priceMan * rate * 1.1;
  }

  function brokerFeeMan(priceMan) {
    return priceMan * (priceMan < 90000 ? 0.004 : 0.005) * 1.1;
  }

  function annuityMonthly(principal, annualRate, months) {
    if (principal <= 0) return 0.0;
    var r = annualRate / 12.0;
    return principal * r / (1.0 - Math.pow(1.0 + r, -months));
  }

  function grossToNetMonthly(grossAnnualMan, dependents, nonTaxableMonthly) {
    if (grossAnnualMan <= 0) return 0.0;
    var dep = Math.max(1, Math.floor(dependents || 1));
    var nonTax = nonTaxableMonthly === undefined ? 20.0 : Number(nonTaxableMonthly);
    var mGross = grossAnnualMan / 12.0;
    var mTaxable = Math.max(0.0, mGross - nonTax);

    var pensionBase = Math.min(617.0, Math.max(39.0, mTaxable));
    var pension = pensionBase * 0.045;
    var health = mTaxable * 0.03545;
    var ltc = health * 0.1295;
    var emp = mTaxable * 0.009;
    var insTotal = pension + health + ltc + emp;

    var annTaxable = mTaxable * 12.0;
    var earnedDed;
    if (annTaxable <= 500) earnedDed = annTaxable * 0.70;
    else if (annTaxable <= 1500) earnedDed = 350.0 + (annTaxable - 500.0) * 0.40;
    else if (annTaxable <= 4500) earnedDed = 750.0 + (annTaxable - 1500.0) * 0.15;
    else if (annTaxable <= 10000) earnedDed = 1200.0 + (annTaxable - 4500.0) * 0.05;
    else earnedDed = 1475.0 + (annTaxable - 10000.0) * 0.02;

    var earnedInc = Math.max(0.0, annTaxable - earnedDed);
    var personalDed = 150.0 * dep;
    var insDed = insTotal * 12.0;
    var stdDed = 150.0;
    var taxBase = Math.max(0.0, earnedInc - personalDed - insDed - stdDed);

    var calcTax;
    if (taxBase <= 1400) calcTax = taxBase * 0.06;
    else if (taxBase <= 5000) calcTax = 84.0 + (taxBase - 1400.0) * 0.15;
    else if (taxBase <= 8800) calcTax = 624.0 + (taxBase - 5000.0) * 0.24;
    else if (taxBase <= 15000) calcTax = 1536.0 + (taxBase - 8800.0) * 0.35;
    else calcTax = 3706.0 + (taxBase - 15000.0) * 0.38;

    var taxCredit = calcTax <= 130 ? calcTax * 0.55 : 71.5 + (calcTax - 130.0) * 0.30;
    var creditCap = annTaxable <= 3300 ? 74.0 : (annTaxable <= 7000 ? 66.0 : 50.0);
    taxCredit = Math.min(taxCredit, creditCap);

    var mIncTax = Math.max(0.0, calcTax - taxCredit) / 12.0;
    var mLocalTax = mIncTax * 0.10;
    return roundN(mGross - insTotal - mIncTax - mLocalTax, 1);
  }

  function selfGrossByYear(cf, salaryMode) {
    var sched = cf.self_salary_schedule || {};
    var rawMap = sched.gross_by_year || {};
    var explicit = {};
    Object.keys(rawMap).forEach(function (k) { explicit[parseInt(k, 10)] = Number(rawMap[k]); });
    var tapers = sched.taper_growth_rates || [
      { from_year: 2032, to_year: 2034, rate: 0.022 },
      { from_year: 2035, to_year: 2038, rate: 0.018 },
      { from_year: 2039, to_year: 2050, rate: 0.015 }
    ];
    var base2026 = Number(sched.base_2026_gross || 6000.0);
    var flatG = Number(cf.annual_wage_growth !== undefined ? cf.annual_wage_growth : 0.025);
    var out = {};
    var y, cur, prev, r, j;

    if (salaryMode === 'flat' || Object.keys(explicit).length === 0) {
      cur = explicit[2027] !== undefined ? explicit[2027] : roundN(base2026 * (1.0 + flatG), 1);
      for (y = 2027; y <= 2046; y++) {
        out[y] = roundN(cur, 1);
        cur *= (1.0 + flatG);
      }
      return out;
    }

    prev = base2026;
    for (y = 2027; y <= 2046; y++) {
      if (explicit[y] !== undefined) {
        cur = explicit[y];
      } else {
        r = flatG;
        for (j = 0; j < tapers.length; j++) {
          if (Number(tapers[j].from_year || 0) <= y && y <= Number(tapers[j].to_year || 9999)) {
            r = Number(tapers[j].rate !== undefined ? tapers[j].rate : flatG);
            break;
          }
        }
        cur = prev * (1.0 + r);
      }
      out[y] = roundN(cur, 1);
      prev = cur;
    }
    return out;
  }

  function idxYM(y, m) {
    return (y - 2027) * 12 + m;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function simulatePurchase(opts) {
    var cfg = deepMerge(SAMPLE_PROFILE, opts.cfg || {});
    var sa = cfg.starting_assets;
    var cf = cfg.cashflow;
    var fe = cfg.family_events;
    var hp = cfg.housing_policy;

    var priceMan = Number(opts.price_man);
    var purchaseYear = Number(opts.purchase_year || hp.default_purchase_year || 2028);
    var purchaseMonth = Number(opts.purchase_month || hp.default_purchase_month || 4);
    var buildYear = Number(opts.build_year || 2005);
    var mode = String(opts.salary_mode || 'career').toLowerCase() === 'flat' ? 'flat' : 'career';

    var sched = cf.self_salary_schedule || {};
    var nonTaxM = Number(sched.non_taxable_monthly !== undefined ? sched.non_taxable_monthly : 20.0);
    var useSchedule = !!(sched.gross_by_year && Object.keys(sched.gross_by_year).length > 0);
    var grossMap = useSchedule ? selfGrossByYear(cf, mode) : {};

    var isSemiNew = buildYear >= 2016;
    var repairMove;
    if (opts.repair_move_man !== undefined && opts.repair_move_man !== null) {
      repairMove = Math.max(0.0, Number(opts.repair_move_man));
    } else {
      repairMove = Number(isSemiNew ? hp.repair_move_semi_new : hp.repair_move_old);
    }

    var acq = acquisitionTaxMan(priceMan);
    var broker = brokerFeeMan(priceMan);
    var legal = Number(hp.legal_fee);
    var totalCosts = acq + broker + legal + repairMove;

    var specialCap = Number(hp.newborn_special_max_loan);
    var specialRate = Number(hp.newborn_special_rate);
    var bankRate = Number(opts.live_bank_rate !== undefined && opts.live_bank_rate !== null ? opts.live_bank_rate : hp.bank_mortgage_rate);
    var monthsLoan = Number(hp.mortgage_months);

    var P = idxYM(purchaseYear, purchaseMonth);
    var B = idxYM(Number(fe.birth_year), Number(fe.birth_month));
    var leaveStart = B + 3;
    var leavePay = (fe.leave_pay_12m || []).slice();
    var leaveEnd = leaveStart + leavePay.length;
    var carMonths = (hp.car_replace_years || []).map(function (yr) { return idxYM(Number(yr), 6); });

    var results = {};
    var purchaseSnapshot = null;

    SCENARIO_ORDER.forEach(function (sd) {
      var key = sd[0], shortLabel = sd[1], wifeMode = sd[2], austerity = sd[3], jobChange = sd[4];
      var fullLabel = key === 'D_prime' ? '외벌이 · 긴축(-15%)' : (key === 'E' ? '외벌이 · 긴축 · 이직(+1천만)' : shortLabel);

      var F = Number(sa.self_financial) + Number(sa.wife_financial);
      var deposit = Number(sa.rent_deposit);
      var coLoan = Number(sa.company_loan);
      var coPay = Number(sa.company_loan_monthly);
      var H = 0.0, MSpec = 0.0, MBank = 0.0, paySpec = 0.0, payBank = 0.0;
      var payoffYm = null;
      var minF = { value: F, year: 2026, month: 12 };
      var postLeaveFlows = [];
      var year5Flows = [];
      var year10Net = 0.0;

      for (var i = 1; i <= 240; i++) {
        var y = 2027 + Math.floor((i - 1) / 12);
        var m = ((i - 1) % 12) + 1;
        var wf = Math.pow(1.0 + Number(cf.annual_wage_growth), y - 2027);
        var pf = Math.pow(1.0 + Number(cf.inflation), y - 2027);

        var rInv = F < 0 ? 0.055 : (i < P ? Number(cf.return_before_buy) : Number(cf.return_after_buy));
        F += F * rInv / 12.0;

        var isSingleNow = wifeMode === 'none' && i >= leaveEnd;
        var selfInc;
        if (useSchedule) {
          var deps = isSingleNow ? 3 : (i >= B ? 2 : 1);
          var selfBase = grossToNetMonthly(grossMap[y], deps, nonTaxM);
          var extraJob = (jobChange && i >= idxYM(2029, 1)) ? (Number(cf.job_change_annual_raise) / 12.0 * wf) : 0.0;
          selfInc = selfBase + extraJob;
        } else {
          selfInc = (Number(cf.self_monthly_pay) + (jobChange && i >= idxYM(2029, 1) ? Number(cf.job_change_annual_raise) / 12.0 : 0.0)) * wf;
        }

        var wifeInc = 0.0;
        if (i < leaveStart) wifeInc = Number(cf.wife_monthly_pay) * wf;
        else if (i < leaveEnd) wifeInc = Number(leavePay[i - leaveStart] || 0);
        else if (wifeMode === 'full') wifeInc = Number(cf.wife_monthly_pay) * wf;
        else if (wifeMode === 'partial') wifeInc = Number(cf.wife_monthly_pay) * wf * Number(fe.wife_partial_ratio);

        var gov = 0.0;
        if (i >= B) {
          if (i === B) gov += Number(fe.first_meeting_voucher);
          if (i < B + 12) gov += Number(fe.parent_benefit[0]);
          else if (i < B + 24) gov += Number(fe.parent_benefit[1]);
          if (i < B + 96) gov += Number(fe.child_allowance);
        }

        var living = Number(cf.living_monthly) * pf * (austerity && isSingleNow ? Number(cf.austerity_factor) : 1.0);
        var child = (i >= B && i < B + Number(cf.child_months)) ? Number(cf.child_monthly) * pf : 0.0;
        var rent = i < P ? Number(cf.rent_monthly) : 0.0;
        var coP = coLoan > 0 ? Math.min(coLoan, coPay) : 0.0;
        coLoan -= coP;

        var oneOff = 0.0;
        if (i === B) oneOff += Number(fe.birth_cost) * pf;
        if (carMonths.indexOf(i) >= 0) oneOff += Number(hp.car_replace_cost) * pf;

        F += selfInc + wifeInc + gov - living - child - rent - coP - oneOff;

        if (i === P) {
          var available = F + deposit;
          deposit = 0.0;
          var reserve = Number(hp.emergency_reserve);
          var needLoan = Math.max(0.0, Math.ceil((priceMan + totalCosts - (available - reserve)) / 100.0) * 100.0);
          MSpec = priceMan <= 90000 ? Math.min(needLoan, specialCap) : 0.0;
          MBank = Math.max(0.0, needLoan - MSpec);
          paySpec = annuityMonthly(MSpec, specialRate, monthsLoan);
          payBank = annuityMonthly(MBank, bankRate, monthsLoan);
          F = available + needLoan - priceMan - totalCosts;
          H = priceMan;

          if (!purchaseSnapshot) {
            var blended = needLoan > 0 ? (MSpec * specialRate + MBank * bankRate) / needLoan : 0.0;
            purchaseSnapshot = {
              price_man: roundN(priceMan, 0),
              purchase_date: purchaseYear + '-' + pad2(purchaseMonth),
              own_funds_man: roundN(priceMan + totalCosts - needLoan, 0),
              total_loan_man: roundN(needLoan, 0),
              special_loan_man: roundN(MSpec, 0),
              bank_loan_man: roundN(MBank, 0),
              blended_rate_pct: roundN(blended * 100.0, 2),
              monthly_payment_man: roundN(paySpec + payBank, 1),
              acquisition_tax_man: roundN(acq, 0),
              broker_fee_man: roundN(broker, 0),
              repair_move_man: roundN(repairMove, 0),
              total_costs_man: roundN(totalCosts, 0),
              effective_total_price_man: roundN(priceMan + totalCosts, 0),
              ltv_pct: priceMan > 0 ? roundN(needLoan / priceMan * 100.0, 1) : 0.0,
              within_special_4eok: MBank === 0
            };
          }
        } else if (i > P) {
          H *= Math.pow(1.0 + Number(hp.house_growth), 1.0 / 12.0);
          var intS = MSpec * specialRate / 12.0;
          var priS = Math.min(MSpec, Math.max(0.0, paySpec - intS));
          MSpec -= priS;

          var intB = MBank * bankRate / 12.0;
          var priB = Math.min(MBank, Math.max(0.0, payBank - intB));
          MBank -= priB;

          var holding = H * (Number(hp.property_tax_rate) + Number(hp.upkeep_rate)) / 12.0;
          var housingOut = intS + priS + intB + priB + holding;
          F -= housingOut;

          var netM = selfInc + wifeInc + gov - living - child - housingOut;
          if (i >= leaveEnd && i < leaveEnd + 12) postLeaveFlows.push(netM);
          if (i >= P + 48 && i < P + 60) year5Flows.push(netM);

          var totalM = MSpec + MBank;
          if (totalM < 0.5 && !payoffYm) payoffYm = y + '-' + pad2(m);

          var carSoon = carMonths.some(function (c) { return c > i && c - i <= 12; });
          var keep = (Number(hp.emergency_reserve) + (carSoon ? Number(hp.car_replace_cost) : 0.0)) * pf;
          if (wifeMode !== 'none' && totalM > 0 && F > keep) {
            var feeR = (i - P <= Number(hp.prepay_fee_months)) ? Number(hp.prepay_fee_rate) : 0.0;
            var extra = Math.min(totalM, (F - keep) / (1.0 + feeR));
            var payB = Math.min(MBank, extra);
            MBank -= payB;
            var payS = Math.min(MSpec, extra - payB);
            MSpec -= payS;
            F -= (payB + payS) * (1.0 + feeR);
            if (MSpec + MBank < 0.5 && !payoffYm) payoffYm = y + '-' + pad2(m);
          }
        }

        if (F < minF.value) minF = { value: roundN(F, 0), year: y, month: m };
        if (y === 2036 && m === 12) year10Net = roundN(F + H - (MSpec + MBank), 0);
      }

      var avgPost = postLeaveFlows.length ? roundN(postLeaveFlows.reduce(function (a, b) { return a + b; }, 0) / postLeaveFlows.length, 1) : 0.0;
      var avgY5 = year5Flows.length ? roundN(year5Flows.reduce(function (a, b) { return a + b; }, 0) / year5Flows.length, 1) : 0.0;

      var verdict, verdictCode;
      if (minF.value < 0) { verdict = '위험 (현금 고갈)'; verdictCode = 'DANGER'; }
      else if (minF.value < 1500 || avgPost < -25) { verdict = '빠듯 (긴축 필수)'; verdictCode = 'TIGHT'; }
      else if (minF.value < 2800 || avgPost < 0) { verdict = '주의 (버퍼 관리)'; verdictCode = 'CAUTION'; }
      else { verdict = '생존 가능 (안정)'; verdictCode = 'SAFE'; }

      results[key] = {
        key: key,
        short_label: shortLabel,
        label: fullLabel,
        avg_monthly_surplus_post_leave_man: avgPost,
        avg_monthly_surplus_y5_man: avgY5,
        min_financial_man: roundN(minF.value, 0),
        min_financial_date: minF.year + '-' + pad2(minF.month),
        net_worth_10y_man: year10Net,
        payoff_date: payoffYm || '20년 초과',
        verdict: verdict,
        verdict_code: verdictCode,
        verdict_short: VERDICT_SHORT[verdictCode] || verdictCode
      };
    });

    var milestones = [];
    if (useSchedule) {
      [2027, 2028, 2029, 2030, 2031, 2034, 2038].forEach(function (yr) {
        var g = grossMap[yr];
        var deps = yr >= 2029 ? 3 : (yr >= 2028 ? 2 : 1);
        milestones.push({ year: yr, gross_man: g, net_monthly_man: grossToNetMonthly(g, deps, nonTaxM) });
      });
    }

    return {
      purchase: purchaseSnapshot,
      salary_mode: mode,
      salary_milestones: milestones,
      scenarios: results,
      single_income_verdict: results.D.verdict,
      single_income_verdict_code: results.D.verdict_code,
      single_income_austerity_verdict: results.D_prime.verdict
    };
  }

  function buildApiResponse(opts) {
    var cfg = deepMerge(SAMPLE_PROFILE, opts.cfg || {});
    var hp = cfg.housing_policy;
    var band = opts.size_band === '20py' ? '20py' : '30py';
    var priceMan = Math.round(Number(opts.price_eok || 7.5) * 10000);
    var y = Number(opts.year || hp.default_purchase_year || 2028);
    var m = Number(opts.month || hp.default_purchase_month || 4);
    var by = Number(opts.build_year || (band === '20py' ? 2021 : 2005));
    var rate = Number(opts.bank_rate !== undefined && opts.bank_rate !== null ? opts.bank_rate : hp.bank_mortgage_rate);
    if (rate >= 1.0) rate = rate / 100.0;
    var repairMan = opts.repair_man !== undefined && opts.repair_man !== null ? Number(opts.repair_man) : null;
    var salMode = String(opts.salary_mode || 'career').toLowerCase() === 'flat' ? 'flat' : 'career';

    var sim = simulatePurchase({
      price_man: priceMan,
      purchase_year: y,
      purchase_month: m,
      build_year: by,
      live_bank_rate: rate,
      repair_move_man: repairMan,
      salary_mode: salMode,
      cfg: cfg
    });
    var pur = sim.purchase;
    var specialRate = Number(hp.newborn_special_rate || 0.035);
    var months = Number(hp.mortgage_months || 360);
    var paySpec = annuityMonthly(pur.special_loan_man, specialRate, months);
    var payBank = annuityMonthly(pur.bank_loan_man, rate, months);

    var gridRows = [];
    if (opts.grid !== false) {
      var basePrices = (GRID_PRICES_BY_BAND[band] || GRID_PRICES_BY_BAND['30py']).slice();
      if (basePrices.indexOf(priceMan) < 0) basePrices.push(priceMan);
      basePrices.sort(function (a, b) { return a - b; });
      gridRows = basePrices.map(function (gp) {
        var gs = gp === priceMan ? sim : simulatePurchase({
          price_man: gp,
          purchase_year: y,
          purchase_month: m,
          build_year: by,
          live_bank_rate: rate,
          repair_move_man: repairMan,
          salary_mode: salMode,
          cfg: cfg
        });
        var p = gs.purchase, sc = gs.scenarios;
        var verdicts = {};
        SCENARIO_ORDER.forEach(function (sd) {
          var code = sc[sd[0]].verdict_code;
          verdicts[sd[0]] = { code: code, short: VERDICT_SHORT[code] || '-' };
        });
        return {
          price_man: p.price_man,
          effective_total_price_man: p.effective_total_price_man,
          repair_move_man: p.repair_move_man,
          selected: gp === priceMan,
          own_funds_man: p.own_funds_man,
          total_loan_man: p.total_loan_man,
          special_loan_man: p.special_loan_man,
          bank_loan_man: p.bank_loan_man,
          blended_rate_pct: p.blended_rate_pct,
          monthly_payment_man: p.monthly_payment_man,
          single_post_leave_flow_man: sc.D.avg_monthly_surplus_post_leave_man,
          single_min_cash_man: sc.D.min_financial_man,
          single_min_cash_date: sc.D.min_financial_date,
          dual_payoff_date: sc.A.payoff_date,
          verdicts: verdicts
        };
      });
    }

    var scenList = SCENARIO_ORDER.map(function (sd) { return sim.scenarios[sd[0]]; });
    return {
      inputs: {
        size_band: band,
        salary_mode: salMode,
        price_eok: roundN(priceMan / 10000.0, 2),
        price_man: priceMan,
        purchase_year: y,
        purchase_month: m,
        purchase_date: y + '-' + pad2(m),
        build_year: by,
        build_class: by >= 2016 ? '준신축 (2016년 이후)' : '구축 (2015년 이전)',
        repair_man: pur.repair_move_man,
        repair_custom: repairMan !== null,
        bank_rate_pct: roundN(rate * 100.0, 2),
        bank_rate_source: opts.bank_rate_source || 'bok_ecos',
        bank_rate_period: opts.bank_rate_period || null
      },
      salary_mode: salMode,
      salary_milestones: sim.salary_milestones,
      purchase: pur,
      loan_structure: {
        special_loan_man: pur.special_loan_man,
        special_rate_pct: roundN(specialRate * 100.0, 2),
        special_monthly_man: roundN(paySpec, 1),
        special_cap_man: hp.newborn_special_max_loan,
        special_eligible_price: priceMan <= 90000,
        bank_loan_man: pur.bank_loan_man,
        bank_rate_pct: roundN(rate * 100.0, 2),
        bank_monthly_man: roundN(payBank, 1),
        total_monthly_man: pur.monthly_payment_man,
        mortgage_months: months,
        emergency_reserve_man: hp.emergency_reserve
      },
      costs: {
        acquisition_tax_man: pur.acquisition_tax_man,
        broker_fee_man: pur.broker_fee_man,
        legal_fee_man: hp.legal_fee,
        repair_move_man: pur.repair_move_man,
        total_costs_man: pur.total_costs_man,
        effective_total_price_man: pur.effective_total_price_man
      },
      interior_presets: INTERIOR_PRESETS[band] || INTERIOR_PRESETS['30py'],
      scenarios: scenList,
      single_income_verdict: sim.single_income_verdict,
      single_income_verdict_code: sim.single_income_verdict_code,
      single_income_austerity_verdict: sim.single_income_austerity_verdict,
      price_grid: gridRows
    };
  }

  /* UTF-8 safe base64url helpers for #profile= URL fragment injection */
  function encodeProfileFragment(profileObj) {
    var json = JSON.stringify(profileObj);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(json, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    var bytes = new TextEncoder().encode(json);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeProfileFragment(token) {
    var b64 = String(token || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    if (typeof Buffer !== 'undefined') {
      return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    }
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function loadStoredProfile() {
    try {
      var raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (!raw) return deepClone(SAMPLE_PROFILE);
      var parsed = JSON.parse(raw);
      var merged = deepMerge(SAMPLE_PROFILE, parsed);
      merged.is_sample = !!parsed.is_sample;
      return merged;
    } catch (e) {
      return deepClone(SAMPLE_PROFILE);
    }
  }

  function saveStoredProfile(profileObj) {
    var clean = deepMerge(SAMPLE_PROFILE, profileObj);
    clean.is_sample = false;
    if (!clean.profile_label || clean.profile_label === SAMPLE_PROFILE.profile_label) {
      clean.profile_label = '내 재무 프로필 (브라우저 로컬 저장)';
    }
    try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(clean)); } catch (e) { /* noop */ }
    return clean;
  }

  function resetStoredProfile() {
    try { localStorage.removeItem(PROFILE_STORAGE_KEY); } catch (e) { /* noop */ }
    return deepClone(SAMPLE_PROFILE);
  }

  function ingestHashProfile() {
    try {
      var h = String(location.hash || '');
      var idx = h.indexOf('profile=');
      if (idx < 0) return null;
      var token = h.slice(idx + 8).split('&')[0];
      if (!token) return null;
      var obj = decodeProfileFragment(token);
      if (!obj || typeof obj !== 'object' || !obj.starting_assets) return null;
      var saved = saveStoredProfile(obj);
      // URL 주소창에서 개인 프로필 해시를 즉시 제거해 공유/스크린샷 노출 차단
      history.replaceState(null, '', location.pathname + location.search + '#table');
      return saved;
    } catch (e) {
      return null;
    }
  }

  var api = {
    SAMPLE_PROFILE: SAMPLE_PROFILE,
    INTERIOR_PRESETS: INTERIOR_PRESETS,
    acquisitionTaxMan: acquisitionTaxMan,
    brokerFeeMan: brokerFeeMan,
    annuityMonthly: annuityMonthly,
    grossToNetMonthly: grossToNetMonthly,
    selfGrossByYear: selfGrossByYear,
    simulatePurchase: simulatePurchase,
    buildApiResponse: buildApiResponse,
    encodeProfileFragment: encodeProfileFragment,
    decodeProfileFragment: decodeProfileFragment,
    loadStoredProfile: loadStoredProfile,
    saveStoredProfile: saveStoredProfile,
    resetStoredProfile: resetStoredProfile,
    ingestHashProfile: ingestHashProfile
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HousingSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
