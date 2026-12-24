# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.
Report privately via GitHub:
https://github.com/onsoonlabs/nabimd/security/advisories/new

If you cannot use that form, email **security@overwater.app**.

## What to expect

This is a solo-maintained project, so I can't promise a fixed response
window — but every report is read, acknowledged, and followed up until it
is resolved. I'm happy to credit you in the fix if you'd like.

## Scope

Nabi Markdown runs learning exercises in your browser, without accounts. Practice
text stays in page memory. In today's five, the page keeps each sheet's last checked
text for the summary even if you leave the exercise. Replacing a sheet or
starting a fresh set drops the corresponding text from the active set.
The previous summary stays until you finish another set.
Clearing progress or changing the saved language clears both. Reloading
the page or closing the tab discards the text. It is never saved or sent.

Quiz answers, guide searches and conversion text stay in page memory. Only
an explicit share action sends the score and a fixed test link to the device's
share sheet. Copying writes to the clipboard. The collection uses browser
storage only, with no account, cross-device sync or additional analytics.

The app keeps these entries in the browser's `localStorage` for
`onsoonlabs.com`. If that storage is unavailable (for example in some private
windows), progress lives in memory for the visit instead.

| Key | What it holds | When it is written |
|---|---|---|
| `onsoon-lang` | Screen language, `ko` or `en`. Shared with the Onsoon Labs hub on the same site | When you switch language |
| `nabimd.learning.v1` | Per language and per mark: tries, passes and the time of the last try; the ids of recent documents; whether new documents start blank, unlocked butterfly IDs, up to 100 distinct passed document keys and local practice dates | After each check; cleared by Settings → Clear progress |
| `nabimd.run.v1` | Five document IDs, current position and pass flags for the local day and language | Updated during practice. Cleared on completion, language change or clearing progress. The app checks the local date when reopening a saved set |
| `nabimd.consent.v1` | Your choice in the cookie settings: visit statistics on or off | When you choose in the banner or in Cookie settings |
| `nabimd.sound-muted` | Whether sound effects are off | When you turn sound on or off |
| `nabimd.signatures.v1` | Up to 10 lines you carved on the board (id, initials, line, time), so you see them before they are checked | When you carve a line |

Visit statistics use [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/)
and load **only after you agree** in the cookie banner ("Accept all", or
"Choose items" with visitor statistics on). Before that, the page loads no analytics script
and marks the beacon as already loaded, so a beacon added by the network edge
does not count the visit either. With consent, the beacon counts page views
by page address, including the guide, quiz, converter and collection, country and
referrer as totals. It does not receive what you write. You can withdraw
consent at any time from "Cookie settings" at the bottom of the home page.
Separately, and without consent because nothing identifies anyone, the server
keeps daily totals in its database (`usage_daily`): how many times a page was
opened in a browser, and how many runs of five were started and finished. Each
row is only a date (Korean time), an event name and a count. No IP address,
cookie, visitor id or text is stored; the IP address is used only for the
moment it takes to rate-limit the start and finish reports. Requests from
monitors, crawlers and the hourly production check are not counted.
Earlier releases kept progress in session storage; the app now deletes those
retired keys without reading them.

