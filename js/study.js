/**
 * study.js — 오늘의 단어 선정, 자기 채점 퀴즈 진행, 학습 상태 갱신 (화면과 무관)
 *
 * ─ 학습 흐름 ──────────────────────────────────────────────────────
 *   selectTodayWords() → startQuiz() → showAnswer() → submitResult()
 *   → moveToNextQuestion() → … → finishQuiz()
 *   모든 단계는 바로 localStorage(gmvocab:session)에 저장되어 새로고침해도 이어진다.
 *   세션 구조는 storage.js 상단 주석 참고. 현재 문제 번호 = session.results.length
 *
 * ─ 오늘의 단어 선정 규칙 ──────────────────────────────────────────
 *   목표량: 복습 = 하루 복습 수 - 오늘 이미 복습한 수
 *           새 단어 = 하루 새 단어 수 - 오늘 이미 학습한 새 단어 수
 *   제외: 오늘 이미 평가한 단어 (lastStudied가 오늘)
 *   복습: ① 복습일이 오늘이거나 지난 단어 (설정 범위) → ② 부족하면 범위 밖 복습 예정 단어
 *         → ③ 그래도 부족하면 복습일이 아직 안 된 학습 단어를 앞당겨 보충
 *   새 단어: ① 설정 범위의 미학습 단어 → ② 부족하면 범위 밖 미학습 단어로 보충
 *   예상 어휘(category 'expected', 수집한 기출 목록 밖): 하루 새 단어 수 안에서 '하루 예상 어휘 수'만큼 먼저 떼어
 *         (설정 expectedSources: 기본은 2개 출처로 출제가 교차 확인된 단어만)
 *         예상 어휘로 채우고 나머지를 기출 새 단어로 채운다 (등급 설정과 무관, 난이도 설정은 따름)
 *   우선순위(복습): 몰라요 횟수 ↓, 헷갈려요 횟수 ↓, 선택지·A등급 ↓, 어려움 우선, 복습일 오래된 순, 기출 빈도 ↓
 *   우선순위(새 단어): 선택지·A등급 ↓, 어려움 우선, 기출 빈도 ↓
 *   출제 순서: 복습 단어 먼저, 그다음 새 단어
 *
 * ─ 복습 알고리즘: 평가 → 학습 상태 변화 (updateLearningStatus / calculateNextReviewDate) ──
 *   알아요:   correctCount+1, streak+1
 *             다음 복습 = 연속 정답 1회 1일 · 2회 3일 · 3회 7일 · 4회 14일 · 5회 30일 · 6회 60일 · 7회 이상 120일 후
 *             (완전히 외운 단어는 점점 드물게 나오지만 시험 전까지 잊지 않도록 아예 빼지는 않는다)
 *             연속 3회 이상이면 'mastered', 아니면 'learning'
 *   헷갈려요: confusedCount+1, streak 0, 'learning', 다음 복습 = 1일 후 (짧은 주기)
 *   몰라요:   wrongCount+1,    streak 0, 'learning', 다음 복습 = 1일 후
 *             + 같은 학습의 끝에 한 번 더 출제 (당일 재확인, 'retry' 항목)
 *   처음 학습한 단어는 어떤 평가든 다음 날 다시 만난다(몰라요는 당일에도 한 번 더).
 *
 *   집중 단어 (몰라요를 누적 FOCUS_WRONG=3번 이상 누른 단어, isFocusWord)
 *     - 몰라요를 누르면 같은 학습 끝에 2번 다시 나온다 (보통 단어는 1번)
 *     - 연속 2번 맞힐 때까지 매일 복습: 연속 정답 1회·2회 모두 1일 후 (보통 단어는 1일·3일), 3회부터 보통 간격
 *     - 복습일이 된 집중 단어는 하루 복습 수 한도와 관계없이 모두 '오늘의 학습'에 넣는다 ('focus' 항목)
 *   복습 예정일이 오늘이거나 지난 단어는 다음 학습에서 복습 대상이 되며,
 *   몰라요 횟수 → 헷갈려요 횟수 순으로 우선 출제된다.
 *
 * ─ 문제 방식 ──────────────────────────────────────────────────────
 *   self(자기 채점): 정답 확인 → 알아요/헷갈려요/몰라요 중 선택
 *   choice(5지선다): 보기 선택 → 정답 공개
 *     맞힘 → 알아요(기본) 또는 헷갈려요(찍어서 맞힌 경우)만 선택 가능
 *     틀림 → 몰라요만 선택 가능
 *   보기는 학습 시작 시 한꺼번에 만들어 세션에 저장한다(새로고침해도 같은 보기).
 *   이미 보기·문제로 나온 단어는 다시 나오지 않도록 "등장 횟수가 적은 단어"를 먼저 고르고,
 *   그중 정답과 같은 품사를 우선한다. 직전 학습에서 나온 단어도 뒤로 미룬다.
 */
