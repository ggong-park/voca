/**
 * storage.js — localStorage 저장/불러오기
 *
 * 전역 객체 이름은 AppStorage (브라우저 내장 window.Storage와 충돌 방지)
 *
 * ─ 저장 키 (모두 접두사 'gmvocab:' 사용) ─────────────────────────────
 *   gmvocab:settings       전역 설정
 *   gmvocab:progress       단어별 학습 상태
 *   gmvocab:dailyHistory   날짜별 학습량
 *   gmvocab:session        진행 중(또는 마지막으로 끝낸) 학습 세션 — 새로고침 복원용
 *   gmvocab:corrupt:<이름>  손상된 원본 데이터 보관용 (복구 참고용)
 *
 * ─ 저장 형식 (Envelope) ───────────────────────────────────────────
 *   { version: 1, savedAt: ISO 날짜, data: <실제 데이터> }
 *
 * ─ 전역 설정 (Settings) ───────────────────────────────────────────
 *   {
 *     examDate:         'YYYY-MM-DD' | ''   시험일 (미설정이면 빈 문자열)
 *     dailyNewWords:    number              하루 새 단어 수 (1~200)
 *     dailyReviewWords: number              하루 복습 단어 수 (1~500)
 *     dailyExpectedWords: number            하루 새 단어 중 예상 어휘(기출 아님) 수 (0~50, 0이면 사용 안 함)
 *     grades:           ('A'|'B'|'C')[]     선택한 등급 (1개 이상)
 *     difficulties:     ('easy'|'hard')[]   선택한 난이도 (1개 이상)
 *     quizDirection:    'en2ko' | 'ko2en'   퀴즈 방향
 *     quizType:         'choice' | 'self'   문제 방식 (5지선다 / 자기 채점)
 *     showMnemonic:     boolean             정답 확인 시 암기 팁·어원을 펼쳐 둘지 여부
 *     quizOrder:        'random' | 'priority'  오늘의 학습 출제 순서
 *                                           random: 새 단어를 범위 안에서 무작위로 고르고 문제 순서도 섞음 (기본)
 *                                           priority: 중요도·난이도·빈도 순으로 고르고 복습 → 새 단어 순 (예전 방식)
 *     includeBasic:     boolean             기초 단어(중학교~고1 수준)도 학습할지 (기본: false = 뺌)
 *     expectedSources:  0 | 1 | 2           학습할 예상 어휘의 최소 출처 수 (2: 2개 출처로 교차 확인된 단어만(기본), 1: 출제 확인 1개 이상, 0: 전체)
 *                                           예전 설정 expectedVerifiedOnly(false)는 0으로 옮긴다
 *   }
 *
 * ─ 단어별 학습 상태 (Progress) — { [단어 id]: ProgressEntry } ──────────
 *   ProgressEntry = {
 *     status:        'new' | 'learning' | 'mastered'
 *     correctCount:  number   '알아요' 횟수
 *     wrongCount:    number   '몰라요' 횟수
 *     confusedCount: number   '헷갈려요' 횟수
 *     streak:        number   연속 '알아요' 수
 *     nextReview:    'YYYY-MM-DD' | ''  다음 복습일
 *     lastStudied:   ISO 날짜 | ''      마지막 학습 시각
 *     lastWrong:     ISO 날짜 | ''      마지막으로 몰라요·헷갈려요를 누른 시각 (최근 오답순 정렬)
 *     bookmarked:    boolean
 *     level:         '' | 'basic' | 'exam'  학습자가 직접 바꾼 단어 수준 ('' = 데이터 값 사용)
 *     note:          string   내 메모
 *   }
 *
 * ─ 일별 기록 (DailyHistory) — { ['YYYY-MM-DD']: DailyEntry } ─────────
 *   DailyEntry = {
 *     studied, correct(알아요), confused(헷갈려요), wrong(몰라요),
 *     newWords(처음 학습한 단어), reviewWords(복습한 단어), sessions(끝낸 회차),
 *     expectedWords(처음 학습한 예상 어휘, newWords에도 포함)
 *   }  (모두 number)
 *
 * ─ 학습 세션 (Session) ─────────────────────────────────────────────
 *   {
 *     date:       'YYYY-MM-DD'   세션을 만든 날
 *     source:     'today' | 'wrong' | 'bookmarked' | 'all'
 *     direction:  'en2ko' | 'ko2en'
 *     quizType:   'choice' | 'self'   이 세션의 문제 방식
 *     items:      { id: number, type: ItemType, choices?: number[] }[]
 *                 학습 목록 (순서대로 출제). choices = 5지선다 보기 단어 id (정답 포함, 섞인 순서)
 *     chosenId:   number | null  객관식에서 현재 문제에 고른 보기 (고르기 전 null)
 *     results:    { id: number, rating: 'known'|'confused'|'unknown' }[]
 *                 → 현재 문제 번호 = results.length
 *     revealed:   boolean        현재 문제의 정답을 확인했는지
 *     finished:   boolean        종료 여부 (종료 후에도 결과 화면용으로 보관)
 *     startedAt, finishedAt: ISO 날짜 | ''
 *   }
 *   ItemType = 'review' 복습 예정 | 'review-out' 범위 밖 복습 예정 | 'early' 앞당긴 복습
 *            | 'new' 새 단어 | 'new-out' 범위 밖 새 단어 | 'practice' 추가 연습
 *            | 'retry' 같은 학습에서 몰라요를 누른 단어를 끝에 다시 출제
 *            | 'focus' 집중 복습(자주 틀린 단어) | 'expected' 예상 어휘(새 단어)
 *   세션은 백업 파일에 포함하지 않는다.
 *
 * 저장 데이터가 없거나 손상되면 기본값을 사용하고, 문제가 생기면
 * setErrorHandler()로 등록한 함수에 사용자용 메시지를 전달한다.
 */
