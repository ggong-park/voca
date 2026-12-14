/**
 * data.js — 기출 어휘 데이터 (전역 객체: VocabData)
 *
 * ─ 단어 객체 구조 (Word) ───────────────────────────────────────────
 * {
 *   id:             number    고유 번호 (학습 기록의 키. 한번 정하면 바꾸지 않는다)
 *   word:           string    영어 단어
 *   meaning:        string    대표 뜻 (한국어)
 *   partOfSpeech:   string    품사 (n. / v. / adj. / adv. ...)
 *   difficulty:     'easy' | 'hard'
 *   grade:          'A' | 'B' | 'C'          중요도 등급 (A가 가장 중요)
 *   category:       'choice' | 'hard' | 'basic' | 'expected'  어휘 분류 (선택지 어휘 / 어려운 / 기본 / 예상 어휘)
 *   level:          'basic' | 'exam'      기초 단어(중학교~고1 수준, 기본적으로 학습에서 뺌) / 시험 수준
 *   totalFrequency: number    전체 기출 횟수
 *   seoulFrequency: number    서울시 기출 횟수
 *   exams:          string[]  출제 시험 목록 (예: "2023 국가직 9급")
 *   mnemonic:       string    말장난식 연상 (암기 팁)
 *   etymology:      string    어근 분석 (어원)
 *   synonyms:       string[]  동의어
 *   antonyms:       string[]  반의어
 *   example:        string    예문 / 기출 문맥
 *   ── 암기 보조 확장 필드 (선택) ──
 *   scene:          string    장면 연상
 *   soundAlike:     string    발음 연상
 *   recallTip:      string    연상 대신 회상 학습을 권하는 안내
 *   hook:           string    핵심 연상 한 줄 (AI 작성, tools/hooks.txt) — 있으면 암기 도움 맨 위에 보여 줌
 *   ── 예상 어휘 전용 ──
 *   verified:       boolean   다른 공무원 영어 시험(공기출 공개 기출)에 실제로 나온 것을 확인했는지
 *   sourceCount:    0 | 1 | 2 출제를 확인한 출처 수 (2 = 공기출 + 킨즈 또는 국회 공식 자료에서 같은 시험 교차 확인)
 *   second:         {exam, source, url}[]  2차 출처 (교차 확인된 시험·자료 이름·주소)
 *   sources:        {exam, url, context}[]  확인된 출처 (대표 3개: 시험 이름, 문제 주소, 문제 속 문맥)
 * }
 *
 * ─ 실제 데이터 ────────────────────────────────────────────────────
 * js/words.js(기출 어휘 3,676개)가 REAL_WORDS 배열을 정의한다.
 *   원본 MD에서 tools/convert-words.js로 생성한 파일이며, index.html에서 data.js보다 먼저 로드한다.
 * REAL_WORDS가 있고 비어 있지 않으면 샘플 대신 실제 데이터를 사용한다.
 * 누락·잘못된 필드는 normalizeWord()가 기본값으로 채운다.
 *
 * 공개 API: VocabData.words (정리된 단어 배열), VocabData.source, VocabData.enums,
 *           VocabData.findWord(id) (id 색인으로 즉시 조회)
 */

