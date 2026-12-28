// bot: 봇 목록과 지난 대화. 봇에게 말하는 것은 orchestration send --to bot:<이름> 이다(mail.ts)
import { botChats, botTerm, listBots } from '../bots.ts';
import { clean } from '../mail.ts';
import { Fail, str, wrap, type Commands } from './args.ts';

const known = (raw: string): string => {
  const name = raw.normalize('NFC').trim();
  if (!listBots().some((b) => b.name === name)) throw new Fail('bot_not_found', `그런 봇이 없습니다: ${clean(name)}. 있는 봇은 orca bot list 로 보십시오.`);
  return name;
};
/** 봇의 터미널. 꺼져 있으면 띄운다 */
export const botAt = async (raw: string): Promise<string> => botTerm(known(raw));

export const botCommands = (): Commands => ({
  'bot list': {
    use: `[--json]
  봇에게 말하려면 orca orchestration send --to bot:<이름> 을 쓰십시오. 꺼져 있으면 띄웁니다.`,
    flags: [],
    run: async (c) => {
      const chats = await botChats(), bots = listBots().map((b) => ({ id: b.name, name: b.name, agent: 'claude', paused: false, linked: true, specialty: clean(b.about), chats: { count: chats.filter((x) => x.bot === b.name).length, home: !!b.sid } }));
      return wrap(c.flags, { bots, unreachable: [] }, bots.map((b) => `${b.name}  ${b.specialty}  대화 ${b.chats.count}`).join('\n') || '봇이 없습니다.');
    },
  },
  'bot chats': {
    use: `[--bot <이름>] [--json]`, flags: ['bot'],
    run: async (c) => {
      const name = str(c.flags, 'bot'), chats = await botChats(name && known(name));
      return wrap(c.flags, { chats }, chats.map((x) => `${x.id}  ${x.bot}  ${clean(x.title)}${x.home ? '  (지금 대화)' : ''}`).join('\n') || '지난 대화가 없습니다.');
    },
  },
});