var AppStorage = (function () {
  var PREFIX = 'gmvocab:';
  var VERSION = 1;
  var APP_ID = 'gmvocab';
  var KEYS = {
    settings: PREFIX + 'settings',
    progress: PREFIX + 'progress',
    history: PREFIX + 'dailyHistory',
    session: PREFIX + 'session'
  };
  var LABELS = { settings: '설정', progress: '단어 학습 상태', history: '일별 학습 기록', session: '진행 중인 학습' };
  var ITEM_TYPES = ['review', 'review-out', 'focus', 'early', 'new', 'new-out', 'expected', 'practice', 'retry'];
  var RATINGS = ['known', 'confused', 'unknown'];
  var SOURCES = ['today', 'wrong', 'bookmarked', 'all'];
  var LEGACY_KEYS = ['gongmuwon-vocab-v1']; // 1단계 프로토타입의 키 (초기화 시 함께 삭제)

  var DEFAULT_SETTINGS = {
    examDate: '',
    dailyNewWords: 20,
    dailyReviewWords: 50,
    dailyExpectedWords: 5,
    grades: ['A', 'B', 'C'],
    difficulties: ['easy', 'hard'],
    quizDirection: 'en2ko',
    quizType: 'choice',
    showMnemonic: false,
    quizOrder: 'random',
    includeBasic: false,
    expectedSources: 2
  };
  var LIMITS = { dailyNewWords: [1, 200], dailyReviewWords: [1, 500], dailyExpectedWords: [0, 50] };
  var STATUSES = ['new', 'learning', 'mastered'];

  var available = testAvailable();
  var memory = {};      // 키별 최신 값 (저장 실패·불가 시 이 탭에서만 유지)
  var failedKeys = {};  // 마지막 저장이 실패한 키 → memory 값이 더 최신
  var notified = {};    // 같은 메시지를 반복 표시하지 않기 위한 기록
  var errorHandler = null;
  var pending = [];     // 핸들러 등록 전에 발생한 메시지

  // ---------- 내부 유틸 ----------
  /** localStorage 사용 가능 여부 확인 (차단·사생활 모드 대비) */
  function testAvailable() {
    try {
      var k = PREFIX + '__test__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 사용자 메시지 전달. onceKey가 같으면 페이지당 한 번만 표시 */
  function notify(message, onceKey) {
    if (onceKey) {
      if (notified[onceKey]) return;
      notified[onceKey] = true;
    }
    if (errorHandler) errorHandler(message);
    else pending.push(message);
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function toInt(v, def, min, max) {
    var n = parseInt(v, 10);
    if (isNaN(n)) return def;
    return Math.min(max, Math.max(min, n));
  }
  function isDateStr(v) {
    return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T00:00:00').getTime());
  }
  function isIsoStr(v) { return typeof v === 'string' && v !== '' && !isNaN(new Date(v).getTime()); }
  /** 허용 값만 남긴 배열. 결과가 비면 기본값 */
  function pickList(v, allowed, def) {
    if (!Array.isArray(v)) return def.slice();
    var r = allowed.filter(function (a) { return v.indexOf(a) !== -1; });
    return r.length ? r : def.slice();
  }

  // ---------- 기본값 생성 ----------
  function createSettings() { return clone(DEFAULT_SETTINGS); }
  function createProgressEntry() {
    return {
      status: 'new', correctCount: 0, wrongCount: 0, confusedCount: 0, streak: 0,
      nextReview: '', lastStudied: '', lastWrong: '', bookmarked: false, note: '', level: ''
    };
  }
  function createHistoryEntry() {
    return { studied: 0, correct: 0, confused: 0, wrong: 0, newWords: 0, reviewWords: 0, expectedWords: 0, sessions: 0 };
  }

  // ---------- 검증(손상 데이터 정리) ----------
  /** 설정: 항목별로 검사해 잘못된 값만 기본값으로 */
  function sanitizeSettings(raw) {
    var s = isObj(raw) ? raw : {};
    var d = DEFAULT_SETTINGS;
    return {
      examDate: isDateStr(s.examDate) ? s.examDate : '',
      dailyNewWords: toInt(s.dailyNewWords, d.dailyNewWords, LIMITS.dailyNewWords[0], LIMITS.dailyNewWords[1]),
      dailyReviewWords: toInt(s.dailyReviewWords, d.dailyReviewWords, LIMITS.dailyReviewWords[0], LIMITS.dailyReviewWords[1]),
      dailyExpectedWords: toInt(s.dailyExpectedWords, d.dailyExpectedWords, LIMITS.dailyExpectedWords[0], LIMITS.dailyExpectedWords[1]),
      grades: pickList(s.grades, ['A', 'B', 'C'], d.grades),
      difficulties: pickList(s.difficulties, ['easy', 'hard'], d.difficulties),
      quizDirection: ['en2ko', 'ko2en'].indexOf(s.quizDirection) !== -1 ? s.quizDirection : d.quizDirection,
      quizType: ['choice', 'self'].indexOf(s.quizType) !== -1 ? s.quizType : d.quizType,
      showMnemonic: typeof s.showMnemonic === 'boolean' ? s.showMnemonic : d.showMnemonic,
      quizOrder: ['random', 'priority'].indexOf(s.quizOrder) !== -1 ? s.quizOrder : d.quizOrder,
      includeBasic: typeof s.includeBasic === 'boolean' ? s.includeBasic : d.includeBasic,
      expectedSources: [0, 1, 2].indexOf(s.expectedSources) !== -1 ? s.expectedSources : (s.expectedVerifiedOnly === false ? 0 : d.expectedSources)
    };
  }

  function sanitizeEntry(raw) {
    var e = isObj(raw) ? raw : {};
    var MAX = 1e9;
    return {
      status: STATUSES.indexOf(e.status) !== -1 ? e.status : 'new',
      correctCount: toInt(e.correctCount, 0, 0, MAX),
      wrongCount: toInt(e.wrongCount, 0, 0, MAX),
      confusedCount: toInt(e.confusedCount, 0, 0, MAX),
      streak: toInt(e.streak, 0, 0, MAX),
      nextReview: isDateStr(e.nextReview) ? e.nextReview : '',
      lastStudied: isIsoStr(e.lastStudied) ? e.lastStudied : '',
      lastWrong: isIsoStr(e.lastWrong) ? e.lastWrong : '',
      bookmarked: e.bookmarked === true,
      note: typeof e.note === 'string' ? e.note.slice(0, 2000) : '',
      level: e.level === 'basic' || e.level === 'exam' ? e.level : ''
    };
  }

  /** 학습 상태: 숫자 id 키 + 객체 값인 항목만 유지 */
  function sanitizeProgress(raw) {
    var out = {};
    if (!isObj(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (/^\d+$/.test(k) && isObj(raw[k])) out[k] = sanitizeEntry(raw[k]);
    });
    return out;
  }

  /** 일별 기록: 날짜 키 + 객체 값인 항목만 유지 */
  function sanitizeHistory(raw) {
    var out = {};
    if (!isObj(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (!isDateStr(k) || !isObj(raw[k])) return;
      var h = raw[k];
      var entry = createHistoryEntry();
      Object.keys(entry).forEach(function (f) { entry[f] = toInt(h[f], 0, 0, 1e9); });
      out[k] = entry;
    });
    return out;
  }

  /** 학습 세션: 구조가 맞지 않으면 null (= 진행 중인 학습 없음) */
  function sanitizeSession(raw) {
    if (!isObj(raw) || !isDateStr(raw.date) || !Array.isArray(raw.items)) return null;
    function isId(v) { return /^\d+$/.test(String(v)); }
    var items = raw.items.filter(function (i) {
      return isObj(i) && isId(i.id) && ITEM_TYPES.indexOf(i.type) !== -1;
    }).map(function (i) {
      var item = { id: Number(i.id), type: i.type };
      // 객관식 보기: 숫자 id 배열이고 정답을 포함해야 유효
      if (Array.isArray(i.choices) && i.choices.length >= 2 && i.choices.every(isId)) {
        var choices = i.choices.map(Number);
        if (choices.indexOf(item.id) !== -1) item.choices = choices;
      }
      return item;
    });
    if (!items.length) return null;
    var results = (Array.isArray(raw.results) ? raw.results : []).filter(function (r) {
      return isObj(r) && isId(r.id) && RATINGS.indexOf(r.rating) !== -1;
    }).map(function (r) { return { id: Number(r.id), rating: r.rating }; }).slice(0, items.length);
    // 보기가 없는 문항이 하나라도 있으면 자기 채점으로 되돌린다
    var quizType = raw.quizType === 'choice' && items.every(function (i) { return i.choices; }) ? 'choice' : 'self';
    var revealed = raw.revealed === true && results.length < items.length;
    var chosenId = quizType === 'choice' && revealed && isId(raw.chosenId) ? Number(raw.chosenId) : null;
    if (quizType === 'choice' && revealed && chosenId === null) revealed = false; // 고른 보기가 없으면 확인 전 상태로
    return {
      date: raw.date,
      source: SOURCES.indexOf(raw.source) !== -1 ? raw.source : 'today',
      direction: raw.direction === 'ko2en' ? 'ko2en' : 'en2ko',
      quizType: quizType,
      items: items,
      results: results,
      revealed: revealed,
      chosenId: chosenId,
      finished: raw.finished === true,
      startedAt: isIsoStr(raw.startedAt) ? raw.startedAt : '',
      finishedAt: isIsoStr(raw.finishedAt) ? raw.finishedAt : ''
    };
  }

  var SANITIZERS = { settings: sanitizeSettings, progress: sanitizeProgress, history: sanitizeHistory, session: sanitizeSession };
  var DEFAULTS = {
    settings: createSettings,
    progress: function () { return {}; },
    history: function () { return {}; },
    session: function () { return null; }
  };

  /**
   * 이전 버전 데이터를 현재 형식으로 변환.
   * 지금은 버전 1뿐이라 그대로 반환. 구조가 바뀌면 여기에 단계별 변환을 추가한다.
   */
  function migrate(name, version, data) {
    return data;
  }

  // ---------- 읽기/쓰기 공통 ----------
  /** 손상된 저장값: 원본을 corrupt 키에 보관하고 기본값으로 덮어쓴다 */
  function recoverCorrupt(name, raw) {
    try { window.localStorage.setItem(PREFIX + 'corrupt:' + name, raw); } catch (e) { /* 보관 실패는 무시 */ }
    notify('저장된 "' + LABELS[name] + '" 데이터가 손상되어 기본값으로 다시 시작합니다. ' +
      '(손상된 원본은 "' + PREFIX + 'corrupt:' + name + '" 키에 보관했습니다)', 'corrupt:' + name);
    var def = DEFAULTS[name]();
    writeKey(name, def);
    return def;
  }

  /**
   * 키 하나 읽기. 어떤 경우에도 예외를 던지지 않고 유효한 값을 돌려준다.
   * @param {'settings'|'progress'|'history'} name
   */
  function readKey(name) {
    var key = KEYS[name];
    if (!available || failedKeys[key]) {
      return clone(memory[key] !== undefined ? memory[key] : DEFAULTS[name]());
    }
    var raw;
    try {
      raw = window.localStorage.getItem(key);
    } catch (e) {
      notify('저장된 "' + LABELS[name] + '" 데이터를 불러오지 못했습니다. 기본값으로 실행합니다.', 'read:' + name);
      return DEFAULTS[name]();
    }
    if (raw === null) return DEFAULTS[name]();

    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return recoverCorrupt(name, raw);
    }
    if (!isObj(parsed) || typeof parsed.version !== 'number' || !('data' in parsed)) {
      return recoverCorrupt(name, raw);
    }
    if (parsed.version > VERSION) {
      notify('"' + LABELS[name] + '" 데이터가 더 새로운 버전의 프로그램에서 저장되었습니다. 일부 항목이 무시될 수 있습니다.', 'newer:' + name);
    }
    return SANITIZERS[name](migrate(name, parsed.version, parsed.data));
  }

  /**
   * 키 하나 저장. 실패하면 메모리에 보관하고 사용자에게 알린다.
   * @returns {boolean} localStorage 저장 성공 여부
   */
  function writeKey(name, data) {
    var key = KEYS[name];
    var clean = SANITIZERS[name](data);
    memory[key] = clone(clean);
    if (!available) {
      notify('이 브라우저에서는 저장 기능을 사용할 수 없어, 창을 닫으면 학습 기록이 사라집니다. ' +
        '(사생활 보호 모드나 쿠키·사이트 데이터 차단 설정을 확인하세요)', 'unavailable');
      return false;
    }
    try {
      window.localStorage.setItem(key, JSON.stringify({ version: VERSION, savedAt: new Date().toISOString(), data: clean }));
      delete failedKeys[key];
      return true;
    } catch (e) {
      failedKeys[key] = true;
      var quota = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
      notify(quota
        ? '브라우저 저장 공간이 부족해 "' + LABELS[name] + '" 데이터를 저장하지 못했습니다. 통계 화면에서 백업을 내보낸 뒤 공간을 정리하세요.'
        : '"' + LABELS[name] + '" 데이터를 저장하지 못했습니다. 이 창을 닫으면 최근 변경 내용이 사라질 수 있습니다.', 'write:' + name);
      return false;
    }
  }

  // ---------- 공개 함수 ----------
  /** 전역 설정 불러오기 */
  function loadSettings() { return readKey('settings'); }
  /** 전역 설정 저장 @returns {boolean} */
  function saveSettings(settings) { return writeKey('settings', settings); }

  /** 단어별 학습 상태 전체 불러오기 */
  function loadProgress() { return readKey('progress'); }
  /** 단어별 학습 상태 전체 저장 @returns {boolean} */
  function saveProgress(progress) { return writeKey('progress', progress); }

  /** 일별 학습 기록 불러오기 */
  function loadDailyHistory() { return readKey('history'); }
  /** 일별 학습 기록 저장 @returns {boolean} */
  function saveDailyHistory(history) { return writeKey('history', history); }

  /** 학습 세션 불러오기 (없으면 null) */
  function loadSession() { return readKey('session'); }
  /** 학습 세션 저장 @returns {boolean} */
  function saveSession(session) { return writeKey('session', session); }
  /** 학습 세션 삭제 */
  function clearSession() {
    memory[KEYS.session] = null;
    if (!available) return;
    try { window.localStorage.removeItem(KEYS.session); } catch (e) { /* 삭제 실패는 무시 */ }
  }

  /**
   * 백업용 객체 생성 (JSON.stringify 해서 파일로 저장)
   * 진행 중인 학습 세션은 넣지 않는다.
   */
  function exportBackup() {
    return {
      app: APP_ID,
      version: VERSION,
      createdAt: new Date().toISOString(),
      settings: loadSettings(),
      progress: loadProgress(),
      dailyHistory: loadDailyHistory()
    };
  }

  /**
   * 백업 형식 검증 (저장소는 바꾸지 않는다)
   * 확인 항목: JSON 문법, 최상위 객체, app 식별자, 버전, 항목 존재·형식, 잘못된 개별 기록 수
   * @param {string|object} input JSON 문자열 또는 객체
   * @returns {{ok: boolean, message: string, data?: object,
   *   summary?: {createdAt: string, version: number, progressCount: number, historyDays: number, dropped: number, examDate: string}}}
   */
  function validateBackup(input) {
    function fail(msg) { return { ok: false, message: msg }; }
    var obj = input;
    if (typeof input === 'string') {
      if (!input.trim()) return fail('파일이 비어 있습니다.');
      try { obj = JSON.parse(input); } catch (e) {
        return fail('JSON 형식이 올바르지 않아 읽을 수 없습니다. 이 프로그램에서 내보낸 백업 파일인지 확인하세요.');
      }
    }
    if (!isObj(obj)) return fail('백업 파일의 구조가 올바르지 않습니다. (최상위가 객체가 아님)');
    if (obj.app !== APP_ID) return fail('이 프로그램에서 만든 백업 파일이 아닙니다.');
    if (typeof obj.version !== 'number' || obj.version < 1 || obj.version > VERSION) {
      return fail('지원하지 않는 백업 버전입니다. (파일 버전: ' + obj.version + ', 지원: ' + (VERSION === 1 ? '1' : '1~' + VERSION) + ')');
    }
    var names = ['settings', 'progress', 'dailyHistory'];
    var present = names.filter(function (n) { return n in obj; });
    if (!present.length) return fail('백업 파일에 설정이나 학습 기록이 들어 있지 않습니다.');
    for (var i = 0; i < present.length; i++) {
      if (!isObj(obj[present[i]])) return fail('백업 파일의 "' + present[i] + '" 항목 형식이 올바르지 않습니다.');
    }

    var progressKeys = obj.progress ? Object.keys(obj.progress) : [];
    var historyKeys = obj.dailyHistory ? Object.keys(obj.dailyHistory) : [];
    var progressCount = Object.keys(sanitizeProgress(obj.progress)).length;
    var historyDays = Object.keys(sanitizeHistory(obj.dailyHistory)).length;
    var created = obj.createdAt || obj.exportedAt; // exportedAt: 이전 버전 백업
    return {
      ok: true,
      message: '형식 검증 통과',
      data: obj,
      summary: {
        createdAt: isIsoStr(created) ? created : '',
        version: obj.version,
        progressCount: progressCount,
        historyDays: historyDays,
        dropped: (progressKeys.length - progressCount) + (historyKeys.length - historyDays),
        examDate: obj.settings ? sanitizeSettings(obj.settings).examDate : ''
      }
    };
  }

  /**
   * 백업 가져오기: 검증 후 현재 데이터를 백업 내용으로 덮어쓴다.
   * 백업에 없는 항목은 현재 값을 유지하고, 진행 중인 학습 세션은 지운다.
   * @param {string|object} input JSON 문자열 또는 객체
   * @returns {{ok: boolean, message: string}}
   */
  function importBackup(input) {
    var v = validateBackup(input);
    if (!v.ok) return v;
    var obj = v.data;
    var ok = true;
    if (obj.settings) ok = writeKey('settings', migrate('settings', obj.version, obj.settings)) && ok;
    if (obj.progress) ok = writeKey('progress', migrate('progress', obj.version, obj.progress)) && ok;
    if (obj.dailyHistory) ok = writeKey('history', migrate('history', obj.version, obj.dailyHistory)) && ok;
    clearSession();
    return ok
      ? { ok: true, message: '백업을 복원했습니다. (단어 학습 기록 ' + v.summary.progressCount + '개, 학습한 날 ' + v.summary.historyDays + '일)' }
      : { ok: false, message: '백업 내용을 일부 저장하지 못했습니다. 이 창에서는 사용할 수 있지만 새로고침하면 사라질 수 있습니다.' };
  }
  /** 이 앱이 저장한 모든 데이터 삭제 (접두사 키 + 이전 버전 키) @returns {boolean} */
  function clearAllData() {
    memory = {};
    failedKeys = {};
    notified = {};
    if (!available) return true;
    try {
      var remove = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && (k.indexOf(PREFIX) === 0 || LEGACY_KEYS.indexOf(k) !== -1)) remove.push(k);
      }
      remove.forEach(function (k) { window.localStorage.removeItem(k); });
      return true;
    } catch (e) {
      notify('저장된 데이터를 삭제하지 못했습니다. 브라우저 설정에서 사이트 데이터를 직접 삭제해 주세요.');
      return false;
    }
  }

  /** 이 앱이 사용 중인 저장 용량(바이트, 대략) */
  function usageBytes() {
    if (!available) return 0;
    var total = 0;
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) total += (k.length + (window.localStorage.getItem(k) || '').length) * 2;
      }
    } catch (e) { /* 용량 계산 실패는 무시 */ }
    return total;
  }

  /** 오류 메시지 표시 함수 등록 (등록 전에 쌓인 메시지도 전달) */
  function setErrorHandler(fn) {
    errorHandler = fn;
    var list = pending;
    pending = [];
    list.forEach(function (m) { fn(m); });
    if (!available) {
      notify('이 브라우저에서는 저장 기능을 사용할 수 없어, 창을 닫으면 학습 기록이 사라집니다. ' +
        '(사생활 보호 모드나 쿠키·사이트 데이터 차단 설정을 확인하세요)', 'unavailable');
    }
  }

  return {
    PREFIX: PREFIX,
    VERSION: VERSION,
    LIMITS: LIMITS,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    loadProgress: loadProgress,
    saveProgress: saveProgress,
    loadDailyHistory: loadDailyHistory,
    saveDailyHistory: saveDailyHistory,
    loadSession: loadSession,
    saveSession: saveSession,
    clearSession: clearSession,
    exportBackup: exportBackup,
    validateBackup: validateBackup,
    importBackup: importBackup,
    clearAllData: clearAllData,
    createProgressEntry: createProgressEntry,
    createHistoryEntry: createHistoryEntry,
    usageBytes: usageBytes,
    isAvailable: function () { return available; },
    setErrorHandler: setErrorHandler
  };
})();
