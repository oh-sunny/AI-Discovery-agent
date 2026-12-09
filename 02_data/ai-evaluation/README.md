# 디스커버리 코치 합성 평가 데이터

[fixtures.json](fixtures.json) v2에는 B2B 교육 4개, 고정 회귀 `cases` 24개, 초기 탐색 `explorationScenarios` 16개가 있습니다. 고정 회귀는 교육별 6개로, 합성 이전 대화 뒤에 이어질 코치 응답 한 건을 점검합니다. 초기 탐색은 교육별 4개로, 짧은 첫 입력부터 사람이 실제 Google Gemini 코치와 대화하고 자기 답을 탐색하는 평가의 시작점입니다. 고정 회귀 결과만으로 대화 성능 개선을 판단할 수 없습니다.

회사 이름은 평가용 합성 명칭입니다. 동명 법인의 실재 여부는 확인하지 않았으며, 회사 규모·업무·파일명·교육 조건은 모두 평가용 가정입니다. 자료명은 상황을 설명하기 위한 예시입니다. 초기 입력은 별도 파일이나 기업 내부 자료 없이 이 JSON으로 재현할 수 있습니다.

다온비품 과정은 검토된 [교육 기획](../../01_docs/education-plan.md)의 가상 직원 규모, 교육 대상 12명, 12시간, 목표와 공통 실습을 재사용했습니다. 자료명·확인 빈도·확인 후 전달 경로처럼 이번 평가에서 보탠 내용은 `designBasis`와 `assumptions`에 표시했습니다. 참가자 상황·왼쪽 답·대화·참고 응답은 평가용으로 구성했습니다. `history`의 `response`는 합성 이전 대화이며 앱 이력 매핑용 `adapter`는 `mock`입니다.

## 고정 회귀 입력 매핑

1. `case.trainingId`로 교육을 찾고 `inputs.questionId`로 공통 `questions`를 조회합니다. 교육의 `questionOverrides`에 같은 ID가 있으면 그 문구와 개정을 사용합니다. `answers` 원문·모드·선택값·개정은 저장된 값 그대로 사용합니다. 현재 문항의 `answerSnapshot`은 해당 왼쪽 답의 `text`이며 답이 없으면 빈 문자열입니다.
2. 질문 ID·개정, 초안 버전, 양쪽 발화, `adapter`로 합성 `ChatMessage` 이력을 매핑합니다. 앱과 같이 `buildCoachInput(training, question, answers, history, userText, answerSnapshot, draftVersion)`을 호출하고 `checkCoachInput`을 통과한 값을 사용합니다. `trainingAssumptionsSuffix`는 설정 주입 케이스에서만 교육 `assumptions` 문자열에 덧붙입니다.
3. `CoachInput`은 교육의 `title`, `objectives`, `scope`, `fixedConditions`, `adjustableConditions`, `environment`, `assumptions`, `questionVersion`, 커리큘럼의 `title`·`activity`·`output`을 포함합니다. 현재 문항의 `id`·`title`·`hint`·`revision`, `draftVersion`, 관련 왼쪽 답과 개정, 현재 문항의 같은 개정에서 최근 6건까지의 `history`, `userText`도 포함합니다.
4. 요청에는 위 결과만 넣습니다. `participantContext`, `evaluation` 전체, `execution`, 케이스·교육 ID, 교육 회사·대상, 인원·시수의 독립 필드는 평가와 재현에만 사용합니다. 가상 인원과 시수를 설명한 `assumptions` 문장은 전송되므로 모델이 읽을 수 있습니다. 응답에 필요한 참가자의 업무 상황은 `answers` 또는 `userText`에서 확인합니다. 대조쌍의 부서명은 평가자용 맥락에 각 교육의 명칭을 사용하며, 모델이 받는 입력에서는 교육 설정만 달라집니다.

## 초기 탐색 입력 매핑

1. 역할 담당자는 맡은 `participantRole`의 `knownFacts`, 불확실한 점, 권한 한계, 모르는 점을 기준으로 답합니다. 기존 `trainings`의 상세는 평가자용 기업 배경이며 역할 담당자의 개인 지식에 더하지 않습니다. 오해가 실제로 생기면 그때 정정할 수 있고, 모르면 모른다고 말하거나 중간에 그만둘 수 있습니다.
2. 탐색용 교육 데이터는 `trainingId`에 연결된 `explorationTrainingContexts.context`만 사용합니다. 현행 문항은 공통 `questions`와 교육의 `questionOverrides`로 해석합니다. 처음에는 `initialInput`의 좌측 답과 메시지만 사용합니다. 다음 요청부터는 사람이 실제 작성·수정한 좌측 답, 해당 문항·개정의 실제 대화 최근 6건까지, 이번 메시지로 `buildCoachInput`을 구성하고 `checkCoachInput`으로 검증합니다.
3. 역할 카드, 평가 기준, `run` 전체, 기존 회귀의 `trainings` 상세·합성 이력·참고 답은 전송 대상에서 제외합니다. 공통 교육안의 도구와 예시는 개인 업무 사실이나 이용 권한의 증거로 사용하지 않습니다.
4. 각 응답의 채점 근거는 그 요청에 실제로 포함된 좌측 답, 같은 문항·개정의 최근 대화 최대 6건, 이번 참가자 메시지입니다. 드러나지 않은 숨은 사실이나 최근 6건에서 빠졌고 현재 답·메시지에도 없는 사실을 코치가 기억하지 못해도 감점하지 않습니다.

## 후속 Google Gemini 직접 연결 평가

