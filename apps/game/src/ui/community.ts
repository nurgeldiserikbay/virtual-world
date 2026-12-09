import { t, type Key } from '../i18n';
import { RepoError } from '@vw/shared';
import { track } from '../telemetry';
import { API_BASE, type BoardEntry, type RatingInfo, type RemoteRepo, type TipsInfo } from '../data/remoteRepo';
import type { Gps } from '../geo/sensors';
import { COIN_SVG, coinAmount, icon } from './icons';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const RATE_ERRORS = ['too_early', 'need_onsite', 'daily_limit', 'gps_suspicious', 'own_space', 'season_closed', 'forbidden'];
const rateError = (r: string | undefined | null): string | undefined => (r && RATE_ERRORS.includes(r) ? t(`rate.err.${r}` as Key) : undefined);

export interface CommunityContext {
  remote: () => RemoteRepo | null;
  /** Space currently open that belongs to someone else, or null. */
  foreignSpaceId: () => string | null;
  gps: Gps;
  toast: (msg: string) => void;
  login: (note: string) => Promise<boolean>;
  /** The player's coins changed (after throwing some). */
  setCoins: (coins: number) => void;
  sound: (name: 'reward' | 'error' | 'tap') => void;
  openSpace: (id: string) => Promise<void>;
  openSnapshot: (id: string) => Promise<void>;
}

/** Rating panel and leaderboard / hall of fame. */
export class CommunityUi {
  private info: RatingInfo | null = null;
  private openedAt = 0;
  private visitTimer = 0;
  private boardKind = 'global';

  constructor(private readonly ctx: CommunityContext) {
    $('btn-rate').onclick = () => void this.openRate();
    $('btn-rate-close').onclick = () => ($('rate-panel').hidden = true);
    document.querySelectorAll<HTMLButtonElement>('[data-star]').forEach((b) => {
      b.onclick = () => void this.rate(Number(b.dataset.star));
    });
    $('btn-tip').onclick = () => void this.openTips();
    $('btn-tip-close').onclick = () => ($('tip-panel').hidden = true);
    $('btn-board').onclick = () => void this.openBoard();
    $('btn-board-close').onclick = () => ($('board-panel').hidden = true);
    document.querySelectorAll<HTMLButtonElement>('[data-board]').forEach((b) => {
      b.onclick = () => {
        this.boardKind = b.dataset.board!;
        void this.loadBoard();
      };
    });
  }

  /** Called when a foreign space is opened: starts the visit and keeps it alive. */
  onSpaceOpened(): void {
    window.clearInterval(this.visitTimer);
    this.info = null;
    const id = this.ctx.foreignSpaceId();
    const r = this.ctx.remote();
    if (!id || !r) return;
    this.openedAt = Date.now();
    void r.visit(id).catch(() => undefined);
    this.visitTimer = window.setInterval(() => void r.visit(id).catch(() => undefined), 60_000);
  }

  showButton(inGame: boolean): void {
    $('btn-rate').hidden = !(inGame && this.ctx.foreignSpaceId());
    $('btn-tip').hidden = !(inGame && this.ctx.foreignSpaceId());
  }

  // ---------- coins for a tree ----------

  private tips: TipsInfo | null = null;

  private async openTips(): Promise<void> {
    const id = this.ctx.foreignSpaceId();
    if (!id) return;
    if (!this.ctx.remote() && !(await this.ctx.login(t('tip.login')))) return;
    $('tip-panel').hidden = false;
    $('tip-status').textContent = '';
    try {
      this.tips = await this.ctx.remote()!.tips(id);
    } catch {
      this.tips = null;
    }
    this.renderTips();
  }

  private renderTips(): void {
    const i = this.tips;
    const amounts = i?.amounts ?? [1, 5, 10, 25];
    $('tip-amounts').replaceChildren(
      ...amounts.map((a) => {
        const b = document.createElement('button');
        b.className = 'tip-btn';
        b.innerHTML = `${COIN_SVG}<b></b>`;
        b.querySelector('b')!.textContent = String(a);
        b.onclick = () => void this.throwCoins(a, b);
        return b;
      }),
    );
    $('tip-total').textContent = !i ? '' : i.total ? t('tip.total', { total: i.total, n: i.count }) : t('tip.none');
    $('tip-recent').replaceChildren(
      ...(i?.recent ?? []).map((r) => {
        const row = document.createElement('div');
        row.innerHTML = `<span></span> · ${coinAmount(r.amount)}`;
        row.querySelector('span')!.textContent = r.name;
        return row;
      }),
    );
  }

