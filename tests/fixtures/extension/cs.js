/* global document */
// 시험용 확장(작업 20261128-ext-hiding): 페이지에 표시를 남기고, 확장 세계 객체를 콘솔로 낸다(실험 2의 누출 길).
// all_frames라 iframe(웹 OOPIF)에서도 돈다(H5). /nocs 주소에서는 돌지 않는다(manifest exclude_matches, 문맥 id 겹침 시험용)
document.documentElement.dataset.ext = 'cs';
globalThis.__extWorld = true;
setTimeout(() => console.log('ext-log', { secret: 1 }), 300);
// 잡히는 예외(F6): 에이전트가 setPauseOnExceptions all이면 확장 프레임에서만 멈춘다
setTimeout(() => { try { throw new Error('ext-throw'); } catch { /* 시험용 */ } }, 800);
