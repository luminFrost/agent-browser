/* global chrome */
// 확장 권한으로 모든 탭 주소를 돌려준다(실험 1의 누출 길: 에이전트가 이걸 부를 수 있으면 사람 탭 주소가 샌다)
chrome.runtime.onMessage.addListener((_msg, _sender, reply) => {
  chrome.tabs.query({}).then((t) => reply({ urls: t.map((x) => x.url) })).catch((e) => reply({ err: String(e) }));
  return true;
});