var VocabData = (function () {
  /**
   * 샘플 데이터 (화면·기능 확인용)
   * ※ 출제 시험(exams)과 빈도 수치는 형식 확인을 위한 예시 값이며 실제 기출 통계가 아니다.
   */
  var SAMPLE_WORDS = [
    {
      id: 1, word: 'abandon', meaning: '버리다, 포기하다', partOfSpeech: 'v.',
      difficulty: 'easy', grade: 'A', category: 'basic',
      totalFrequency: 9, seoulFrequency: 3,
      exams: ['(예시) 국가직 9급', '(예시) 지방직 9급'],
      mnemonic: '"어! 밴(van) 던져" → 차를 던져 버리고 포기하다',
      etymology: '고대 프랑스어 à bandon(남의 통제 아래로) → 내맡기다, 버리다',
      synonyms: ['desert', 'forsake', 'give up'], antonyms: ['keep', 'retain'],
      example: 'They had to abandon the plan due to budget cuts.'
    },
    {
      id: 2, word: 'meticulous', meaning: '꼼꼼한, 세심한', partOfSpeech: 'adj.',
      difficulty: 'hard', grade: 'A', category: 'choice',
      totalFrequency: 7, seoulFrequency: 2,
      exams: ['(예시) 국가직 9급', '(예시) 서울시 9급'],
      mnemonic: '"매(每) 티끌까지" 살피는 꼼꼼한 사람',
      etymology: '라틴어 meticulosus(두려워하는) ← metus(두려움): 실수를 두려워해 조심하는',
      synonyms: ['scrupulous', 'thorough', 'painstaking'], antonyms: ['careless', 'sloppy'],
      example: 'She is meticulous about checking every document.'
    },
    {
      id: 3, word: 'alleviate', meaning: '완화하다, 덜어 주다', partOfSpeech: 'v.',
      difficulty: 'hard', grade: 'A', category: 'choice',
      totalFrequency: 8, seoulFrequency: 3,
      exams: ['(예시) 지방직 9급', '(예시) 서울시 9급'],
      mnemonic: 'lev(가벼운) — 엘리베이터(elevator)처럼 짐을 가볍게 들어 올려 준다',
      etymology: '라틴어 ad(~에) + levis(가벼운) → 가볍게 하다',
      synonyms: ['relieve', 'mitigate', 'ease'], antonyms: ['aggravate', 'worsen'],
      example: 'The medicine helped alleviate the pain.'
    },
    {
      id: 4, word: 'candid', meaning: '솔직한', partOfSpeech: 'adj.',
      difficulty: 'easy', grade: 'B', category: 'choice',
      totalFrequency: 5, seoulFrequency: 1,
      exams: ['(예시) 국가직 9급'],
      mnemonic: '캔디(candy)처럼 투명하고 숨김없는',
      etymology: '라틴어 candidus(흰, 순수한) → 꾸밈없는',
      synonyms: ['frank', 'forthright', 'straightforward'], antonyms: ['evasive', 'deceptive'],
      example: 'He gave a candid answer to the reporter.'
    },
    {
      id: 5, word: 'scrutiny', meaning: '정밀 조사, 철저한 검토', partOfSpeech: 'n.',
      difficulty: 'hard', grade: 'B', category: 'hard',
      totalFrequency: 4, seoulFrequency: 2,
      exams: ['(예시) 서울시 9급'],
      mnemonic: '스크루(screw)로 나사를 하나하나 풀어 보듯 꼼꼼히 조사',
      etymology: '라틴어 scrutari(샅샅이 뒤지다)',
      synonyms: ['inspection', 'examination'], antonyms: ['neglect'],
      example: 'The new policy came under close scrutiny.'
    },
    {
      id: 6, word: 'ubiquitous', meaning: '어디에나 있는, 아주 흔한', partOfSpeech: 'adj.',
      difficulty: 'hard', grade: 'A', category: 'hard',
      totalFrequency: 6, seoulFrequency: 2,
      exams: ['(예시) 국가직 9급', '(예시) 지방직 9급'],
      mnemonic: '"유비(Ubi)는 어디에나 있다"',
      etymology: '라틴어 ubique(어디에나)',
      synonyms: ['omnipresent', 'pervasive', 'widespread'], antonyms: ['rare', 'scarce'],
      example: 'Smartphones have become ubiquitous in modern life.'
    },
    {
      id: 7, word: 'deteriorate', meaning: '악화되다, 나빠지다', partOfSpeech: 'v.',
      difficulty: 'easy', grade: 'B', category: 'basic',
      totalFrequency: 5, seoulFrequency: 1,
      exams: ['(예시) 지방직 9급'],
      mnemonic: '"더(de) 테러(terror) 당해" 점점 나빠지다',
      etymology: '라틴어 deterior(더 나쁜)',
      synonyms: ['worsen', 'decline', 'degenerate'], antonyms: ['improve', 'recover'],
      example: 'His health deteriorated rapidly last winter.'
    },
    {
      id: 8, word: 'conspicuous', meaning: '눈에 잘 띄는, 뚜렷한', partOfSpeech: 'adj.',
      difficulty: 'easy', grade: 'C', category: 'basic',
      totalFrequency: 3, seoulFrequency: 1,
      exams: ['(예시) 국가직 9급'],
      mnemonic: 'spic = spect(보다): 모두가 함께(con) 볼 만큼 눈에 띄는',
      etymology: '라틴어 conspicere(주목해서 보다) ← con + specere(보다)',
      synonyms: ['noticeable', 'prominent', 'striking'], antonyms: ['inconspicuous', 'hidden'],
      example: 'The sign was placed in a conspicuous position.'
    }
  ];

  /** 허용 값 목록 (검증·화면 라벨 생성에 공용으로 사용) */
  var ENUMS = {
    difficulty: ['easy', 'hard'],
    grade: ['A', 'B', 'C', 'D'],                     // D = 기출 없음 (예상 어휘)
    category: ['choice', 'hard', 'basic', 'expected'], // expected = 예상 어휘 (js/expected-words.js)
    level: ['exam', 'basic']                          // tools/word-levels.txt로 정함
  };

  /**
   * 단어 한 개를 표준 구조로 정리한다.
   * 잘못된 값은 기본값으로 바꾸고, 원본 배열은 수정하지 않는다.
   * @param {object} raw   원본 단어 객체
   * @param {number} index 배열 내 위치 (id가 없을 때 대체 번호로 사용)
   * @returns {Word}
   */
  function normalizeWord(raw, index) {
    raw = raw || {};
    function str(v) { return typeof v === 'string' ? v.trim() : ''; }
    function num(v) { var n = Number(v); return isFinite(n) && n >= 0 ? Math.floor(n) : 0; }
    function list(v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string' && x.trim(); }) : []; }
    function oneOf(v, allowed, def) { return allowed.indexOf(v) !== -1 ? v : def; }

    var id = Number(raw.id);
    return {
      id: isFinite(id) && id > 0 ? Math.floor(id) : index + 1,
      word: str(raw.word),
      meaning: str(raw.meaning),
      partOfSpeech: str(raw.partOfSpeech),
      difficulty: oneOf(raw.difficulty, ENUMS.difficulty, 'easy'),
      grade: oneOf(raw.grade, ENUMS.grade, 'C'),
      category: oneOf(raw.category, ENUMS.category, 'basic'),
      level: oneOf(raw.level, ENUMS.level, 'exam'),
      totalFrequency: num(raw.totalFrequency),
      seoulFrequency: num(raw.seoulFrequency),
      exams: list(raw.exams),
      mnemonic: str(raw.mnemonic),
      etymology: str(raw.etymology),
      synonyms: list(raw.synonyms),
      antonyms: list(raw.antonyms),
      example: str(raw.example),
      scene: str(raw.scene),
      soundAlike: str(raw.soundAlike),
      recallTip: str(raw.recallTip),
      hook: str(raw.hook),
      verified: raw.category !== 'expected' || raw.verified === true,
      sourceCount: raw.category !== 'expected' ? 2 : [0, 1, 2].indexOf(raw.sourceCount) !== -1 ? raw.sourceCount : (raw.verified === true ? 1 : 0),
      second: Array.isArray(raw.second) ? raw.second.filter(function (s) {
        return s && typeof s.exam === 'string' && typeof s.source === 'string' && /^https:\/\//.test(s.url || '');
      }).map(function (s) { return { exam: s.exam, source: s.source, url: s.url }; }) : [],
      sources: Array.isArray(raw.sources) ? raw.sources.filter(function (s) {
        return s && typeof s.exam === 'string' && typeof s.context === 'string' && /^https:\/\//.test(s.url || '');
      }).map(function (s) { return { exam: s.exam, url: s.url, context: s.context }; }) : []
    };
  }

  /**
   * 원본 배열을 정리해 최종 단어 목록을 만든다.
   * - word 또는 meaning이 빈 항목은 제외 / 중복 id는 첫 항목만 사용
   */
  function buildWordList(rawList) {
    var seen = {};
    var result = [];
    rawList.forEach(function (raw, i) {
      var w = normalizeWord(raw, i);
      if (!w.word || !w.meaning) { console.warn('[data] 단어 또는 뜻이 비어 있어 제외:', raw); return; }
      if (seen[w.id]) { console.warn('[data] 중복 id라 제외:', w.id, w.word); return; }
      var key = 'w:' + w.word.toLowerCase();
      if (w.category === 'expected' && seen[key]) { console.warn('[data] 기출 목록에 이미 있는 예상 어휘라 제외:', w.word); return; }
      seen[w.id] = seen[key] = true;
      result.push(w);
    });
    return result;
  }

  // REAL_WORDS(js/words.js)가 있으면 실제 데이터, 없으면 샘플
  // EXPECTED_WORDS(js/expected-words.js)가 있으면 예상 어휘를 뒤에 덧붙인다 (기출과 같은 id·단어는 buildWordList가 걸러 냄)
  var hasReal = typeof REAL_WORDS !== 'undefined' && Array.isArray(REAL_WORDS) && REAL_WORDS.length > 0;
  var expected = typeof EXPECTED_WORDS !== 'undefined' && Array.isArray(EXPECTED_WORDS) ? EXPECTED_WORDS : [];
  var words = buildWordList((hasReal ? REAL_WORDS : SAMPLE_WORDS).concat(expected));
  var expectedCount = words.filter(function (w) { return w.category === 'expected'; }).length;
  var expectedVerifiedCount = words.filter(function (w) { return w.category === 'expected' && w.verified; }).length;
  var expectedTwoSourceCount = words.filter(function (w) { return w.category === 'expected' && w.sourceCount >= 2; }).length;
  var byId = {};
  var examTypes = [];  // 출제 시험 종류 ('서울시 9급' 등, 처음 나온 순)
  words.forEach(function (w) {
    byId[w.id] = w;
    w.exams.forEach(function (x) {
      var name = x.replace(/^\d{4}\s+/, '');
      if (examTypes.indexOf(name) === -1) examTypes.push(name);
    });
  });

  return {
    words: words,
    source: hasReal ? { type: 'real', label: '기출 단어' } : { type: 'sample', label: '샘플 단어' },
    expectedCount: expectedCount,
    expectedVerifiedCount: expectedVerifiedCount,
    expectedTwoSourceCount: expectedTwoSourceCount,
    enums: ENUMS,
    examTypes: examTypes,
    /** id로 단어 찾기 (숫자·문자열 모두 허용, 없으면 null) */
    findWord: function (id) { return byId[Number(id)] || null; }
  };
})();