# 찬덤 작업 안내 — 폴더 이름부터 보세요

찬덤은 홀덤 · 섯다 · 오목 · 랑방대전이 **서버 하나로 같이 돌아가는 사이트 하나**입니다.
그래서 어느 작업 폴더를 열어도 모든 게임 코드가 다 들어 있습니다.
**게임마다 고치는 폴더를 나눠 씁니다.** 지금 열린 폴더 이름을 보고 맞는 칸을 따르세요.

| 폴더 | 브랜치 | 여기서 고치는 것 |
|---|---|---|
| `찬덤` | `main` | 본체 · 인터넷에 올라가는 최종본. **직접 고치지 말고 합치기 · 올리기만** |
| `홀덤` | `feat-holdem` | **홀덤 · 섯다 · 오목** |
| `랑방대전` | `feat-bal2` | **랑방대전** |
| `랑방대전-장비` | `feat-kits` | 랑방대전 장비 작업용 (지금 비어 있음) |

- 다른 게임 폴더에서 이 게임을 고치지 마세요. 두 폴더가 같은 파일을 고치면 합칠 때 겹칩니다.
- 저장소: https://github.com/hochan3873/chandem (private)
- 인터넷 주소: https://chandem.onrender.com (랑방대전은 `/langbang/`)
- 이 폴더들은 `찬덤` 저장소의 작업용 복사본(git worktree)입니다. 폴더를 옮기면 연결이 끊기니,
  옮겼다면 `찬덤` 에서 `git worktree repair "../홀덤" "../랑방대전" "../랑방대전-장비"` 를 실행하세요.

## 작업 순서 (홀덤 · 랑방대전 폴더 공통)

1. **시작 전에 본체 최신 내용 받기** — 이 폴더에서 `git merge main`
   (다른 폴더에서 올린 것까지 받아야 합칠 때 안 겹칩니다)
2. 고치고 `npm test`
3. 이 폴더 브랜치에 커밋
4. `찬덤` 폴더에서 `git merge --no-ff <이 폴더 브랜치>` → `git push origin main <이 폴더 브랜치>`
   → Render 가 자동으로 배포 (커밋 · 배포는 사장님께 먼저 묻기)
5. 배포할 때마다 하나씩 올리는 것 — 두 게임이 같이 쓰는 파일이라 겹치기 쉬움
   - `public/index.html` 의 `?v=` 번호
   - `public/sw.js` 의 캐시 번호 `gameworld-v…`
   - `public/langbang/patchnotes.js` 맨 앞에 쉬운 말 패치 노트

## 홀덤 · 섯다 · 오목 파일 (`홀덤` 폴더에서)

| 고치고 싶은 것 | 파일 |
|---|---|
| 홀덤 화면 · 버튼 · 메뉴 | `public/js/app.js` |
| 카드 그림 | `public/js/cards.js` |
| 족보 계산 | `public/js/evaluator.js`, `server/engine/hand.js` |
| 베팅 금액 버튼 | `public/js/betsize.js` |
| 이길 확률 · 추천 | `public/js/odds.js`, `handchart.js` |
| 등급 · 순위 배지 | `public/js/ranks.js`, `server/rankings.js`, `server/holdem-pro.js` |
| 설정 · 소리 | `public/js/settings.js`, `sound.js` |
| 무전 (누르고 말하기) | `public/js/radio.js` |
| 섯다 | `public/js/seotda.js`, `server/games/seotda.js` |
| 오목 | `server/games/omok.js` (화면은 `app.js`) |
| 방 · 게임 진행 (서버) | `server/room.js` |
| 토너먼트 | `server/mtt.js`, `server/tourney-history.js` |
| 실제 돈 하루 한도 | `server/won-daily.js` |
| 시험 | `test/holdem-*.test.js`, `test/seotda*.test.js`, `test/omok.test.js` |

## 랑방대전 파일 (`랑방대전` 폴더에서)

| 고치고 싶은 것 | 파일 |
|---|---|
| **캐릭터 능력치 · 밸런스** | `public/langbang/data.js` ← 제일 많이 건드리는 곳 |
| 게임 진행 로직 | `public/langbang/game.js` |
| 전투 계산 | `public/langbang/sim.js` |
| 화면 그리기 | `public/langbang/render.js` |
| 효과 · 연출 | `public/langbang/skillfx.js`, `audio.js` |
| 친구전 · PVP | `public/langbang/friends.js`, `pvp.js` |
| 레이드 | `public/langbang/raid2.js`, `raid2-ui.js`, `raid2-sim.js` |
| 봉개 모드 | `public/langbang/bonkae.js`, `bonkae-ui.js` |
| 서버 쪽 규칙 | `server/langbang-rules.js` 외 `server/langbang-*.js` |
| 캐릭터 그림 | `public/img/lb/` |

밸런스 수치를 바꾼 뒤 확인: `node scripts/lb-balance.js stagecalib`

data.js 안에서 자주 고치는 것:

- `HEROES` — 캐릭터별 공격력(`dmg`) · 공격속도(`interval`) · 사거리(`range`) · 스킬
- `TEMPO.fix` — 캐릭터별 템포 보정값 (숫자가 크면 세짐)
- `STAGE.stageAdd` — 스테이지별 난이도 가감
- `ATTACK_RELEASE` — 공격 모션에서 투사체가 나가는 프레임

## 같이 쓰는 서버 파일 (어느 폴더든 조심해서)

`server/index.js`, `server/accounts.js`, `server/site.js`, `public/img/`, `public/sounds/`

## 실행

```bash
npm install     # 처음 한 번만
npm start       # 서버 켜기 → http://localhost:3000 (랑방대전은 /langbang/)
npm test        # 시험
```

## 주의

- **`찬덤` 폴더(main)는 직접 고치지 마세요.** 작업 폴더에서 고치고 합칩니다.
- `_자료/` 는 기획 메모 · 대화기록 보관용입니다 (git 에 안 올라감).
