/**
 * TradingCalendar — Universal trading-day-aware date utilities.
 *
 * UMD module: works in browser (window.TradingCalendar), Node.js (require), and ES import.
 * Single source of truth for DTE calculations, holiday detection, and preset management.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.TradingCalendar = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ── Holiday helpers ────────────────────────────────────────────

  /** Shift weekend to observed weekday: Sat→Fri, Sun→Mon. */
  function observed(year, month, day) {
    var d = new Date(year, month, day);
    var dow = d.getDay();
    if (dow === 6) d.setDate(d.getDate() - 1);
    else if (dow === 0) d.setDate(d.getDate() + 1);
    return d;
  }

  /** Nth weekday of month (1-indexed). weekday: 0=Sun..6=Sat. */
  function nthWeekday(year, month, weekday, n) {
    var d = new Date(year, month, 1);
    var first = d.getDay();
    var offset = (weekday - first + 7) % 7;
    d.setDate(1 + offset + (n - 1) * 7);
    return d;
  }

  /** Last weekday of month. */
  function lastWeekday(year, month, weekday) {
    var d = new Date(year, month + 1, 0); // last day of month
    var diff = (d.getDay() - weekday + 7) % 7;
    d.setDate(d.getDate() - diff);
    return d;
  }

  /** Easter Sunday via Anonymous Gregorian computus. */
  function easterSunday(year) {
    var a = year % 19;
    var b = Math.floor(year / 100);
    var c = year % 100;
    var d = Math.floor(b / 4);
    var e = b % 4;
    var f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4);
    var k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
    var day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month, day);
  }

  /** Good Friday = Easter Sunday - 2 days. */
  function goodFriday(year) {
    var easter = easterSunday(year);
    easter.setDate(easter.getDate() - 2);
    return easter;
  }

  // Cache: year → Set of 'YYYY-MM-DD'
  var _holidayCache = {};

  function toKey(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + dd;
  }

  /** Compute all NYSE market holidays for a given year. */
  function getMarketHolidays(year) {
    if (_holidayCache[year]) return _holidayCache[year];
    var holidays = new Set();

    // New Year's Day
    holidays.add(toKey(observed(year, 0, 1)));
    // MLK Day — 3rd Monday of January
    holidays.add(toKey(nthWeekday(year, 0, 1, 3)));
    // Presidents' Day — 3rd Monday of February
    holidays.add(toKey(nthWeekday(year, 1, 1, 3)));
    // Good Friday
    holidays.add(toKey(goodFriday(year)));
    // Memorial Day — last Monday of May
    holidays.add(toKey(lastWeekday(year, 4, 1)));
    // Juneteenth — June 19 (observed since 2021)
    if (year >= 2021) holidays.add(toKey(observed(year, 5, 19)));
    // Independence Day — July 4
    holidays.add(toKey(observed(year, 6, 4)));
    // Labor Day — 1st Monday of September
    holidays.add(toKey(nthWeekday(year, 8, 1, 1)));
    // Thanksgiving — 4th Thursday of November
    holidays.add(toKey(nthWeekday(year, 10, 4, 4)));
    // Christmas — December 25
    holidays.add(toKey(observed(year, 11, 25)));

    _holidayCache[year] = holidays;
    return holidays;
  }

  // ── Core functions ─────────────────────────────────────────────

  function toDate(d) {
    if (typeof d === 'string') {
      // 'YYYY-MM-DD' → local midnight
      return new Date(d + 'T00:00:00');
    }
    return d;
  }

  function normalizeToMidnight(d) {
    var r = new Date(d);
    r.setHours(0, 0, 0, 0);
    return r;
  }

  /** Is this date a US market holiday? */
  function isMarketHoliday(date) {
    var d = toDate(date);
    var holidays = getMarketHolidays(d.getFullYear());
    return holidays.has(toKey(d));
  }

  /** Is this date a trading day (weekday + not a holiday)? */
  function isTradingDay(date) {
    var d = toDate(date);
    var dow = d.getDay();
    if (dow === 0 || dow === 6) return false;
    return !isMarketHoliday(d);
  }

  /** Advance to the next trading day (returns same day if already a trading day). */
  function getNextTradingDay(date) {
    var d = normalizeToMidnight(toDate(date));
    while (!isTradingDay(d)) {
      d.setDate(d.getDate() + 1);
    }
    return d;
  }

  /** Go back to the previous trading day (returns same day if already a trading day). */
  function getPrevTradingDay(date) {
    var d = normalizeToMidnight(toDate(date));
    while (!isTradingDay(d)) {
      d.setDate(d.getDate() - 1);
    }
    return d;
  }

  /**
   * Count trading days between two dates (exclusive of `from`, inclusive of `to`).
   * If from >= to, returns 0.
   */
  function tradingDaysBetween(from, to) {
    var f = normalizeToMidnight(toDate(from));
    var t = normalizeToMidnight(toDate(to));
    if (f >= t) return 0;
    var count = 0;
    var cursor = new Date(f);
    while (cursor < t) {
      cursor.setDate(cursor.getDate() + 1);
      if (isTradingDay(cursor)) count++;
    }
    return count;
  }

  /**
   * Trading days to expiration.
   *
   * - On a trading day: DTE from today to expiry (trading days between).
   * - On a weekend/holiday: treats next trading day as "effective today".
   * - 0 DTE = expiry is today or the next trading session when market is closed.
   */
  function getDte(expiryStr) {
    var today = normalizeToMidnight(new Date());
    var effectiveToday = getNextTradingDay(today);
    var exp = normalizeToMidnight(toDate(expiryStr));
    if (exp.getTime() <= effectiveToday.getTime()) return 0;
    return tradingDaysBetween(effectiveToday, exp);
  }

  /** Filter expiries array to those within a DTE range. */
  function filterExpiriesByDte(expiries, minDte, maxDte) {
    return expiries.filter(function (e) {
      var d = getDte(e);
      return d >= minDte && d <= maxDte;
    });
  }

  /**
   * Classify expiry by DTE (trading days):
   * W = weekly (≤5), M = monthly (≤23), Q = quarterly (>23)
   */
  function classifyExpiry(dte) {
    if (dte <= 5) return 'W';
    if (dte <= 23) return 'M';
    return 'Q';
  }

  // ── Preset management ──────────────────────────────────────────

  var PRESET_VERSION = 1;

  function loadPresets(storageKey, defaults) {
    if (typeof localStorage === 'undefined') return defaults;
    try {
      var raw = localStorage.getItem(storageKey);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed._v === PRESET_VERSION) return parsed.presets;
      }
    } catch (e) { /* ignore */ }
    return defaults;
  }

  function savePresets(storageKey, presets) {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, JSON.stringify({ _v: PRESET_VERSION, presets: presets }));
  }

  // ── Constants & default presets ────────────────────────────────

  var TRADING_DAYS_PER_YEAR = 252;

  var PRESETS = {
    gex: [
      { name: '0 DTE', minDte: 0, maxDte: 0 },
      { name: '1 DTE', minDte: 0, maxDte: 1 },
      { name: '0-3 DTE', minDte: 0, maxDte: 3 },
      { name: '0-5 DTE', minDte: 0, maxDte: 5 },
    ],
    iv: [
      { name: '0 DTE', minDte: 0, maxDte: 0 },
      { name: '1W', minDte: 3, maxDte: 7 },
      { name: '1M', minDte: 18, maxDte: 25 },
      { name: '2M', minDte: 38, maxDte: 48 },
      { name: '3M', minDte: 58, maxDte: 70 },
    ],
    termStructure: [
      { name: '0-30', minDte: 0, maxDte: 21 },
      { name: '0-90', minDte: 0, maxDte: 63 },
      { name: '0-365', minDte: 0, maxDte: 252 },
    ],
    rnd: [
      { name: '0 DTE', minDte: 0, maxDte: 0 },
      { name: '1 DTE', minDte: 0, maxDte: 1 },
      { name: '7 DTE', minDte: 3, maxDte: 7 },
      { name: '30 DTE', minDte: 18, maxDte: 25 },
    ],
  };

  // ── Public API ─────────────────────────────────────────────────

  return {
    isMarketHoliday: isMarketHoliday,
    isTradingDay: isTradingDay,
    getNextTradingDay: getNextTradingDay,
    getPrevTradingDay: getPrevTradingDay,
    tradingDaysBetween: tradingDaysBetween,
    getDte: getDte,
    filterExpiriesByDte: filterExpiriesByDte,
    classifyExpiry: classifyExpiry,
    loadPresets: loadPresets,
    savePresets: savePresets,
    TRADING_DAYS_PER_YEAR: TRADING_DAYS_PER_YEAR,
    PRESET_VERSION: PRESET_VERSION,
    PRESETS: PRESETS,
  };
});
