// 虛擬試穿：用自己的全身照試穿一套搭配（伺服器上的 FLUX.2 klein 生成，照片不外傳）。
import { h, icon, sheet, toast, confirmSheet } from './ui.js';
import { api, fileToDataUrl, DEMO } from './api.js';
import { state, loadAll, upsertItem } from './state.js';
import { askWhatsWrong, pickOne } from './fix.js';
import { t } from './i18n.js';
import { saveImage, preloadImage } from './share.js';

const photoOf = () => state.status?.tryon?.photo || null;
export const tryOnAvailable = () => !!state.status?.tryon?.available;
/** 全部的全身照 [{ id, name, photo, src, crop }]（試用版只有一張、沒有 id） */
export const bodyPhotos = () => state.status?.tryon?.photos || (photoOf() ? [{ id: null, name: '', ...state.status.tryon }] : []);
const activeId = () => state.status?.tryon?.active || null;
const findPhoto = (id) => bodyPhotos().find((p) => p.id === id) || bodyPhotos().find((p) => p.id === activeId()) || bodyPhotos()[0] || null;
const remember = (r) => {
  if (!state.status?.tryon) return;
  Object.assign(state.status.tryon, { photo: r.photo ?? null, src: r.src ?? null, crop: r.crop ?? null, active: r.active ?? null, photos: r.photos || [] });
};
const photoLabel = (p, i) => p.name || t('全身照 {0}', { 0: i + 1 });

/**
 * 調整全身照的範圍：固定 3:4 的框，拖曳移動、雙指／滾輪／拉桿縮放。
 * suggest：伺服器找出的人的範圍（Promise）。auto＝還沒動過就直接套用；之後也能按「框住人」套用。
 * 回傳 { x, y, w, h }（0～1 的比例），取消回傳 null。
 */