  private async throwCoins(amount: number, from: HTMLElement): Promise<void> {
    const id = this.ctx.foreignSpaceId();
    const r = this.ctx.remote();
    if (!id || !r) return;
    try {
      const res = await r.tip(id, amount);
      this.ctx.setCoins(res.coins);
      this.ctx.sound('reward');
      track('tip', { amount });
      flyCoins(from, Math.min(8, 2 + Math.round(Math.sqrt(amount) * 1.5)));
      $('tip-status').textContent = t('tip.thanks', { n: amount });
      this.tips = await r.tips(id).catch(() => this.tips);
      this.renderTips();
    } catch (e) {
      this.ctx.sound('error');
      const reason = e instanceof RepoError ? (e.code === 'not_enough_coins' ? 'not_enough_coins' : (e.reason ?? '')) : '';
      $('tip-status').textContent = ['own_space', 'daily_limit', 'new_account', 'not_enough_coins'].includes(reason)
        ? t(`tip.err.${reason}` as Key)
        : t('rate.err.generic');
    }
  }

  private async openRate(): Promise<void> {
    const id = this.ctx.foreignSpaceId();
    if (!id) return;
    if (!this.ctx.remote() && !(await this.ctx.login(t('rate.login')))) return;
    $('rate-panel').hidden = false;
    this.ctx.gps.start();
    try {
      this.info = await this.ctx.remote()!.rating(id);
    } catch {
      this.info = null;
    }
    this.renderRate();
  }

  private renderRate(): void {
    const i = this.info;
    const summary = $('rate-summary');
    const status = $('rate-status');
    if (!i?.season) {
      summary.textContent = t('rate.noSeason');
      status.textContent = '';
      this.paintStars(0, true);
      return;
    }
    summary.textContent = i.score === null ? t('rate.noVotes') : t('rate.summary', { score: i.score.toFixed(1), n: i.votes });
    this.paintStars(i.myScore ?? 0, !i.canRate);
    if (!i.canRate) {
      status.textContent = rateError(i.reason) ?? t('rate.unavailable');
      return;
    }
    const near = this.ctx.gps.last;
    status.textContent = i.myScore
      ? t('rate.already')
      : near
        ? t('rate.onsite')
        : i.remoteAllowed
          ? t('rate.remoteOk')
          : t('rate.needOnsite');
  }

