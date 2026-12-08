// 虛擬試穿：用自己的全身照試穿一套搭配（伺服器上的 FLUX.2 klein 生成，照片不外傳）。
import { h, icon, sheet, toast } from './ui.js';
import { api, fileToDataUrl, DEMO } from './api.js';
import { state, loadAll } from './state.js';
import { t } from './i18n.js';

const photoOf = () => state.status?.tryon?.photo || null;
export const tryOnAvailable = () => !!state.status?.tryon?.available;
const remember = (r) => { if (state.status?.tryon) Object.assign(state.status.tryon, { photo: r.photo, src: r.src, crop: r.crop }); };

/**
 * 調整全身照的範圍：固定 3:4 的框，拖曳移動、雙指／滾輪／拉桿縮放。
 * suggest：伺服器找出的人的範圍（Promise）。auto＝還沒動過就直接套用；之後也能按「框住人」套用。
 * 回傳 { x, y, w, h }（0～1 的比例），取消回傳 null。
 */
export function cropBodyPhoto(url, initial = null, { suggest = null, auto = false } = {}) {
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

/** 已經有全身照：用原圖重新調整範圍。成功回傳網址，取消回傳 null。 */
export async function adjustBodyPhoto() {
  const t = state.status?.tryon;
  if (!t?.photo) return null;
  const crop = await cropBodyPhoto(t.src || t.photo, t.crop, { suggest: api.frameBodyPhoto(), auto: !t.crop });
  if (!crop) return null;
  try {
    const r = await api.cropBodyPhoto(crop);
    remember(r);
    toast('範圍已更新');
    return r.photo;
  } catch (e) { toast(e.message, { error: true }); return null; }
}

/** 選一張照片、調整範圍後上傳成全身照。成功回傳網址，取消回傳 null。 */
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
        const crop = await cropBodyPhoto(data, null, { suggest: small ? api.frameBodyPhoto(small) : null, auto: true });
        if (!crop) return resolve(null);
        const r = await api.setBodyPhoto(data, crop);
        remember(r);
        toast('全身照已更新');
        resolve(r.photo);
      } catch (e) { toast(e.message, { error: true }); resolve(null); }
    });
    // 使用者取消選檔時不會觸發 change；讓 Promise 停在那裡沒關係
    document.body.append(input);
    input.click();
  });
}

const TIPS = '正面、全身入鏡、光線充足效果最好；穿合身一點的衣服，換穿會更自然。';

/** 設定頁的全身照面板 */
export function bodyPhotoPanel(onChange) {
  const photo = photoOf();
  return h('div.panel.tryon-panel',
    h('div.tryon-me',
      photo ? h('img', { src: photo, alt: '我的全身照' }) : h('div.tryon-me-empty', icon('user-round', 'i-lg')),
      h('div',
        h('div.opt-title', photo ? '已設定全身照' : '還沒有全身照'),
        h('p.note', { style: { margin: '4px 0 10px' } }, TIPS),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button.btn.btn-sm', { onclick: async () => { if (await pickBodyPhoto()) onChange?.(); } }, icon('camera', 'i-sm'), photo ? '換一張' : '上傳全身照'),
          photo && h('button.btn.btn-ghost.btn-sm', { onclick: async () => { if (await adjustBodyPhoto()) onChange?.(); } }, icon('crop', 'i-sm'), '調整範圍'),
          photo && h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
            try { await api.clearBodyPhoto(); remember({ photo: null, src: null, crop: null }); toast('已刪除全身照和試穿結果'); onChange?.(); }
            catch (e) { toast(e.message, { error: true }); }
          } }, icon('trash-2', 'i-sm'), '刪除'),
        ),
      ),
    ),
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
  sheet((close) => {
    const stage = h('div.tryon-stage');
    const actions = h('div.tryon-actions');
    const wrap = h('div',
      h('div.sheet-head',
        h('div', h('span.eyebrow', '虛擬試穿'), title && h('div.look-title', { style: { marginTop: '2px' } }, title)),
        h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
      stage, actions,
      h('p.note', 'AI 生成的示意圖：看得出搭起來好不好看，但看不出合不合身；細節（字樣、口袋）偶爾會被改動。'),
    );

    const askPhoto = () => {
      stage.replaceChildren(h('div.tryon-empty',
        icon('user-round', 'i-lg'),
        h('h3.display-zh', '先上傳一張全身照'),
        h('p.note', TIPS),
        h('button.btn.btn-accent', { onclick: async () => { if (await pickBodyPhoto()) run(); } }, icon('camera', 'i-sm'), '選擇照片'),
      ));
      actions.replaceChildren();
    };

    const run = async () => {
      const t0 = Date.now();
      const label = h('span', '試穿中…');
      const timer = setInterval(() => { if (!stage.isConnected) return clearInterval(timer); label.textContent = t('試穿中… {0} 秒', { 0: Math.round((Date.now() - t0) / 1000) }); }, 500);
      stage.replaceChildren(h('div.tryon-loading',
        photoOf() && h('img', { src: photoOf(), alt: '' }),
        h('div.tryon-loading-label', icon('loader-circle', 'i-sm spin'), label)));
      actions.replaceChildren(h('p.note', { style: { margin: 0 } }, DEMO ? '試用版：顯示事先在本機畫好的試穿結果。' : state.status?.tryon?.candidates > 1 ? '精選模式畫 3 張挑 1，約 30～60 秒；第一次用還要多等模型載入。' : '約 10～20 秒；第一次用還要多等模型載入。'));
      try {
        const r = await api.tryOn(itemIds, seed);
        clearInterval(timer);
        const img = h('img.tryon-result', { src: r.url, alt: '試穿結果' });
        const compare = h('img.tryon-before', { src: photoOf(), alt: '原照片' });
        stage.replaceChildren(h('div.tryon-frame', img, compare,
          h('button.chip.chip-sm.tryon-toggle', {
            onpointerdown: () => compare.classList.add('on'), onpointerup: () => compare.classList.remove('on'),
            onpointerleave: () => compare.classList.remove('on'),
          }, '按住看原照')));
        actions.replaceChildren(...[
          h('button.btn.btn-ghost.btn-sm', { onclick: () => { seed++; run(); } }, icon('refresh-cw', 'i-sm'), '換一張'),
          h('a.btn.btn-ghost.btn-sm', { href: r.url, download: 'tryon.jpg' }, icon('download', 'i-sm'), '存檔'),
          h('button.btn.btn-ghost.btn-sm', { onclick: async (e) => {
            const btn = e.currentTarget; btn.disabled = true;
            try { await api.saveCover(itemIds, r.url, title); await loadAll(); toast('已存成穿搭封面：在「穿搭 → 收藏」看得到'); }
            catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
          } }, icon('bookmark', 'i-sm'), '存成封面'),
          DEMO ? null : h('button.btn.btn-ghost.btn-sm', { onclick: async () => { if (await adjustBodyPhoto()) { seed = 0; run(); } } }, icon('crop', 'i-sm'), '調整範圍'),
          DEMO ? null : h('button.btn.btn-ghost.btn-sm', { onclick: async () => { if (await pickBodyPhoto()) { seed = 0; run(); } } }, icon('camera', 'i-sm'), '換照片'),
        ].filter(Boolean));
      } catch (e) {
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
