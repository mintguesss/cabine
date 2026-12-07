// 虛擬試穿：用自己的全身照試穿一套搭配（伺服器上的 FLUX.2 klein 生成，照片不外傳）。
import { h, icon, sheet, toast } from './ui.js';
import { api, fileToDataUrl } from './api.js';
import { state } from './state.js';
import { t } from './i18n.js';

const photoOf = () => state.status?.tryon?.photo || null;
export const tryOnAvailable = () => !!state.status?.tryon?.available;

/** 選一張照片並上傳成全身照。成功回傳網址，取消回傳 null。 */
export function pickBodyPhoto() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      try {
        // 解析度留高一點：人在照片裡常常只佔一小塊，試穿時會裁出來放大，原圖越大細節越清楚
        const r = await api.setBodyPhoto(await fileToDataUrl(f, 3200));
        if (state.status?.tryon) state.status.tryon.photo = r.photo;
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
          photo && h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
            try { await api.clearBodyPhoto(); state.status.tryon.photo = null; toast('已刪除全身照和試穿結果'); onChange?.(); }
            catch (e) { toast(e.message, { error: true }); }
          } }, icon('trash-2', 'i-sm'), '刪除'),
        ),
      ),
    ),
    h('p.note', '照片和試穿結果只存在你的電腦（伺服器的 data/images/），不會上傳到任何外部服務。內衣類不提供試穿。'),
  );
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
      actions.replaceChildren(h('p.note', { style: { margin: 0 } }, state.status?.tryon?.candidates > 1 ? '精選模式畫 3 張挑 1，約 30～60 秒；第一次用還要多等模型載入。' : '約 10～20 秒；第一次用還要多等模型載入。'));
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
        actions.replaceChildren(
          h('button.btn.btn-ghost.btn-sm', { onclick: () => { seed++; run(); } }, icon('refresh-cw', 'i-sm'), '換一張'),
          h('a.btn.btn-ghost.btn-sm', { href: r.url, download: 'tryon.jpg' }, icon('download', 'i-sm'), '存檔'),
          h('button.btn.btn-ghost.btn-sm', { onclick: async () => { if (await pickBodyPhoto()) { seed = 0; run(); } } }, icon('camera', 'i-sm'), '換照片'),
        );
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