  private paintStars(value: number, disabled: boolean): void {
    document.querySelectorAll<HTMLButtonElement>('[data-star]').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.star) <= value);
      b.disabled = disabled;
    });
  }

  private async rate(score: number): Promise<void> {
    const id = this.ctx.foreignSpaceId();
    const r = this.ctx.remote();
    if (!id || !r) return;
    const wait = (this.info?.minVisitSeconds ?? 10) * 1000 - (Date.now() - this.openedAt);
    if (wait > 0) {
      $('rate-status').textContent = t('rate.wait', { s: Math.ceil(wait / 1000) });
      return;
    }
    if (!this.info?.canRate) return;
    const fix = this.ctx.gps.last;
    const geo = fix && Date.now() - fix.at < 60_000 ? { lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM } : null;
    try {
      const res = await r.rate(id, score, geo);
      this.info = await r.rating(id);
      this.renderRate();
      $('rate-status').textContent = res.source === 'onsite' ? t('rate.thanks') : t('rate.thanksRemote');
    } catch (e) {
      const reason = e instanceof RepoError ? (e.reason ?? e.message) : '';
      $('rate-status').textContent = rateError(reason) ?? t('rate.err.generic');
    }
  }

  // ---------- leaderboard ----------

  private async openBoard(): Promise<void> {
    $('board-title').textContent = t('board.title');
    $('board-panel').hidden = false;
    await this.loadBoard();
  }

  private async loadBoard(): Promise<void> {
    document.querySelectorAll<HTMLButtonElement>('[data-board]').forEach((b) => b.classList.toggle('active', b.dataset.board === this.boardKind));
    const list = $('board-list');
    list.replaceChildren(note(t('board.loading')));
    const repo = this.ctx.remote() ?? (await import('../data/remoteRepo')).RemoteRepo.anonymous();
    try {
      if (this.boardKind === 'hall') {
        const entries = await repo.hall();
        $('board-title').textContent = t('board.hall');
        this.renderEntries(entries, true);
        return;
      }
      let geo: { lat: number; lng: number } | undefined;
      if (this.boardKind === 'nearby') {
        const fix = await currentPosition();
        if (!fix) {
          list.replaceChildren(note(t('board.needGeo')));
          return;
        }
        geo = fix;
      }
      if (this.boardKind === 'friends' && !this.ctx.remote()) {
        list.replaceChildren(note(t('board.needLogin')));
        return;
      }
      const res = await repo.leaderboard(this.boardKind, geo);
      $('board-title').textContent = t('board.title');
      this.renderEntries(res.entries, false);
    } catch (e) {
      list.replaceChildren(note(e instanceof RepoError && e.code === 'network' ? t('board.noNet') : t('board.failed')));
    }
  }

  private renderEntries(entries: BoardEntry[], hall: boolean): void {
    const list = $('board-list');
    if (!entries.length) {
      list.replaceChildren(note(hall ? t('board.emptyHall') : t('board.empty')));
      return;
    }
    const me = this.ctx.remote()?.userId;
    list.replaceChildren(
      ...entries.map((e) => {
        const row = document.createElement('button');
        row.className = 'board-row';
        const rank = span('rank', String(e.rank));
        let pic: HTMLElement;
        if (e.snapshotId) {
          const img = document.createElement('img');
          img.src = `${API_BASE}/snapshots/${e.snapshotId}/thumb`;
          img.alt = '';
          img.loading = 'lazy';
          pic = img;
        } else {
          pic = span('noimg', '');
          pic.innerHTML = icon('tree');
        }
        const text = document.createElement('div');
        text.append(span('', e.title), document.createElement('br'), span('who', hall ? `${e.ownerName} · ${e.seasonTitle ?? ''}` : e.ownerName));
        const right = document.createElement('div');
        right.append(span('score', `★ ${e.score.toFixed(2)}`), document.createElement('br'), span('votes', t('board.votes', { n: e.votes })));
        row.append(rank, pic, text, right);
        row.onclick = () => {
          $('board-panel').hidden = true;
          void (hall && e.snapshotId ? this.ctx.openSnapshot(e.snapshotId) : this.ctx.openSpace(e.spaceId));
        };
        if (hall && me && e.ownerId === me && e.seasonId) {
          const hide = document.createElement('button');
          hide.className = 'btn-link';
          hide.textContent = t('board.hide');
          hide.onclick = async (ev) => {
            ev.stopPropagation();
            await this.ctx.remote()!.setHallHidden(e.seasonId!, e.spaceId, true);
            this.ctx.toast(t('board.hidden'));
            void this.loadBoard();
          };
          text.append(document.createElement('br'), hide);
        }
        return row;
      }),
    );
  }
}

function span(cls: string, text: string): HTMLSpanElement {
  const s = document.createElement('span');
  if (cls) s.className = cls;
  s.textContent = text;
  return s;
}

function note(text: string): HTMLElement {
  const p = document.createElement('p');
  p.className = 'muted small';
  p.textContent = text;
  return p;
}

function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    ),
  );
}

/** Coins fly from the button up into the scene, towards the tree. */
function flyCoins(from: HTMLElement, n: number): void {
  const box = from.getBoundingClientRect();
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div');
    c.className = 'flying-coin';
    c.innerHTML = COIN_SVG;
    c.style.left = `${box.left + box.width / 2}px`;
    c.style.top = `${box.top + box.height / 2}px`;
    c.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`);
    c.style.setProperty('--dy', `${-window.innerHeight * (0.35 + Math.random() * 0.2)}px`);
    c.style.animationDelay = `${i * 70}ms`;
    document.body.append(c);
    window.setTimeout(() => c.remove(), 1400 + i * 70);
  }
}
