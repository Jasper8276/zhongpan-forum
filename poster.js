/* 「众判」纯前端 Canvas 长图导出器（无需任何外部库，离线可用） */
(function (global) {
  'use strict';

  function wrapLines(ctx, text, maxWidth) {
    const paragraphs = String(text || '').split('\n');
    const lines = [];
    for (const para of paragraphs) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      let current = '';
      for (const ch of Array.from(para)) {
        const test = current + ch;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = ch;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  function drawSeal(ctx, x, y, size, label, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.14);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.fillStyle = 'rgba(255,252,247,0.88)';
    const half = size / 2;
    ctx.beginPath();
    ctx.roundRect(-half, -half, size, size, 10);
    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-half + 7, -half + 7, size - 14, size - 14, 6);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(size * 0.34)}px "Noto Serif SC", "Songti SC", "SimSun", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const chars = Array.from(label);
    if (chars.length === 2) {
      ctx.fillText(chars[0], 0, -size * 0.17);
      ctx.fillText(chars[1], 0, size * 0.19);
    } else {
      ctx.fillText(label, 0, 2);
    }
    ctx.restore();
  }

  function exportPoster(result) {
    const W = 1080;
    const padX = 88;
    const contentW = W - padX * 2;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const sans = '"PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif';
    const serif = '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';

    const paper = '#F4F0E7';
    const cardBg = '#FFFCF7';
    const ink = '#1B1917';
    const muted = '#665F54';
    const rule = '#DCD4C3';
    const jade = '#1D6850';
    const red = '#B63426';
    const ochre = '#9B6415';

    const isPurchase = result.mode === 'purchase' && result.card;
    const isBuy = isPurchase && result.card.decision === '买';
    const accent = isPurchase ? (isBuy ? jade : red) : '#274156';

    // 先测算高度
    ctx.font = `400 28px ${sans}`;
    let blocks = [];

    if (isPurchase) {
      const c = result.card;
      blocks.push({ type: 'kicker', text: `【众判倾向：${c.decision}】`, color: accent });
      blocks.push({ type: 'verdict', text: `判词：${c.verdictLine}` });
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'section', text: '判官理由' });
      c.reasons.forEach((r, idx) => blocks.push({ type: 'bullet', text: `${idx + 1}. ${r}` }));
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'kv', label: '反方也有一点理', text: c.counterPoint });
      blocks.push({ type: 'kv', label: '什么情况下改判', text: c.flipCondition });
      blocks.push({ type: 'kv', label: '下一步可考虑', text: c.nextStep });
      blocks.push({ type: 'footer', text: c.footer });
    } else if (result.mode === 'comments' && result.summary) {
      const s = result.summary;
      blocks.push({ type: 'kicker', text: '【众判社区小结】', color: '#274156' });
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'section', text: '支持买的观点', color: jade });
      s.buyPoints.forEach((p, i) => blocks.push({ type: 'bullet', text: `${i + 1}. ${p}` }));
      blocks.push({ type: 'section', text: '支持不买的观点', color: red });
      s.nobuyPoints.forEach((p, i) => blocks.push({ type: 'bullet', text: `${i + 1}. ${p}` }));
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'section', text: '不当言论处理' });
      s.moderation.forEach((m) => blocks.push({
        type: 'mod',
        badge: m.action,
        color: m.action === '移除' ? red : (m.action === '折叠' ? ochre : jade),
        text: `原序号 ${m.index}｜${m.action}：${m.reason}`
      }));
      if (s.unverifiedList.length > 0) {
        blocks.push({ type: 'section', text: '未经证实声明（不作参考）', color: ochre });
        s.unverifiedList.forEach((u) => blocks.push({
          type: 'bullet',
          text: `原序号 ${u.index}｜${u.tag}（${u.category}）`
        }));
      }
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'notice', text: `置顶提示：${s.pinnedNotice}` });
    } else {
      // 外部模型纯文本
      blocks.push({ type: 'kicker', text: '【众判结果】', color: accent });
      blocks.push({ type: 'divider' });
      blocks.push({ type: 'raw', text: result.cardText });
    }

    // 计算总高度
    let y = 176;
    const measured = blocks.map((b) => {
      if (b.type === 'kicker') {
        const h = 76;
        return { ...b, h };
      }
      if (b.type === 'verdict') {
        ctx.font = `700 46px ${serif}`;
        const lines = wrapLines(ctx, b.text, contentW - 150);
        return { ...b, lines, h: lines.length * 66 + 22 };
      }
      if (b.type === 'divider') {
        return { ...b, h: 42 };
      }
      if (b.type === 'section') {
        return { ...b, h: 54 };
      }
      if (b.type === 'bullet' || b.type === 'mod') {
        ctx.font = `400 27px ${sans}`;
        const lines = wrapLines(ctx, b.text, contentW - 24);
        return { ...b, lines, h: lines.length * 42 + 12 };
      }
      if (b.type === 'kv') {
        ctx.font = `400 28px ${sans}`;
        const lines = wrapLines(ctx, b.text, contentW - 36);
        return { ...b, lines, h: 40 + lines.length * 42 + 34 };
      }
      if (b.type === 'notice') {
        ctx.font = `400 26px ${sans}`;
        const lines = wrapLines(ctx, b.text, contentW - 44);
        return { ...b, lines, h: lines.length * 40 + 42 };
      }
      if (b.type === 'raw') {
        ctx.font = `400 27px ${sans}`;
        const lines = wrapLines(ctx, b.text, contentW - 20);
        return { ...b, lines, h: lines.length * 42 + 24 };
      }
      if (b.type === 'footer') {
        return { ...b, h: 66 };
      }
      return { ...b, h: 32 };
    });

    const bodyH = measured.reduce((sum, b) => sum + b.h, 0);
    const H = Math.max(760, y + bodyH + 150);

    canvas.width = W;
    canvas.height = H;

    // 背景
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, W, H);

    // 纸面卡片
    ctx.fillStyle = cardBg;
    ctx.strokeStyle = rule;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(48, 48, W - 96, H - 96, 18);
    ctx.fill();
    ctx.stroke();

    // 顶部细边线
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(48, 48, W - 96, 10, [18, 18, 0, 0]);
    ctx.fill();

    // 刊头
    ctx.fillStyle = muted;
    ctx.font = `600 24px ${sans}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('众判 · 消费判词卡', padX, 92);

    ctx.textAlign = 'right';
    const d = new Date();
    const dateStr = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    ctx.fillText(dateStr, W - padX, 92);

    // 印章
    if (isPurchase) {
      drawSeal(ctx, W - padX - 66, 232, 114, isBuy ? '准买' : '暂止', accent);
    } else {
      drawSeal(ctx, W - padX - 66, 200, 102, '小结', '#274156');
    }

    // 绘制正文
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (const b of measured) {
      if (b.type === 'kicker') {
        ctx.fillStyle = b.color || accent;
        ctx.font = `700 32px ${serif}`;
        ctx.fillText(b.text, padX, y);
      } else if (b.type === 'verdict') {
        ctx.fillStyle = ink;
        ctx.font = `700 46px ${serif}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX, y + i * 66));
      } else if (b.type === 'divider') {
        ctx.strokeStyle = rule;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padX, y + 18);
        ctx.lineTo(W - padX, y + 18);
        ctx.stroke();
      } else if (b.type === 'section') {
        ctx.fillStyle = b.color || ink;
        ctx.font = `700 28px ${serif}`;
        ctx.fillText(b.text, padX, y + 6);
      } else if (b.type === 'bullet') {
        ctx.fillStyle = ink;
        ctx.font = `400 27px ${sans}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX, y + i * 42));
      } else if (b.type === 'mod') {
        ctx.fillStyle = b.color || ink;
        ctx.font = `500 25px ${sans}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX, y + i * 40));
      } else if (b.type === 'kv') {
        ctx.fillStyle = '#F2EDE2';
        ctx.beginPath();
        ctx.roundRect(padX, y, contentW, b.h - 14, 10);
        ctx.fill();
        ctx.fillStyle = muted;
        ctx.font = `600 22px ${sans}`;
        ctx.fillText(b.label, padX + 20, y + 16);
        ctx.fillStyle = ink;
        ctx.font = `400 28px ${sans}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX + 20, y + 52 + i * 42));
      } else if (b.type === 'notice') {
        ctx.fillStyle = '#FAF1E1';
        ctx.strokeStyle = '#E6CFA2';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(padX, y, contentW, b.h - 8, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ochre;
        ctx.font = `500 26px ${sans}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX + 22, y + 18 + i * 40));
      } else if (b.type === 'raw') {
        ctx.fillStyle = ink;
        ctx.font = `400 27px ${sans}`;
        b.lines.forEach((line, i) => ctx.fillText(line, padX, y + i * 42));
      } else if (b.type === 'footer') {
        ctx.fillStyle = muted;
        ctx.font = `500 24px ${serif}`;
        ctx.textAlign = 'center';
        ctx.fillText(b.text, W / 2, y + 20);
        ctx.textAlign = 'left';
      }
      y += b.h;
    }

    // 底部极细落款
    ctx.fillStyle = '#9E9687';
    ctx.font = `400 20px ${sans}`;
    ctx.textAlign = 'center';
    ctx.fillText('由「众判」判词引擎生成 · 对事不对人 · 隐私已脱敏', W / 2, H - 88);

    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    const tag = isPurchase ? (isBuy ? '买' : '不买') : '社区小结';
    a.download = `众判-${tag}-${dateStr.replace(/\./g, '')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  global.ZhongpanPoster = { exportPoster };
})(window);
