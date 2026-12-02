import { RepoError } from '@vw/shared';
import { API_BASE, type BoardEntry, type RatingInfo, type RemoteRepo } from '../data/remoteRepo';
import type { Gps } from '../geo/sensors';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const RATE_ERRORS: Record<string, string> = {
  too_early: 'Сначала посмотрите пространство хотя бы 10 секунд',
  need_onsite: 'Оценить можно на месте: подойдите к ёлке. Удалённо — когда владелец опубликует 3D-макет',
  daily_limit: 'На сегодня лимит оценок исчерпан',
  gps_suspicious: 'GPS выглядит недостоверно. Попробуйте позже',
  own_space: 'Свои пространства оценивать нельзя',
  season_closed: 'Сезон закрыт — оценки не принимаются',
  forbidden: 'Нет доступа к этому пространству',
};

export interface CommunityContext {
  remote: () => RemoteRepo | null;
  /** Space currently open that belongs to someone else, or null. */
  foreignSpaceId: () => string | null;
  gps: Gps;
  toast: (msg: string) => void;
  login: (note: string) => Promise<boolean>;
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
  }

  private async openRate(): Promise<void> {
    const id = this.ctx.foreignSpaceId();
    if (!id) return;
    if (!this.ctx.remote() && !(await this.ctx.login('Войдите, чтобы оценивать'))) return;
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
      summary.textContent = 'Сейчас нет активного сезона.';
      status.textContent = '';
      this.paintStars(0, true);
      return;
    }
    summary.textContent = i.score === null ? `${i.season.title}: оценок пока нет.` : `${i.season.title}: ★ ${i.score.toFixed(2)} · голосов: ${i.votes}`;
    this.paintStars(i.myScore ?? 0, !i.canRate);
    if (!i.canRate) {
      status.textContent = RATE_ERRORS[i.reason ?? ''] ?? 'Оценка недоступна';
      return;
    }
    const near = this.ctx.gps.last;
    status.textContent = i.myScore
      ? 'Вы уже оценили. Можно изменить оценку до конца сезона.'
      : near
        ? 'Рядом с ёлкой оценка считается полностью, издалека — наполовину.'
        : i.remoteAllowed
          ? 'Можно оценить и удалённо (засчитается наполовину).'
          : 'Оценить можно, находясь рядом с ёлкой.';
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
      $('rate-status').textContent = `Посмотрите пространство ещё ${Math.ceil(wait / 1000)} с`;
      return;
    }
    if (!this.info?.canRate) return;
    const fix = this.ctx.gps.last;
    const geo = fix && Date.now() - fix.at < 60_000 ? { lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM } : null;
    try {
      const res = await r.rate(id, score, geo);
      this.info = await r.rating(id);
      this.renderRate();
      $('rate-status').textContent = res.source === 'onsite' ? 'Оценка учтена: вы рядом с ёлкой' : 'Оценка учтена удалённо (вес меньше)';
    } catch (e) {
      const reason = e instanceof RepoError ? (e.reason ?? e.message) : '';
      $('rate-status').textContent = RATE_ERRORS[reason] ?? 'Не получилось оценить';
    }
  }

  // ---------- leaderboard ----------

  private async openBoard(): Promise<void> {
    $('board-panel').hidden = false;
    await this.loadBoard();
  }

  private async loadBoard(): Promise<void> {
    document.querySelectorAll<HTMLButtonElement>('[data-board]').forEach((b) => b.classList.toggle('active', b.dataset.board === this.boardKind));
    const list = $('board-list');
    list.replaceChildren(note('Загружаем…'));
    const repo = this.ctx.remote() ?? (await import('../data/remoteRepo')).RemoteRepo.anonymous();
    try {
      if (this.boardKind === 'hall') {
        const entries = await repo.hall();
        $('board-title').textContent = 'Зал славы';
        this.renderEntries(entries, true);
        return;
      }
      let geo: { lat: number; lng: number } | undefined;
      if (this.boardKind === 'nearby') {
        const fix = await currentPosition();
        if (!fix) {
          list.replaceChildren(note('Нужен доступ к геолокации, чтобы показать ёлки рядом.'));
          return;
        }
        geo = fix;
      }
      if (this.boardKind === 'friends' && !this.ctx.remote()) {
        list.replaceChildren(note('Войдите, чтобы видеть ёлки друзей.'));
        return;
      }
      const res = await repo.leaderboard(this.boardKind, geo);
      $('board-title').textContent = res.season ? `Рейтинг · ${res.season.title}` : 'Рейтинг';
      this.renderEntries(res.entries, false);
    } catch (e) {
      list.replaceChildren(note(e instanceof RepoError && e.code === 'network' ? 'Нет связи с сервером' : 'Не удалось загрузить рейтинг'));
    }
  }

  private renderEntries(entries: BoardEntry[], hall: boolean): void {
    const list = $('board-list');
    if (!entries.length) {
      list.replaceChildren(note(hall ? 'Пока пусто: победители появятся после завершения сезона.' : 'Пока никто не оценён. Станьте первым!'));
      return;
    }
    const me = this.ctx.remote()?.userId;
    list.replaceChildren(
      ...entries.map((e) => {
        const row = document.createElement('button');
        row.className = 'board-row';
        const rank = span('rank', e.rank <= 3 ? ['🥇', '🥈', '🥉'][e.rank - 1]! : String(e.rank));
        let pic: HTMLElement;
        if (e.snapshotId) {
          const img = document.createElement('img');
          img.src = `${API_BASE}/snapshots/${e.snapshotId}/thumb`;
          img.alt = '';
          img.loading = 'lazy';
          pic = img;
        } else {
          pic = span('noimg', '🎄');
        }
        const text = document.createElement('div');
        text.append(span('', e.title), document.createElement('br'), span('who', hall ? `${e.ownerName} · ${e.seasonTitle ?? ''}` : e.ownerName));
        const right = document.createElement('div');
        right.append(span('score', `★ ${e.score.toFixed(2)}`), document.createElement('br'), span('votes', `${e.votes} гол.`));
        row.append(rank, pic, text, right);
        row.onclick = () => {
          $('board-panel').hidden = true;
          void (hall && e.snapshotId ? this.ctx.openSnapshot(e.snapshotId) : this.ctx.openSpace(e.spaceId));
        };
        if (hall && me && e.ownerId === me && e.seasonId) {
          const hide = document.createElement('button');
          hide.className = 'btn-link';
          hide.textContent = 'Скрыть мою запись';
          hide.onclick = async (ev) => {
            ev.stopPropagation();
            await this.ctx.remote()!.setHallHidden(e.seasonId!, e.spaceId, true);
            this.ctx.toast('Запись скрыта из зала славы');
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
