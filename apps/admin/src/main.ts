import './styles.css';

const API = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const TOKEN_KEY = 'vw:admin-token';

type Json = Record<string, any>;
type Child = Node | string | number | null | undefined | false;

/** Tiny DOM helper. Text always goes through text nodes — no HTML injection from data. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

let token = localStorage.getItem(TOKEN_KEY);

async function api<T = Json>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as Json;
  if (res.status === 401) {
    logout();
    throw new Error('Сессия истекла');
  }
  if (!res.ok) throw new Error(String(data.reason ?? data.error ?? `HTTP ${res.status}`));
  return data as T;
}

const app = document.getElementById('app')!;
const fmtDate = (s: string | null | undefined): string => (s ? new Date(s).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function logout(): void {
  token = null;
  localStorage.removeItem(TOKEN_KEY);
  renderLogin();
}

function flash(msg: string, bad = false): void {
  const el = h('div', { class: `flash${bad ? ' bad' : ''}` }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 3000);
}

// ---------- login ----------

function renderLogin(message = ''): void {
  const email = h('input', { type: 'email', placeholder: 'email', required: true, autocomplete: 'email' });
  const password = h('input', { type: 'password', placeholder: 'пароль', required: true, autocomplete: 'current-password' });
  const err = h('p', { class: 'error' }, message);
  const form = h(
    'form',
    {
      class: 'login',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        try {
          const r = await api<{ token: string; user: Json }>('POST', '/auth/login', { email: email.value, password: password.value });
          if (!r.user.isAdmin) {
            err.textContent = 'У этого аккаунта нет прав администратора (ADMIN_EMAILS на сервере).';
            return;
          }
          token = r.token;
          localStorage.setItem(TOKEN_KEY, r.token);
          renderShell();
        } catch (ex) {
          err.textContent = ex instanceof Error && ex.message === 'invalid_credentials' ? 'Неверный email или пароль' : 'Не удалось войти';
        }
      },
    },
    h('h1', {}, '🎄 virtual-world · админка'),
    email,
    password,
    h('button', { type: 'submit', class: 'primary' }, 'Войти'),
    err,
  );
  app.replaceChildren(form);
}

// ---------- shell ----------

const TABS = [
  ['overview', 'Обзор'],
  ['users', 'Игроки'],
  ['spaces', 'Пространства'],
  ['seasons', 'Сезоны'],
  ['ads', 'Реклама'],
] as const;
type Tab = (typeof TABS)[number][0];

let tab: Tab = 'overview';
const main = h('main');

function renderShell(): void {
  const nav = h(
    'nav',
    {},
    h('strong', {}, '🎄 Админка'),
    ...TABS.map(([id, label]) =>
      h('button', { class: id === tab ? 'active' : '', onclick: () => { tab = id; renderShell(); } }, label),
    ),
    h('span', { class: 'spacer' }),
    h('button', { onclick: logout }, 'Выйти'),
  );
  app.replaceChildren(nav, main);
  void renderTab();
}

async function renderTab(): Promise<void> {
  main.replaceChildren(h('p', { class: 'muted' }, 'Загрузка…'));
  try {
    if (tab === 'overview') await overview();
    else if (tab === 'users') await users();
    else if (tab === 'spaces') await spaces();
    else if (tab === 'seasons') await seasons();
    else await ads();
  } catch (e) {
    main.replaceChildren(h('p', { class: 'error' }, e instanceof Error ? e.message : 'Ошибка'));
  }
}

function table(head: string[], rows: Child[][]): HTMLTableElement {
  return h('table', {}, h('thead', {}, h('tr', {}, ...head.map((c) => h('th', {}, c)))), h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c))))));
}

// ---------- tabs ----------

async function overview(): Promise<void> {
  const s = await api('GET', '/admin/stats');
  const card = (label: string, value: string | number) => h('div', { class: 'card' }, h('div', { class: 'value' }, value), h('div', { class: 'label' }, label));
  main.replaceChildren(
    h('h2', {}, 'Обзор'),
    h(
      'div',
      { class: 'cards' },
      card('Игроков', s.users),
      card('Новых за сутки', s.usersToday),
      card('Пространств', s.spaces),
      card('Предметов в сценах', s.placements),
      card('Монет на кошельках', s.coinsInWallets),
      card('3D-макетов', s.snapshots),
      card('Оценок', s.ratings),
      card('Рекламы за сутки', s.adsToday),
      card('Доход от рекламы за сутки, $', Number(s.adRevenueToday).toFixed(3)),
    ),
    h('h3', {}, 'Движение монет за сутки'),
    table(['Причина', 'Операций', 'Сумма'], (s.ledgerToday as Json[]).map((r) => [r.reason, r.n, r.delta])),
  );
}

async function users(q = ''): Promise<void> {
  const search = h('input', { placeholder: 'email или имя', value: q });
  const { users: list } = await api<{ users: Json[] }>('GET', `/admin/users?q=${encodeURIComponent(q)}`);
  main.replaceChildren(
    h('h2', {}, 'Игроки'),
    h('form', { class: 'toolbar', onsubmit: (e: Event) => { e.preventDefault(); void users(search.value); } }, search, h('button', { type: 'submit' }, 'Найти')),
    table(
      ['Имя', 'Email', 'Монеты', 'Пространств', 'Регистрация', ''],
      list.map((u) => [
        u.displayName + (u.isAdmin ? ' 🛡' : ''),
        u.email,
        u.coins,
        u.spaces,
        fmtDate(u.createdAt),
        h('button', {
          onclick: async () => {
            const v = prompt(`Изменить монеты для ${u.displayName} (например 100 или -50):`);
            const delta = Number(v);
            if (!v || !Number.isInteger(delta) || delta === 0) return;
            try {
              const r = await api('POST', `/admin/users/${u.id}/coins`, { delta });
              flash(`Баланс: ${r.coins}`);
              void users(search.value);
            } catch (e) {
              flash(e instanceof Error && e.message === 'not_enough_coins' ? 'Баланс не может стать отрицательным' : 'Ошибка', true);
            }
          },
        }, '± монеты'),
      ]),
    ),
  );
}

async function spaces(q = '', visibility = ''): Promise<void> {
  const search = h('input', { placeholder: 'название, владелец или email', value: q });
  const vis = h('select', {}, ...[['', 'Любая видимость'], ['public', 'Все рядом'], ['link', 'По ссылке'], ['private', 'Только участники']].map(([v, l]) => h('option', { value: v, selected: v === visibility }, l)));
  const { spaces: list } = await api<{ spaces: Json[] }>('GET', `/admin/spaces?q=${encodeURIComponent(q)}&visibility=${visibility}`);
  main.replaceChildren(
    h('h2', {}, 'Пространства'),
    h('p', { class: 'muted' }, 'Скрытое пространство пропадает из рейтингов и поиска рядом; владелец его по-прежнему видит.'),
    h('form', { class: 'toolbar', onsubmit: (e: Event) => { e.preventDefault(); void spaces(search.value, vis.value); } }, search, vis, h('button', { type: 'submit' }, 'Найти')),
    table(
      ['', 'Название', 'Владелец', 'Видимость', 'Предметов', 'Оценок', 'Создано', ''],
      list.map((s) => [
        s.snapshotId ? h('img', { src: `${API}/snapshots/${s.snapshotId}/thumb`, class: 'thumb', alt: '' }) : '—',
        s.title,
        `${s.ownerName} · ${s.ownerEmail}`,
        s.visibility,
        s.items,
        s.votes,
        fmtDate(s.createdAt),
        h('button', {
          class: s.hiddenByAdmin ? '' : 'danger',
          onclick: async () => {
            await api('POST', `/admin/spaces/${s.id}/hide`, { hidden: !s.hiddenByAdmin });
            flash(s.hiddenByAdmin ? 'Снова видно' : 'Скрыто');
            void spaces(search.value, vis.value);
          },
        }, s.hiddenByAdmin ? 'Вернуть' : 'Скрыть'),
      ]),
    ),
  );
}

async function seasons(): Promise<void> {
  const { seasons: list } = await api<{ seasons: Json[] }>('GET', '/admin/seasons');
  const id = h('input', { placeholder: 'id, например spring-2027', pattern: '[a-z0-9-]{3,40}', required: true });
  const title = h('input', { placeholder: 'Название', required: true });
  const module = h('input', { placeholder: 'Модуль', value: 'newyear', required: true });
  const starts = h('input', { type: 'datetime-local', required: true });
  const ends = h('input', { type: 'datetime-local', required: true });
  main.replaceChildren(
    h('h2', {}, 'Сезоны'),
    h('p', { class: 'muted' }, 'Закрытие сезона: топ-10 публичных пространств попадают в зал славы, владельцы получают монеты (1000 / 600 / 400 / по 150), первые три — хрустальную звезду. Действие одноразовое.'),
    table(
      ['ID', 'Название', 'Модуль', 'Начало', 'Конец', 'Статус', ''],
      list.map((s) => [
        s.id,
        s.title,
        s.module,
        fmtDate(s.startsAt),
        fmtDate(s.endsAt),
        s.status === 'active' ? 'идёт' : 'закрыт',
        s.status === 'active'
          ? h('button', {
              class: 'danger',
              onclick: async () => {
                if (!confirm(`Закрыть сезон «${s.title}» и раздать награды? Отменить нельзя.`)) return;
                try {
                  const r = await api<{ winners: Json[] }>('POST', `/admin/seasons/${s.id}/close`);
                  flash(`Сезон закрыт, победителей: ${r.winners.length}`);
                  void seasons();
                } catch (e) {
                  flash(e instanceof Error ? e.message : 'Ошибка', true);
                }
              },
            }, 'Закрыть и наградить')
          : '',
      ]),
    ),
    h('h3', {}, 'Новый сезон'),
    h(
      'form',
      {
        class: 'grid-form',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          try {
            await api('POST', '/admin/seasons', {
              id: id.value,
              title: title.value,
              module: module.value,
              startsAt: new Date(starts.value).toISOString(),
              endsAt: new Date(ends.value).toISOString(),
            });
            flash('Сезон создан');
            void seasons();
          } catch (ex) {
            flash(ex instanceof Error ? ex.message : 'Ошибка', true);
          }
        },
      },
      id,
      title,
      module,
      h('label', {}, 'Начало ', starts),
      h('label', {}, 'Конец ', ends),
      h('button', { type: 'submit', class: 'primary' }, 'Создать'),
    ),
  );
}

async function ads(): Promise<void> {
  const [{ sessions }, cfg] = await Promise.all([api<{ sessions: Json[] }>('GET', '/admin/ads'), api('GET', '/config')]);
  main.replaceChildren(
    h('h2', {}, 'Реклама'),
    h(
      'p',
      { class: cfg.ads.enabled ? 'muted' : 'error' },
      cfg.ads.enabled
        ? `Monetag включён: зона ${cfg.ads.zoneId}, награда ${cfg.ads.reward} монет, лимит ${cfg.ads.dailyLimit} в сутки.`
        : 'Monetag выключен: задайте на сервере MONETAG_ZONE_ID, MONETAG_SDK_SRC и MONETAG_POSTBACK_SECRET.',
    ),
    table(
      ['Игрок', 'Статус', 'Монет', 'Оценка дохода, $', 'Начато', 'Подтверждено'],
      sessions.map((s) => [s.email, s.status, s.reward, s.estimatedPrice ?? '—', fmtDate(s.createdAt), fmtDate(s.rewardedAt)]),
    ),
  );
}

if (token) renderShell();
else renderLogin();
