/**
 * Daily quests: three small goals a day with a coin reward each. Progress is
 * counted on the server from what the player really did; here we show it,
 * tell the player when one is done and let them collect the coins.
 */
import { t, type Key } from '../i18n';
import { RepoError } from '@vw/shared';
import type { QuestsInfo, RemoteRepo } from '../data/remoteRepo';
import { track } from '../telemetry';
import { icon } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface QuestsContext {
  remote: () => RemoteRepo | null;
  login: (note: string) => Promise<boolean>;
  setCoins: (coins: number) => void;
  sound: (name: 'reward' | 'error' | 'tap' | 'pop') => void;
  toast: (msg: string, sound?: 'reward' | 'error') => void;
}

const ICONS: Record<string, string> = { hang3: 'sparkles', rope1: 'bulb', gift2: 'gift', decor2: 'snowman', tip1: 'coins', rate1: 'star' };

export class QuestsUi {
  private info: QuestsInfo | null = null;
  /** Quests already announced as done, so the notice comes once. */
  private announced = new Set<string>();
  private loading: Promise<void> | null = null;

  constructor(private readonly ctx: QuestsContext) {
    $('btn-quests').onclick = () => void this.open();
    $('btn-quests-close').onclick = () => ($('quests-panel').hidden = true);
  }

  /** How many rewards wait to be collected. */
  get ready(): number {
    return this.info?.quests.filter((q) => !q.claimed && q.progress >= q.goal).length ?? 0;
  }

  /** Fetches progress (after the player did something) and announces finished quests. */
  refresh(): Promise<void> {
    const r = this.ctx.remote();
    if (!r) {
      this.info = null;
      this.renderBadge();
      return Promise.resolve();
    }
    this.loading ??= (async () => {
      try {
        const before = this.info;
        this.info = await r.quests();
        for (const q of this.info.quests) {
          const done = !q.claimed && q.progress >= q.goal;
          const key = `${this.info.day}|${q.id}`;
          // Announce only what got done now, not what was already done on load.
          if (done && before && before.day === this.info.day && !this.announced.has(key)) {
            this.ctx.toast(t('quests.ready', { n: q.reward }), 'reward');
          }
          if (done) this.announced.add(key);
        }
      } catch {
        /* offline or asleep: try again next time */
      } finally {
        this.loading = null;
        this.renderBadge();
        if (!$('quests-panel').hidden) this.render();
      }
    })();
    return this.loading;
  }

  private renderBadge(): void {
    const n = this.ready;
    const badge = $('quests-badge');
    badge.textContent = n ? String(n) : '';
    badge.hidden = n === 0;
  }

  private async open(): Promise<void> {
    this.ctx.sound('tap');
    $('quests-panel').hidden = false;
    // A guest sees what quests are and signs in from here, instead of a login form out of nowhere.
    if (!this.ctx.remote()) {
      this.renderGuest();
      return;
    }
    this.render();
    await this.refresh();
  }

  private renderGuest(): void {
    const text = Object.assign(document.createElement('p'), { className: 'muted center', textContent: t('quests.guest') });
    const btn = Object.assign(document.createElement('button'), { className: 'btn btn-green', textContent: t('auth.submitLogin') });
    btn.onclick = async () => {
      $('quests-panel').hidden = true;
      if (!(await this.ctx.login(t('quests.login')))) return;
      await this.open();
    };
    $('quests-list').replaceChildren(text, btn);
    $('quests-reset').textContent = '';
  }

  private render(): void {
    const box = $('quests-list');
    const i = this.info;
    if (!i) {
      box.replaceChildren(Object.assign(document.createElement('p'), { className: 'muted small center', textContent: t('quests.loading') }));
      return;
    }
    box.replaceChildren(
      ...i.quests.map((q) => {
        const row = document.createElement('div');
        row.className = `quest${q.claimed ? ' claimed' : q.progress >= q.goal ? ' done' : ''}`;
        const ico = document.createElement('span');
        ico.className = 'quest-ico';
        ico.innerHTML = icon(ICONS[q.id] ?? 'quests');
        const body = document.createElement('div');
        body.className = 'quest-body';
        const title = document.createElement('b');
        title.textContent = t(`quest.${q.id}` as Key, { n: q.goal });
        const bar = document.createElement('div');
        bar.className = 'quest-bar';
        const fill = document.createElement('span');
        fill.style.width = `${Math.round((q.progress / q.goal) * 100)}%`;
        bar.append(fill);
        const count = document.createElement('small');
        count.textContent = `${q.progress} / ${q.goal}`;
        body.append(title, bar, count);
        const btn = document.createElement('button');
        btn.className = q.claimed ? 'quest-btn claimed' : 'quest-btn';
        btn.textContent = q.claimed ? '✓' : t('quests.claim', { n: q.reward });
        btn.disabled = q.claimed || q.progress < q.goal;
        btn.onclick = () => void this.claim(q.id);
        row.append(ico, body, btn);
        return row;
      }),
    );
    const left = 24 - new Date().getUTCHours();
    $('quests-reset').textContent = t('quests.reset', { h: left });
  }

  private async claim(id: string): Promise<void> {
    const r = this.ctx.remote();
    if (!r) return;
    try {
      const res = await r.claimQuest(id);
      this.info = res;
      this.ctx.setCoins(res.coins);
      this.ctx.sound('reward');
      track('quest_claim', { quest: id });
    } catch (e) {
      this.ctx.sound('error');
      if (!(e instanceof RepoError)) throw e;
      await this.refresh();
    }
    this.render();
    this.renderBadge();
  }
}