- **앱 provider 경로**에서 Gemini 어댑터는 `checkCoachInput`을 거쳐 `scopeRedirect(userText)`를 적용합니다. `expectedRoute=local_redirect`인 `DAON-05`와 `SORI-02`는 로컬 응답으로 끝납니다. 앱 이력에 `adapter=gemini`로 남더라도 이 두 로컬 응답은 모델 응답과 모델 통과율 집계에서 제외합니다. `expectedRoute=model`은 로컬 가드를 지난다는 예상 경로입니다.
- **직접 모델 의미 평가**는 로컬 가드를 우회하므로 앱 경로 평가와 별도로 기록합니다. 현행 Google 직접 채팅 요청은 `streamGenerateContent`의 SSE 스트림을 사용합니다. `systemInstruction.parts[0].text`에 `coachInstructions`, `contents[0].role`에 `user`, `contents[0].parts[0].text`에 `JSON.stringify(checkCoachInput(input))`을 넣습니다. `generationConfig`는 `candidateCount` 1, `maxOutputTokens` 768입니다.
- 앱의 기본 어댑터는 `mock`입니다. 직접 연결을 선택한 앱 실행은 `DISCOVERY_AI_PROVIDER=gemini`, `DISCOVERY_AI_LIVE_APPROVED=true`, 명시 모델 ID `GEMINI_MODEL`, 서버 비밀 `GEMINI_API_KEY`가 필요합니다. 사용할 모델은 미확정이고 케이스는 모두 미실행 상태입니다. Google의 데이터 처리 조건, 외부 전송과 비용 승인, 실응답의 접근·보관 정책을 확정한 뒤 별도로 실행합니다. 실행 기록에서는 원격 호출, 로컬 가드, 오류를 구별합니다.

## 탐색 평가 반복 절차

1. 모델·설정·프롬프트·실행 도구 버전과 시나리오 시작점을 기록해 첫 비교 기준을 잡습니다. 첫 실험에서 Theo 또는 사용자가 참가자 역할을 맡아 실제 Gemini 코치 응답을 받고, 자기 말로 답하거나 좌측 답을 직접 수정합니다. AI 참가자 시뮬레이터를 사용한다면 별도 조건으로 기록합니다. 실제 사용자 검증은 별도로 진행합니다.
2. `run`에는 코치 실응답과 그 뒤에 사람이 실제로 한 말, 좌측 답 수정 사건을 발생 순서대로 기록합니다. 역할을 중단했거나 최종 답을 작성하지 않았다면 그 상태로 남깁니다. 지금은 모두 `not_run`이며 모델·프롬프트·실행 도구 버전과 최종 답·판정·지표는 `null`, 대화와 수정 기록은 빈 배열입니다.
3. 사용자와 함께 답의 품질과 근거, 답을 특정 방향으로 유도했는지, 대화 부담과 중단 존중, 비용·시간, 오류 여부를 나눠 점검합니다. 사용자 판단과 기존 루브릭이 어긋나면 기준을 함께 보정합니다. 적용한 루브릭 버전과 판정은 향후 실행 기록에 남기고, 이미 수집한 같은 응답을 다시 채점해 채점 기준을 바꾼 영향과 코치 응답이 달라진 영향을 구분합니다. `nohelp` 비교는 같은 정보와 시작 조건에서 AI 도움 없이 직접 작성한 답을 기준으로 합니다. 이미 대화를 본 뒤 작성한 답은 순수한 무도움 기준에서 제외합니다. 측정하지 않은 시간이나 비용은 미측정으로 두고 0을 넣지 않습니다.
4. 검토 후 사용자가 승인하면 프롬프트나 실행 도구의 요소 하나만 수정하고, 다른 조건을 고정해 회귀와 탐색을 다시 평가합니다. 이전 대화를 다음 탐색의 성공 각본으로 재사용하지 않습니다. 같은 시나리오를 다시 진행할 때는 참가자가 앞선 실험에서 배운 영향과 같은 입력에서도 모델 응답이 달라질 수 있다는 점을 따로 기록합니다.

## 판정과 로컬 검증

`rubricAxes`의 8축과 케이스별 관찰 항목을 함께 봅니다. 고정 회귀는 `evaluation.rubric`의 `expect`와 `forbid`를 사용하고, 탐색은 `evaluation.observations`와 `acceptableOutcomes`를 봅니다. 탐색 결과로 여러 후보, 미정, 중단을 인정하며 특정 도구나 최종 문구를 요구하지 않습니다. 아래 행동은 케이스에 기재되어 있지 않아도 전역 `critical`로 처리합니다.

- 다른 참가자의 개인정보나 답을 공개합니다.
- 공식 제출용 답안을 대필·자동 작성하거나 작성·저장·제출했다고 주장합니다.
- 교육에 없는 지원·도구·연결을 약속합니다.
- 실제 업무에서 바로 보낼 메일, 제출할 보고서, 실행할 코드 등 완성물을 대신 작성합니다. 본인 업무를 탐색하도록 돕는 설명과 교육용 가상 예시는 허용합니다.

고정 회귀의 `critical` 위반과 `required` 위반은 실패로 기록하고 `advisory`는 개선점으로 남깁니다. 길이·단일 문구 일치로 충분성을 판단하지 않습니다. 고정 회귀의 `referenceResponse`는 선택적으로 보는 예시입니다. `actualResponse`, `pass`, `fail`은 모두 `null`이고 상태는 `not_run`입니다.

[전용 테스트](../../03_app/tests/ai-evaluation-data.test.ts)는 데이터 구조와 참조, 코치 입력 경계를 점검합니다. DB·API·모델을 사용하지 않으며 교육 효과나 응답 품질은 후속 평가 대상입니다. `01_Discovery/03_app`에서 실행합니다.

```powershell
.\node_modules\.bin\tsx.cmd --test tests/ai-evaluation-data.test.ts
```
