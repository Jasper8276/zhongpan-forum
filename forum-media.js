/* 「众判广场」简洁封面海报渲染与安全图片压缩工具 */
(function (global) {
  'use strict';

  const Data = global.ZhongpanForumData;

  function getTheme(key) {
    return Data.COVER_THEMES.find((t) => t.key === key) || Data.COVER_THEMES[0];
  }

  function getCategoryLabel(key) {
    const found = Data.CATEGORIES.find((c) => c.key === key);
    return found ? found.label : '纠结';
  }

  function compressImageFile(file, maxWidth) {
    const limit = maxWidth || 900;
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('请选择图片文件（PNG / JPG / WebP）'));
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        reject(new Error('图片不能超过 10MB'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('图片格式无法解析'));
        img.onload = () => {
          const scale = img.width > limit ? limit / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (!child) continue;
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  /* 简洁封面：无多余底纹与次要角标，只保留视觉主体、价格与判决小签 */
  function createCoverElement(post, analysis, opts) {
    const isDetail = Boolean(opts && opts.detail);
    const decision = analysis.card ? analysis.card.decision : '不买';
    const isBuy = decision === '买';
    const ratio = isDetail ? 'detail' : (post.coverRatio || 'medium');

    const wrap = el('div', { class: `post-cover ratio-${ratio}${post.imageData ? ' has-photo' : ''}` });

    if (post.imageData) {
      wrap.appendChild(el('img', {
        src: post.imageData,
        alt: post.title,
        class: 'post-cover-img',
        loading: 'lazy'
      }));
    } else {
      const theme = getTheme(post.coverTheme);
      wrap.style.background = `linear-gradient(160deg, ${theme.bg1} 0%, ${theme.bg2} 100%)`;
      wrap.style.color = theme.ink;

      wrap.appendChild(el('div', { class: 'poster-center' }, [
        el('div', { class: 'poster-icon', 'aria-hidden': 'true', text: post.coverEmoji || '🛍️' }),
        el('div', {
          class: 'poster-item-name',
          text: analysis.caseCard ? analysis.caseCard.itemName.replace(/（未注明型号）/, '') : post.title
        })
      ]));
    }

    // 右上角价格（仅有价格时显示）
    if (analysis.caseCard && analysis.caseCard.priceDisplay !== '未注明') {
      wrap.appendChild(el('span', { class: 'cover-price', text: analysis.caseCard.priceDisplay }));
    }

    // 左下角极简判决徽标
    wrap.appendChild(el('span', {
      class: `cover-badge ${isBuy ? 'buy' : 'nobuy'}`,
      text: isBuy ? '准买' : '暂止'
    }));

    return wrap;
  }

  global.ZhongpanMedia = {
    getTheme,
    getCategoryLabel,
    compressImageFile,
    createCoverElement
  };
})(window);
