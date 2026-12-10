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
  if (!res.ok) {
    const issues = Array.isArray(data.issues) ? (data.issues as string[]).join('\n') : '';
    throw new Error(issues || String(data.reason ?? data.error ?? `HTTP ${res.status}`));
  }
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
  ['analytics', 'Аналитика'],
  ['catalog', 'Каталог'],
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
    else if (tab === 'analytics') await analyticsTab();
    else if (tab === 'catalog') await catalog();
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

// ---------- analytics ----------

const STEP_NAMES: Record<string, string> = {
  app_open: 'Открыли игру',
  play_click: 'Нажали «Играть»',
  mode_start: 'Камера запустилась',
  tree_placed: 'Поставили ёлку',
  item_placed: 'Поставили украшение',
};
let analyticsDays = 14;

async function analyticsTab(): Promise<void> {
  const a = await api('GET', `/admin/analytics?days=${analyticsDays}`);
  const funnel = a.funnel as { step: string; players: number }[];
  const top = Math.max(1, funnel[0]?.players ?? 1);
  const bar = (value: number, max: number, label: string) =>
    h('div', { class: 'bar-row' }, h('span', { class: 'bar-label' }, label), h('span', { class: 'bar' }, h('span', { class: 'fill', style: `width:${Math.round((value / Math.max(1, max)) * 100)}%` })), h('b', {}, value));
  const daily = a.daily as { day: string; players: number; newPlayers: number }[];
  const maxDay = Math.max(1, ...daily.map((d) => d.players));
  const days = h(
    'div',
    { class: 'toolbar' },
    ...[1, 7, 14, 30, 90].map((d) =>
      h('button', { class: d === analyticsDays ? 'active' : '', onclick: () => { analyticsDays = d; void renderTab(); } }, d === 1 ? 'Сутки' : `${d} дн.`),
    ),
  );
  main.replaceChildren(
    h('h2', {}, 'Аналитика'),
    days,
    h('h3', {}, 'Воронка: сколько игроков доходит до шага'),
    ...funnel.map((f, i) => {
      const prev = i === 0 ? f.players : funnel[i - 1]!.players;
      const pct = prev ? Math.round((f.players / prev) * 100) : 0;
      return bar(f.players, top, `${STEP_NAMES[f.step] ?? f.step}${i ? ` · ${pct}% от пред.` : ''}`);
    }),
    h('h3', {}, 'Игроки по дням (всего / новых)'),
    ...(daily.length ? daily.map((d) => bar(d.players, maxDay, `${d.day} · новых ${d.newPlayers}`)) : [h('p', { class: 'muted' }, 'Пока нет данных')]),
    h('h3', {}, 'Вернулись на следующий день'),
    table(
      ['Первый день', 'Новых', 'Вернулись', '%'],
      (a.retention as { day: string; cohort: number; returned: number }[]).map((r) => [r.day, r.cohort, r.returned, r.cohort ? `${Math.round((r.returned / r.cohort) * 100)}%` : '—']),
    ),
    h('h3', {}, 'Режим камеры'),
    table(['Режим', 'Игроков'], (a.modes as { kind: string; n: number }[]).map((m) => [MODE_NAMES[m.kind] ?? m.kind, m.n])),
    h('h3', {}, 'Телефоны: какой режим запустился'),
    table(
      ['Модель', 'Игроков', 'AR', 'Слежение', 'Камера', 'AR не запустился', 'Частая причина'],
      ((a.devices ?? []) as { model: string; players: number; ar: number; slam: number; camera: number; arFail: number; arReason: string | null }[]).map((d) => [
        d.model,
        d.players,
        d.ar,
        d.slam,
        d.camera,
        d.arFail,
        d.arReason ?? '—',
      ]),
    ),
    h('h3', {}, 'GPS: заявленная точность и реальная ошибка'),
    h('p', { class: 'muted' }, 'Измерено у ёлок, найденных камерой (нужно 3+ игрока у одной ёлки). «Во сколько раз хуже» больше 1: телефон обещает точнее, чем есть.'),
    table(
      ['Модель', 'Замеров', 'Игроков', 'Заявлено, м', 'Реально, м', 'Во сколько раз хуже'],
      ((a.gps ?? []) as { model: string; samples: number; players: number; claimedM: number; realM: number; ratio: number }[]).map((g) => [
        g.model,
        g.samples,
        g.players,
        g.claimedM,
        g.realM,
        g.ratio,
      ]),
    ),
    h('h3', {}, 'Что ставят чаще всего'),
    table(['Предмет', 'Раз'], (a.topItems as { item: string; n: number }[]).map((t) => [t.item, t.n])),
    h('h3', {}, `Ошибки у игроков (${(a.errors as Json[]).length})`),
    ...(a.errors as Json[]).length
      ? (a.errors as Json[]).map((e) =>
          h(
            'details',
            { class: 'err' },
            h('summary', {}, h('b', {}, `×${e.count}`), ` · ${e.players} игрок. · ${String(e.lastAt).slice(0, 16)} · `, String(e.message)),
            h('pre', { class: 'json small' }, `${e.stack ?? ''}\n\nВерсия: ${e.version ?? '?'}\n${e.ua ?? ''}`),
          ),
        )
      : [h('p', { class: 'muted' }, 'Ошибок нет 🎉')],
  );
}

