/* global document */
// 시험용 확장(카드 20261128-ext-hiding): 페이지에 표시를 남기고, 확장 세계 객체를 콘솔로 낸다(실험 2의 누출 길)
document.documentElement.dataset.ext = 'cs';
globalThis.__extWorld = true;
setTimeout(() => console.log('ext-log', { secret: 1 }), 300);