export function cropBodyPhoto(url, initial = null, { suggest = null, auto = false, naming = null } = {}) {
  return new Promise((resolve) => {
    let result = null;
    sheet((close) => {
      const img = h('img.crop-img', { src: url, alt: '', draggable: false });
      const view = h('div.crop-view', img, h('div.crop-guide'));
      const zoom = h('input.crop-zoom', { type: 'range', min: 1, max: 6, step: 0.01, value: 1, 'aria-label': '縮放' });
      let touched = false, hint = null;
      const frameBtn = h('button.btn.btn-ghost', { hidden: true, onclick: () => { touched = true; apply(hint); } }, icon('user-round', 'i-sm'), '框住人');
      suggest?.then((c) => {
        if (!c || !view.isConnected) return;
        hint = c; frameBtn.hidden = false;
        if (auto && !touched) { initial = c; if (W && vw) apply(c); }
      }).catch(() => {});
      let W = 0, H = 0, vw = 0, vh = 0, z = 1, tx = 0, ty = 0;
      const k = () => Math.max(vw / W, vh / H) * z;
      const clamp = () => {
        z = Math.min(6, Math.max(1, z));
        tx = Math.min(0, Math.max(vw - W * k(), tx));
        ty = Math.min(0, Math.max(vh - H * k(), ty));
      };
      const draw = () => {
        clamp();
        img.style.width = W * k() + 'px';
        img.style.transform = `translate(${tx}px, ${ty}px)`;
        zoom.value = z;
      };
      const current = () => ({ x: -tx / (W * k()), y: -ty / (H * k()), w: vw / (W * k()), h: vh / (H * k()) });
      const apply = (c) => {
        z = 1; tx = ty = 0;
        if (c?.w > 0) {
          z = vw / (W * c.w) / Math.max(vw / W, vh / H);
          clamp();
          tx = -c.x * W * k(); ty = -c.y * H * k();
        }
        draw();
      };
      // 以畫面上某一點為中心縮放
      const zoomAt = (nz, cx, cy) => {
        const k0 = k();
        z = Math.min(6, Math.max(1, nz));
        const r = k() / k0;
        tx = cx - (cx - tx) * r; ty = cy - (cy - ty) * r;
        draw();
      };
      const measure = (keep) => {
        const c = keep && vw ? current() : null;
        vw = view.clientWidth; vh = view.clientHeight;
        if (vw && W) apply(c || initial);
      };
      img.addEventListener('load', () => { W = img.naturalWidth; H = img.naturalHeight; measure(false); });
      new ResizeObserver(() => measure(true)).observe(view);

      const pts = new Map();
      let last = null;
      const local = (e) => { const r = view.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const snap = () => {
        const p = [...pts.values()];
        if (p.length === 1) return { x: p[0][0], y: p[0][1], d: 0 };
        return { x: (p[0][0] + p[1][0]) / 2, y: (p[0][1] + p[1][1]) / 2, d: Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) };
      };
      view.addEventListener('pointerdown', (e) => { touched = true; try { view.setPointerCapture(e.pointerId); } catch { /* 合成事件沒有真的指標 */ } pts.set(e.pointerId, local(e)); last = { ...snap(), n: pts.size }; });
      view.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, local(e));
        const s = snap();
        if (last && pts.size === last.n) {
          tx += s.x - last.x; ty += s.y - last.y;
          if (s.d && last.d) zoomAt(z * s.d / last.d, s.x, s.y); else draw();
        }
        last = { ...s, n: pts.size };
      });
      const up = (e) => { pts.delete(e.pointerId); last = pts.size ? { ...snap(), n: pts.size } : null; };
      view.addEventListener('pointerup', up);
      view.addEventListener('pointercancel', up);
      view.addEventListener('wheel', (e) => { e.preventDefault(); touched = true; const [x, y] = local(e); zoomAt(z * Math.exp(-e.deltaY / 400), x, y); }, { passive: false });
      // 框裡的拖曳不要變成「往下拉關閉面板」
      view.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
      zoom.addEventListener('input', () => (touched = true) && zoomAt(Number(zoom.value), vw / 2, vh / 2));

      return h('div.crop-sheet',
        h('div.sheet-head',
          h('div', h('span.eyebrow', '全身照'), h('div.look-title', { style: { marginTop: '2px' } }, '調整範圍')),
          h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
        naming && h('label.field.crop-name', h('span.field-label', '名稱'),
          h('input.input', { value: naming.value || '', maxlength: 20, placeholder: '例如：正面、長髮、穿西裝', oninput: (e) => { naming.value = e.target.value; } })),
        view,
        h('div.crop-bar', icon('zoom-out', 'i-sm'), zoom, icon('zoom-in', 'i-sm')),
        h('p.note', '拖曳移動、雙指或拉桿縮放。頭到腳都留在框裡、人站在中間，試穿效果最好。'),
        h('div.crop-actions',
          h('button.btn.btn-ghost', { onclick: () => { touched = true; apply(null); } }, icon('maximize', 'i-sm'), '整張'),
          frameBtn,
          h('button.btn.btn-accent', { onclick: () => { result = current(); close(); } }, icon('check', 'i-sm'), '使用這個範圍')),
      );
    }, { onClose: () => resolve(result) });
  });
}

/** 已經有全身照：用原圖重新調整範圍（id 沒給就是預設那張）。成功回傳網址，取消回傳 null。 */
export async function adjustBodyPhoto(id = null) {
  const p = findPhoto(id);
  if (!p?.photo) return null;
  const crop = await cropBodyPhoto(p.src || p.photo, p.crop, { suggest: api.frameBodyPhoto(null, p.id), auto: !p.crop });
  if (!crop) return null;
  try {
    const r = await api.cropBodyPhoto(crop, p.id);
    remember(r);
    toast('範圍已更新');
    return findPhoto(p.id)?.photo || r.photo;
  } catch (e) { toast(e.message, { error: true }); return null; }
}

/** 選一張照片、取名、調整範圍後新增成全身照（並設成預設）。成功回傳新那張的 id，取消回傳 null。 */
export function pickBodyPhoto() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      try {
        // 解析度留高一點：人在照片裡常常只佔一小塊，原圖越大，裁出來的細節越清楚
        const data = await fileToDataUrl(f, 3200);
        // 先送一張小的去找人，裁切框一打開就框好；找不到人就維持整張
        const small = await fileToDataUrl(f, 768).catch(() => null);
        const naming = { value: '' };
        const crop = await cropBodyPhoto(data, null, { suggest: small ? api.frameBodyPhoto(small) : null, auto: true, naming });
        if (!crop) return resolve(null);
        const r = await api.addBodyPhoto(data, crop, naming.value.trim());
        remember(r);
        toast('全身照已新增');
        resolve(r.added || r.active || true);
      } catch (e) { toast(e.message, { error: true }); resolve(null); }
    });
    // 使用者取消選檔時不會觸發 change；讓 Promise 停在那裡沒關係
    document.body.append(input);
    input.click();
  });
}

