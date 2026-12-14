/**
 * app.js — 화면 전환(SPA), 화면 렌더링, 이벤트 연결
 *
 * 화면 ID: 'home' | 'setup' | 'quiz' | 'result' | 'wrong' | 'words' | 'stats'
 * 각 화면은 index.html의 <section data-screen="..."> 하나에 대응한다.
 * 화면에 들어갈 때마다 renderers[화면ID]()가 저장소에서 최신 데이터를 읽어 다시 그린다.
 *
 * 역할 분리
 *  - 단어 데이터: data.js (VocabData)      - 저장: storage.js (AppStorage)
 *  - 학습 규칙:   study.js (Study)         - 통계 계산: stats.js (Stats)
 *  - 이 파일은 화면만 다루며 전역 변수를 만들지 않는다 (즉시 실행 함수 안에 모두 둠).
 *
 * 학습 진행 상태는 모두 localStorage(gmvocab:session)에 있으므로,
 * 새로고침하면 마지막으로 보던 화면(sessionStorage)과 진행 중인 문제를 그대로 복원한다.
 */
(function () {
  'use strict';

  var SCREEN_KEY = 'gmvocab:screen'; // 탭별 마지막 화면 (sessionStorage)
  var SCREENS = ['home', 'setup', 'quiz', 'result', 'wrong', 'words', 'stats'];
  var PAGE = 50;                      // 오답 노트·단어장 목록을 한 번에 그리는 개수
  var MAX_BACKUP_BYTES = 20 * 1024 * 1024;
  var WORDS = VocabData.words;

  // ---------- 화면 상태 ----------
  var state = {
    screen: 'home',
    session: null,      // 진행 중인 학습 세션 (변경할 때마다 Study 함수가 저장)
    aidsOpen: false,    // 퀴즈 화면의 암기 도움 펼침 여부 (문제마다 설정값으로 초기화)
    wrongLimit: PAGE,   // 오답 노트에 현재 그린 개수
    wordsLimit: PAGE    // 단어장에 현재 그린 개수
  };

  /** 화면 표시용 라벨 */
  var LABEL = {
    status: { new: '새 단어', learning: '학습 중', mastered: '암기 완료' },
    difficulty: { easy: '쉬움', hard: '어려움' },
    level: { exam: '시험 수준', basic: '기초 단어' },
    category: { choice: '선택지 어휘', hard: '어려운 단어', basic: '기본 단어', expected: '예상 어휘' },
    grade: { A: 'A등급', B: 'B등급', C: 'C등급', D: '예상 어휘' },
    source: { today: '오늘의 학습', wrong: '오답 노트 연습', bookmarked: '북마크 연습', all: '설정 범위 전체 연습' }
  };
  var RATING_KEYS = { '1': 'known', '2': 'confused', '3': 'unknown' };
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  // ---------- 유틸 ----------
  function $(id) { return document.getElementById(id); }

  /** 요소 생성 (텍스트는 textContent로 넣어 HTML 주입 방지) */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /** type="button" 버튼 생성 */
  function button(className, text, onClick) {
    var b = el('button', className, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function pctText(n) { return n === null ? '-' : n + '%'; }

  /** 현재 시각 'HH:MM:SS' */
  function timeText() {
    var d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (n) { return n < 10 ? '0' + n : n; }).join(':');
  }

  /** 날짜 표시 'YYYY-MM-DD' (ISO·빈 값 처리) */
  function shortDate(v) {
    if (!v) return '-';
    return v.length > 10 ? Study.dateKey(new Date(v)) : v;
  }

  /** 연속 입력을 묶어 마지막 한 번만 실행 */
  function debounce(fn, ms) {
    var t = null;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  /** <dl>에 [제목, 내용] 목록을 채운다 (내용이 빈 항목은 건너뜀) */
  function fillInfoList(dl, rows) {
    dl.innerHTML = '';
    rows.forEach(function (row) {
      if (!row[1]) return;
      dl.appendChild(el('dt', null, row[0]));
      dl.appendChild(el('dd', null, row[1]));
    });
  }

  /** 표에 '빈 상태' 한 줄 */
  function emptyRow(tbody, cols, text) {
    var tr = el('tr');
    var td = el('td', 'empty', text);
    td.colSpan = cols;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function emptyItem(text) { return el('li', 'empty', text); }

  /** 이유·해결 방법 상자 채우기 */
  function fillEmptyBox(prefix, info) {
    $(prefix + '-empty').hidden = !info;
    if (!info) return;
    $(prefix + '-empty-title').textContent = info.title;
    $(prefix + '-empty-detail').textContent = info.detail;
    $(prefix + '-empty-fix').textContent = info.fix;
  }

  function ddayText(examDate) {
    var d = Study.daysUntil(examDate);
    if (d === null) return '시험일 미설정';
    if (d > 0) return 'D-' + d;
    if (d === 0) return 'D-DAY';
    return '시험 종료 (D+' + (-d) + ')';
  }

  /** '2018 서울시 9급' 목록 → '서울시 9급 2016·2018 / 국가직 9급 2020' (시험 종류별로 묶음) */
  function formatExams(exams) {
    var groups = {}, order = [];
    exams.forEach(function (x) {
      var m = /^(\d{4})\s+(.+)$/.exec(x);
      var name = m ? m[2] : x, year = m ? m[1] : '';
      if (!groups[name]) { groups[name] = []; order.push(name); }
      if (year) groups[name].push(year);
    });
    return order.map(function (n) { return n + (groups[n].length ? ' ' + groups[n].join('·') : ''); }).join(' / ');
  }

  // ---------- 알림 ----------
  /**
   * 화면 상단 알림 표시
   * @param {string} message
   * @param {'error'|'info'} type  info는 6초 뒤 자동으로 닫히고, error는 직접 닫을 때까지 남는다
   */
  function showAlert(message, type) {
    type = type || 'error';
    var box = $('app-alert');
    var item = el('div', 'alert-item ' + type);
    item.setAttribute('role', type === 'error' ? 'alert' : 'status');
    item.appendChild(el('span', null, (type === 'error' ? '⚠ ' : '✓ ') + message));
    function remove() {
      if (item.parentNode) item.parentNode.removeChild(item);
      if (!box.children.length) box.hidden = true;
    }
    item.appendChild(button('alert-close', '닫기', remove));
    box.appendChild(item);
    box.hidden = false;
    if (type === 'info') setTimeout(remove, 6000);
  }

  /** 데이터 관리 카드의 결과 문구 */
  function setDataMessage(text, ok) {
    var m = $('data-message');
    m.textContent = text ? (ok ? '✓ ' : '⚠ ') + text : '';
    m.className = 'data-message' + (text ? (ok ? ' ok' : ' error') : '');
  }

  // ---------- 화면 전환 ----------
  /**
   * 화면 전환: 해당 section만 보이고 렌더러 호출
   * - 퀴즈: 진행 중인 세션이 없으면 홈으로
   * - 결과: 끝낸 세션이 없으면 홈으로
   * 퀴즈 화면을 떠나도 학습은 끝나지 않는다 (홈의 "이어서 학습하기"로 돌아올 수 있음).
   */
  function showScreen(name) {
    if (SCREENS.indexOf(name) === -1) name = 'home';
    if (name === 'quiz') {
      state.session = state.session || Study.getActiveSession();
      if (!state.session) name = 'home';
    }
    if (name === 'result' && !Study.getFinishedSession()) name = 'home';

    if (name === 'wrong' && state.screen !== 'wrong') state.wrongLimit = PAGE;
    if (name === 'words' && state.screen !== 'words') state.wordsLimit = PAGE;
    if (name === 'stats' && state.screen !== 'stats') setDataMessage('');
    state.screen = name;
    try { window.sessionStorage.setItem(SCREEN_KEY, name); } catch (e) { /* 무시 */ }

    document.querySelectorAll('.screen').forEach(function (s) {
      s.classList.toggle('active', s.dataset.screen === name);
    });
    var navKey = (name === 'quiz' || name === 'result') ? 'setup' : name;
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      var on = b.dataset.nav === navKey;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });

    renderers[name]();
    window.scrollTo(0, 0);
  }

  // ---------- 공용 조각 ----------
  /** 결과 화면의 단어 줄 */
  function wordItem(word, extra) {
    var li = el('li', 'word-item');
    var main = el('div', 'word-main');
    main.appendChild(el('strong', 'word-en', word.word));
    main.appendChild(el('span', 'word-pos muted', word.partOfSpeech));
    main.appendChild(el('span', 'word-ko', word.meaning));
    li.appendChild(main);
    if (extra) li.appendChild(extra);
    return li;
  }

  /** 북마크 버튼 모양 (★/☆ 기호 + 글자로 상태 표시) */
  function paintBookmark(btn, on) {
    btn.textContent = on ? '★ 북마크됨' : '☆ 북마크';
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  /** 수준 버튼 모양: 기초 단어면 "학습에 넣기", 아니면 "너무 쉬워요 · 빼기" */
  function paintLevel(btn, level) {
    var basic = level === 'basic';
    btn.textContent = basic ? '↩ 학습에 다시 넣기' : '너무 쉬워요 · 학습에서 빼기';
    btn.classList.toggle('on', basic);
    btn.setAttribute('aria-pressed', basic ? 'true' : 'false');
  }

  /**
   * 암기 도움 영역 그리기 (퀴즈·오답 노트·단어장 공용)
   * 구분: 어근 분석, 유의어·반의어, 장면 연상, 발음 연상, 말장난식 연상, 기출 문맥
   * 비어 있는 구분은 건너뛰고, 연상법이 하나도 없으면 안내 문구를 보여 준다.
   * 핵심 연상(hook, 한 줄)이 있으면 맨 위에 크게 보여 주고, 어근·장면·발음·말장난 연상은 '자세히' 안에 접어 둔다.
   */
  function renderMnemonic(w, container) {
    container.innerHTML = '';
    container.appendChild(el('p', 'aids-disclaimer',
      '연상법은 실제 뜻을 대체하는 정보가 아니라 기억을 돕는 보조 장치예요. 뜻은 위의 정답과 기출 문맥을 기준으로 확인하세요.'));

    var relation = [];
    if (w.synonyms.length) relation.push('유의어 = ' + w.synonyms.join(', '));
    if (w.antonyms.length) relation.push('반의어 ↔ ' + w.antonyms.join(', '));
    var sections = [
      ['root', '어근 분석', w.etymology],
      ['relation', '유의어·반의어', relation.join('\n')],
      ['scene', '장면 연상', w.scene],
      ['sound', '발음 연상', w.soundAlike],
      ['pun', '말장난식 연상', w.mnemonic]
    ];
    var shown = 0;
    var target = container;
    if (w.hook) {
      var hook = el('div', 'aid-hook');
      var hh = el('h4', null, '핵심 연상 ');
      hh.appendChild(el('span', 'aid-ai', 'AI 작성'));
      hook.appendChild(hh);
      hook.appendChild(el('p', 'aid-hook-text', w.hook));
      container.appendChild(hook);
      shown += 1;
      if (relation.length) {
        var rel = el('div', 'aid-section aid-relation');
        rel.appendChild(el('h4', null, '유의어·반의어'));
        rel.appendChild(el('p', null, relation.join('\n')));
        container.appendChild(rel);
      }
      sections = sections.filter(function (s) { return s[0] !== 'relation' && s[2]; });
      if (sections.length) {
        target = el('details', 'aids-more');
        target.appendChild(el('summary', null, '자세한 연상 보기 (' + sections.map(function (s) { return s[1].replace(' 연상', '').replace(' 분석', ''); }).join('·') + ')'));
        container.appendChild(target);
      }
    }
    sections.forEach(function (s) {
      if (!s[2]) return;
      var box = el('div', 'aid-section aid-' + s[0]);
      box.appendChild(el('h4', null, s[1]));
      box.appendChild(el('p', null, s[2]));
      target.appendChild(box);
      shown += 1;
    });
    if (w.recallTip) {
      container.appendChild(el('p', 'aid-tip', '📌 ' + w.recallTip + ' — 출제 시험과 뜻을 소리 내어 읽고, 가린 뒤 떠올려 보세요.'));
    } else if (shown === 0) {
      container.appendChild(el('p', 'aid-tip', '이 단어에는 등록된 연상법이 없어요. 뜻을 소리 내어 읽고, 영어→뜻·뜻→영어 두 방향으로 떠올려 보세요.'));
    }

    // 기출 문맥: 예문이 있으면 예문, 없으면 출제 시험 요약
    var ctx = el('div', 'aid-section aid-context');
    ctx.appendChild(el('h4', null, '기출 문맥'));
    if (w.example) ctx.appendChild(el('p', 'aid-example', w.example));
    if (w.category === 'expected') renderExpectedSources(ctx, w);
    else ctx.appendChild(el('p', 'muted small', formatExams(w.exams) + ' · 총 ' + w.totalFrequency + '회 (서울시 ' + w.seoulFrequency + '회)' +
        (w.example ? '' : ' · 기출 원문 문장은 아직 데이터에 없어요')));
    container.appendChild(ctx);
  }

  /**
   * 예상 어휘의 출제 확인 정보: 확인된 시험 목록 + 대표 문제 문맥(출처 링크)
   * 출처: 공기출(0gichul.com)에 공개된 공무원 영어 기출 문제 본문 (tools/verify-expected.js)
   */
  function renderExpectedSources(ctx, w) {
    if (!w.verified) {
      ctx.appendChild(el('p', 'muted small', '출제 미확인 — 공개된 공무원 영어 기출(2007~2026, 169회분)에서 찾지 못한 단어예요. AI가 고른 예상 어휘라 출처가 없어요.'));
      return;
    }
    ctx.appendChild(el('p', 'muted small', (w.sourceCount >= 2 ? '✓✓ 2개 출처로 확인' : '✓ 출처 1개로 확인 (교차 확인 안 됨)') +
      ' — 다른 공무원 영어 시험 출제: ' + formatExams(w.exams) + ' (' + w.exams.length + '회)'));
    var ul = el('ul', 'source-list');
    w.sources.forEach(function (s) {
      var li = el('li', 'source-item');
      var a = el('a', 'source-link', s.exam + ' 문제 보기 ↗');
      a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      li.appendChild(a);
      li.appendChild(el('p', 'aid-example small', s.context));
      ul.appendChild(li);
    });
    ctx.appendChild(ul);
    if (w.second.length) {
      var p2 = el('p', 'muted small', '2차 출처(같은 시험을 다른 자료로 확인): ');
      w.second.forEach(function (s, i) {
        var a2 = el('a', 'source-link', s.exam + ' · ' + s.source + ' ↗');
        a2.href = s.url; a2.target = '_blank'; a2.rel = 'noopener noreferrer';
        if (i) p2.appendChild(document.createTextNode(' / '));
        p2.appendChild(a2);
      });
      ctx.appendChild(p2);
    } else {
      ctx.appendChild(el('p', 'muted small', '2차 출처 없음 — 킨즈·국회 공식 자료에 같은 시험이 없거나, 지문이 이미지라 대조하지 못했어요.'));
    }
    ctx.appendChild(el('p', 'muted small', '1차 출처: 공기출(0gichul.com)에 공개된 기출 문제 본문. 보기로만 나온 경우도 포함해요. 이번 시험 목록(서울시·지방직·국가직 9급 기출 3,676개)에는 없던 단어예요.'));
  }

  /** '암기 도움 보기' 버튼과 영역의 표시 상태를 맞춘다 */
  function renderAidsToggle(btn, panel, w, open) {
    btn.textContent = open ? '💡 암기 도움 숨기기' : '💡 암기 도움 보기';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    panel.hidden = !open;
    if (open) renderMnemonic(w, panel); else panel.innerHTML = '';
  }

  /**
   * 단어 카드 (오답 노트·단어장 공용)
   * - 북마크 추가/삭제, 암기 완료 ↔ 학습 중 전환, 암기 도움 보기, 개인 메모 저장
   * @param {Word} w
   * @param {object} e 학습 기록
   * @param {{memoOpen: boolean, onChange: function}} opt
   *   memoOpen: 메모 입력란을 처음부터 보일지 (false면 메모가 있을 때만 보이고 버튼으로 열기)
   *   onChange: 암기 완료 상태가 바뀐 뒤 목록을 다시 그리는 함수
   */
  function wordCard(w, e, opt) {
    var li = el('li', 'wrong-item' + (e.status === 'mastered' ? ' is-mastered' : ''));

    var head = el('div', 'wrong-head');
    head.appendChild(el('strong', 'word-en', w.word));
    head.appendChild(el('span', 'word-pos muted', w.partOfSpeech));
    head.appendChild(el('span', 'word-ko', w.meaning));
    head.appendChild(el('span', 'status status-' + e.status, LABEL.status[e.status]));
    li.appendChild(head);

    var meta = w.category === 'expected'
      ? [LABEL.category.expected + (w.sourceCount >= 2 ? ' · 출제 확인(출처 2개)' : w.verified ? ' · 출제 확인(출처 1개)' : ' · 출제 미확인'), LABEL.difficulty[w.difficulty]]
      : [LABEL.grade[w.grade], LABEL.category[w.category], LABEL.difficulty[w.difficulty], '기출 ' + w.totalFrequency + '회'];
    if (e.status !== 'new') {
      meta.push('알아요 ' + e.correctCount, '헷갈려요 ' + e.confusedCount, '몰라요 ' + e.wrongCount, '연속 정답 ' + e.streak);
      if (e.lastWrong) meta.push('최근 오답 ' + shortDate(e.lastWrong));
      meta.push('다음 복습 ' + shortDate(e.nextReview));
    }
    var level = Study.levelOf(w, e);
    if (level === 'basic') meta.unshift(LABEL.level.basic + (e.level ? ' (직접 뺌)' : '') + (AppStorage.loadSettings().includeBasic ? '' : Study.isFocusWord(e) ? ' · 자주 틀려서 계속 나옴' : ' · 학습에서 빠짐'));
    li.appendChild(el('p', 'wrong-meta muted small', meta.join(' · ')));

    var actions = el('div', 'wrong-actions');
    var bm = button('btn btn-small bookmark-btn', '', function () { paintBookmark(bm, Study.toggleBookmark(w.id)); });
    bm.setAttribute('aria-label', w.word + ' 북마크');
    paintBookmark(bm, e.bookmarked);

    var mastered = e.status === 'mastered';
    var ms = button('btn btn-small', mastered ? '학습 중으로 되돌리기' : '✓ 암기 완료로 표시', function () {
      Study.markAsMastered(w.id, !mastered);
      showAlert('"' + w.word + '"을(를) ' + (mastered ? '학습 중으로 되돌렸어요.' : '암기 완료로 표시했어요.'), 'info');
      opt.onChange();
    });

    var aidsPanel = el('div', 'aids');
    var aidsOpen = false;
    var aidsBtn = button('btn btn-small aids-toggle', '', function () {
      aidsOpen = !aidsOpen;
      renderAidsToggle(aidsBtn, aidsPanel, w, aidsOpen);
    });
    renderAidsToggle(aidsBtn, aidsPanel, w, false);

    // 개인 메모: 저장 버튼 또는 입력란을 벗어나면 저장
    var memo = el('div', 'memo');
    var area = el('textarea', 'note-input');
    area.rows = 2;
    area.maxLength = 2000;
    area.placeholder = '나만의 메모 (예: 헷갈리는 단어, 외우는 방법)';
    area.value = e.note;
    area.setAttribute('aria-label', w.word + ' 메모');
    var status = el('span', 'muted small memo-status');
    status.setAttribute('role', 'status');
    var lastSaved = e.note;
    function saveMemo() {
      if (area.value === lastSaved) { status.textContent = '변경 사항 없음'; return; }
      lastSaved = Study.saveWordNote(w.id, area.value);
      status.textContent = '저장됨 ✓ ' + timeText();
    }
    area.addEventListener('change', saveMemo);
    memo.appendChild(area);
    var row = el('div', 'memo-row');
    row.appendChild(button('btn btn-small', '메모 저장', saveMemo));
    row.appendChild(status);
    memo.appendChild(row);
    memo.hidden = !opt.memoOpen && !e.note;

    var lv = button('btn btn-small level-btn', '', function () {
      var next = Study.setWordLevel(w.id, level === 'basic' ? 'exam' : 'basic');
      showAlert('"' + w.word + '"을(를) ' + (next === 'basic' ? '기초 단어로 보고 학습에서 뺐어요.' : '학습에 다시 넣었어요.'), 'info');
      opt.onChange();
    });
    paintLevel(lv, level);

    actions.appendChild(bm);
    actions.appendChild(ms);
    actions.appendChild(lv);
    actions.appendChild(aidsBtn);
    if (memo.hidden) {
      var memoBtn = button('btn btn-small', '📝 메모 쓰기', function () {
        memo.hidden = false;
        actions.removeChild(memoBtn);
        area.focus();
      });
      actions.appendChild(memoBtn);
    }
    li.appendChild(actions);
    li.appendChild(aidsPanel);
    li.appendChild(memo);
    return li;
  }

  // ---------- 막대그래프 (CSS) ----------
  /**
   * 날짜별 세로 막대그래프
   * 막대마다 마우스를 올리거나 키보드로 포커스하면 날짜·평가 수가 말풍선으로 나온다.
   * @param {HTMLElement} box
   * @param {{date:string, studied:number, correct:number, confused:number, wrong:number}[]} days 오래된 날 → 오늘
   * @param {boolean} showValues 막대 위에 숫자 표시 (7일 그래프)
   */
  function renderColumnChart(box, days, showValues) {
    box.innerHTML = '';
    var max = Math.max.apply(null, days.map(function (d) { return d.studied; }));
    box.setAttribute('role', 'group');
    if (max === 0) {
      box.appendChild(el('p', 'chart-empty', '이 기간에는 아직 학습 기록이 없어요. 학습을 시작하면 막대가 채워집니다.'));
    }
    var today = Study.dateKey();
    days.forEach(function (d, i) {
      var dt = new Date(d.date + 'T00:00:00');
      var label = (dt.getMonth() + 1) + '/' + dt.getDate();
      var tip = label + '(' + WEEKDAYS[dt.getDay()] + ') 평가 ' + d.studied + '회' +
        (d.studied ? ' · 알아요 ' + d.correct + ' · 헷갈려요 ' + d.confused + ' · 몰라요 ' + d.wrong : '');
      var col = el('div', 'col' + (d.date === today ? ' is-today' : ''));
      col.tabIndex = 0;
      col.setAttribute('aria-label', tip);
      col.dataset.tip = tip;
      var area = el('div', 'col-area');
      if (showValues && d.studied > 0) area.appendChild(el('span', 'col-value', String(d.studied)));
      var bar = el('div', 'col-bar');
      bar.style.height = max ? Math.max(d.studied ? 3 : 0, d.studied / max * 100) + '%' : '0';
      area.appendChild(bar);
      col.appendChild(area);
      // 30일 그래프는 5일 간격 + 오늘만 날짜 표시
      var showLabel = showValues || d.date === today || (days.length - 1 - i) % 5 === 0;
      col.appendChild(el('span', 'col-label', showLabel ? (showValues ? WEEKDAYS[dt.getDay()] + ' ' + dt.getDate() : label) : ''));
      box.appendChild(col);
    });
  }

  /**
   * 그룹별 가로 누적 막대 (암기 완료 · 학습 중 · 아직 안 봄)
   * 숫자는 막대 옆 글자로 함께 보여 색만으로 구분하지 않는다.
   */
  function renderGroupBars(box, rows, labels) {
    box.innerHTML = '';
    rows.forEach(function (r) {
      var row = el('div', 'gbar-row');
      row.appendChild(el('span', 'gbar-name', labels[r.key]));
      var track = el('div', 'gbar-track');
      track.setAttribute('role', 'img');
      var done = r.total ? Math.round((r.mastered + r.learning) / r.total * 100) : 0;
      track.setAttribute('aria-label', labels[r.key] + ': 전체 ' + r.total + '개 중 암기 완료 ' + r.mastered + ', 학습 중 ' + r.learning + ', 아직 안 봄 ' + r.new);
      [['mastered', r.mastered], ['learning', r.learning]].forEach(function (s) {
        if (!s[1]) return;
        var seg = el('div', 'gbar-seg seg-' + s[0]);
        seg.style.width = (s[1] / r.total * 100) + '%';
        seg.title = LABEL.status[s[0]] + ' ' + s[1] + '개';
        track.appendChild(seg);
      });
      row.appendChild(track);
      row.appendChild(el('span', 'gbar-num small',
        '완료 ' + r.mastered + ' · 학습 중 ' + r.learning + ' / 전체 ' + r.total + ' (' + done + '% 학습)'));
      box.appendChild(row);
    });
  }

  // ---------- 화면별 렌더러 ----------
  var renderers = {
    /** 홈: D-day, 오늘의 학습(이어하기 / 선정 결과 / 없을 때 이유), 오늘·누적 통계 */
    home: function () {
      var st = Stats.home();
      var plan = st.plan;

      $('home-dday').textContent = ddayText(st.examDate);
      $('home-exam-date').textContent = st.examDate ? '시험일 ' + st.examDate : '학습 설정에서 시험일을 입력하세요';

      var active = Study.getActiveSession();
      $('home-resume').hidden = !active;
      $('home-plan').hidden = true;
      fillEmptyBox('home', null);
      if (active) {
        var rp = Study.progressInfo(active);
        $('home-resume-progress').textContent = LABEL.source[active.source] + ' ' + rp.planDone + ' / ' + rp.plan + ' 완료' +
          (rp.retryLeft ? ' · 다시 확인 ' + rp.retryLeft + '개 남음' : '');
        $('home-resume-bar').style.width = rp.percent + '%';
      } else if (plan.items.length) {
        $('home-plan').hidden = false;
        $('home-plan-review').textContent = plan.counts.review;
        $('home-plan-new').textContent = plan.counts.new + '개' + (plan.counts.expected ? ' (예상 어휘 ' + plan.counts.expected + '개 포함)' : '');
        $('home-plan-total').textContent = plan.items.length;
        var notes = $('home-plan-notes');
        notes.innerHTML = '';
        plan.notes.forEach(function (n) { notes.appendChild(el('li', null, n)); });
      } else {
        fillEmptyBox('home', plan.empty);
      }

      // 오늘 현황
      var goalDone = st.goal - st.remaining;
      var goalPct = st.goal ? Math.round(goalDone / st.goal * 100) : 0;
      $('home-goal-fill').style.width = goalPct + '%';
      $('home-goal-meter').setAttribute('aria-label', '오늘 목표 진행률 ' + goalPct + '%');
      $('home-goal-text').textContent = st.goal ? '목표 ' + st.goal + '개 중 ' + goalDone + '개 완료 (' + goalPct + '%)' : '오늘 목표 없음';
      $('home-studied').textContent = st.studiedToday;
      $('home-studied-sub').textContent = '평가 ' + st.answeredToday + '회';
      $('home-goal').textContent = st.goal;
      $('home-goal-sub').textContent = '새 단어 ' + st.goalNew + ' · 복습 ' + st.goalReview;
      $('home-accuracy').textContent = pctText(st.accuracyToday);
      $('home-accuracy-sub').textContent = st.answeredToday ? '"알아요" 비율' : '오늘 평가 없음';
      $('home-remaining').textContent = st.remaining;
      $('home-due').textContent = st.reviewPending;

      // 누적 현황
      $('home-total-studied').textContent = st.totalStudied;
      $('home-total-sub').textContent = '전체 ' + st.totalWords + '개 중 ' + Math.round(st.totalStudied / Math.max(1, st.totalWords) * 100) + '%';
      $('home-mastered').textContent = st.mastered;
      $('home-weak').textContent = st.weak;
      $('home-streak').textContent = st.streak + '일';
      $('home-streak-sub').textContent = st.studiedToday ? '오늘 포함' : st.streak ? '오늘 학습하면 ' + (st.streak + 1) + '일' : '오늘 시작해 보세요';
      $('home-data-source').textContent = VocabData.source.label + ' ' + (WORDS.length - VocabData.expectedCount) + '개' +
        (VocabData.expectedCount ? ' + 예상 어휘 ' + VocabData.expectedCount + '개 (출처 2개 확인 ' + VocabData.expectedTwoSourceCount + '개)' : '');
    },

    /** 학습 설정: 저장된 설정을 폼에 채우고 학습 범위별 단어 수 표시 */
    setup: function () {
      fillSettingsForm(AppStorage.loadSettings());
      renderQuizForm();
      $('settings-message').textContent = '';
      fillEmptyBox('quiz', null);
    },

    /** 퀴즈: 현재 문제 한 개 */
    quiz: function () {
      var s = state.session;
      var q = Study.currentQuestion(s);
      if (!q) { finishStudy(); return; }
      var w = q.word;
      var en2ko = s.direction === 'en2ko';
      // 진행 상황: 처음 계획한 수를 고정하고, 틀린 단어 다시 확인은 따로 센다 (평가 개수는 결과 화면에서)
      var pi = Study.progressInfo(s);
      $('quiz-number').textContent = (pi.phase === 'retry' ? '다시 확인 ' : '') + pi.number;
      $('quiz-total').textContent = pi.total;
      $('quiz-tally').textContent = pi.phase === 'retry'
        ? '계획한 ' + pi.plan + '문제 완료'
        : (pi.retryLeft ? '다시 확인할 단어 ' + pi.retryLeft + '개' : '');
      $('quiz-progress-bar').style.width = pi.percent + '%';
      $('quiz-progress').setAttribute('aria-valuenow', pi.percent);

      var tag = $('quiz-tag');
      tag.textContent = Study.ITEM_LABELS[q.item.type];
      tag.className = 'tag tag-' + q.item.type;
      var qe = Study.entryOf(AppStorage.loadProgress(), w.id);
      paintBookmark($('quiz-bookmark'), qe.bookmarked);
      paintLevel($('quiz-level'), Study.levelOf(w, qe));

      $('quiz-label').textContent = s.quizType === 'choice'
        ? (en2ko ? '알맞은 뜻을 고르세요' : '알맞은 영어 단어를 고르세요')
        : (en2ko ? '이 단어의 뜻을 떠올려 보세요' : '이 뜻에 해당하는 영어 단어를 떠올려 보세요');
      $('quiz-question').textContent = en2ko ? w.word : w.meaning;
      $('quiz-question').classList.toggle('ko', !en2ko);
      document.querySelector('.quiz-card').classList.toggle('mode-choice', s.quizType === 'choice');
      $('quiz-hint').textContent = w.partOfSpeech;

      state.aidsOpen = AppStorage.loadSettings().showMnemonic; // 기본: 숨김
      renderAnswer(s.revealed);
    },

    /** 결과: 마지막으로 끝낸 세션 요약 */
    result: function () {
      var r = Study.summarize(Study.getFinishedSession());
      $('result-title').textContent = r.remaining > 0 ? '학습을 중간에 종료했어요' : '학습 완료!';
      var desc = LABEL.source[r.source] + ' · 계획 ' + r.planCount + '개' + (r.retryCount ? ' + 다시 확인 ' + r.retryCount + '개' : '') + ' 중 ' + r.done + '개 평가';
      if (r.remaining > 0 && r.source === 'today') desc += ' · 남은 ' + r.remaining + '개는 다음 "오늘의 학습"에서 다시 선정됩니다.';
      $('result-desc').textContent = desc;
      $('result-done').textContent = r.done;
      $('result-known').textContent = r.counts.known;
      $('result-confused').textContent = r.counts.confused;
      $('result-unknown').textContent = r.counts.unknown;

      var list = $('result-review-list');
      list.innerHTML = '';
      if (r.done === 0) list.appendChild(emptyItem('평가한 단어가 없습니다.'));
      else if (r.reviewList.length === 0) list.appendChild(emptyItem('모두 "알아요"였어요!'));
      r.reviewList.forEach(function (x) {
        list.appendChild(wordItem(x.word, el('span', 'tag tag-rating-' + x.rating, Study.RATING_LABELS[x.rating])));
      });

      var plan = Study.selectTodayWords();
      var btn = $('result-continue');
      btn.disabled = plan.items.length === 0;
      btn.textContent = plan.items.length ? '오늘의 학습 계속하기 (' + plan.items.length + '개)' : '오늘 학습할 단어 없음';
    },

    /** 오답 노트: 정렬·암기 완료 포함 여부에 따라 목록을 그린다 (50개씩 더 보기) */
    wrong: function () {
      var progress = AppStorage.loadProgress();
      var includeMastered = $('wrong-include-mastered').checked;
      var list = Study.sortWrongWords(Study.getWrongWords(includeMastered, progress), $('wrong-sort').value);
      var activeCount = Study.getWrongWords(false, progress).length;

      $('wrong-count-text').textContent = activeCount + '개' + (includeMastered ? ' (암기 완료 포함 ' + list.length + '개)' : '');
      var ul = $('wrong-list');
      ul.innerHTML = '';
      if (list.length === 0) {
        ul.appendChild(emptyItem('오답 노트가 비어 있습니다. 학습 중 "몰라요"나 "헷갈려요"를 누른 단어가 자동으로 추가됩니다.'));
      }
      list.slice(0, state.wrongLimit).forEach(function (x) {
        ul.appendChild(wordCard(x.word, x.entry, { memoOpen: true, onChange: renderers.wrong }));
      });
      showMore('wrong', list.length, state.wrongLimit);
      $('wrong-study').disabled = activeCount === 0;
      $('wrong-clear').disabled = activeCount === 0;
    },

    /** 단어장: 검색어·필터에 맞는 단어 (50개씩 더 보기) */
    words: function () {
      var f = $('words-form');
      var filter = {
        query: f.query.value,
        field: f.field.value,
        grade: f.grade.value,
        difficulty: f.difficulty.value,
        category: f.category.value,
        level: f.level.value,
        exam: f.exam.value,
        status: f.status.value,
        bookmarkedOnly: f.bookmarkedOnly.checked
      };
      var list = Study.searchWords(filter);
      var filtered = filter.query.trim() || filter.grade || filter.difficulty || filter.category || filter.level || filter.exam || filter.status || filter.bookmarkedOnly;
      $('words-count').textContent = filtered ? list.length + '개 찾음 (전체 ' + WORDS.length + '개)' : '전체 ' + WORDS.length + '개';

      var ul = $('words-list');
      ul.innerHTML = '';
      if (list.length === 0) {
        ul.appendChild(emptyItem(WORDS.length === 0
          ? '등록된 단어가 없습니다. js/words.js 파일을 확인하세요.'
          : '조건에 맞는 단어가 없습니다. 검색어를 줄이거나 필터를 "전체"로 바꿔 보세요.'));
      }
      list.slice(0, state.wordsLimit).forEach(function (x) {
        ul.appendChild(wordCard(x.word, x.entry, { memoOpen: false, onChange: renderers.words }));
      });
      showMore('words', list.length, state.wordsLimit);
    },

    /** 통계 + 데이터 관리 */
    stats: function () {
      var o = Stats.overview();

      $('stats-accuracy').textContent = pctText(o.answers.accuracy);
      $('stats-accuracy-sub').textContent = o.answers.total ? '"알아요" ' + o.answers.known + '회' : '아직 평가 없음';
      $('stats-answered').textContent = o.answers.total;
      $('stats-answered-sub').textContent = '헷갈려요 ' + o.answers.confused + ' · 몰라요 ' + o.answers.unknown;
      $('stats-pending').textContent = o.reviewPending;
      $('stats-pending-sub').textContent = o.overdue ? '그중 복습일 지난 단어 ' + o.overdue + '개' : '복습일이 지난 단어 없음';
      $('stats-streak').textContent = o.streak + '일';

      $('stats-sum7').textContent = '합계 ' + o.sum7.total + '회 · 학습한 날 ' + o.sum7.activeDays + '일 · 학습한 날 평균 ' + o.sum7.average + '회';
      $('stats-sum30').textContent = '합계 ' + o.sum30.total + '회 · 학습한 날 ' + o.sum30.activeDays + '일 · 학습한 날 평균 ' + o.sum30.average + '회';
      renderColumnChart($('stats-chart7'), o.last7, true);
      $('stats-chart7').setAttribute('aria-label', '최근 7일 학습량 막대그래프, 합계 ' + o.sum7.total + '회');
      renderColumnChart($('stats-chart30'), o.last30, false);
      $('stats-chart30').setAttribute('aria-label', '최근 30일 학습량 막대그래프, 합계 ' + o.sum30.total + '회');

      // 30일 표 (그래프의 표 보기, 최근 날짜가 위)
      var body = $('stats-daily-body');
      body.innerHTML = '';
      var rows = o.last30.filter(function (d) { return d.studied > 0; }).reverse();
      if (!rows.length) emptyRow(body, 7, '최근 30일 동안 학습 기록이 없습니다.');
      rows.forEach(function (d) {
        var tr = el('tr');
        [d.date, d.studied, d.correct, d.confused, d.wrong, d.newWords, d.reviewWords].forEach(function (v) { tr.appendChild(el('td', null, String(v))); });
        body.appendChild(tr);
      });

      renderGroupBars($('stats-grade'), o.grade, LABEL.grade);
      renderGroupBars($('stats-difficulty'), o.difficulty, LABEL.difficulty);
      renderGroupBars($('stats-category'), o.category, LABEL.category);

      var wb = $('stats-wrong-body');
      wb.innerHTML = '';
      if (!o.mostWrong.length) emptyRow(wb, 6, '아직 틀리거나 헷갈린 단어가 없습니다.');
      o.mostWrong.forEach(function (x, i) {
        var tr = el('tr');
        tr.appendChild(el('td', null, String(i + 1)));
        tr.appendChild(el('td', 'cell-word', x.word.word));
        tr.appendChild(el('td', 'cell-wrap', x.word.meaning));
        tr.appendChild(el('td', null, String(x.entry.wrongCount)));
        tr.appendChild(el('td', null, String(x.entry.confusedCount)));
        var st = el('td');
        st.appendChild(el('span', 'status status-' + x.entry.status, LABEL.status[x.entry.status]));
        tr.appendChild(st);
        wb.appendChild(tr);
      });

      $('stats-storage-info').textContent = AppStorage.isAvailable()
        ? '저장 위치: 이 브라우저의 localStorage (키 접두사 "' + AppStorage.PREFIX + '", 데이터 버전 ' + AppStorage.VERSION +
          ') · 사용량 약 ' + (AppStorage.usageBytes() / 1024).toFixed(1) + 'KB'
        : '이 브라우저에서는 저장 기능을 사용할 수 없습니다. 백업 파일 내보내기로 기록을 보관하세요.';
    }
  };

  /** 목록 아래 '더 보기' 버튼 (오답 노트·단어장 공용) */
  function showMore(prefix, total, limit) {
    $(prefix + '-more-row').hidden = total <= limit;
    $(prefix + '-more').textContent = '더 보기 (' + Math.min(total - limit, PAGE) + '개, 남은 ' + Math.max(0, total - limit) + '개)';
  }

  // ---------- 학습 설정 폼 ----------
  function fillSettingsForm(s) {
    var f = $('settings-form');
    f.examDate.value = s.examDate;
    f.dailyNewWords.value = s.dailyNewWords;
    f.dailyReviewWords.value = s.dailyReviewWords;
    f.dailyExpectedWords.value = s.dailyExpectedWords;
    $('expected-total').textContent = '(' + VocabData.expectedCount + '개)';
    f.expectedSources.value = String(s.expectedSources);
    $('expected-src-2').textContent = '출처 2개 확인 (' + VocabData.expectedTwoSourceCount + '개 · 추천)';
    $('expected-src-1').textContent = '출처 1개 이상 (' + VocabData.expectedVerifiedCount + '개)';
    $('expected-src-0').textContent = '전체 · 미확인 포함 (' + VocabData.expectedCount + '개)';
    $('basic-total').textContent = WORDS.filter(function (w) { return w.level === 'basic'; }).length + '개';
    f.querySelectorAll('input[name="grade"]').forEach(function (i) { i.checked = s.grades.indexOf(i.value) !== -1; });
    f.querySelectorAll('input[name="difficulty"]').forEach(function (i) { i.checked = s.difficulties.indexOf(i.value) !== -1; });
    f.querySelectorAll('input[name="quizDirection"]').forEach(function (i) { i.checked = i.value === s.quizDirection; });
    f.querySelectorAll('input[name="quizType"]').forEach(function (i) { i.checked = i.value === s.quizType; });
    f.showMnemonic.checked = s.showMnemonic;
    f.querySelectorAll('input[name="quizOrder"]').forEach(function (i) { i.checked = i.value === s.quizOrder; });
    f.includeBasic.checked = s.includeBasic;
  }

  /** 숫자 입력 정리: 범위를 벗어나면 가장 가까운 값으로 */
  function clampInput(input, range, fallback) {
    var n = parseInt(input.value, 10);
    if (isNaN(n)) n = fallback;
    n = Math.min(range[1], Math.max(range[0], n));
    input.value = n;
    return n;
  }

  /** 설정 폼 변경 → 검증 → 즉시 저장 (등급·난이도는 최소 1개 유지) */
  function onSettingsChange(e) {
    var f = $('settings-form');
    var msg = $('settings-message');
    var current = AppStorage.loadSettings();
    msg.textContent = '';

    function checkedValues(name) {
      return [].slice.call(f.querySelectorAll('input[name="' + name + '"]:checked')).map(function (i) { return i.value; });
    }
    var grades = checkedValues('grade');
    var difficulties = checkedValues('difficulty');
    if (!grades.length || !difficulties.length) {
      e.target.checked = true;
      msg.textContent = (grades.length ? '난이도는' : '등급은') + ' 하나 이상 선택해야 합니다.';
      return;
    }
    function radio(name, def) { var r = f.querySelector('input[name="' + name + '"]:checked'); return r ? r.value : def; }

    var ok = AppStorage.saveSettings({
      examDate: f.examDate.value,
      dailyNewWords: clampInput(f.dailyNewWords, AppStorage.LIMITS.dailyNewWords, current.dailyNewWords),
      dailyReviewWords: clampInput(f.dailyReviewWords, AppStorage.LIMITS.dailyReviewWords, current.dailyReviewWords),
      dailyExpectedWords: clampInput(f.dailyExpectedWords, AppStorage.LIMITS.dailyExpectedWords, current.dailyExpectedWords),
      grades: grades,
      difficulties: difficulties,
      quizDirection: radio('quizDirection', current.quizDirection),
      quizType: radio('quizType', current.quizType),
      showMnemonic: f.showMnemonic.checked,
      quizOrder: radio('quizOrder', current.quizOrder),
      includeBasic: f.includeBasic.checked,
      expectedSources: Number(f.expectedSources.value)
    });
    var status = $('settings-status');
    status.textContent = ok ? '저장됨 ✓ ' + timeText() : '⚠ 저장 실패 — 이 창을 닫으면 설정이 사라집니다';
    status.classList.toggle('error', !ok);
    renderQuizForm();
  }

  /** 학습 시작 폼: 범위별 단어 수, 문항 수 선택지 */
  function renderQuizForm() {
    var settings = AppStorage.loadSettings();
    var progress = AppStorage.loadProgress();
    var counts = Study.practiceCounts(settings, progress);
    var active = Study.getActiveSession();
    var form = $('quiz-form');

    form.querySelectorAll('[data-count]').forEach(function (span) {
      var key = span.dataset.count;
      if (key === 'today') {
        if (active && active.source === 'today') {
          span.textContent = '(진행 중 ' + active.results.length + ' / ' + active.items.length + ')';
        } else {
          var plan = Study.selectTodayWords(settings, progress);
          span.textContent = plan.items.length
            ? '(복습 ' + plan.counts.review + ' · 새 단어 ' + plan.counts.new + ')'
            : '(지금 학습할 단어 없음)';
        }
      } else {
        span.textContent = '(' + counts[key] + '개)';
        var radio = form.querySelector('input[name="source"][value="' + key + '"]');
        radio.disabled = counts[key] === 0;
        radio.parentElement.classList.toggle('disabled', counts[key] === 0);
      }
    });
    var checked = form.querySelector('input[name="source"]:checked');
    if (!checked || checked.disabled) form.querySelector('input[name="source"][value="today"]').checked = true;

    var select = $('quiz-count');
    var prev = select.value;
    select.innerHTML = '';
    [5, 10, 20, 30, 50].filter(function (n) { return n < WORDS.length; }).forEach(function (n) {
      var opt = el('option', null, n + '문항');
      opt.value = n;
      select.appendChild(opt);
    });
    var all = el('option', null, '최대 (' + WORDS.length + '문항)');
    all.value = WORDS.length;
    select.appendChild(all);
    select.value = prev || String(Math.min(10, WORDS.length));
    if (!select.value) select.value = String(WORDS.length);
    updateCountDisabled();
  }

  /** 오늘의 학습일 때는 문항 수 선택을 끈다 (하루 학습량을 따름) */
  function updateCountDisabled() {
    var source = document.querySelector('#quiz-form input[name="source"]:checked');
    var isToday = !source || source.value === 'today';
    $('quiz-count').disabled = isToday;
    $('quiz-count-hint').textContent = isToday ? '(오늘의 학습은 하루 학습량 설정을 따름)' : '(연습에 적용)';
  }

  // ---------- 학습 진행 ----------
  /**
   * 학습 시작 (또는 이어하기)
   * 진행 중인 다른 학습이 있으면 확인 후 종료하고 새로 시작한다.
   * 학습할 단어가 없으면 설정 화면에 이유와 해결 방법을 보여 준다.
   */
  function beginStudy(source, count) {
    var active = Study.getActiveSession();
    if (active) {
      if (source === 'today' && active.source === 'today') {
        state.session = active;
        showScreen('quiz');
        return;
      }
      var msg = '진행 중인 ' + LABEL.source[active.source] + '(' + active.results.length + ' / ' + active.items.length +
        ')을 종료하고 새로 시작할까요? 지금까지 평가한 기록은 저장되어 있습니다.';
      if (!window.confirm(msg)) return;
      Study.finishQuiz(active);
    }
    var res = Study.startQuiz(source, { count: count || WORDS.length });
    if (!res.session) {
      if (state.screen !== 'setup') showScreen('setup');
      fillEmptyBox('quiz', res.empty);
      return;
    }
    state.session = res.session;
    showScreen('quiz');
    focusQuestionStart();
  }

  /** 포커스 이동 (포커스 때문에 화면이 밀리지 않도록 preventScroll) */
  function focusSoon(id) {
    setTimeout(function () { var n = $(id); if (n && !n.hidden) n.focus({ preventScroll: true }); }, 0);
  }

  /**
   * 5지선다 보기 버튼을 그린다.
   * 고른 뒤에는 정답에 "✓ 정답", 고른 오답에 "✗ 내 선택" 글자를 붙여 색만으로 구분하지 않는다.
   */
  function renderChoices() {
    var s = state.session;
    var q = Study.currentQuestion(s);
    var box = $('quiz-choices');
    box.innerHTML = '';
    q.item.choices.forEach(function (id, i) {
      var c = Study.findWord(id);
      var btn = button('choice', null, function () { onChoose(id); });
      btn.dataset.id = id;
      btn.appendChild(el('span', 'choice-num', String(i + 1)));
      btn.appendChild(el('span', 'choice-text', s.direction === 'en2ko' ? c.meaning : c.word));
      if (s.revealed) {
        btn.disabled = true;
        if (id === q.item.id) {
          btn.classList.add('correct');
          btn.appendChild(el('span', 'choice-mark', '✓ 정답'));
        } else if (id === s.chosenId) {
          btn.classList.add('wrong');
          btn.appendChild(el('span', 'choice-mark', '✗ 내 선택'));
        }
      }
      box.appendChild(btn);
    });
  }

  /**
   * 정답 영역과 평가 버튼 상태를 그린다.
   * 확인 전: (자기 채점) 정답 확인 버튼 / (5지선다) 보기, 평가 버튼 비활성
   * 확인 후: 뜻·품사·기출 정보·암기 도움(기본 숨김)·메모
   *          평가 버튼은 Study.allowedRatings()에 있는 것만 활성, 첫 항목을 기본으로 강조
   */
  function renderAnswer(revealed) {
    var s = state.session;
    var isChoice = s.quizType === 'choice';
    var allowed = Study.allowedRatings(s);
    var correct = Study.isChoiceCorrect(s);

    $('quiz-reveal').hidden = isChoice || revealed;
    $('quiz-choices').hidden = !isChoice;
    if (isChoice) renderChoices();
    $('quiz-answer').hidden = !revealed;

    var fb = $('quiz-feedback');
    fb.hidden = correct === null;
    fb.className = 'choice-feedback ' + (correct ? 'ok' : 'ng');
    fb.textContent = correct === null ? '' : correct ? '✓ 정답입니다!' : '✗ 오답입니다. "✓ 정답" 표시된 보기를 확인하세요.';

    var touch = isTouch();
    var hint;
    if (!revealed) hint = isChoice ? '보기를 고르면 정답이 나타나요.' + (touch ? '' : ' (키보드 1~5)') : '정답을 확인한 뒤 평가할 수 있어요.' + (touch ? '' : ' (Space 또는 Enter)');
    else if (correct === true) hint = '확실히 알았다면 "알아요", 찍었거나 헷갈렸다면 "헷갈려요"를 누르세요.';
    else if (correct === false) hint = '정답을 확인했으면 다음 문제로 넘어가세요. "몰라요"로 기록돼 곧 다시 나와요.';
    else hint = '얼마나 알고 있었나요? 평가하면 바로 저장되고 다음 문제로 넘어갑니다.' + (touch ? '' : ' (키보드 1·2·3)');
    $('rating-hint').textContent = hint;

    // 평가 버튼: 답하기 전에는 줄 전체를 숨기고, 쓸 수 없는 평가는 숨긴다
    $('rating-row').hidden = !revealed;
    $('quiz-level').hidden = !revealed; // "학습에서 빼기"는 답을 본 뒤에만 (실수로 누르는 것 방지)
    var onlyNext = isChoice && correct === false && allowed.length === 1 && allowed[0] === 'unknown';
    document.querySelectorAll('.rating').forEach(function (b) {
      var ok = allowed.indexOf(b.dataset.rating) !== -1;
      b.disabled = !ok;
      b.hidden = revealed && !ok;
      b.classList.toggle('suggested', isChoice && allowed[0] === b.dataset.rating);
      if (b.dataset.rating === 'unknown') {
        b.querySelector('.rating-label').textContent = onlyNext ? '다음 문제 →' : '몰라요';
        b.setAttribute('aria-label', onlyNext ? '다음 문제 (몰라요로 기록)' : '몰라요');
      }
    });
    if (!revealed) return;

    var w = Study.currentQuestion(s).word;
    $('answer-word').textContent = w.word;
    $('answer-meaning').textContent = w.meaning;
    fillInfoList($('answer-info'), [
      ['품사', w.partOfSpeech],
      ['기출', w.category === 'expected'
        ? (w.verified ? '예상 어휘 — 다른 공무원 시험 ' + w.exams.length + '회 출제 확인, 출처 ' + w.sourceCount + '개 (암기 도움 → 기출 문맥)' : '예상 어휘 — 출제 미확인 (AI 선정)') + ' · ' + LABEL.difficulty[w.difficulty]
        : '총 ' + w.totalFrequency + '회 (서울시 ' + w.seoulFrequency + '회) · ' + LABEL.grade[w.grade] + ' · ' +
          LABEL.difficulty[w.difficulty] + ' · ' + LABEL.category[w.category]],
      ['출제 시험', formatExams(w.exams)]
    ]);
    renderAidsToggle($('answer-aids-toggle'), $('answer-aids'), w, state.aidsOpen);
    var note = Study.entryOf(AppStorage.loadProgress(), w.id).note;
    $('answer-note').value = note;
    $('answer-note-status').textContent = '(입력란을 벗어나면 자동 저장)';
    setNoteOpen(!!note);
  }

  /** 퀴즈 메모 펼침 상태 */
  function setNoteOpen(open) {
    $('answer-note-box').hidden = !open;
    var t = $('answer-note-toggle');
    t.setAttribute('aria-expanded', open ? 'true' : 'false');
    t.textContent = open ? '📝 메모 접기' : '📝 메모';
  }

  /** 터치 화면(휴대폰)인지: 키보드 안내를 뺄 때 쓴다 */
  function isTouch() {
    return !!(window.matchMedia && window.matchMedia('(hover: none)').matches);
  }

  /** 정답 확인 (자기 채점) */
  function onReveal() {
    if (!state.session || state.session.revealed || state.session.quizType === 'choice') return;
    Study.showAnswer(state.session);
    renderAnswer(true);
    focusSoon('rating-known');
  }

  /** 보기 선택 (5지선다) → 정답 공개, 기본 평가 버튼에 포커스 */
  function onChoose(id) {
    var s = state.session;
    if (!s || s.revealed) return;
    Study.chooseOption(s, id);
    renderAnswer(true);
    focusSoon('rating-' + Study.allowedRatings(s)[0]);
  }

  /** 문제를 처음 보여 줄 때 포커스 위치 */
  function focusQuestionStart() {
    if (state.session && state.session.quizType === 'choice') {
      setTimeout(function () { var b = document.querySelector('#quiz-choices .choice'); if (b) b.focus({ preventScroll: true }); }, 0);
    } else {
      focusSoon('quiz-reveal');
    }
  }

  /** 자기 평가 → 저장 → 다음 문제 (마지막이면 결과 화면) */
  function onRate(rating) {
    var s = state.session;
    if (!s || Study.allowedRatings(s).indexOf(rating) === -1) return;
    if (Study.submitResult(s, rating)) {
      renderers.quiz();
      window.scrollTo(0, 0);
      focusQuestionStart();
    } else {
      finishStudy();
    }
  }

  /** "학습 종료하기" 버튼: 남은 문제가 있으면 확인 후 종료 */
  function onFinishClick() {
    var s = state.session;
    if (!s) return;
    var left = s.items.length - s.results.length;
    if (left > 0 && !window.confirm('학습을 종료할까요?\n\n남은 ' + left + '문제는 풀지 않고 결과 화면으로 이동합니다. ' +
      '지금까지 평가한 ' + s.results.length + '문제는 저장되어 있습니다.')) return;
    finishStudy();
  }

  /** 학습 종료 → 결과 화면 */
  function finishStudy() {
    if (state.session) Study.finishQuiz(state.session);
    state.session = null;
    showScreen('result');
  }

  // ---------- 백업·복원·초기화 ----------
  /** 백업 파일 이름: daily-vocab-backup-YYYY-MM-DD.json */
  function backupFileName() { return 'daily-vocab-backup-' + Study.dateKey() + '.json'; }

  function downloadBackup() {
    var data = AppStorage.exportBackup();
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = el('a');
    a.href = url;
    a.download = backupFileName();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    var msg = '백업 파일을 내보냈습니다: ' + a.download + ' (단어 학습 기록 ' + Object.keys(data.progress).length + '개)';
    setDataMessage(msg, true);
    showAlert(msg, 'info');
  }

  /** 파일 선택 → 읽기 → 형식 검증 → 덮어쓰기 확인 → 복원 */
  function onImportFile(e) {
    var input = e.target;
    var file = input.files && input.files[0];
    if (!file) return;
    function fail(msg) {
      setDataMessage(msg, false);
      showAlert('불러오기 실패: ' + msg, 'error');
      input.value = '';
    }
    if (file.size > MAX_BACKUP_BYTES) { fail('파일이 너무 큽니다. (' + (file.size / 1048576).toFixed(1) + 'MB, 최대 20MB)'); return; }

    var reader = new FileReader();
    reader.onload = function () {
      var v = AppStorage.validateBackup(String(reader.result));
      if (!v.ok) { fail(v.message + ' 현재 기록은 바뀌지 않았습니다.'); return; }
      var sm = v.summary;
      var lines = [
        '백업 파일: ' + file.name,
        '생성 시각: ' + (sm.createdAt ? new Date(sm.createdAt).toLocaleString() : '알 수 없음') + ' (데이터 버전 ' + sm.version + ')',
        '단어 학습 기록 ' + sm.progressCount + '개 · 학습한 날 ' + sm.historyDays + '일' + (sm.examDate ? ' · 시험일 ' + sm.examDate : '')
      ];
      if (sm.dropped) lines.push('형식이 잘못된 기록 ' + sm.dropped + '개는 건너뜁니다.');
      lines.push('', '현재 설정과 학습 기록을 이 내용으로 덮어씁니다. 진행 중인 학습은 종료됩니다. 계속할까요?');
      if (!window.confirm(lines.join('\n'))) {
        setDataMessage('불러오기를 취소했습니다. 현재 기록은 그대로입니다.', true);
        input.value = '';
        return;
      }
      var res = AppStorage.importBackup(v.data);
      state.session = null;
      setDataMessage(res.message, res.ok);
      showAlert(res.message, res.ok ? 'info' : 'error');
      renderers.stats();
      input.value = '';
    };
    reader.onerror = function () { fail('파일을 읽지 못했습니다.'); };
    reader.readAsText(file);
  }

  function onClearData() {
    if (!window.confirm('전체 학습 기록을 초기화할까요?\n\n설정, 단어별 학습 기록(북마크·메모 포함), 일별 기록, 진행 중인 학습이 모두 삭제되며 되돌릴 수 없습니다.\n' +
      '필요하면 먼저 "백업 파일 내보내기"로 저장해 두세요.')) {
      setDataMessage('초기화를 취소했습니다.', true);
      return;
    }
    var ok = AppStorage.clearAllData();
    state.session = null;
    setDataMessage(ok ? '전체 학습 기록을 초기화했습니다.' : '초기화하지 못했습니다. 브라우저 설정에서 사이트 데이터를 직접 삭제해 주세요.', ok);
    if (ok) showAlert('전체 학습 기록을 초기화했습니다.', 'info');
    renderers.stats();
  }

  // ---------- 이벤트 연결 ----------
  function bindEvents() {
    // data-nav 버튼: 화면 이동 후 본문으로 포커스 (키보드·화면 낭독기 사용자를 위해)
    document.addEventListener('click', function (e) {
      var target = e.target.closest('[data-nav]');
      if (!target) return;
      showScreen(target.dataset.nav);
      if (state.screen !== 'quiz') $('app-main').focus({ preventScroll: true });
    });

    // 홈
    $('home-start-today').addEventListener('click', function () { beginStudy('today'); });
    $('home-resume-btn').addEventListener('click', function () { showScreen('quiz'); focusQuestionStart(); });

    // 설정
    $('settings-form').addEventListener('change', onSettingsChange);
    $('settings-form').addEventListener('submit', function (e) { e.preventDefault(); });
    $('quiz-form').addEventListener('change', function (e) {
      if (e.target.name === 'source') { updateCountDisabled(); fillEmptyBox('quiz', null); }
    });
    $('quiz-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var source = e.target.querySelector('input[name="source"]:checked');
      beginStudy(source ? source.value : 'today', parseInt($('quiz-count').value, 10));
    });

    // 퀴즈
    $('quiz-reveal').addEventListener('click', onReveal);
    document.querySelectorAll('.rating').forEach(function (b) {
      b.id = 'rating-' + b.dataset.rating;
      b.addEventListener('click', function () { onRate(b.dataset.rating); });
    });
    $('quiz-finish').addEventListener('click', onFinishClick);
    $('quiz-bookmark').addEventListener('click', function () {
      paintBookmark($('quiz-bookmark'), Study.toggleBookmark(Study.currentQuestion(state.session).item.id));
    });
    $('quiz-level').addEventListener('click', function () {
      var w = Study.currentQuestion(state.session).word;
      var next = Study.setWordLevel(w.id, Study.levelOf(w, Study.entryOf(AppStorage.loadProgress(), w.id)) === 'basic' ? 'exam' : 'basic');
      paintLevel($('quiz-level'), next);
      showAlert(next === 'basic'
        ? '"' + w.word + '"은(는) 다음부터 학습에 나오지 않아요. 잘못 눌렀다면 같은 자리의 "↩ 학습에 다시 넣기"를 누르세요.'
        : '"' + w.word + '"을(를) 학습에 다시 넣었어요.', 'info');
    });
    $('answer-aids-toggle').addEventListener('click', function () {
      state.aidsOpen = !state.aidsOpen;
      renderAidsToggle($('answer-aids-toggle'), $('answer-aids'), Study.currentQuestion(state.session).word, state.aidsOpen);
    });
    $('answer-note-toggle').addEventListener('click', function () {
      var open = $('answer-note-box').hidden;
      setNoteOpen(open);
      if (open) focusSoon('answer-note');
    });
    $('answer-note').addEventListener('change', function () {
      Study.saveWordNote(Study.currentQuestion(state.session).item.id, $('answer-note').value);
      $('answer-note-status').textContent = '저장됨 ✓ ' + timeText();
    });

    // 학습 중 탭 닫기·새로고침 전 확인 (기록은 이미 저장되어 있어 다시 열면 이어서 할 수 있음)
    window.addEventListener('beforeunload', function (e) {
      if (state.screen === 'quiz' && state.session) { e.preventDefault(); e.returnValue = ''; }
    });

    // 키보드
    //  자기 채점: Space/Enter = 정답 확인, 1·2·3 = 알아요·헷갈려요·몰라요
    //  5지선다:   1~5 = 보기 선택, 이후 Enter = 강조된 평가 버튼(포커스됨)
    //             (같은 숫자를 연달아 눌러 평가가 잘못 들어가지 않도록 숫자 평가는 쓰지 않음)
    //  단어장:    / = 검색창으로 이동
    document.addEventListener('keydown', function (e) {
      var tag = e.target.tagName;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (state.screen === 'words' && e.key === '/') { e.preventDefault(); $('words-query').focus(); return; }
      if (state.screen !== 'quiz' || !state.session) return;
      var s = state.session;
      if (s.quizType === 'choice') {
        if (s.revealed || !/^[1-5]$/.test(e.key)) return;
        var choices = s.items[s.results.length].choices;
        var n = Number(e.key);
        if (n <= choices.length) { e.preventDefault(); onChoose(choices[n - 1]); }
        return;
      }
      if (!s.revealed) {
        if ((e.key === ' ' || e.key === 'Enter') && !/^(BUTTON|SUMMARY|A)$/.test(tag)) {
          e.preventDefault();
          onReveal();
        }
        return;
      }
      if (RATING_KEYS[e.key]) {
        e.preventDefault();
        onRate(RATING_KEYS[e.key]);
      }
    });

    // 결과
    $('result-continue').addEventListener('click', function () { beginStudy('today'); });

    // 오답 노트
    $('wrong-study').addEventListener('click', function () { beginStudy('wrong'); });
    $('wrong-clear').addEventListener('click', function () {
      var list = Study.getWrongWords(false);
      if (!window.confirm('오답 노트의 단어 ' + list.length + '개를 모두 "암기 완료"로 표시할까요?')) return;
      list.forEach(function (x) { Study.markAsMastered(x.word.id, true); });
      showAlert(list.length + '개 단어를 암기 완료로 표시했어요.', 'info');
      renderers.wrong();
    });
    function resetWrong() { state.wrongLimit = PAGE; renderers.wrong(); }
    $('wrong-sort').addEventListener('change', resetWrong);
    $('wrong-include-mastered').addEventListener('change', resetWrong);
    $('wrong-more').addEventListener('click', function () { state.wrongLimit += PAGE; renderers.wrong(); });

    // 단어장: 검색어는 입력이 멈춘 뒤 검색, 필터는 바로 반영
    var examSelect = $('words-exam');
    VocabData.examTypes.forEach(function (name) { var o = el('option', null, name); o.value = name; examSelect.appendChild(o); });
    function resetWords() { state.wordsLimit = PAGE; renderers.words(); }
    $('words-form').addEventListener('submit', function (e) { e.preventDefault(); resetWords(); });
    $('words-form').addEventListener('change', function (e) { if (e.target.id !== 'words-query') resetWords(); });
    $('words-query').addEventListener('input', debounce(resetWords, 200));
    $('words-form').addEventListener('reset', function () { setTimeout(resetWords, 0); });
    $('words-more').addEventListener('click', function () { state.wordsLimit += PAGE; renderers.words(); });

    // 데이터 관리
    $('backup-export').addEventListener('click', downloadBackup);
    $('backup-import-btn').addEventListener('click', function () { $('backup-import-file').click(); });
    $('backup-import-file').addEventListener('change', onImportFile);
    $('data-clear').addEventListener('click', onClearData);
  }

  // ---------- 시작 ----------
  /** 새로고침 시 마지막 화면과 진행 중인 학습 복원 */
  function restore() {
    if (Study.closeStaleSession()) {
      showAlert('지난 날짜에 끝내지 못한 학습을 종료했어요. 오늘의 단어를 새로 선정합니다.', 'info');
    }
    var last = null;
    try { last = window.sessionStorage.getItem(SCREEN_KEY); } catch (e) { /* 무시 */ }

    var active = Study.getActiveSession();
    if (active && (last === 'quiz' || last === null)) {
      state.session = active;
      showScreen('quiz');
      showAlert('진행 중이던 학습을 이어서 시작합니다. (' + (active.results.length + 1) + ' / ' + active.items.length + '번째 문제)', 'info');
      return;
    }
    showScreen(last && last !== 'quiz' ? last : 'home');
  }

  document.addEventListener('DOMContentLoaded', function () {
    AppStorage.setErrorHandler(function (msg) { showAlert(msg, 'error'); });
    if (!WORDS.length) showAlert('단어 데이터를 불러오지 못했습니다. js/words.js 또는 js/data.js를 확인하세요.', 'error');
    try {
      bindEvents();
      restore();
    } catch (err) {
      // 예상하지 못한 오류가 나도 빈 화면 대신 안내를 보여 준다
      console.error(err);
      showAlert('화면을 그리는 중 문제가 생겼습니다: ' + err.message + ' — 새로고침해 보고, 계속되면 통계 화면에서 백업 후 초기화하세요.', 'error');
    }
  });
})();
