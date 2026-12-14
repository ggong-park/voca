/**
 * stats.js — 학습 통계 계산 (전역 객체: Stats)
 *
 * 화면을 그리지 않고 숫자만 계산한다. 화면 표시는 app.js가 맡는다.
 * 의존: VocabData(data.js), AppStorage(storage.js), Study(study.js)
 *
 * 용어
 *  - 오늘 학습 단어: 오늘 한 번 이상 평가한 서로 다른 단어 수
 *  - 오늘 목표: 하루 새 단어·복습 목표 중 오늘 이미 채운 양 + 지금 남은 학습량(오늘의 학습 선정 결과)
 *  - 오늘 정답률: 오늘 평가 중 "알아요" 비율
 *  - 복습 예정(미완료): 복습일이 오늘이거나 지났는데 오늘 아직 평가하지 않은 단어
 *  - 취약 단어: 암기 완료가 아니고 몰라요·헷갈려요를 합쳐 2번 이상 누른 단어
 *  - 연속 학습 일수: 오늘(오늘 아직 안 했으면 어제)부터 거꾸로 하루도 빠짐없이 평가한 날 수
 */
var Stats = (function () {
  var WORDS = VocabData.words;

  /** 날짜 문자열 n일 전 (0 = 오늘) */
  function daysAgoKey(n) {
    var d = new Date();
    d.setDate(d.getDate() - n);
    return Study.dateKey(d);
  }

  function rate(part, total) { return total ? Math.round(part / total * 100) : null; }

  /** 연속 학습 일수 */
  function streakDays(history) {
    var start = (history[daysAgoKey(0)] || {}).studied > 0 ? 0 : 1;
    var n = 0;
    while ((history[daysAgoKey(start + n)] || {}).studied > 0) n += 1;
    return n;
  }

  /**
   * 최근 n일 기록 (오래된 날 → 오늘 순, 기록이 없는 날은 0)
   * @returns {{date:string, studied:number, correct:number, confused:number, wrong:number, newWords:number, reviewWords:number}[]}
   */
  function recentDays(history, n) {
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      var key = daysAgoKey(i);
      var h = history[key] || AppStorage.createHistoryEntry();
      out.push({ date: key, studied: h.studied, correct: h.correct, confused: h.confused, wrong: h.wrong, newWords: h.newWords, reviewWords: h.reviewWords });
    }
    return out;
  }

  /** 기간 요약: 합계·학습한 날·하루 평균(학습한 날 기준) */
  function sumDays(days) {
    var total = 0, active = 0;
    days.forEach(function (d) { total += d.studied; if (d.studied > 0) active += 1; });
    return { total: total, activeDays: active, average: active ? Math.round(total / active) : 0 };
  }

  /** 홈 화면 통계 */
  function home() {
    var settings = AppStorage.loadSettings();
    var progress = AppStorage.loadProgress();
    var history = AppStorage.loadDailyHistory();
    var day = history[Study.dateKey()] || AppStorage.createHistoryEntry();
    var plan = Study.selectTodayWords(settings, progress);

    var studiedToday = 0, reviewPending = 0, totalStudied = 0, mastered = 0, weak = 0;
    WORDS.forEach(function (w) {
      var e = progress[String(w.id)];
      if (!e) return;
      if (Study.studiedToday(e)) studiedToday += 1;
      if (Study.isReviewPending(e)) reviewPending += 1;
      if (e.status !== 'new') totalStudied += 1;
      if (e.status === 'mastered') mastered += 1;
      if (Study.isWeak(e)) weak += 1;
    });

    var doneNew = Math.min(day.newWords, settings.dailyNewWords);
    var doneReview = Math.min(day.reviewWords, settings.dailyReviewWords);
    return {
      examDate: settings.examDate,
      daysLeft: Study.daysUntil(settings.examDate),          // null: 시험일 미설정
      studiedToday: studiedToday,
      goal: doneNew + doneReview + plan.items.length,
      goalNew: doneNew + plan.counts.new,
      goalReview: doneReview + plan.counts.review,
      answeredToday: day.studied,
      accuracyToday: rate(day.correct, day.studied),          // null: 오늘 평가 없음
      remaining: plan.items.length,
      reviewPending: reviewPending,
      totalStudied: totalStudied,
      totalWords: WORDS.length,
      mastered: mastered,
      weak: weak,
      streak: streakDays(history),
      plan: plan
    };
  }

  /**
   * 그룹별 학습 현황
   * @param {'grade'|'difficulty'|'category'} field
   * @returns {{key:string, total:number, new:number, learning:number, mastered:number}[]} enums 순서
   */
  function byGroup(field, progress) {
    var rows = {};
    VocabData.enums[field].forEach(function (k) { rows[k] = { key: k, total: 0, new: 0, learning: 0, mastered: 0 }; });
    WORDS.forEach(function (w) {
      var r = rows[w[field]];
      r.total += 1;
      r[Study.entryOf(progress, w.id).status] += 1;
    });
    return VocabData.enums[field].map(function (k) { return rows[k]; }).filter(function (r) { return r.total > 0; });
  }

  /** 통계 화면 */
  function overview() {
    var progress = AppStorage.loadProgress();
    var history = AppStorage.loadDailyHistory();
    var known = 0, confused = 0, unknown = 0, reviewPending = 0, overdue = 0, weak = [];
    var today = Study.dateKey();
    WORDS.forEach(function (w) {
      var e = progress[String(w.id)];
      if (!e) return;
      known += e.correctCount;
      confused += e.confusedCount;
      unknown += e.wrongCount;
      if (Study.isReviewPending(e)) {
        reviewPending += 1;
        if (e.nextReview < today) overdue += 1;
      }
      if (e.wrongCount + e.confusedCount > 0) weak.push({ word: w, entry: e });
    });
    var total = known + confused + unknown;
    weak.sort(function (a, b) {
      return (b.entry.wrongCount - a.entry.wrongCount) || (b.entry.confusedCount - a.entry.confusedCount) ||
        a.word.word.localeCompare(b.word.word);
    });
    var last7 = recentDays(history, 7), last30 = recentDays(history, 30);
    return {
      last7: last7, sum7: sumDays(last7),
      last30: last30, sum30: sumDays(last30),
      answers: { total: total, known: known, confused: confused, unknown: unknown, accuracy: rate(known, total) },
      grade: byGroup('grade', progress),
      difficulty: byGroup('difficulty', progress),
      category: byGroup('category', progress),
      mostWrong: weak.slice(0, 10),
      reviewPending: reviewPending,
      overdue: overdue,
      streak: streakDays(history)
    };
  }

  return { home: home, overview: overview, streakDays: streakDays, recentDays: recentDays };
})();
