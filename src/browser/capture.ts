import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/**
 * 화면 캡처 파일(작업 20261201-capture, docs/spec-capture.md C1·C4).
 * 이름은 지역 시각으로 "Agent Browser 캡처 YYYY-MM-DD HH.MM.SS.png". 같은 이름이 있으면 " (2)", " (3)"…을 붙인다.
 */
const pad = (n: number) => String(n).padStart(2, '0');
/** 지역 시각 "YYYY-MM-DD HH.MM.SS"와 둘째부터 " (n)". 캡처·녹화 파일 이름이 함께 쓴다 */
export function stampedName(prefix: string, at: Date, n: number, ext: string): string {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}.${pad(at.getMinutes())}.${pad(at.getSeconds())}`;
  return `${prefix} ${day} ${time}${n > 1 ? ` (${n})` : ''}.${ext}`;
}
export function captureFileName(at: Date, n = 1): string {
  return stampedName('Agent Browser 캡처', at, n, 'png');
}

/** 같은 초에 이름을 바꿔 가며 시도할 최대 수. 넘으면 마지막 오류를 그대로 던진다 */
const MAX_SAME_NAME_TRIES = 100;

/**
 * 덮어쓰지 않고 저장한다. 있는지 먼저 보고 쓰면 동시에 두 번 저장할 때 겹치므로, 없을 때만 만드는 쓰기('wx')로
 * 시도하고 이미 있으면(EEXIST) 다음 번호로 한다. 폴더가 없으면 먼저 만든다. 그 밖의 오류(권한, 폴더 자리에 파일)는 바로 던진다. 저장한 경로를 돌려준다
 */
export async function saveCapture(dir: string, png: Buffer, at: Date): Promise<string> {
  await mkdir(dir, { recursive: true }); // 다운로드 폴더가 아직 없을 수 있다(파일 다운로드와 같이 만든다)
  for (let n = 1; ; n++) {
    const path = join(dir, captureFileName(at, n));
    try {
      await writeFile(path, png, { flag: 'wx' });
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= MAX_SAME_NAME_TRIES) throw e;
    }
  }
}

/** 캡처 결과 알림 글. 클립보드 복사가 실패했으면 덧붙인다(저장만 알리면 붙여 넣을 때 옛 내용이 나와도 모른다) */
export function captureNotice(result: { path: string } | { error: NodeJS.ErrnoException }, clipboardOk: boolean): string {
  const main = 'path' in result
    ? `캡처를 저장했습니다: ${basename(result.path)}`
    : `캡처를 저장하지 못했습니다: ${result.error.code ?? result.error.message}`;
  return clipboardOk ? main : `${main} (클립보드 복사 실패)`;
}