const TIPS = '正面、全身入鏡、光線充足效果最好；穿合身一點的衣服，換穿會更自然。';

/** 設定頁的全身照面板：可以存好幾張、各自取名，星號是試穿預設用的那張 */
export function bodyPhotoPanel(onChange) {
  const list = bodyPhotos();
  const act = async (fn) => { try { const r = await fn(); if (r) remember(r); onChange?.(); } catch (e) { toast(e.message, { error: true }); } };
  const tile = (p, i) => {
    const isDefault = p.id === activeId() || list.length === 1;
    const name = h('input.input.bp-name', {
      value: p.name || '', maxlength: 20, placeholder: photoLabel(p, i), 'aria-label': '名稱',
      onchange: (e) => act(() => api.updateBodyPhoto(p.id, { name: e.target.value })),
    });
    return h('div.bp-tile' + (isDefault ? '.on' : ''),
      h('div.bp-img', h('img', { src: p.photo, alt: photoLabel(p, i) }), isDefault && h('span.bp-badge', icon('star', 'i-sm'), '預設')),
      name,
      h('div.bp-acts',
        !isDefault && h('button.btn.btn-ghost.btn-sm', { title: '設為預設', 'aria-label': '設為預設', onclick: () => act(() => api.updateBodyPhoto(p.id, { active: true })) }, icon('star', 'i-sm')),
        h('button.btn.btn-ghost.btn-sm', { title: '調整範圍', 'aria-label': '調整範圍', onclick: async () => { if (await adjustBodyPhoto(p.id)) onChange?.(); } }, icon('crop', 'i-sm')),
        h('button.btn.btn-ghost.btn-sm', { title: '刪除', 'aria-label': '刪除', onclick: async () => {
          if (!(await confirmSheet({ title: t('刪除「{0}」？', { 0: photoLabel(p, i) }), body: '這張照片和目前的試穿結果都會刪掉（存成封面的不受影響）。', ok: '刪除', danger: true }))) return;
          await act(() => api.deleteBodyPhoto(p.id));
          toast('已刪除全身照');
        } }, icon('trash-2', 'i-sm')),
      ),
    );
  };
  return h('div.panel.tryon-panel',
    list.length
      ? h('div.bp-grid', list.map(tile),
        list.length < 12 && h('button.bp-add', { onclick: async () => { if (await pickBodyPhoto()) onChange?.(); } }, icon('plus', 'i-lg'), h('span', '新增一張')))
      : h('div.tryon-me',
        h('div.tryon-me-empty', icon('user-round', 'i-lg')),
        h('div',
          h('div.opt-title', '還沒有全身照'),
          h('p.note', { style: { margin: '4px 0 10px' } }, TIPS),
          h('button.btn.btn-sm', { onclick: async () => { if (await pickBodyPhoto()) onChange?.(); } }, icon('camera', 'i-sm'), '上傳全身照'))),
    list.length > 0 && h('p.note', { style: { marginTop: '10px' } }, '可以存好幾張（不同髮型、姿勢），取個名字，試穿時再挑要用哪張。', TIPS),
    h('p.note', '照片和試穿結果只存在你的電腦（伺服器的 data/images/），不會上傳到任何外部服務。內衣類不提供試穿。'),
  );
}

/**
 * 比較不同尺寸穿起來的樣子：同一件衣服用「合身／標準／寬鬆／太大」各畫一張（一張一張排隊生成）。
 * choices：[{ label: 'S / M', fit, verdict }]
 */