var Study = (function () {
  var MASTER_STREAK = 3;
  var INTERVALS = [1, 3, 7, 14, 30, 60, 120];
  var FOCUS_WRONG = 3;    // 몰라요 누적 횟수가 이 이상이면 집중 단어
  var FOCUS_STREAK = 2;   // 집중 단어는 연속 정답이 이 횟수가 될 때까지 매일 복습
  var FOCUS_RETRIES = 2;  // 집중 단어가 같은 학습 안에서 다시 나오는 횟수
  var CHOICE_COUNT = 5; // 5지선다

  /** 학습 항목 유형 라벨 */
  var ITEM_LABELS = {
    'review': '복습 예정',
    'review-out': '복습 예정 · 설정 범위 밖',
    'focus': '집중 복습 · 자주 틀린 단어',
    'early': '앞당긴 복습',
    'new': '새 단어',
    'new-out': '새 단어 · 설정 범위 밖',
    'expected': '예상 어휘 · 다른 공무원 시험 기출',
    'practice': '추가 연습',
    'retry': '다시 확인 · 방금 몰랐던 단어'
  };
  var RATING_LABELS = { known: '알아요', confused: '헷갈려요', unknown: '몰라요' };

  // ---------- 날짜 유틸 (로컬 시간 기준) ----------
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  /** Date → 'YYYY-MM-DD' (기본: 오늘) */
  function dateKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /** 오늘부터 n일 뒤 'YYYY-MM-DD' */
  function addDays(n) {
    var d = new Date();
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }
  /** 오늘부터 해당 날짜까지 남은 일수 (날짜가 없으면 null) */
  function daysUntil(dateStr) {
    if (!dateStr) return null;
    var target = new Date(dateStr + 'T00:00:00');
    var today = new Date(dateKey() + 'T00:00:00');
    return Math.round((target - today) / 86400000);
  }

  // ---------- 조회 ----------
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  var WORDS = VocabData.words;       // 단어 목록 (data.js)
  var findWord = VocabData.findWord; // id → 단어 (색인 조회)

  /** 학습 상태 조회. 기록이 없으면 기본값 */
  function entryOf(progress, id) {
    return progress[String(id)] || AppStorage.createProgressEntry();
  }

  /**
   * 단어 수준: 학습자가 단어장·퀴즈에서 직접 바꾼 값(e.level)이 있으면 그것, 없으면 데이터 값(w.level)
   * 'basic' = 기초 단어 (중학교~고1 수준) / 'exam' = 시험 수준
   */
  function levelOf(w, e) { return (e && e.level) || w.level; }
  /**
   * 학습에서 뺄 기초 단어인지: '기초 단어도 학습' 설정이 꺼져 있으면 기초 단어는 새 단어·복습·전체 연습에서 뺀다.
   * 단, 자꾸 틀리는 집중 단어는 기초라도 계속 낸다. 오답 노트·북마크 연습에는 그대로 나온다.
   */
  function isSkipped(w, e, settings) {
    return !settings.includeBasic && levelOf(w, e) === 'basic' && !isFocusWord(e);
  }

  /** 학습 설정(등급·난이도)에 맞는 단어인지. 예상 어휘는 등급이 없으므로 난이도만 본다 */
  function matchesSettings(word, settings) {
    var gradeOk = word.category === 'expected' || settings.grades.indexOf(word.grade) !== -1;
    return gradeOk && settings.difficulties.indexOf(word.difficulty) !== -1;
  }
  /**
   * '설정 범위 전체 연습'에 넣을 단어인지: 등급·난이도·기초 단어 설정 + 예상 어휘 설정(오늘의 학습과 같은 기준)
   * 예상 어휘는 출처 수(expectedSources) 이상이어야 하고, 하루 예상 어휘 수가 0이면(사용 안 함) 넣지 않는다.
   */
  function inPracticeRange(w, e, settings) {
    if (!matchesSettings(w, settings) || isSkipped(w, e, settings)) return false;
    if (w.category !== 'expected') return true;
    return settings.dailyExpectedWords > 0 && w.sourceCount >= settings.expectedSources;
  }
  /** 오늘 이미 평가한 단어인지 */
  function studiedToday(e) {
    return e.lastStudied !== '' && dateKey(new Date(e.lastStudied)) === dateKey();
  }
  function isDue(e) { return e.status !== 'new' && e.nextReview !== '' && e.nextReview <= dateKey(); }
  /** 집중 단어: 몰라요를 누적 FOCUS_WRONG번 이상 누른 단어 */
  function isFocusWord(e) { return e.wrongCount >= FOCUS_WRONG; }
  /** 오답 노트: 몰라요·헷갈려요를 누른 적이 있고 아직 암기 완료가 아닌 단어 */
  function isInWrongNote(e) { return (e.wrongCount > 0 || e.confusedCount > 0) && e.status !== 'mastered'; }

  /** 선택지 단어·A등급 점수 (규칙 3) */
  function importance(w) { return (w.category === 'choice' ? 1 : 0) + (w.grade === 'A' ? 1 : 0); }
  function hardness(w) { return w.difficulty === 'hard' ? 1 : 0; }

  /** 복습 우선순위 비교 (규칙 2 → 3 → 4) */
  function compareReview(progress) {
    return function (a, b) {
      var ea = entryOf(progress, a.id), eb = entryOf(progress, b.id);
      return (eb.wrongCount - ea.wrongCount) ||
        (eb.confusedCount - ea.confusedCount) ||
        (importance(b) - importance(a)) ||
        (hardness(b) - hardness(a)) ||
        (ea.nextReview < eb.nextReview ? -1 : ea.nextReview > eb.nextReview ? 1 : 0) ||
        (b.totalFrequency - a.totalFrequency) ||
        (a.id - b.id);
    };
  }
  /** 새 단어 우선순위 비교 (규칙 3 → 4 → 빈도) */
  function compareNew(a, b) {
    return (importance(b) - importance(a)) ||
      (hardness(b) - hardness(a)) ||
      (b.totalFrequency - a.totalFrequency) ||
      (a.id - b.id);
  }

  /**
   * 복습 예정 단어 (복습일이 오늘이거나 지난 단어, 오늘 이미 평가한 단어 제외) — 우선순위 순
   * @param {boolean} [inRange=true] true: 설정 범위 안 / false: 설정 범위 밖
   */
  function getDueWords(settings, progress, inRange) {
    settings = settings || AppStorage.loadSettings();
    progress = progress || AppStorage.loadProgress();
    if (inRange === undefined) inRange = true;
    return WORDS.filter(function (w) {
      var e = entryOf(progress, w.id);
      return !isSkipped(w, e, settings) && matchesSettings(w, settings) === inRange && isDue(e) && !studiedToday(e);
    }).sort(compareReview(progress));
  }

  /**
   * 아직 학습하지 않은 단어 — 우선순위 순
   * @param {boolean} [inRange=true]
   */
  function getNewWords(settings, progress, inRange) {
    settings = settings || AppStorage.loadSettings();
    progress = progress || AppStorage.loadProgress();
    if (inRange === undefined) inRange = true;
    return WORDS.filter(function (w) {
      var e = entryOf(progress, w.id);
      return w.category !== 'expected' && !isSkipped(w, e, settings) && matchesSettings(w, settings) === inRange && e.status === 'new' && !studiedToday(e);
    }).sort(compareNew);
  }

  /**
   * 아직 학습하지 않은 예상 어휘 (난이도 설정을 따름)
   * 순서는 id로 정해지는 고정된 뒤섞음이라 알파벳 순·숙어 몰림 없이 매일 고르게 나온다.
   */
  function getExpectedWords(settings, progress) {
    function mix(id) { return (id * 2654435761) % 4294967296; }
    return WORDS.filter(function (w) {
      var e = entryOf(progress, w.id);
      return w.category === 'expected' && w.sourceCount >= settings.expectedSources && !isSkipped(w, e, settings) && settings.difficulties.indexOf(w.difficulty) !== -1 && e.status === 'new' && !studiedToday(e);
    }).sort(function (a, b) { return mix(a.id) - mix(b.id); });
  }

  /** 복습일이 아직 안 된 학습 단어 (앞당긴 복습 보충용) — 학습 중 먼저, 복습일 가까운 순 */
  function getEarlyReviewWords(settings, progress) {
    var cmp = compareReview(progress);
    return WORDS.filter(function (w) {
      var e = entryOf(progress, w.id);
      return e.status !== 'new' && !isSkipped(w, e, settings) && !isDue(e) && !studiedToday(e);
    }).sort(function (a, b) {
      var ea = entryOf(progress, a.id), eb = entryOf(progress, b.id);
      var la = ea.status === 'learning' ? 0 : 1, lb = eb.status === 'learning' ? 0 : 1;
      var ra = matchesSettings(a, settings) ? 0 : 1, rb = matchesSettings(b, settings) ? 0 : 1;
      return (la - lb) || (ra - rb) ||
        (ea.nextReview < eb.nextReview ? -1 : ea.nextReview > eb.nextReview ? 1 : 0) || cmp(a, b);
    });
  }

  /**
   * 오늘의 단어 선정
   * @returns {{
   *   items: {id:number, type:string}[],
   *   counts: {review:number, new:number},     선정된 수
   *   targets: {review:number, new:number},    오늘 남은 목표량
   *   done: {review:number, new:number},       오늘 이미 학습한 수
   *   notes: string[],                         보충 등 안내
   *   empty: {title:string, detail:string, fix:string}|null  목록이 비었을 때 이유와 해결 방법
   * }}
   */
  function selectTodayWords(settings, progress) {
    settings = settings || AppStorage.loadSettings();
    progress = progress || AppStorage.loadProgress();
    var day = AppStorage.loadDailyHistory()[dateKey()] || AppStorage.createHistoryEntry();
    var targets = {
      review: Math.max(0, settings.dailyReviewWords - day.reviewWords),
      new: Math.max(0, settings.dailyNewWords - day.newWords)
    };
    // 예상 어휘는 새 단어 목표 안에서 따로 떼어 둔다
    targets.expected = Math.min(targets.new, Math.max(0, settings.dailyExpectedWords - day.expectedWords));
    var used = {};
    var notes = [];

    /** 목록에서 아직 안 뽑은 단어를 n개까지 뽑는다 */
    function take(list, n, type) {
      var out = [];
      for (var i = 0; i < list.length && out.length < n; i++) {
        if (used[list[i].id]) continue;
        used[list[i].id] = true;
        out.push({ id: list[i].id, type: type });
      }
      return out;
    }

    // 복습: 범위 안 복습 예정 → 범위 밖 복습 예정 → 앞당긴 복습
    var review = take(getDueWords(settings, progress, true), targets.review, 'review');
    var reviewOut = take(getDueWords(settings, progress, false), targets.review - review.length, 'review-out');
    var early = take(getEarlyReviewWords(settings, progress), targets.review - review.length - reviewOut.length, 'early');
    if (reviewOut.length) notes.push('설정 범위의 복습 단어가 부족해 범위 밖 복습 예정 단어 ' + reviewOut.length + '개를 보충했어요.');
    if (early.length) notes.push('오늘 복습할 단어가 부족해 복습일이 아직 안 된 단어 ' + early.length + '개를 앞당겼어요.');

    // 새 단어: 예상 어휘 몫 → 기출 범위 안 → 기출 범위 밖
    // 출제 순서가 무작위면 같은 범위 안에서 무작위로 고른다 (열 때마다 다른 단어). 복습 단어 선정은 그대로 우선순위 순.
    var random = settings.quizOrder === 'random';
    function order(list) { return random ? shuffle(list) : list; }
    var expected = take(order(getExpectedWords(settings, progress)), targets.expected, 'expected');
    var fresh = take(order(getNewWords(settings, progress, true)), targets.new - expected.length, 'new');
    var freshOut = take(order(getNewWords(settings, progress, false)), targets.new - expected.length - fresh.length, 'new-out');
    if (freshOut.length) notes.push('설정 범위의 새 단어가 부족해 범위 밖 새 단어 ' + freshOut.length + '개를 보충했어요.');

    // 집중 단어: 복습 예정이면 한도와 관계없이 모두 포함, 표시는 'focus'
    var focusExtra = take(getDueWords(settings, progress, true).concat(getDueWords(settings, progress, false)).filter(function (w) {
      return isFocusWord(entryOf(progress, w.id));
    }), Infinity, 'focus');
    review.concat(reviewOut).forEach(function (i) { if (isFocusWord(entryOf(progress, i.id))) i.type = 'focus'; });
    if (focusExtra.length) notes.push('자주 틀린 단어 ' + focusExtra.length + '개는 하루 복습 수와 관계없이 함께 넣었어요.');

    var items = review.concat(reviewOut, focusExtra, early, fresh, freshOut, expected);
    if (random) items = shuffle(items); // 문제 순서도 섞기 (복습·새 단어가 섞여 나옴)
    var reviewCount = review.length + reviewOut.length + focusExtra.length + early.length;
    var newCount = expected.length + fresh.length + freshOut.length;
    if (items.length && targets.new > newCount) notes.push('남은 새 단어가 ' + newCount + '개뿐이에요.');

    var empty = null;
    if (!items.length) {
      if (WORDS.length === 0) {
        empty = { title: '등록된 단어가 없어요.', detail: '단어 데이터를 불러오지 못했습니다.', fix: 'js/data.js 또는 js/words.js의 단어 목록을 확인하세요.' };
      } else {
        // 새 단어·복습 각각 왜 비었는지 설명
        var why = [];
        why.push(targets.new === 0
          ? '오늘 새 단어 목표(' + settings.dailyNewWords + '개)를 채웠어요.'
          : '새로 학습할 단어가 남아 있지 않아요.');
        why.push(targets.review === 0
          ? '오늘 복습 목표(' + settings.dailyReviewWords + '개)를 채웠어요.'
          : '복습할 단어가 없어요. (오늘 이미 평가했거나 아직 복습일이 아니에요)');
        var allDone = targets.review === 0 && targets.new === 0;
        empty = {
          title: allDone ? '오늘 목표를 모두 끝냈어요! 🎉' : '지금 학습할 단어가 없어요.',
          detail: why.join(' '),
          fix: targets.new === 0
            ? '더 공부하려면 학습 설정에서 하루 새 단어 수를 늘리거나, 오답 노트·북마크로 연습하세요.'
            : '복습일이 돌아오면 다시 선정됩니다. 지금은 오답 노트나 북마크로 연습할 수 있어요.'
        };
      }
    }

    return {
      items: items,
      counts: { review: reviewCount, new: newCount, expected: expected.length },
      targets: targets,
      done: { review: day.reviewWords, new: day.newWords },
      notes: notes,
      empty: empty
    };
  }

  // ---------- 세션 ----------
  /** 저장된 세션 중 오늘 진행 중인 것 (없으면 null) */
  function getActiveSession() {
    var s = AppStorage.loadSession();
    if (!s || s.finished || s.date !== dateKey()) return null;
    // 단어 데이터가 바뀌어 목록의 단어를 찾을 수 없으면 그 세션은 종료 처리
    if (s.items.some(function (i) { return !findWord(i.id); })) {
      finishQuiz(s);
      return null;
    }
    return s.results.length < s.items.length ? s : null;
  }

  /** 마지막으로 끝낸 세션 (결과 화면용) */
  function getFinishedSession() {
    var s = AppStorage.loadSession();
    return s && s.finished ? s : null;
  }

  /**
   * 지난 날짜에 시작해 끝내지 못한 세션을 정리한다.
   * @returns {boolean} 정리했는지
   */
  function closeStaleSession() {
    var s = AppStorage.loadSession();
    if (s && !s.finished && s.date !== dateKey()) {
      if (s.results.length) {
        s.finished = true;
        s.revealed = false;
        s.finishedAt = new Date().toISOString();
        AppStorage.saveSession(s);
      } else {
        AppStorage.clearSession();
      }
      return true;
    }
    return false;
  }

  var EMPTY_PRACTICE = {
    wrong: { title: '오답 노트가 비어 있어요.', detail: '몰라요·헷갈려요로 평가한 단어가 여기에 모입니다.', fix: '오늘의 학습을 먼저 진행해 보세요.' },
    bookmarked: { title: '북마크한 단어가 없어요.', detail: '학습 중 ☆ 버튼으로 단어를 북마크할 수 있어요.', fix: '오늘의 학습에서 기억하고 싶은 단어를 북마크하세요.' },
    all: { title: '설정 범위에 해당하는 단어가 없어요.', detail: '선택한 등급·난이도·예상 어휘 설정에 맞는 단어가 없습니다.', fix: '학습 설정에서 등급이나 난이도를 더 선택하세요.' }
  };

  /**
   * 학습 시작: 목록을 만들고 세션을 저장한다.
   * @param {'today'|'wrong'|'bookmarked'|'all'} source
   * @param {{count?: number}} [options]  today가 아닐 때 문항 수
   * @returns {{session: object|null, empty: object|null, notes: string[]}}
   */
  function startQuiz(source, options) {
    var settings = AppStorage.loadSettings();
    var progress = AppStorage.loadProgress();
    var items, notes = [];

    if (source === 'today') {
      var plan = selectTodayWords(settings, progress);
      if (!plan.items.length) return { session: null, empty: plan.empty, notes: [] };
      items = plan.items;
      notes = plan.notes;
    } else {
      var pool = WORDS.filter(function (w) {
        var e = entryOf(progress, w.id);
        if (source === 'wrong') return isInWrongNote(e);
        if (source === 'bookmarked') return e.bookmarked;
        return inPracticeRange(w, e, settings);
      });
      if (!pool.length) return { session: null, empty: EMPTY_PRACTICE[source] || EMPTY_PRACTICE.all, notes: [] };
      var count = (options && options.count) || pool.length;
      items = shuffle(pool).slice(0, count).map(function (w) { return { id: w.id, type: 'practice' }; });
    }

    var quizType = settings.quizType === 'choice' && WORDS.length >= 2 ? 'choice' : 'self';
    if (quizType === 'choice') buildChoices(items, previousChoiceWords());

    var session = {
      date: dateKey(),
      source: source,
      direction: settings.quizDirection,
      quizType: quizType,
      items: items,
      results: [],
      revealed: false,
      chosenId: null,
      finished: false,
      startedAt: new Date().toISOString(),
      finishedAt: ''
    };
    AppStorage.saveSession(session);
    return { session: session, empty: null, notes: notes };
  }

  /** 직전 세션(저장된 세션)에서 보기·문제로 나온 단어 id 집합 */
  function previousChoiceWords() {
    var prev = AppStorage.loadSession();
    var seen = {};
    if (!prev) return seen;
    prev.items.forEach(function (i) {
      seen[i.id] = true;
      (i.choices || []).forEach(function (id) { seen[id] = true; });
    });
    return seen;
  }

  /**
   * 모든 문항의 5지선다 보기를 만든다 (items에 choices를 채움)
   * 오답 보기 우선순위: 이번 학습에서 등장 횟수 적은 단어 → 직전 학습에 안 나온 단어 → 같은 품사 → 무작위
   * 정답과 뜻 또는 철자가 같은 단어는 보기에서 제외한다.
   * @param {object[]} items
   * @param {Object<number, boolean>} prevSeen 직전 학습에서 나온 단어
   */
  /**
   * 오답 보기로 쓰기엔 정답과 너무 비슷한 단어인지
   * (같은 철자, 서로의 유의어, 뜻에 같은 낱말이 있음 — 예: hinder '방해하다' / hamper '방해하다, 저해하다')
   * 이런 단어가 보기에 섞이면 정답이 둘처럼 보이므로 뺀다.
   */
  function meaningTerms(m) {
    return m.replace(/\([^)]*\)/g, ' ').split(/[,;/·~\s]+/).filter(function (t) { return t.length >= 2; });
  }
  function tooSimilar(a, b) {
    var aw = a.word.toLowerCase(), bw = b.word.toLowerCase();
    if (aw === bw || a.meaning === b.meaning) return true;
    function has(list, x) { return list.some(function (s) { return s.toLowerCase() === x; }); }
    if (has(a.synonyms, bw) || has(b.synonyms, aw)) return true;
    var ta = meaningTerms(a.meaning);
    return meaningTerms(b.meaning).some(function (t) { return ta.indexOf(t) !== -1; });
  }

  function buildChoices(items, prevSeen) {
    var used = {}; // 단어 id → 이번 학습에서 보기·문제로 나온 횟수
    // 이번 학습의 정답 단어들은 미리 1회로 센다: 앞 문제의 오답 보기로 나왔다가 뒤에서 문제로 다시 나오는 것을 막음
    items.forEach(function (item) { used[item.id] = 1; });
    items.forEach(function (item) {
      var w = findWord(item.id);
      var candidates = shuffle(WORDS.filter(function (x) { return x.id !== w.id && !tooSimilar(w, x); }));
      candidates.sort(function (a, b) {
        return ((used[a.id] || 0) - (used[b.id] || 0)) ||
          ((prevSeen[a.id] ? 1 : 0) - (prevSeen[b.id] ? 1 : 0)) ||
          ((b.partOfSpeech === w.partOfSpeech) - (a.partOfSpeech === w.partOfSpeech));
      });
      var distractors = candidates.slice(0, CHOICE_COUNT - 1).map(function (x) { return x.id; });
      distractors.forEach(function (id) { used[id] = (used[id] || 0) + 1; });
      item.choices = shuffle(distractors.concat([w.id]));
    });
  }

  /**
   * 객관식 보기 선택 → 정답 공개
   * @returns {boolean|null} 정답 여부 (이미 골랐으면 null)
   */
  function chooseOption(session, wordId) {
    var q = currentQuestion(session);
    if (!q || session.quizType !== 'choice' || session.revealed) return null;
    session.chosenId = Number(wordId);
    session.revealed = true;
    AppStorage.saveSession(session);
    return session.chosenId === q.item.id;
  }

  /** 객관식에서 현재 문제를 맞혔는지 (객관식이 아니거나 고르기 전이면 null) */
  function isChoiceCorrect(session) {
    var q = currentQuestion(session);
    if (!q || session.quizType !== 'choice' || session.chosenId === null) return null;
    return session.chosenId === q.item.id;
  }

  /**
   * 지금 누를 수 있는 평가 목록 (첫 항목이 기본값)
   * 확인 전: 없음 / 자기 채점: 셋 다 / 객관식 맞힘: 알아요·헷갈려요 / 틀림: 몰라요
   */
  function allowedRatings(session) {
    if (!session.revealed) return [];
    var correct = isChoiceCorrect(session);
    if (correct === null) return ['known', 'confused', 'unknown'];
    return correct ? ['known', 'confused'] : ['unknown'];
  }

  /** 현재 문제 {item, word, number, total} (끝났으면 null) */
  function currentQuestion(session) {
    var i = session.results.length;
    if (i >= session.items.length) return null;
    return {
      item: session.items[i],
      word: findWord(session.items[i].id),
      number: i + 1,
      total: session.items.length
    };
  }

  /** 정답 확인 (자기 채점 방식) */
  function showAnswer(session) {
    if (session.finished || session.revealed || session.quizType === 'choice') return session;
    session.revealed = true;
    AppStorage.saveSession(session);
    return session;
  }

  // ---------- 복습 알고리즘 ----------
  /**
   * 다음 복습일 계산
   * @param {'known'|'confused'|'unknown'} rating
   * @param {number} streak 평가를 반영한 뒤의 연속 정답 수
   * @param {boolean} [focus] 집중 단어(자주 틀린 단어)인지
   * @returns {string} 'YYYY-MM-DD'
   *   알아요: 연속 1회 1일, 2회 3일, 3회 7일, 4회 14일, 5회 30일, 6회 60일, 7회 이상 120일 후
   *           집중 단어는 연속 FOCUS_STREAK회까지 1일 후
   *   헷갈려요·몰라요: 1일 후 (몰라요는 같은 학습 끝에서 다시 확인)
   */
  function calculateNextReviewDate(rating, streak, focus) {
    if (rating !== 'known') return addDays(1);
    if (focus && streak <= FOCUS_STREAK) return addDays(1);
    return addDays(INTERVALS[Math.min(Math.max(streak, 1) - 1, INTERVALS.length - 1)]);
  }

  /**
   * 평가에 따라 단어 하나의 학습 상태를 바꾼다 (entry를 직접 수정)
   * - 알아요: correctCount·streak 증가, 연속 MASTER_STREAK회 이상이면 mastered
   * - 헷갈려요: confusedCount 증가, streak 0, learning
   * - 몰라요: wrongCount 증가, streak 0, learning (mastered였어도 되돌림)
   * @returns {object} 수정된 entry
   */
  function updateLearningStatus(e, rating) {
    var now = new Date().toISOString();
    e.lastStudied = now;
    if (rating === 'known') {
      e.correctCount += 1;
      e.streak += 1;
      e.status = e.streak >= MASTER_STREAK ? 'mastered' : 'learning';
    } else {
      if (rating === 'confused') e.confusedCount += 1; else e.wrongCount += 1;
      e.streak = 0;
      e.status = 'learning';
      e.lastWrong = now;
    }
    e.nextReview = calculateNextReviewDate(rating, e.streak, isFocusWord(e));
    return e;
  }

  /**
   * 평가 하나를 학습 상태·일별 기록에 반영하고 저장
   * @param {boolean} isRetry 같은 학습 안에서 다시 푸는 문제면 하루 목표량(새 단어·복습 수)에 세지 않는다
   */
  function applyRating(wordId, rating, isRetry) {
    var progress = AppStorage.loadProgress();
    var e = entryOf(progress, wordId);
    var wasNew = e.status === 'new';
    var word = findWord(wordId);
    progress[String(wordId)] = updateLearningStatus(e, rating);
    AppStorage.saveProgress(progress);

    var history = AppStorage.loadDailyHistory();
    var day = history[dateKey()] || AppStorage.createHistoryEntry();
    day.studied += 1;
    if (rating === 'known') day.correct += 1;
    else if (rating === 'confused') day.confused += 1;
    else day.wrong += 1;
    if (!isRetry) {
      if (wasNew) day.newWords += 1; else day.reviewWords += 1;
      if (wasNew && word && word.category === 'expected') day.expectedWords += 1;
    }
    history[dateKey()] = day;
    AppStorage.saveDailyHistory(history);
    return e;
  }

  /**
   * 같은 학습의 끝에 다시 넣기
   * - 보통 단어: 몰라요를 누르면 1번
   * - 집중 단어: 몰라요를 누르면 다시 나오고, 그 재출제를 푼 뒤 한 번 더 (최대 FOCUS_RETRIES번)
   * 객관식이면 지금까지 이 학습에 나온 단어를 피해 새 보기를 만든다.
   */
  function queueRetry(session, item, rating, focus) {
    var done = session.items.filter(function (i) { return i.type === 'retry' && i.id === item.id; }).length;
    var max = focus ? FOCUS_RETRIES : 1;
    if (done >= max) return;
    if (item.type !== 'retry' && rating !== 'unknown') return; // 첫 출제는 몰라요일 때만
    if (item.type === 'retry' && !focus) return;                // 보통 단어의 재출제는 1번으로 끝
    var retry = { id: item.id, type: 'retry' };
    if (session.quizType === 'choice') {
      var seen = {};
      session.items.forEach(function (i) { (i.choices || []).forEach(function (id) { seen[id] = true; }); });
      buildChoices([retry], seen);
    }
    session.items.push(retry);
  }

  /**
   * 자기 평가 제출 → 학습 상태 저장 → (몰라요면 재출제 예약) → 다음 문제로 이동
   * 정답 확인 전이거나 허용되지 않은 평가면 무시한다.
   * @param {'known'|'confused'|'unknown'} rating
   * @returns {boolean} 다음 문제가 있는지 (false면 마지막 문제였음)
   */
  function submitResult(session, rating) {
    var q = currentQuestion(session);
    if (!q || allowedRatings(session).indexOf(rating) === -1) return !!q;
    var e = applyRating(q.item.id, rating, q.item.type === 'retry');
    session.results.push({ id: q.item.id, rating: rating });
    queueRetry(session, q.item, rating, isFocusWord(e));
    return moveToNextQuestion(session);
  }

  /**
   * 다음 문제로 이동 (현재 문제 번호는 results.length로 정해지므로 확인 상태만 초기화)
   * @returns {boolean} 남은 문제가 있는지
   */
  function moveToNextQuestion(session) {
    session.revealed = false;
    session.chosenId = null;
    AppStorage.saveSession(session);
    return session.results.length < session.items.length;
  }

  /** 학습 종료: 세션을 완료로 표시하고 요약 반환 (중간 종료 포함) */
  function finishQuiz(session) {
    if (!session.finished) {
      session.finished = true;
      session.revealed = false;
      session.finishedAt = new Date().toISOString();
      AppStorage.saveSession(session);
      if (session.results.length) {
        var history = AppStorage.loadDailyHistory();
        var day = history[dateKey()] || AppStorage.createHistoryEntry();
        day.sessions += 1;
        history[dateKey()] = day;
        AppStorage.saveDailyHistory(history);
      }
    }
    return summarize(session);
  }

  /** 세션 요약 */
  function summarize(session) {
    var c = { known: 0, confused: 0, unknown: 0 };
    session.results.forEach(function (r) { c[r.rating] += 1; });
    return {
      source: session.source,
      planned: session.items.length,
      planCount: planCount(session),            // 처음 계획한 문제 수 (다시 확인 문제 제외)
      retryCount: session.items.length - planCount(session),
      done: session.results.length,
      remaining: session.items.length - session.results.length,
      counts: c,
      rate: session.results.length ? Math.round(c.known / session.results.length * 100) : 0,
      // 다시 볼 단어: 한 번이라도 몰라요·헷갈려요였던 단어 (중복 없이, 가장 나빴던 평가로)
      reviewList: (function () {
        var worst = {}, order = [];
        var rank = { known: 0, confused: 1, unknown: 2 };
        session.results.forEach(function (r) {
          if (r.rating === 'known') return;
          if (!(r.id in worst)) order.push(r.id);
          if (!(r.id in worst) || rank[r.rating] > rank[worst[r.id]]) worst[r.id] = r.rating;
        });
        return order.map(function (id) { return { word: findWord(id), rating: worst[id] }; })
          .filter(function (x) { return x.word; });
      })()
    };
  }

  /** 세션 진행 중 평가 수 */
  function sessionCounts(session) { return summarize(session).counts; }

  /** 처음 계획한 문제 수: 다시 확인(retry) 문제는 항상 목록 뒤에 붙으므로 그 앞까지 */
  function planCount(session) {
    return session.items.filter(function (i) { return i.type !== 'retry'; }).length;
  }

  /**
   * 화면에 보여 줄 진행 상황 (전체 수가 늘어나 보이지 않도록 계획 수를 고정)
   * @returns {{phase:'plan'|'retry', number:number, total:number, planDone:number, plan:number, retryLeft:number, percent:number}}
   */
  function progressInfo(session) {
    var plan = planCount(session);
    var done = session.results.length;
    var retryTotal = session.items.length - plan;
    var planDone = Math.min(done, plan);
    var retryDone = Math.max(0, done - plan);
    var inRetry = done >= plan && retryTotal > 0;
    return {
      phase: inRetry ? 'retry' : 'plan',
      number: inRetry ? retryDone + 1 : Math.min(done + 1, plan),
      total: inRetry ? retryTotal : plan,
      planDone: planDone,
      plan: plan,
      retryLeft: retryTotal - retryDone,
      percent: plan ? Math.round(planDone / plan * 100) : 0
    };
  }

  // ---------- 단어 상태 직접 변경 ----------
  function updateEntry(id, fn) {
    var progress = AppStorage.loadProgress();
    var e = entryOf(progress, id);
    fn(e);
    progress[String(id)] = e;
    AppStorage.saveProgress(progress);
    return e;
  }

  /** 북마크 토글 @returns {boolean} 변경 후 값 */
  function toggleBookmark(id) {
    return updateEntry(id, function (e) { e.bookmarked = !e.bookmarked; }).bookmarked;
  }

  /**
   * 암기 완료 상태를 수동으로 바꾼다
   * @param {boolean} [on=true] true: 암기 완료(7일 뒤 복습) / false: 학습 중으로 되돌림(내일 복습, 연속 정답 0)
   * @returns {string} 변경 후 status
   */
  function markAsMastered(id, on) {
    if (on === undefined) on = true;
    return updateEntry(id, function (e) {
      if (on) {
        e.status = 'mastered';
        e.streak = Math.max(e.streak, MASTER_STREAK);
        e.nextReview = calculateNextReviewDate('known', e.streak, isFocusWord(e));
      } else {
        e.status = 'learning';
        e.streak = 0;
        e.nextReview = addDays(1);
      }
    }).status;
  }

  /**
   * 단어 수준을 직접 바꾼다 ('basic': 기초로 보고 학습에서 빼기 / 'exam': 시험 수준으로 학습에 넣기)
   * 데이터 값과 같아지면 개인 설정을 지운다. @returns {string} 바뀐 뒤 수준
   */
  function setWordLevel(id, level) {
    var w = findWord(id);
    return levelOf(w, updateEntry(id, function (e) { e.level = level === w.level ? '' : level; }));
  }

  /** 개인 메모 저장 @returns {string} 저장된 메모 */
  function saveWordNote(id, text) {
    return updateEntry(id, function (e) { e.note = String(text).slice(0, 2000); }).note;
  }

  // ---------- 오답 노트 ----------
  /**
   * 오답 단어 목록 (몰라요·헷갈려요를 누른 적이 있는 단어)
   * @param {boolean} [includeMastered=false] 암기 완료로 바꾼 단어도 포함할지
   * @returns {{word: Word, entry: object}[]}
   */
  function getWrongWords(includeMastered, progress) {
    progress = progress || AppStorage.loadProgress();
    var list = [];
    WORDS.forEach(function (w) {
      var e = progress[String(w.id)];
      if (!e || (e.wrongCount === 0 && e.confusedCount === 0)) return;
      if (!includeMastered && e.status === 'mastered') return;
      list.push({ word: w, entry: e });
    });
    return list;
  }

  /**
   * 오답 목록 정렬 (원본은 바꾸지 않음)
   * @param {'wrongCount'|'recent'|'nextReview'|'alpha'} key
   *   wrongCount 오답 횟수순(몰라요 → 헷갈려요 많은 순) / recent 최근 오답순
   *   nextReview 다음 복습일 빠른 순 / alpha 단어 알파벳순
   */
  function sortWrongWords(list, key) {
    function alpha(a, b) { return a.word.word.localeCompare(b.word.word); }
    function lastWrong(x) { return x.entry.lastWrong || x.entry.lastStudied || ''; }
    var cmp = {
      wrongCount: function (a, b) {
        return (b.entry.wrongCount - a.entry.wrongCount) || (b.entry.confusedCount - a.entry.confusedCount) || alpha(a, b);
      },
      recent: function (a, b) {
        var la = lastWrong(a), lb = lastWrong(b);
        return (la < lb ? 1 : la > lb ? -1 : 0) || alpha(a, b);
      },
      nextReview: function (a, b) {
        var na = a.entry.nextReview || '9999', nb = b.entry.nextReview || '9999';
        return (na < nb ? -1 : na > nb ? 1 : 0) || (b.entry.wrongCount - a.entry.wrongCount) || alpha(a, b);
      },
      alpha: alpha
    }[key] || alpha;
    return list.slice().sort(cmp);
  }

  /** 취약 단어: 아직 암기 완료가 아니고 몰라요·헷갈려요를 합쳐 2번 이상 누른 단어 */
  function isWeak(e) { return e.status !== 'mastered' && (e.wrongCount + e.confusedCount) >= 2; }

  /** 복습 미완료: 복습 예정일이 오늘이거나 지났는데 오늘 아직 평가하지 않은 단어 */
  function isReviewPending(e) { return isDue(e) && !studiedToday(e); }

  // ---------- 단어 검색·필터 ----------
  /**
   * 단어 목록 검색
   * @param {{query?: string, field?: 'all'|'word'|'meaning', grade?: string, difficulty?: string,
   *          category?: string, exam?: string, status?: string, bookmarkedOnly?: boolean}} f  빈 값('')은 '전체'
   * @returns {{word: Word, entry: object}[]} 원래 순서(데이터 순서) 유지
   *   검색어는 대소문자를 무시하고, 영어 검색은 앞부분 일치를 먼저 보여 준다.
   */
  function searchWords(f, progress) {
    progress = progress || AppStorage.loadProgress();
    var q = (f.query || '').trim().toLowerCase();
    var field = f.field || 'all';
    var starts = [], contains = [];
    WORDS.forEach(function (w) {
      var e = entryOf(progress, w.id);
      if (f.grade && w.grade !== f.grade) return;
      if (f.difficulty && w.difficulty !== f.difficulty) return;
      if (/^expected-\d$/.test(f.category || '') && !(w.category === 'expected' && w.sourceCount === +f.category.slice(-1))) return;
      if (f.category && f.category.indexOf('expected-') !== 0 && w.category !== f.category) return;
      if (f.level && levelOf(w, e) !== f.level) return;
      if (f.exam && !w.exams.some(function (x) { return x.replace(/^\d{4}\s+/, '') === f.exam; })) return;
      if (f.status && e.status !== f.status) return;
      if (f.bookmarkedOnly && !e.bookmarked) return;
      var item = { word: w, entry: e };
      if (!q) { starts.push(item); return; }
      var en = w.word.toLowerCase();
      var inWord = field !== 'meaning' && en.indexOf(q) !== -1;
      var inMeaning = field !== 'word' && w.meaning.toLowerCase().indexOf(q) !== -1;
      if (!inWord && !inMeaning) return;
      (inWord && en.indexOf(q) === 0 ? starts : contains).push(item);
    });
    return starts.concat(contains);
  }

  /** 추가 연습 범위별 단어 수 */
  function practiceCounts(settings, progress) {
    var r = { wrong: 0, bookmarked: 0, all: 0 };
    WORDS.forEach(function (w) {
      var e = entryOf(progress, w.id);
      if (isInWrongNote(e)) r.wrong += 1;
      if (e.bookmarked) r.bookmarked += 1;
      if (inPracticeRange(w, e, settings)) r.all += 1;
    });
    return r;
  }

  return {
    ITEM_LABELS: ITEM_LABELS,
    RATING_LABELS: RATING_LABELS,
    dateKey: dateKey,
    daysUntil: daysUntil,
    findWord: findWord,
    entryOf: entryOf,
    levelOf: levelOf,
    setWordLevel: setWordLevel,
    isWeak: isWeak,
    isReviewPending: isReviewPending,
    studiedToday: studiedToday,
    searchWords: searchWords,
    getDueWords: getDueWords,
    getNewWords: getNewWords,
    selectTodayWords: selectTodayWords,
    getActiveSession: getActiveSession,
    getFinishedSession: getFinishedSession,
    closeStaleSession: closeStaleSession,
    startQuiz: startQuiz,
    currentQuestion: currentQuestion,
    showAnswer: showAnswer,
    chooseOption: chooseOption,
    isChoiceCorrect: isChoiceCorrect,
    allowedRatings: allowedRatings,
    submitResult: submitResult,
    finishQuiz: finishQuiz,
    summarize: summarize,
    sessionCounts: sessionCounts,
    planCount: planCount,
    progressInfo: progressInfo,
    calculateNextReviewDate: calculateNextReviewDate,
    isFocusWord: isFocusWord,
    updateLearningStatus: updateLearningStatus,
    getWrongWords: getWrongWords,
    sortWrongWords: sortWrongWords,
    toggleBookmark: toggleBookmark,
    markAsMastered: markAsMastered,
    saveWordNote: saveWordNote,
    practiceCounts: practiceCounts
  };
})();
