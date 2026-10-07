# Thread to Task

```text
Slack의 여러 채널과 스레드에 흩어진 아이디어는 시간이 지나면 찾기 어렵고 어디까지 진행됐는지 파악하기도 어렵습니다. 이 도구는 그런 아이디어를 AI로 정리해 Slack과 Notion에 저장해서 팀 전체가 아이디어의 내용과 진행 상황을 함께 확인할 수 있도록 돕습니다.
```

## 사용 방법
정리가 필요한 Slack 대화의 최신 댓글에 💡 반응을 달면 봇이 원문과 댓글 전체를 AI로 정리해줍니다. 새 논의가 생기면 다시 💡을 달아 변경사항을 반영할 수 있습니다.

### 아이디어 기록과 공유

- **Notion:** 정리된 아이디어를 Notion 페이지로 저장할 수 있습니다.

  Slack 대화에 올라온 요약 메시지에서 `Notion 저장` 버튼을 누르면 됩니다.

  ![상태: 검토 중, 담당자: 홍길동 (개발자)과 김둘리 (디자이너), Notion 저장 버튼이 표시된 Slack 요약 메시지 예시](docs/images/slack-summary-card.png)

- **Slack 아이디어 목록 채널:** 여러 대화의 아이디어와 진행 상황을 한곳에서 조회할 수 있도록 기존 채널을 지정하거나 새 채널을 만들 수 있습니다.

  사용하려면 `.env`에서 기존 채널을 지정하거나 새 공개 채널을 만들도록 설정합니다.

  ```env
  # off(기본값), existing(기존 채널), create(새 공개 채널) 중 하나 선택
  IDEA_LIST_CHANNEL_MODE=off

  # existing일 때: 봇을 초대한 채널의 ID
  IDEA_LIST_CHANNEL_ID=

  # create일 때: 만들 채널의 이름
  IDEA_LIST_CHANNEL_NAME=idea-list
  ```

  비공개 대화는 공개 목록 채널에 복사되지 않습니다. 비공개 아이디어를 모으려면 봇을 초대한 비공개 채널을 `existing` 모드로 지정합니다.

## 기초 세팅
1. Slack 앱에서 Socket Mode를 켜고 봇 토큰과 앱 수준 토큰을 발급합니다. `reaction_added` 이벤트를 구독하고 다음 봇 권한을 추가합니다.

   ```text
   // 기본 권한
   app_mentions:read
   channels:history
   channels:read
   chat:write
   commands
   reactions:read
   users:read

   // 선택 권한
   channels:manage // 봇이 아이디어 목록 채널을 새로 만들 때
   groups:history // 비공개 채널의 아이디어도 수집할 때
   groups:read // 비공개 채널의 아이디어도 수집할 때
   ```

   권한을 추가한 뒤에는 앱을 다시 설치하고, 아이디어를 수집할 채널에 봇을 초대합니다.

   ```text
   /invite @Thread to Task
   ```

2. Notion에 `Slack Idea Archive` 데이터베이스를 만들고 연동을 연결합니다. 데이터베이스 속성은 [아래 표](#notion-데이터베이스-구성)를 참고합니다.
3. `cp .env.example .env`로 설정 파일을 만들고 Slack 토큰, Notion 토큰·데이터베이스 ID, Gemini API 키를 입력합니다. 다른 AI 서비스를 쓰려면 `AI_PROVIDER`와 해당 서비스의 API 키를 바꿉니다.

설정을 마쳤다면 실행합니다.

```bash
pnpm install
pnpm dev
```

아이디어와 마지막 반영 시점은 기본적으로 로컬 SQLite 파일에 저장됩니다. 저장 경로와 AI 모델 등 선택 설정은 `.env.example`에서 확인할 수 있습니다.

## Notion 데이터베이스 구성

아래 이름과 형식으로 데이터베이스 속성을 만듭니다. `앱 자동 입력`이 `아니오`인 값은 필요할 때 Notion에서 직접 채웁니다.

| 속성 이름 | Notion 형식 | 용도 | 앱 자동 입력 |
| --- | --- | --- | --- |
| 작업 | Title | 아이디어 제목 | 예 |
| 팀 | Select | 담당 팀 분류 | 아니오 |
| 담당자 | People | 담당자 지정 | 아니오 |
| 상태 | Select 또는 Status | 진행 상태 | 예 |
| 마감일 | Date | 목표 마감일 | 아니오 |
| 태그 | Multi-select | 주제별 분류 | 아니오 |
| 생성일 | Created time | 페이지 생성 시각 | Notion 자동 |
| 생성자 | Created by | 페이지 생성자 | Notion 자동 |
| 중요도 | Select | 우선순위 | 아니오 |
| Slack URL | URL | 원래 Slack 대화 링크 | 예 |

요약, 문제와 맥락, 결정사항, 추가 확인이 필요한 내용은 데이터베이스 속성이 아니라 각 아이디어 페이지의 본문에 저장됩니다. 후속 변경은 페이지 맨 위에 추가되므로 최신 내용부터 읽을 수 있습니다.

## 검사 명령

```bash
pnpm test
pnpm typecheck
```
