import { markCards, type KoDoc } from "./build"

/** 기호 "할 일 목록": - [ ] 와 - [x] 로 했는지 안 했는지 표시한다. */
export const taskListDocs: readonly KoDoc[] = [
  {
    slug: "moving-prep",
    type: "할 일",
    title: "이사 준비",
    target: "# 이사 준비\n\n- [x] 이삿짐 업체 예약\n- [ ] 인터넷 이전 신청\n- [ ] 냉장고 비우기",
    prose: [["인터넷", "가스"], ["냉장고", "옷장"]],
  },
  {
    slug: "grocery-check",
    type: "장보기 메모",
    title: "장보기 체크",
    target: "# 장보기 체크\n\n- [x] 쌀\n- [x] 계란\n- [ ] 휴지\n- [ ] 세제",
    prose: [["계란", "두부"], ["세제", "비누"]],
  },
  {
    slug: "before-departure",
    type: "여행 계획",
    title: "출발 전 확인",
    target: "# 출발 전 확인\n\n- [ ] 여권 챙기기\n- [ ] 환전\n- [x] 숙소 예약 확인",
    prose: [["여권", "신분증"], ["환전", "교통카드 충전"]],
  },
  {
    slug: "meeting-followup",
    type: "회의 메모",
    title: "회의 후속 조치",
    target: "# 회의 후속 조치\n\n- [ ] 회의록 공유\n- [ ] 예산안 수정\n- [x] 다음 회의실 예약",
    prose: [["예산안", "일정표"], ["회의록", "결정 사항"]],
  },
  {
    slug: "bug-checks",
    type: "버그 신고",
    title: "신고 전 확인한 것",
    target: "# 확인한 것\n\n- [x] 앱을 다시 켰다\n- [x] 최신 버전이다\n- [ ] 다른 기기에서 해 보기",
    prose: [["다시 켰다", "껐다 켰다"], ["다른 기기", "다른 휴대폰"]],
  },
  {
    slug: "moa-roadmap",
    type: "README 조각",
    title: "만들 기능",
    target: "# 만들 기능\n\n- [x] 메모 쓰기\n- [x] 태그 붙이기\n- [ ] 메모 내보내기",
    prose: [["태그 붙이기", "폴더 만들기"], ["내보내기", "공유하기"]],
  },
  {
    slug: "kimjang",
    type: "할 일",
    title: "김장 준비",
    target: "# 김장 준비\n\n- [ ] 배추 절이기\n- [ ] 양념 만들기\n- [ ] 통에 담기",
    prose: [["배추", "무"], ["통에 담기", "항아리에 담기"]],
  },
  {
    slug: "ai-checklist",
    type: "AI에게 보내는 요청문",
    title: "체크리스트 요청",
    target: "# 요청: 체크리스트 만들기\n\n아래 항목을 빠짐없이 넣는다.\n\n- [ ] 준비물\n- [ ] 일정\n- [ ] 연락처",
    prose: [["빠짐없이", "모두"], ["연락처", "비상 연락처"]],
  },
  {
    slug: "kite",
    type: "할 일",
    title: "연날리기 준비",
    target: "# 연날리기 준비\n\n- [x] 대나무 살 다듬기\n- [ ] 한지에 무늬 그리기\n- [ ] 얼레에 실 감기",
    prose: [["무늬", "용"], ["한지", "색종이"]],
  },
  {
    slug: "drain",
    type: "할 일",
    title: "장마 전 베란다",
    target: "# 장마 전 베란다\n\n- [ ] 배수구 낙엽 치우기\n- [x] 창틀 청소\n- [ ] 빨래 건조대 들이기",
    prose: [["낙엽", "먼지"], ["창틀", "방충망"]],
  },
  {
    slug: "pet",
    type: "여행 계획",
    title: "고양이 맡길 준비",
    target: "# 고양이 맡길 준비\n\n- [x] 사료 소분\n- [x] 이동장 세척\n- [ ] 평소 쓰던 담요 챙기기",
    prose: [["담요", "방석"], ["평소", "집에서"]],
  },
  {
    slug: "fair",
    type: "회의 메모",
    title: "헌책 장터 뒷정리",
    target: "# 헌책 장터 뒷정리\n\n- [x] 천막 반납\n- [ ] 남은 책 기증\n- [ ] 판매 대금 입금",
    prose: [["천막", "탁자"], ["기증", "포장"]],
  },
]

export const taskListCards = markCards("task-list", taskListDocs)
