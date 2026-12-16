# 단어장

영어 글을 읽다가 모르는 단어를 눌러 뜻을 보고 저장하고, 간격 반복으로 복습하는 웹앱(PWA). 한국어 단어는 한국어 탭에서 빠르게 확인하고 저장한다.

## 실행
- `bun serve.js` → http://localhost:5290 (포트는 `PORT` 로 바꿈)
- `bun test` → 로직 테스트(복습 간격, 어형 변환, 문장 자르기, 퀴즈, 사전 해석, 저장소)

## 구조
- `src/srs.js` 복습 간격 · `src/lemma.js` 영어 어형→기본형 후보 · `src/text.js` 단어 쪼개기·문장 찾기
- `src/dict.js` 사전 조회(영어: dictionaryapi.dev, 한국어: ko.wiktionary) · 네이버 링크 · AI 질문 만들기
- `src/quiz.js` 문제 만들기 · `src/store.js` IndexedDB 저장·내보내기 · `src/app.js` 화면

## 알려진 한계
- 사전 뜻은 영영(영어 정의)이다. 한국어 뜻은 직접 적거나 네이버 사전·AI로 확인한다.
- 한국어 자동 뜻은 위키낱말사전 기준이라 없는 단어가 많다. 없으면 직접 적는다.
- 데이터는 기기 안(IndexedDB)에만 있다. PC와 폰은 JSON 백업으로 옮긴다.
- 폰에서 쓰려면 https 로 올려야 한다(정적 호스팅이면 충분).
