import { describe, expect, it } from 'vitest';
import { REDACTED, redactCredentials } from './redact';

// 작업 20261204-http-auth 막을 것 표 10(사람 결정 2026-12-05): 에이전트에게 가는 CDP 메시지에서 인증 헤더 값을 가린다
const SECRET = 'Basic aHItdXNlcjpwdy03ZjNrLW9ubHktaW4tdGVzdHM=';

describe('redactCredentials', () => {
  it('요청 헤더 목록(대소문자 무관)의 Authorization·Proxy-Authorization 값을 가린다', () => {
    const m = { method: 'Network.requestWillBeSentExtraInfo', params: { requestId: '1', headers: { Authorization: SECRET, 'proxy-authorization': SECRET, Accept: 'text/html' } } };
    const out = redactCredentials(m);
    expect(out.params.headers).toEqual({ Authorization: REDACTED, 'proxy-authorization': REDACTED, Accept: 'text/html' });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(m.params.headers.Authorization).toBe(SECRET); // 원본은 바꾸지 않는다
  });
  it('깊이 들어간 헤더(Network.requestWillBeSent의 request.headers, Fetch.requestPaused, 배열 형태)도 가린다', () => {
    const m = {
      method: 'Fetch.requestPaused',
      params: {
        request: { url: 'http://x/', headers: { AUTHORIZATION: SECRET } },
        responseHeaders: [{ name: 'Authorization', value: SECRET }, { name: 'X', value: 'y' }],
      },
    };
    const out = redactCredentials(m);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.params.responseHeaders[1]).toEqual({ name: 'X', value: 'y' });
  });
  it('헤더 원문 글자(headersText)의 해당 줄 값을 가린다', () => {
    const text = `GET / HTTP/1.1\r\nHost: x\r\nAuthorization: ${SECRET}\r\nproxy-authorization: ${SECRET}\r\n\r\n`;
    const out = redactCredentials({ method: 'Network.responseReceivedExtraInfo', params: { headersText: text } });
    expect(out.params.headersText).not.toContain(SECRET);
    expect(out.params.headersText).toContain(`Authorization: ${REDACTED}`);
    expect(out.params.headersText).toContain('Host: x');
  });
  it('인증 헤더가 없는 메시지는 그대로(같은 객체) 돌려준다', () => {
    const m = { id: 3, result: { data: 'iVBOR...big screenshot' } };
    expect(redactCredentials(m)).toBe(m);
  });
  it('네트워크 이벤트(Network·Fetch)가 아닌 메시지는 바꾸지 않는다: 스크립트 결과·페이지 글자(검증 2회차)', () => {
    const evalResult = { id: 7, result: { result: { type: 'object', value: { authorization: 'Bearer app-data' } } } };
    expect(redactCredentials(evalResult)).toBe(evalResult);
    const dom = { method: 'DOM.setChildNodes', params: { nodes: [{ nodeValue: 'Authorization: Bearer docs-example' }] } };
    expect(redactCredentials(dom)).toBe(dom);
  });
  it('값이 글자가 아니면 건드리지 않는다', () => {
    const m = { method: 'Network.requestWillBeSent', params: { headers: { authorization: 5 } } };
    expect(redactCredentials(m).params.headers.authorization).toBe(5);
  });
});
