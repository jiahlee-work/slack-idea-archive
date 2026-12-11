# Slack Idea Archive

> Slack의 여러 채널과 스레드에 아이디어가 흩어져 있으면 각 아이디어가 어떤 배경에서 나왔고 무엇을 고려해야 하는지 파악하기 어렵습니다. 검색으로 관련 메시지를 찾더라도 논의의 흐름을 이해하려면 흩어진 대화를 일일이 다시 읽어야 합니다.
>
> Slack Idea Archive는 AI로 각 아이디어의 배경과 논의의 핵심을 정리합니다. 요약은 Slack에서 상세 내용은 Notion에서 확인할 수 있습니다. 후속 논의가 생기면 기존 기록을 업데이트할 수 있습니다.
>
> 아이디어 수집과 요약을 자동화하면 여러 아이디어의 진행 상황을 더 쉽게 따라갈 수 있습니다. 팀은 대화를 찾고 정리하는 시간을 줄이고, 아이디어를 검토하고 발전시키는 데 더 집중할 수 있습니다.

## 기능

- **아이디어 수집:** Slack 스레드의 최신 댓글에 💡 반응을 달면 봇이 대화의 핵심을 요약해 아이디어 카드를 생성합니다. 해당 카드를 통해 Notion 데이터베이스에 아이디어의 상세 내용을 저장해서 관리할 수 있습니다. 변경사항은 Slack과 Notion 간에 동기화할 수 있습니다.
- **아이디어 목록 채널:** 여러 채널에서 수집한 아이디어 카드를 한 곳에서 볼 수 있습니다. 각 카드에서 원본 스레드로 이동할 수 있습니다.
- **일일 진행 현황 요약:** Notion에 저장된 아이디어의 상태와 최근 변경사항을 매일 지정한 시간에 Slack으로 받아볼 수 있습니다. 완료하거나 폐기한 아이디어는 요약에서 제외됩니다.

## 설치 및 실행

1. **Slack 앱 설정**

   Slack 앱에서 Socket Mode를 켜고 앱 수준 토큰을 발급합니다. 봇 이벤트에 `reaction_added`를 추가하고 아래 봇 권한을 설정합니다.

   ```text
   app_mentions:read
   channels:history
   channels:read
   chat:write
   commands
   reactions:read
   users:read
   ```

   앱을 워크스페이스에 설치해 봇 토큰을 발급받습니다. 아이디어를 수집할 채널에 봇을 초대합니다. 이미 설치한 앱의 권한을 바꿨다면 앱을 다시 설치합니다.

2. **Notion 연결**

   Notion에 `Slack Idea Archive` 데이터베이스를 만들고 연동에 접근 권한을 부여합니다. 속성 이름과 형식은 [Notion 데이터베이스 구성](#notion-데이터베이스-구성)을 참고하세요.

3. **환경 변수 설정**

   `cp .env.example .env`로 설정 파일을 만들고 아래 값을 입력합니다.

   | 환경 변수 | 입력값 |
   | --- | --- |
   | `SLACK_BOT_TOKEN` | Slack 봇 토큰 |
   | `SLACK_APP_TOKEN` | Slack 앱 수준 토큰 |
   | `NOTION_API_INTEGRATION_TOKEN` | Notion 연동 토큰 |
   | `NOTION_DATABASE_ID` | 아이디어를 저장할 Notion 데이터베이스 ID |
   | `GEMINI_API_KEY` | 기본 AI 제공자인 Gemini의 API 키 |

   다른 AI 제공자를 사용하려면 `AI_PROVIDER`와 해당 제공자의 설정을 바꿉니다.

4. **실행**

   ```bash
   pnpm install
   pnpm dev
   ```

   봇을 초대한 채널의 스레드에 💡 반응을 달아 카드가 올라오는지 확인합니다. 아이디어와 마지막 반영 시점은 기본적으로 로컬 SQLite 파일에 저장됩니다.

## 선택 설정

1. **아이디어 목록 채널**

   `.env`의 `IDEA_LIST_CHANNEL_MODE`에서 목록 채널을 설정합니다.

   | 모드 | 동작 | 필요한 설정 |
   | --- | --- | --- |
   | `off` | 목록 채널을 사용하지 않습니다. 기본값입니다. | 별도 설정 없음 |
   | `existing` | 기존 채널에 아이디어 카드를 올립니다. | 해당 채널에 봇을 초대하고 `IDEA_LIST_CHANNEL_ID`를 설정합니다. |
   | `create` | 새 공개 채널을 만들어 아이디어 카드를 올립니다. | `channels:manage` 권한을 추가합니다. 채널 이름은 `IDEA_LIST_CHANNEL_NAME`으로 지정하며 기본값은 `idea-list`입니다. |

2. **일일 진행 현황 요약**

   `.env`에 발송 시간과 시간대를 설정합니다. `DAILY_DIGEST_TIME`을 비워 두면 요약을 보내지 않습니다.

   ```env
   DAILY_DIGEST_TIME=09:00
   DAILY_DIGEST_TIMEZONE=Asia/Seoul
   DAILY_DIGEST_CHANNEL_ID=
   ```

   목록 채널을 사용 중이면 해당 채널로 요약을 보냅니다. 목록 채널을 사용하지 않는다면 요약을 받을 채널에 봇을 초대하고 `DAILY_DIGEST_CHANNEL_ID`를 설정합니다.

3. **비공개 채널 사용 유무**

   비공개 대화의 아이디어는 공개 목록 채널이나 공개 일일 요약에 포함되지 않습니다. 비공개 대화에서 아이디어를 수집하려면 해당 채널에 봇을 초대하고 `groups:history`와 `groups:read` 권한을 추가합니다. 목록에 모으려면 봇을 초대한 비공개 채널을 `existing` 모드로 지정합니다. 일일 요약에도 포함하려면 발송 대상도 비공개 채널로 설정합니다.

## 검사 명령

```bash
pnpm test
pnpm typecheck
```

---

<a id="notion-데이터베이스-구성" name="notion-데이터베이스-구성"></a>

<details>
<summary>Notion 데이터베이스 구성</summary>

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

</details>
