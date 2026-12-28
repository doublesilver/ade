// 「터미널 번호 → 지금 화면 한 장과 주소」. 서버를 따로 열지 않고 함수만 둔다. 열쇠를 거친 ADE 서버가 부른다.
// agent-browser 의 stream 은 열쇠가 없어(127.0.0.1 의 아무 프로그램이 조작까지 한다) 쓰지 않고, 크롬에서 직접 찍는다.
// 보는 것은 쓰는 것으로 치지 않는다. 화면을 켜 두어도 30분 뒤에는 꺼진다.
import { attach } from './cdp.ts';
import { pages, running } from './state.ts';

export type Screen = { page: string; profile: string; url: string; title: string; jpeg: Buffer };

export async function screen(terminal: string, quality = 60): Promise<Screen | null> {
  const page = pages().filter((p) => p.owner === terminal).sort((a, b) => b.at - a.at)[0];
  if (!page) return null;
  const chrome = await running(page.profile);
  if (!chrome) return null;
  try {
    const tab = await attach(chrome.cdp, page.target);
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }, 3000);
    // 확인창이 떠 있으면 그림이 오지 않는다
    const shot = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality }, 3000);
    const { targetInfo } = await chrome.cdp.send('Target.getTargetInfo', { targetId: page.target });
    return { page: page.id, profile: page.profile, url: targetInfo.url, title: targetInfo.title, jpeg: Buffer.from(shot.data, 'base64') };
  } catch {
    return null;
  } finally {
    chrome.cdp.close();
  }
}
