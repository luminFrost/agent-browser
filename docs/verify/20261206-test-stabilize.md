# 검증 보고: 20261206-test-stabilize (시험 안정화)

**결론: 통과.** 판정 커밋 62c8f3f(브랜치 chore/test-stabilize). 검증 강도 보통: 확인 명령을 이 커밋에서 새로 돌리고, 수행을 보지 않은 aif:reviewer 한 명이 목표 문서와 대조했다.

**사람이 할 일:** `/aif:deliver`로 전달을 승인한다. PR의 CI 통과(T5 일부)는 PR을 연 뒤 병합을 부탁하기 전에 확인한다.

## 기준·판정·증거 (62c8f3f에서 새로 만든 증거)
| 기준 | 판정 | 증거 |
|---|---|---|
| T1 녹화 단위 시험 종료 코드 0, 처리되지 않은 오류 없음 | PASS | `npx vitest run src/browser/recording.test.ts` 5번 모두 종료 코드 0·"Unhandled" 0. 검토자: 고치기 전 시험 파일로는 종료 코드 1·`ERR_INVALID_STATE` 재현, `done()`을 빼면 다시 실패(3/3) |
| T2 F1·F2 20번 연속 통과 | PASS | `--repeat-each=20` 종료 코드 0, 20 passed(32.8s) |
| T3 C5 두 건 20번 연속 통과 | PASS | `--repeat-each=20` 종료 코드 0, 40 passed(1.0m). 드문 실패(부하 중 70번에 1번)의 원인은 확정 못 함 — 사람 결정으로 찾은 틈만 고침(spec "수행 중 결정") |
| T4 고친 시험이 여전히 잡는다 | PASS | 검토자: `recording.test.ts` `done()` 제거 → 실패, `followMove.ts`의 `|| 'about:blank'`→`?? ''` → 단위 2건 실패. 이 커밋에서 `capture.ts` `mkdir` 제거 → C5 실패, 오류에 `본 알림: "캡처를 저장하지 못했습니다: ENOENT"`. 모두 되돌림 |
| T5 `npm test`·lint 종료 코드 0, PR CI 통과 | PASS(로컬) · CI는 전달 때 | `npm test` 종료 코드 0(단위 42파일 478건, E2E 249건), `npm run build` 0, `npm run lint` 0(검토자). CI는 PR을 연 뒤 `gh pr checks`·`mergeStateStatus` CLEAN 확인 |
| 범위 "안 한다"(skip·only·retries·단언 빼기·시간 초과만 늘리기 없음) | PASS | 검토자 diff 확인 |
| 앱 쪽 결함 범위(한 곳, 호출자 맞음) | PASS | 검토자: `moveOf`의 두 호출자(addSession·sessionChanged)가 같은 열쇠를 씀 |

## 후속 (고칠지는 사람이 정함)
- 녹화 시험 뒤 정리가 `fakeDeps` 밖의 가짜 녹화기를 쓰는 미래 시험에서는 10초 시간 초과로 흐리게 실패할 수 있음(지금 시험은 해당 없음).
- C5 성공 때 알림 읽기를 기다리는 부분에 시간 상한이 없음(드묾, 통과 여부에는 영향 없음).
- `npm test` 중 앱 출력에 `DownloadItem used after being destroyed`(처리되지 않은 프로미스 거부 경고)가 매번 한 번 보임. 시험은 실패하지 않음.
- 캡처 C5 드문 실패의 원인(부하 중 파일이 10초 안에 생기지 않음). 다음에 실패하면 오류에 그때 알림이 남는다.

## 수행 쪽 기록 (검증 전 자체 검사, 독립 증거 아님)
| 기준 | 고친 곳 | 반복 확인 | 일부러 깨뜨린 줄 → 결과 |
|---|---|---|---|
| T1 녹화 단위 시험 | `src/browser/recording.test.ts` 시험 뒤 정리(녹화 중인 채 끝난 시험의 파일을 닫음) | 10번 모두 종료 코드 0, "Unhandled" 0 | 정리에서 `done()`을 빼면 3번 모두 종료 코드 1·처리되지 않은 오류 |
| T2 따라 보기 F1·F2 | 앱 `src/browser/followMove.ts`(빈 주소 = about:blank), `humanWindow.ts`가 사용. 단위 `followMove.test.ts` | 고치기 전 20번 중 12번 실패(재현) → 고친 뒤 20/20 통과 | `|| 'about:blank'`를 `?? ''`로 되돌리면 단위 2건 실패, E2E 10번 중 7번 실패 |
| T3 캡처 C5 | `tests/e2e/capture.spec.ts` 둘째 C5: 다 써질 때까지 읽기, 파일이 안 생기면 본 알림을 오류에 남김(알림 읽기는 따로 돎) | 고치기 전 혼자 40/40 통과, CPU 부하 8개로 70번 중 1번 실패(원인 확정 못 함, 사람 결정으로 찾은 틈만 고침). 고친 뒤 두 C5 20번씩 40/40 통과 | 앱의 폴더 만들기(`capture.ts` `mkdir`)를 빼면 실패하고 오류에 `본 알림: "캡처를 저장하지 못했습니다: ENOENT"` |
| T5 | — | `npm test` 종료 코드 0(단위 478, E2E 249, b06aa82), `npm run lint` 0 | — |

- 자체 검토(`/code-review` 1회): Critical·Major 없음. 작은 지적 2건 중 C5 알림 읽기가 폴더 확인을 늦출 수 있는 것은 이번 목표에 닿아 고침(9730ba5). 녹화 시험 뒤 정리가 다른 가짜 녹화기를 쓰는 미래 시험에서 끝없이 기다릴 수 있는 것은 후속.
- 후속: `npm test` 중 앱 출력에 `DownloadItem used after being destroyed`(처리되지 않은 프로미스 거부 경고)가 한 번 보임. 시험은 실패하지 않음, 이번 범위 밖.