const MODE_NAMES: Record<string, string> = {
  ar: 'AR (ARCore / WebXR)',
  slam: 'Слежение в браузере (8th Wall)',
  camera: 'Камера + гироскоп',
  '3d': '3D без камеры',
};

// ---------- catalogue ----------

const MODULE = 'newyear';

function itemTemplate(): Json {
  return {
    id: 'ny-new-item',
    slug: 'new-item',
    module: MODULE,
    category: 'decor',
    name: 'Новый предмет',
    price: 50,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'glb', url: '', scale: 1 },
    collider: { shape: 'cylinder', radius: 0.25, height: 0.6 },
    weight: 2,
  };
}

async function catalog(): Promise<void> {
  const { items } = await api<{ items: { def: Json; enabled: boolean; sort: number }[] }>('GET', `/admin/catalog?module=${MODULE}`);
  main.replaceChildren(
    h('h2', {}, 'Каталог'),
    h('p', { class: 'muted' }, 'Изменения сразу видны в магазине. Снятый с продажи предмет не продаётся, но уже поставленные остаются на месте.'),
    h('div', { class: 'toolbar' }, h('button', { class: 'primary', onclick: () => editItem(itemTemplate(), true, true) }, '+ Новый предмет')),
    table(
      ['Название', 'ID', 'Категория', 'Установка', 'Цена', 'Модель', 'Статус', ''],
      items.map(({ def, enabled }) => [
        def.name + (def.shopHidden ? ' 🎁' : ''),
        def.id,
        def.category,
        ({ floor: 'на пол', hang: 'на ёлку', surface: 'на стол' } as Record<string, string>)[def.placement] ?? def.placement,
        def.price,
        def.visual.kind === 'glb' ? h('span', { class: 'tag glb' }, 'GLB') : h('span', { class: 'tag' }, `код: ${def.visual.recipe}`),
        enabled ? 'в продаже' : h('span', { class: 'muted' }, 'снят'),
        h(
          'div',
          { class: 'row-actions' },
          h('button', { onclick: () => editItem(def, enabled, false) }, 'Изменить'),
          h('button', {
            class: enabled ? 'danger' : '',
            onclick: async () => {
              await api('POST', `/admin/catalog/${def.id}/enabled`, { enabled: !enabled });
              flash(enabled ? 'Снят с продажи' : 'Снова в продаже');
              void catalog();
            },
          }, enabled ? 'Снять' : 'Вернуть'),
        ),
      ]),
    ),
  );
}

function num(v: string): number | undefined {
  const n = Number(v.replace(',', '.'));
  return v.trim() === '' || !Number.isFinite(n) ? undefined : n;
}

