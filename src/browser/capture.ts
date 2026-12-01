import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 화면 캡처 파일(작업 20261201-capture, docs/spec-capture.md C1·C4).
 * 이름은 지역 시각으로 "Agent Browser 캡처 YYYY-MM-DD HH.MM.SS.png". 같은 이름이 있으면 " (2)", " (3)"…을 붙인다.
 */
const pad = (n: number) => String(n).padStart(2, '0');
export function captureFileName(at: Date, n = 1): string {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}.${pad(at.getMinutes())}.${pad(at.getSeconds())}`;
  return `Agent Browser 캡처 ${day} ${time}${n > 1 ? ` (${n})` : ''}.png`;
}

/** 같은 초에 이름을 바꿔 가며 시도할 최대 수. 넘으면 마지막 오류를 그대로 던진다 */
const MAX_SAME_NAME_TRIES = 100;

/**
 * 덮어쓰지 않고 저장한다. 있는지 먼저 보고 쓰면 동시에 두 번 저장할 때 겹치므로, 없을 때만 만드는 쓰기('wx')로
 * 시도하고 이미 있으면(EEXIST) 다음 번호로 한다. 그 밖의 오류(권한·폴더 없음)는 바로 던진다. 저장한 경로를 돌려준다
 */
export async function saveCapture(dir: string, png: Buffer, at: Date): Promise<string> {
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
