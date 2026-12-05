// HTTP 인증(아이디·비밀번호) 묻기(작업 20261204-http-auth, docs/spec-http-auth.md "막을 것과 알려진 한계").
// 판단만 한다. 띠는 사람 창이, 처리기 연결은 main이 한다.

export interface AuthRequest {
  isHuman: boolean;
  /**
   * 탭 본문(main frame)의 이동 요청인가. Electron의 isRequestForNavigation은 iframe 이동도 참이라 그대로 쓰지 않는다
   * (관문이 본문 이동 주소를 따라가 가린다, 자체 검토 1회차)
   */
  isMainFrameNavigation: boolean;
  isProxy: boolean;
  requestUrl: string;
  /** 지금 탭의 주소(주소창 사이트) */
  pageUrl: string;
}

const originOf = (url: string): string | undefined => {
  try {
    const o = new URL(url).origin;
    return o === 'null' ? undefined : o;
  } catch { return undefined; }
};

/**
 * 묻나 거부하나. 에이전트 탭은 언제나 거부(표 1). 내 탭은 페이지 이동과 프록시는 묻고(표 8),
 * 하위 요청은 주소창 사이트와 같은 origin만 묻는다(표 4, 크롬과 같음)
 */
export function authDecision(r: AuthRequest): 'ask' | 'deny' {
  if (!r.isHuman) return 'deny';
  if (r.isMainFrameNavigation || r.isProxy) return 'ask';
  const page = originOf(r.pageUrl);
  return page !== undefined && page === originOf(r.requestUrl) ? 'ask' : 'deny';
}

/**
 * 띠에 보일 것. host는 줄이지 않은 값, shownHost는 띠에 보일 값(길면 앞을 줄임), warning은 잘리지 않게 따로 보이는 경고.
 * text는 한 문장(시험·읽기 도구용)
 */
export interface AuthView { host: string; shownHost: string; proxy: boolean; insecure: boolean; warning?: string; text: string }

/** 띠에 보일 host의 최대 글자 수 */
const SHOWN_HOST_MAX = 48;
/**
 * 길면 앞을 줄여 끝(진짜 도메인·포트)을 남긴다. 뒤를 자르면 `hr.company.com.….evil.example` 같은 주소로 진짜 도메인을 가릴 수 있다
 * (표 5, 검증 1회차. 크롬도 앞을 줄인다)
 */
export function shortHost(host: string, max = SHOWN_HOST_MAX): string {
  return host.length <= max ? host : `…${host.slice(host.length - (max - 1))}`;
}

const DEFAULT_PORTS = new Set([80, 443]);

/** 실제로 요청한 host(프록시면 프록시 host)와 http 경고(표 5·8) */
export function authView(info: { isProxy: boolean; host: string; port: number; realm: string; scheme: string }, requestUrl: string): AuthView {
  const host = info.port && !DEFAULT_PORTS.has(info.port) ? `${info.host}:${info.port}` : info.host;
  // 프록시는 연결 방식(http·https)을 알 수 없어, 값이 그대로 가는 기본 인증(basic)이면 경고한다(자체 검토 1회차)
  const insecure = info.isProxy ? info.scheme.toLowerCase() === 'basic' : requestUrl.startsWith('http:');
  const warning = insecure ? '암호화되지 않은 연결' : undefined;
  const text = `${info.isProxy ? '프록시 ' : ''}${host}에서 아이디와 비밀번호를 요구합니다${warning ? ` · ${warning}` : ''}`;
  return { host, shownHost: shortHost(host), proxy: info.isProxy, insecure, ...(warning ? { warning } : {}), text };
}

interface Pending { id: number; contentsId: number; view: AuthView; url?: string; resolve(username?: string, password?: string): void }
const noHash = (url: string) => url.split('#')[0];

/**
 * 내 탭에서 기다리는 인증. 탭마다 차례로 하나씩 보인다. 로그인이면 값을 Electron에 넘기고 곧바로 버린다(저장하지 않는다, 표 7).
 * 취소·탭 닫기·이동이면 값 없이 끝난다(401 페이지)
 */
export class AuthPrompts {
  private pending: Pending[] = [];
  private ownId = 0;
  constructor(private readonly onChange: () => void, private readonly nextId: () => number = () => ++this.ownId) {}

  /** url: 인증을 요구한 요청 주소(멈추기·실패 때 그 요청의 인증만 취소한다) */
  add(contentsId: number, view: AuthView, resolve: (username?: string, password?: string) => void, url?: string): number {
    const id = this.nextId();
    this.pending.push({ id, contentsId, view, resolve, ...(url !== undefined ? { url: noHash(url) } : {}) });
    this.onChange();
    return id;
  }

  current(contentsId: number | undefined): (AuthView & { id: number }) | undefined {
    const p = this.pending.find((x) => x.contentsId === contentsId);
    return p && { id: p.id, ...p.view };
  }

  login(id: number, username: string, password: string): void { this.finish((p) => p.id === id, username, password); }
  cancel(id: number): void { this.finish((p) => p.id === id); }
  cancelTab(contentsId: number): void { this.finish((p) => p.contentsId === contentsId); }
  /** 본문 이동이 멈추거나 실패했다: 그 주소를 기다리던 인증만 취소(새 이동의 인증은 남긴다, A7·검증 1회차) */
  cancelUrl(contentsId: number, url: string): void { this.finish((p) => p.contentsId === contentsId && p.url === noHash(url)); }

  private finish(match: (p: Pending) => boolean, username?: string, password?: string): void {
    const done = this.pending.filter(match);
    if (!done.length) return;
    this.pending = this.pending.filter((p) => !match(p));
    for (const p of done) {
      if (username === undefined) p.resolve();
      else p.resolve(username, password);
    }
    this.onChange();
  }
}