export async function openSizeCompare(item, choices) {
  if (!photoOf() && !(await pickBodyPhoto())) return;
  let closed = false;
  sheet((close) => {
    const tiles = choices.map((c) => ({ c, box: h('div.sc-img', h('span.sc-wait', t('排隊中'))) }));
    (async () => {
      for (const tile of tiles) {
        if (closed) return; // 面板關掉了就不再排
        tile.box.replaceChildren(h('span.sc-wait', icon('loader-circle', 'i-sm spin'), t('試穿中…')));
        try {
          const r = await api.tryOn([item.id], 0, { [item.id]: tile.c.fit });
          tile.box.replaceChildren(h('img', { src: r.url, alt: tile.c.label }));
        } catch (e) { tile.box.replaceChildren(h('span.sc-wait', e.message)); }
      }
    })();
    return h('div',
      h('div.sheet-head',
        h('div', h('span.eyebrow', '比較尺寸'), h('div.look-title', { style: { marginTop: '2px' } }, item.name)),
        h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
      h('div.size-compare', tiles.map(({ c, box }) => h('figure.sc-tile', box,
        h('figcaption', h('b', c.label), h('span.size-verdict.v-' + c.fit, c.verdict))))),
      h('p.note', 'AI 依「偏緊／剛好／偏鬆」畫的示意，看整體感覺用；實際長度、版型以尺寸表為準。每張約 10～20 秒。'),
    );
  }, { onClose: () => { closed = true; } });
}

/** 打開試穿面板：沒有全身照就先請使用者上傳 */
export function openTryOn(itemIds, title = '') {
  let seed = 0;
  let photoId = activeId();
  let runId = 0;
  let timer = null;
  sheet((close) => {
    const stage = h('div.tryon-stage');
    const actions = h('div.tryon-actions');
    // 存了不只一張全身照：上面一排挑要用哪張（挑了就記成預設，下次直接用）
    const picker = h('div.tryon-pick');
    const drawPicker = () => {
      const list = bodyPhotos();
      picker.hidden = list.length < 2;
      picker.replaceChildren(...list.map((p, i) => h('button.tp-chip' + (p.id === (findPhoto(photoId)?.id) ? '.on' : ''), {
        'aria-pressed': String(p.id === findPhoto(photoId)?.id),
        onclick: () => {
          if (p.id === findPhoto(photoId)?.id) return;
          photoId = p.id; seed = 0; drawPicker(); run();
          api.updateBodyPhoto(p.id, { active: true }).then(remember).catch(() => {});
        },
      }, h('img', { src: p.photo, alt: '' }), h('span', photoLabel(p, i)))));
    };
    drawPicker();
    const current = () => findPhoto(photoId)?.photo || photoOf();
    const wrap = h('div',
      h('div.sheet-head',
        h('div', h('span.eyebrow', '虛擬試穿'), title && h('div.look-title', { style: { marginTop: '2px' } }, title)),
        h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
      picker, stage, actions,
      h('p.note', 'AI 生成的示意圖：看得出搭起來好不好看，但看不出合不合身；細節（字樣、口袋）偶爾會被改動。'),
    );

    const askPhoto = () => {
      stage.replaceChildren(h('div.tryon-empty',
        icon('user-round', 'i-lg'),
        h('h3.display-zh', '先上傳一張全身照'),
        h('p.note', TIPS),
        h('button.btn.btn-accent', { onclick: async () => { const id = await pickBodyPhoto(); if (id) { photoId = typeof id === 'string' ? id : activeId(); drawPicker(); run(); } } }, icon('camera', 'i-sm'), '選擇照片'),
      ));
      actions.replaceChildren();
    };

    // 哪裡不對：衣服的問題改衣服（記住）、重畫商品圖後再試穿；只是畫壞就多畫幾張挑
    const fix = async () => {
      const items = itemIds.map((id) => state.items.find((i) => i.id === id)).filter((i) => i && i.category !== '內衣');
      const r = await askWhatsWrong(items, 'tryon');
      if (!r || !stage.isConnected) return;
      const pid = findPhoto(photoId)?.id || null;
      if (r.changes.length) {
        runId++; clearInterval(timer);
        stage.replaceChildren(h('div.tryon-loading', current() && h('img', { src: current(), alt: '' }), h('div.tryon-loading-label', icon('loader-circle', 'i-sm spin'), '照你說的修改衣服…')));
        actions.replaceChildren();
        try {
          for (const id of new Set(r.changes.map((c) => c.itemId))) upsertItem(await api.fixItem(id, r.changes.filter((c) => c.itemId === id), true));
        } catch (e) { toast(e.message, { error: true }); }
      }
      if (r.redraw) {
        const base = seed;
        const one = await pickOne(title || t('虛擬試穿'), async (k) => ({ ...(await api.tryOn(itemIds, base + k + 1, null, pid)), seed: base + k + 1 }));
        if (one) seed = one.seed; else if (!r.changes.length) return;
      }
      if (stage.isConnected) run();
    };

    const run = async () => {
      const my = ++runId;
      const t0 = Date.now();
      const label = h('span', '試穿中…');
      clearInterval(timer);
      timer = setInterval(() => { if (!stage.isConnected) return clearInterval(timer); label.textContent = t('試穿中… {0} 秒', { 0: Math.round((Date.now() - t0) / 1000) }); }, 500);
      stage.replaceChildren(h('div.tryon-loading',
        current() && h('img', { src: current(), alt: '' }),
        h('div.tryon-loading-label', icon('loader-circle', 'i-sm spin'), label)));
      actions.replaceChildren(h('p.note', { style: { margin: 0 } }, DEMO ? '試用版：顯示事先在本機畫好的試穿結果。' : state.status?.tryon?.candidates > 1 ? '精選模式畫 3 張挑 1，約 30～60 秒；第一次用還要多等模型載入。' : '約 15～30 秒；第一次用還要多等模型載入。'));
      try {
        const r = await api.tryOn(itemIds, seed, null, findPhoto(photoId)?.id || null);
        if (my !== runId) return; // 等的時候換了照片：這張結果不顯示
        clearInterval(timer);
        const img = h('img.tryon-result', { src: r.url, alt: '試穿結果' });
        preloadImage(r.url, 'cabine-tryon.jpg');
        const compare = h('img.tryon-before', { src: r.photo || current(), alt: '原照片' });
        stage.replaceChildren(h('div.tryon-frame', img, compare,
          h('button.chip.chip-sm.tryon-toggle', {
            onpointerdown: () => compare.classList.add('on'), onpointerup: () => compare.classList.remove('on'),
            onpointerleave: () => compare.classList.remove('on'),
          }, '按住看原照')));
        actions.replaceChildren(...[
          DEMO ? null : h('button.btn.btn-sm.tryon-fix', { onclick: fix }, icon('pencil', 'i-sm'), '哪裡不對？'),
          h('button.btn.btn-ghost.btn-sm', { onclick: () => { seed++; run(); } }, icon('refresh-cw', 'i-sm'), '換一張'),
          h('button.btn.btn-ghost.btn-sm', { onclick: () => saveImage(r.url, 'cabine-tryon.jpg') }, icon('download', 'i-sm'), '存檔'),
          h('button.btn.btn-ghost.btn-sm', { onclick: async (e) => {
            const btn = e.currentTarget; btn.disabled = true;
            try { await api.saveCover(itemIds, r.url, title); await loadAll(); toast('已存成穿搭封面：在「穿搭 → 收藏」看得到'); }
            catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
          } }, icon('bookmark', 'i-sm'), '存成封面'),
          DEMO ? null : h('button.btn.btn-ghost.btn-sm', { onclick: async () => { if (await adjustBodyPhoto(findPhoto(photoId)?.id)) { seed = 0; run(); } } }, icon('crop', 'i-sm'), '調整範圍'),
          DEMO ? null : h('button.btn.btn-ghost.btn-sm', { onclick: async () => { const id = await pickBodyPhoto(); if (id) { photoId = typeof id === 'string' ? id : activeId(); seed = 0; drawPicker(); run(); } } }, icon('camera', 'i-sm'), '新增照片'),
        ].filter(Boolean));
      } catch (e) {
        if (my !== runId) return;
        clearInterval(timer);
        if (e.code === 'need-photo') return askPhoto();
        stage.replaceChildren(h('div.tryon-empty', icon('circle-alert', 'i-lg'), h('p', e.message)));
        actions.replaceChildren(h('button.btn.btn-sm', { onclick: run }, icon('refresh-cw', 'i-sm'), '再試一次'));
      }
    };

    photoOf() ? run() : askPhoto();
    return wrap;
  });
}
