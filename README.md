# Slack Thread Idea Automation

Slack 메시지에 `💡` reaction이 추가되면 스레드를 읽고, AI로 기획 아이디어를 구조화한 뒤 Slack 스레드에 승인 카드를 게시하는 로컬 MVP입니다. 카드 버튼으로 Notion 문서 저장과 상태 변경을 실행합니다.

## Setup

1. Slack 앱에서 Socket Mode를 켜고 bot token과 app-level token을 발급합니다.
2. Notion `Ideas` 데이터베이스를 만들고 API integration connection을 연결합니다.
3. Gemini API key를 준비합니다.
4. 환경변수를 설정합니다.

```bash
cp .env.example .env
```

`.env`의 값을 실제 토큰과 ID로 채운 뒤 실행합니다.

```bash
pnpm dev
```

## AI Provider

개인 MVP 검증은 Gemini Free Tier를 기본값으로 둡니다.

```env
AI_PROVIDER=gemini
AI_MODEL=gemini-3.5-flash-lite
GEMINI_API_KEY=...
```

AI 호출부는 `IdeaSummarizer` 인터페이스 뒤에 있으므로 아래 provider로 교체할 수 있습니다.

```text
gemini
openai
groq
mistral
ollama
```

각 provider는 OpenAI-compatible chat completions adapter를 사용합니다. 모델은 `AI_MODEL`로 덮어쓸 수 있습니다.

```env
AI_PROVIDER=openai
AI_MODEL=gpt-4.1-mini
OPENAI_API_KEY=...
```

```env
AI_PROVIDER=ollama
AI_MODEL=llama3.1:8b
OLLAMA_BASE_URL=http://localhost:11434/v1
```

## Database Provider

로컬 MVP는 SQLite를 기본값으로 둡니다.

```env
DB_PROVIDER=sqlite
SQLITE_DATABASE_PATH=idea-automation.sqlite
```

Slack 핸들러는 `IdeaRepository` 인터페이스에만 의존합니다. 배포 단계에서 Turso, Supabase, Neon 같은 외부 DB로 옮길 때는 repository 구현만 추가하고 `src/index.ts`의 Slack 흐름은 유지하는 구조입니다.

## Notion

Notion 개발자 도구에서 만든 API integration token은 아래 변수에 넣습니다.

```env
NOTION_API_INTEGRATION_TOKEN=ntn_...
NOTION_DATABASE_ID=...
```

토큰을 만든 뒤에는 `Ideas` 데이터베이스의 `...` 메뉴에서 해당 connection을 추가해야 API가 페이지를 생성할 수 있습니다.

## Slack App Scopes

```text
app_mentions:read
channels:history
channels:read
chat:write
commands
reactions:read
users:read
```

private channel까지 읽으려면 아래 scope도 추가합니다.

```text
groups:history
groups:read
```

## Slack Events

Event Subscriptions에 `reaction_added`를 추가합니다. Socket Mode를 사용하므로 로컬 개발에서는 공개 Request URL이나 ngrok이 필요 없습니다.

## Notion Database Properties

아래 표의 `속성명`은 Notion DB 컬럼 이름이고, `Notion 타입`은 컬럼을 만들 때 선택하는 속성 형식입니다. 코드가 직접 채우는 속성명은 정확히 일치해야 합니다.

| 속성명 | Notion 타입 | 용도 | 앱 자동 입력 |
| --- | --- | --- | --- |
| 작업 | Title | 아이디어 제목 | 예 |
| 팀 | Select | 담당 팀 분류 | 아니오 |
| 담당자 | People | 담당자 지정 | 아니오 |
| 상태 | Select | 진행 상태 | 예 |
| 마감일 | Date | 목표 마감일 | 아니오 |
| 태그 | Multi-select | 주제/분류 태그 | 아니오 |
| 생성일 | Created time | Notion 페이지 생성 시각 | Notion 자동 |
| 생성자 | Created by | Notion 페이지 생성자 | Notion 자동 |
| 중요도 | Select | 우선순위 | 아니오 |
| Slack URL | URL | 원본 Slack 메시지 링크 | 예 |

요약, 배경, 문제, 제안, 결정사항, 남은 질문은 DB 속성이 아니라 각 Notion 페이지 본문에 저장합니다.

## Scripts

```bash
pnpm dev
pnpm typecheck
```