Builds configured with `VITE_SENTRY_DSN` send filtered browser error reports to
Sentry. This includes uncaught errors, rejected promises, and React render failures
(a grading failure reaches Sentry through one of these). Reports may contain the build revision,
exception type, allowed error messages, stack locations, and problem/boundary
tags. The app filters out draft bodies, request and user objects, interaction
breadcrumbs, and arbitrary extra data;
it does not enable session replay or performance tracing. This filtering is
not a guarantee that every error field is free of personal information.
SDK diagnostic metadata and discarded-event counts may also be sent. Sentry
retention and network/infrastructure handling are separate from the Summary
feedback policy below. See [monitoring details](docs/production-health-monitoring.md#client-error-reporting)
for the activation condition, filters, and limits of this notice.

After finishing five documents a learner may carve initials (up to 3 letters
or digits) and one line (up to 20 characters) on a public board. The line is
stored in D1 (`signatures`: id, initials, line, status, check count and
timestamps; no IP address, cookie or visitor id) and the public list shows
only the 12 most recent approved lines by creation time. The browser keeps
a separate copy of your last 10 lines, even before approval.

The app rejects common patterns for links, email addresses, @handles and
long digit sequences. A number spelled out in words or a handle without
`@` can pass, be stored and reach Cloudflare Workers AI for review.
Please leave out contact details.

The Worker sends only the initials and line to the model
(`@cf/google/gemma-4-26b-a4b-it`). The daily job repeats the contact check
before each retry. Each line gets at most five attempts, including the first.
Nobody reviews lines by hand. Undecided lines stay hidden from others. Undecided
and approved lines have no automatic deletion deadline.
The daily job deletes rejected lines once 30 days have passed
since creation. IP addresses are used only for rate limiting.

Earlier releases offered a private Summary note instead; the app no longer
shows that form, and the worker keeps accepting and expiring existing notes as
described below.

Optional Summary notes are sent to a Cloudflare Worker API and stored in D1.
Each feedback row contains a submission ID, the note, level, score, total number
of questions, app revision, and creation and expiry timestamps. Feedback
requests do not send exercise answers or account details. Notes are free text
and may contain information supplied by the sender; please do not include
sensitive personal information.

The feedback retention policy is at most 90 days. Rows expire after 89 days and
a daily cleanup deletes expired rows. Meeting the policy depends on that job
running successfully; expiry alone does not delete a row. IP addresses are
used for submission rate limiting but are not stored in feedback rows. This
statement describes application feedback storage, not all infrastructure logs.

The most valuable reports are:

- Script injection through Markdown rendering
- Feedback API abuse, unintended data disclosure, or retention/deletion failures
- Vulnerable or compromised dependencies (npm supply chain)
- Build/deploy pipeline issues

---

## 한국어 안내

보안 문제는 공개 이슈에 쓰지 말고 위 GitHub 비공개 신고 양식(또는
security@overwater.app)으로 알려주세요. 1인 유지보수 프로젝트라 확인까지
시간이 걸릴 수 있지만, 접수된 신고는 반드시 읽고 해결까지 진행 상황을
공유합니다.

학습은 계정 없이 브라우저에서 실행됩니다. 연습 글은 페이지 메모리에만
두고 저장하거나 보내지 않습니다. 오늘의 다섯 장에서는 연습 화면을 떠나도 각 장에서
마지막으로 확인한 글을 요약용으로 남깁니다. 한 장을 교체하거나 다섯 장을 새로
시작하면 바뀐 장의 글은 지웁니다. 이전 요약은 다음 다섯 장을 마칠 때까지 남습니다.
진도를 지우거나 저장된 언어를 바꾸면 둘 다 지웁니다. 새로고침하거나 탭을 닫으면
글은 복원되지 않습니다.

1분 테스트 답안, 사전 검색어, 변환할 글은 화면 메모리에서만 처리합니다. 결과를
직접 공유할 때 점수와 고정된 테스트 링크만 기기의 공유창에 넘깁니다. 복사를
선택하면 클립보드에 기록합니다. 도감은 이 브라우저에만 저장되며 다른 기기와
동기화되지 않습니다. 기존 방문 통계와 공개 한마디에 이 자료를 보내지 않습니다.

앱은 `onsoonlabs.com`의 브라우저 `localStorage`에 아래 항목을 남깁니다. 저장소를
쓸 수 없는 환경(일부 비공개 창 등)에서는 진도를 그 방문 동안 메모리에만 둡니다.

| 키 | 담는 것 | 저장하는 때 |
|---|---|---|
| `onsoon-lang` | 화면 언어(`ko` 또는 `en`). 같은 사이트의 Onsoon Labs 허브와 함께 씁니다 | 언어를 바꿀 때 |
| `nabimd.learning.v1` | 언어별·기호별 시도 수, 통과 수, 마지막 시도 시각, 최근 문서 id, 빈 종이 설정, 얻은 나비 ID, 통과한 서로 다른 문서 키 최대 100개, 학습한 현지 날짜 | 확인할 때마다. 설정 → 진도 지우기로 지웁니다 |
| `nabimd.run.v1` | 현지 날짜와 언어에 맞는 오늘의 다섯 장 문서 ID, 현재 번호, 각 장의 통과 여부 | 연습 중에 갱신합니다. 완료하거나 언어를 바꾸거나 진도를 지우면 삭제합니다. 저장한 다섯 장을 다시 열 때 현지 날짜를 확인합니다 |
| `nabimd.consent.v1` | 쿠키 설정에서 고른 것(방문 통계 켬·끔) | 배너나 쿠키 설정에서 고를 때 |
| `nabimd.sound-muted` | 효과음을 껐는지 | 소리를 켜거나 끌 때 |
| `nabimd.signatures.v1` | 보드에 새긴 한마디 최대 10개(id, 이니셜, 한마디, 시각). 검사 전에도 본인에게 보이게 합니다 | 한마디를 새길 때 |

방문 통계는 [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/)를
쓰며, 쿠키 배너에서 **동의한 뒤에만** 켭니다("모두 동의", 또는 "항목 고르기"에서
방문 통계를 켠 경우). 그 전에는 통계 스크립트를 부르지 않고, 네트워크 경계에서
끼워 넣은 beacon도 집계하지 않도록 "이미 불렀다"는 표시를 먼저 남깁니다. 동의하면
사전·테스트·변환기·도감을 포함한 주소별 방문 수, 나라, 유입 경로를
합계로 셉니다. 쓴 내용은 보내지 않습니다. 동의는 홈 아래의 "쿠키 설정"에서 언제든
거둘 수 있습니다.

이와 별개로, 누구인지 알아볼 수 있는 것이 없어 동의 없이, 서버는 데이터베이스에
날마다의 합계(`usage_daily`)를 남깁니다. 브라우저에서 화면을 연 횟수와 다섯 장
연습을 시작한 횟수, 마친 횟수입니다. 한 줄에는 날짜(한국 시간), 이벤트 이름,
횟수만 있습니다. IP 주소·쿠키·방문자 id·쓴 내용은 저장하지 않으며, IP 주소는
시작·완료 보고의 횟수를 제한하는 그 순간에만 씁니다. 감시 서비스, 크롤러, 매시
운영 점검의 요청은 세지 않습니다. 예전 버전은 진도를 세션 저장소에 두었고, 지금 앱은 그 키를 읽지
않고 지웁니다.

`VITE_SENTRY_DSN`을 설정한 빌드는 필터링한 브라우저 오류 보고를 Sentry로
보냅니다. 처리되지 않은 오류와 Promise 거부, React 렌더링 실패가 대상입니다(채점
실패도 이 경로 중 하나로 보고됩니다). 보고에는 빌드 리비전, 예외 유형, 허용된 오류 메시지, 스택 위치,
문제·오류 경계 태그가 포함될 수 있습니다. 앱은 답안 본문, 요청·사용자 객체,
상호작용 기록과 임의의 추가 데이터를 걸러내며, 세션 녹화나
성능 추적은 켜지 않습니다. 이 필터가 모든 오류 필드에 개인정보가 없음을
보장하지는 않습니다. SDK 진단 메타데이터와 폐기된 이벤트 집계도 전송될 수
있습니다. Sentry 보관 기간과 네트워크·인프라 처리는 아래 소감 보관 정책과
별개입니다. 활성 조건, 필터와 고지의 한계는
[모니터링 문서](docs/production-health-monitoring.md#client-error-reporting)를 참고하세요.

다섯 장을 마친 학습자는 공개 보드에 이니셜(글자·숫자 3자까지)과 한마디(20자까지)를
새길 수 있습니다. 한마디는 D1(`signatures`: id, 이니셜, 한마디, 상태, 검사 횟수,
시각. IP 주소·쿠키·방문자 id는 없음)에 저장됩니다. 공개 목록에는 승인된 글 중
작성 시각이 가장 최근인 12개만 나옵니다. 브라우저에는 승인 전에도 내가 새긴 최근
한마디 10개를 별도로 보관합니다.

흔한 형태의 링크·이메일·계정명(@아이디)·긴 숫자열은 미리 거부합니다. 말로 풀어 쓴
번호나 `@` 없는 계정명은 이 검사를 통과해 저장되고 Cloudflare Workers AI 심사에
넘어갈 수 있습니다. 연락처는 쓰지 마세요.

Worker는 이니셜과 한마디만 모델(`@cf/google/gemma-4-26b-a4b-it`)에 보냅니다.
매일 재심사할 때도 같은 연락처 검사를 먼저 합니다. 첫 심사를 포함해 총 5회까지
심사합니다. 사람이 직접 검토하지 않습니다. 그래도 판정이 나지 않은 글은 다른 사람에게
보이지 않은 채 남습니다. 판정이 나지 않은 글과 승인된 글에는 자동 삭제 기한이 없습니다.
거부된 글은 작성 후 30일이 지나면 매일 작업에서 삭제합니다. IP 주소는 과다 전송
제한에만 씁니다.

예전 버전은 대신 Summary에서 비공개 소감을 받았습니다. 지금 앱은 그 양식을 보여
주지 않으며, Worker는 남은 소감을 아래 정책대로 계속 받고 만료시킵니다.

Summary에서 선택적으로 보내는 소감은 Cloudflare Worker API를 통해 D1에
저장됩니다. 소감 행에는 전송 ID, 소감 내용, 레벨, 점수, 총 문항 수, 앱 리비전,
생성·만료 시각이 들어갑니다. 피드백 요청은 학습 답안이나 계정 정보를 보내지
않습니다. 소감은 자유 입력이므로 작성자가 개인정보를 포함할 수 있습니다.
민감한 개인정보는 적지 마세요.

소감 보관 정책은 최대 90일입니다. 생성 후 89일에 만료되며 일일 정리 작업이
만료 행을 삭제합니다. 정책을 지키려면 정리 작업이 정상 실행되어야 하며,
만료 시각이 지났다는 사실만으로 행이 삭제되지는 않습니다. IP 주소는 과다 전송
제한에 사용하지만 소감 행에는 저장하지 않습니다. 이는 애플리케이션의 소감
저장 범위에 대한 설명이며 모든 인프라 로그에 대한 보장은 아닙니다.

Markdown 렌더링 스크립트 주입, 피드백 API 악용·의도치 않은 정보 노출·보관 및
삭제 실패, 의존성 공급망과 빌드·배포 경로의 보안 문제를 신고해 주세요.
