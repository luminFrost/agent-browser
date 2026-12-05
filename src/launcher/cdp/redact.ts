// 에이전트에게 가는 CDP 메시지에서 인증 헤더 값을 가린다(작업 20261204-http-auth 막을 것 표 10, 사람 결정 2026-12-05).
// 사람이 내 탭에서 로그인하면 Chromium이 그 인증을 같은 저장소의 에이전트 탭 요청에도 붙인다(표 3, 알려진 한계).
// 그 요청의 Network·Fetch 이벤트에는 Authorization(아이디:비밀번호의 base64) 원문이 실린다. 이름은 두고 값만 가린다.

export const REDACTED = '(agent-browser가 가림)';

const SECRET_HEADER = /^(proxy-)?authorization$/i;
/** 헤더 원문 글자(headersText 등)의 "Authorization: 값" 줄 */
const SECRET_LINE = /^((?:proxy-)?authorization:[ \t]*)[^\r\n]*/gim;
/** 빠르게 거르기: 이 글자가 없으면 메시지를 그대로 둔다(스크린샷 같은 큰 메시지를 뒤지지 않게) */
const MAYBE = /authorization/i;
/**
 * 가리는 메시지: 네트워크 이벤트(Network·Fetch)만. 스크립트 결과·페이지 글자처럼 사이트·앱의 데이터는 바꾸지 않는다(검증 2회차).
 * Chromium이 붙인 인증 값이 실리는 곳은 이 이벤트들이다
 */
const NETWORK_EVENT = /^(Network|Fetch)\./;

const walk = (v: unknown): unknown => {
  if (typeof v === 'string') return MAYBE.test(v) ? v.replace(SECRET_LINE, `$1${REDACTED}`) : v;
  if (Array.isArray(v)) {
    // [{ name, value }] 꼴 헤더 목록
    return v.map((item) => {
      if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string' && SECRET_HEADER.test((item as { name: string }).name)
        && typeof (item as { value?: unknown }).value === 'string') return { ...item, value: REDACTED };
      return walk(item);
    });
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = SECRET_HEADER.test(k) && typeof val === 'string' ? REDACTED : walk(val);
    return out;
  }
  return v;
};

/** 네트워크 이벤트에 인증 헤더가 있을 수 있으면 값을 가린 사본을, 아니면 같은 객체를 돌려준다. serialized: 이미 만든 JSON(다시 만들지 않게) */
export function redactCredentials<T>(m: T, serialized?: string): T {
  const method = (m as { method?: unknown } | null)?.method;
  if (typeof method !== 'string' || !NETWORK_EVENT.test(method)) return m;
  if (!MAYBE.test(serialized ?? JSON.stringify(m))) return m;
  return walk(m) as T;
}