/** Form for the common fields plus the full JSON for everything else. */
function editItem(initial: Json, initialEnabled: boolean, isNew: boolean): void {
  const def: Json = structuredClone(initial);
  let enabled = initialEnabled;
  const json = h('textarea', { class: 'json', spellcheck: false, rows: 18 });
  const errors = h('pre', { class: 'error' });
  const syncJson = () => (json.value = JSON.stringify(def, null, 2));

  const field = (label: string, input: HTMLInputElement | HTMLSelectElement, hint = '') => h('label', {}, label, input, hint ? h('small', { class: 'muted' }, hint) : null);
  const text = (key: string, opts: Partial<Record<string, unknown>> = {}) => {
    const i = h('input', { value: String(def[key] ?? ''), ...opts });
    i.addEventListener('input', () => {
      def[key] = opts.type === 'number' ? num(i.value) ?? 0 : i.value;
      // A new item's slug follows its id (without the module prefix).
      if (key === 'id' && isNew) def.slug = i.value.replace(/^[a-z0-9]+-/, '') || i.value;
      syncJson();
    });
    return i;
  };
  const select = (value: string, options: [string, string][], onChange: (v: string) => void) => {
    const s = h('select', {}, ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    s.addEventListener('change', () => {
      onChange(s.value);
      syncJson();
    });
    return s;
  };

  /**
   * Garlands sold by the metre and items sold in sizes (trees) have fields of
   * their own: the price field above is not what the player pays for them.
   */
  const extraFields = (): HTMLElement[] => {
    const comp = (def.components ??= {}) as Json;
    const out: HTMLElement[] = [];
    if (comp.rope) {
      const rope = comp.rope as Json;
      const perM = h('input', { type: 'number', min: 1, value: String(rope.pricePerM ?? '') });
      perM.addEventListener('input', () => {
        rope.pricePerM = num(perM.value) ?? 1;
        def.price = rope.pricePerM;
        syncJson();
      });
      const lengths = h('input', { value: (rope.lengths as number[] | undefined)?.join(', ') ?? '' });
      lengths.addEventListener('input', () => {
        rope.lengths = lengths.value.split(/[,\s]+/).map(Number).filter((n) => n > 0 && n <= 100);
        syncJson();
      });
      const colors = h('input', { value: (rope.colors as string[] | undefined)?.join(', ') ?? '' });
      colors.addEventListener('input', () => {
        rope.colors = colors.value.split(/[,\s]+/).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
        syncJson();
      });
      out.push(
        h('h3', {}, 'Продаётся по метрам'),
        h('p', { class: 'muted small' }, 'Игрок выбирает длину; платит цена за метр × длина. Поле «Цена» выше не используется.'),
        h('div', { class: 'grid-form' }, h('label', {}, 'Цена за метр', perM), h('label', {}, 'Длины, м', lengths, h('small', { class: 'muted' }, 'через запятую, например 1, 2, 3, 5, 10')), h('label', {}, 'Цвета', colors, h('small', { class: 'muted' }, '#rrggbb через запятую'))),
      );
    }
    if (comp.variant) {
      const v = comp.variant as Json;
      const group = h('input', { value: String(v.group ?? '') });
      group.addEventListener('input', () => {
        v.group = group.value.trim();
        syncJson();
      });
      const size = h('input', { type: 'number', step: '0.1', min: 0, value: String(v.value ?? '') });
      size.addEventListener('input', () => {
        v.value = num(size.value) ?? 0;
        syncJson();
      });
      out.push(
        h('h3', {}, 'Один из размеров'),
        h('p', { class: 'muted small' }, 'Товары с одной группой показываются в магазине одной карточкой; размер игрок выбирает после нажатия.'),
        h('div', { class: 'grid-form' }, h('label', {}, 'Группа', group), h('label', {}, 'Размер, м', size)),
      );
    }
    return out;
  };

  // Model: GLB upload or a built-in recipe.
  const modelInfo = h('p', { class: 'muted small' });
  const renderModelInfo = () => {
    modelInfo.textContent =
      def.visual.kind === 'glb'
        ? def.visual.url
          ? `GLB: ${def.visual.url}`
          : 'Модель ещё не загружена'
        : `Встроенная модель «${def.visual.recipe}» (задаётся в коде)`;
  };
  const file = h('input', { type: 'file', accept: '.glb,model/gltf-binary' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) return flash('Файл больше 15 МБ', true);
    try {
      const res = await fetch(`${API}/admin/assets`, {
        method: 'POST',
        headers: { 'content-type': 'model/gltf-binary', authorization: `Bearer ${token}` },
        body: f,
      });
      const r = (await res.json()) as Json;
      if (!res.ok) throw new Error(String(r.message ?? r.error));
      def.visual = { ...(def.visual.kind === 'glb' ? def.visual : {}), kind: 'glb', url: r.url };
      syncJson();
      renderModelInfo();
      flash(`Модель загружена (${Math.round(r.size / 1024)} КБ)`);
    } catch (e) {
      flash(e instanceof Error ? `Не загрузилось: ${e.message}` : 'Не загрузилось', true);
    }
  });
  const glbNum = (key: 'scale' | 'yawDeg' | 'outline', placeholder: string) => {
    const i = h('input', { type: 'number', step: 'any', placeholder, value: def.visual[key] ?? '' });
    i.addEventListener('input', () => {
      if (def.visual.kind !== 'glb') return;
      const v = num(i.value);
      if (v === undefined) delete def.visual[key];
      else def.visual[key] = v;
      syncJson();
    });
    return i;
  };

  // Collision shape.
  const colliderBox = h('div', { class: 'grid-form' });
  const renderCollider = () => {
    const c = def.collider;
    const n = (key: string, get: () => number, set: (v: number) => void) => {
      const i = h('input', { type: 'number', step: 'any', value: get() });
      i.addEventListener('input', () => {
        const v = num(i.value);
        if (v !== undefined) {
          set(v);
          syncJson();
        }
      });
      return field(key, i);
    };
    colliderBox.replaceChildren(
      field('Форма', select(c.shape, [['cylinder', 'цилиндр'], ['box', 'коробка']], (v) => {
        def.collider = v === 'box' ? { shape: 'box', size: { x: 0.4, y: 0.4, z: 0.4 } } : { shape: 'cylinder', radius: 0.25, height: 0.6 };
        renderCollider();
      })),
      ...(c.shape === 'cylinder'
        ? [n('Радиус, м', () => c.radius, (v) => (c.radius = v)), n('Высота, м', () => c.height, (v) => (c.height = v))]
        : [n('Ширина X, м', () => c.size.x, (v) => (c.size.x = v)), n('Высота Y, м', () => c.size.y, (v) => (c.size.y = v)), n('Глубина Z, м', () => c.size.z, (v) => (c.size.z = v))]),
    );
  };

  json.addEventListener('input', () => {
    try {
      Object.assign(def, JSON.parse(json.value));
      for (const k of Object.keys(def)) if (!(k in JSON.parse(json.value))) delete def[k];
      errors.textContent = '';
    } catch {
      errors.textContent = 'JSON с ошибкой';
    }
  });

  const enabledBox = h('input', { type: 'checkbox', checked: enabled });
  enabledBox.addEventListener('change', () => (enabled = enabledBox.checked));

  const save = async () => {
    errors.textContent = '';
    let body: Json;
    try {
      body = JSON.parse(json.value);
    } catch {
      errors.textContent = 'Исправьте JSON';
      return;
    }
    if (body.visual?.kind === 'glb' && !body.visual.url) {
      errors.textContent = 'Загрузите GLB-модель';
      return;
    }
    try {
      if (isNew) await api('POST', '/admin/catalog', { def: body, enabled });
      else await api('PUT', `/admin/catalog/${body.id}`, { def: body, enabled });
      flash('Сохранено');
      void catalog();
    } catch (e) {
      // The server lists every problem; show them in full.
      errors.textContent = e instanceof Error ? e.message : 'Ошибка';
    }
  };

  syncJson();
  renderModelInfo();
  renderCollider();
  main.replaceChildren(
    h('h2', {}, isNew ? 'Новый предмет' : `Предмет: ${def.name}`),
    h('div', { class: 'toolbar' }, h('button', { onclick: () => void catalog() }, '← К каталогу')),
    h(
      'div',
      { class: 'editor' },
      h(
        'section',
        {},
        h('h3', {}, 'Основное'),
        h(
          'div',
          { class: 'grid-form' },
          field('ID', text('id', { readOnly: !isNew }), 'латиница, цифры и дефис; потом не меняется'),
          field('Название', text('name')),
          field('Категория', text('category')),
          field('Цена, монет', text('price', { type: 'number', min: 0 })),
          field('Куда ставится', select(def.placement, [['floor', 'на пол'], ['hang', 'на ёлку (в слот)'], ['surface', 'на стол / подарок'], ['wall', 'на стену (AR)']], (v) => (def.placement = v))),
          h('label', { class: 'check' }, enabledBox, ' В продаже'),
        ),
        ...extraFields(),
        h('h3', {}, 'Модель'),
        modelInfo,
        h(
          'div',
          { class: 'grid-form' },
          field('Загрузить GLB', file, 'до 15 МБ, метры, лицом к +Z'),
          field('Масштаб', glbNum('scale', '1')),
          field('Поворот, °', glbNum('yawDeg', '0')),
          field('Обводка, м', glbNum('outline', 'авто'), '0 — без обводки'),
        ),
        h('h3', {}, 'Столкновения'),
        h('p', { class: 'muted small' }, 'Упрощённая форма для проверки «место занято». Чуть меньше модели — предметы можно ставить вплотную.'),
        colliderBox,
        h('div', { class: 'toolbar' }, h('button', { class: 'primary', onclick: () => void save() }, isNew ? 'Создать' : 'Сохранить')),
        errors,
      ),
      h('section', {}, h('h3', {}, 'Всё описание (JSON)'), h('p', { class: 'muted small' }, 'Здесь можно задать слоты для игрушек, поверхность, свечение и прочее.'), json),
    ),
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
