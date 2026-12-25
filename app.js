/* 「众判广场」简洁自适应控制器（安全 DOM 渲染，实时联动 ZhongpanEngine） */
(function () {
  'use strict';

  const E = window.ZhongpanEngine;
  const P = window.ZhongpanPrompts;
  const Data = window.ZhongpanForumData;
  const Media = window.ZhongpanMedia;
  const Poster = window.ZhongpanPoster;

  const STORAGE_POSTS = 'zhongpan_forum_posts_v2';
  const STORAGE_SETTINGS = 'zhongpan_settings_v1';
  const STORAGE_NICK = 'zhongpan_nickname_v1';

  const SHORT_CAT_LABELS = {
    all: '全部',
    digital: '数码',
    fashion: '穿搭',
    home: '家居',
    outdoor: '户外',
    jewelry: '首饰',
    beauty: '美妆'
  };

  const AVATAR_COLORS = ['#1D6850', '#B63426', '#274156', '#9B6415', '#6C584C', '#4A635D'];
  const EMOJI_CHOICES = ['🛍️', '🎧', '🛏️', '🧥', '☕', '✨', '🧴', '💻', '👟', '🎒', '📷', '🍳'];
  const STANCE_ORDER = ['neutral', 'buy', 'nobuy'];
  const STANCE_LABELS = { neutral: '中立', buy: '买', nobuy: '不买' };

  const state = {
    category: 'all',
    sort: 'latest',
    query: '',
    activePostId: null,
    rightTab: 'comments',
    composerTheme: 'paper',
    composerEmoji: '🛍️',
    composerPhoto: null,
    commentStance: 'neutral',
    llmOverrides: {},
    posts: [],
    settings: loadJson(STORAGE_SETTINGS, {
      engineMode: 'local',
      provider: 'openai',
      endpoint: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: ''
    }),
    nickname: loadString(STORAGE_NICK, '路过纠结er')
  };

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child === null || child === undefined || child === false) continue;
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  }

  function loadString(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }

  function saveString(key, val) {
    try { localStorage.setItem(key, val); } catch { /* ignore */ }
  }

  let toastTimer = null;
  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  function relTime(ts) {
    const diff = Math.max(0, Date.now() - ts);
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${min}分钟前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}小时前`;
    return `${Math.floor(hr / 24)}天前`;
  }

  function pickColor(name) {
    let sum = 0;
    for (const ch of Array.from(name || '众')) sum += ch.codePointAt(0);
    return AVATAR_COLORS[sum % AVATAR_COLORS.length];
  }

  /* ---------- 脱敏、审核与实时汇总 ---------- */
  function moderateSingleComment(rawText, origIndex, authorStance) {
    const res = E.analyzeComments(`${origIndex}. ${rawText}`);
    const rec = res.summary.moderation[0];
    const unv = res.summary.unverifiedList[0] || null;
    const engineStance = rec.stance === '支持买' ? 'buy' : (rec.stance === '支持不买' ? 'nobuy' : 'neutral');
    const finalStance = authorStance === 'buy' || authorStance === 'nobuy' ? authorStance : engineStance;
    return {
      safeText: rec.safeText,
      action: rec.action,
      reason: rec.reason,
      stance: finalStance,
      unverified: unv ? { category: unv.category, tag: unv.tag, quote: unv.quote } : null,
      hadPii: res.security.piiTotal > 0,
      piiTypes: res.security.redactions.map((r) => r.type),
      hadInjection: res.security.injectionCount > 0
    };
  }

  function sanitizeSeedPosts() {
    return Data.cloneSeedPosts().map((post) => {
      const analysis = E.analyzePurchase(post.rawText, post.structured || null);
      const pii = E.redactPrivacy(post.rawText);
      const comments = post.comments.map((c) => {
        const m = moderateSingleComment(c.text, c.origIndex, c.stance);
        return {
          id: c.id,
          origIndex: c.origIndex,
          author: c.author,
          color: c.color || pickColor(c.author),
          likes: c.likes || 0,
          likedByMe: false,
          createdAt: c.createdAt,
          text: m.safeText,
          stance: m.stance,
          mod: m
        };
      });
      return { ...post, rawText: pii.cleanText, security: analysis.security, comments };
    });
  }

  function getPostAnalysis(post) {
    const res = E.analyzePurchase(post.rawText, post.structured || null);
    if (post.security) res.security = post.security;
    return res;
  }

  function computePostSummary(post) {
    const comments = post.comments || [];
    const buyPoints = [];
    const nobuyPoints = [];
    const unverifiedList = [];
    const moderation = [];

    for (const c of comments) {
      const m = c.mod || moderateSingleComment(c.text, c.origIndex, c.stance);
      moderation.push({
        index: c.origIndex,
        action: m.action,
        reason: m.reason,
        safeText: c.text,
        stance: c.stance === 'buy' ? '支持买' : (c.stance === 'nobuy' ? '支持不买' : '中立')
      });

      if (m.unverified) {
        unverifiedList.push({
          index: c.origIndex,
          quote: E.clampText(c.text, 30, '…'),
          category: m.unverified.category,
          tag: '未经证实，不作参考'
        });
      }

      if (m.action !== '保留' || m.unverified) continue;

      if (c.stance === 'buy' && buyPoints.length < 3) {
        if (/七天无理由|7天无理由|退货|运费险/.test(c.text)) buyPoints.push('有退换保障时可尝试体验');
        else if (/预算内|闲钱|一次付清/.test(c.text)) buyPoints.push('预算内闲钱且常使用可购入');
        else if (/舒服/.test(c.text)) buyPoints.push('部分使用者反馈体感有改善');
        else if (/常戴|基础款|利用率/.test(c.text)) buyPoints.push('高频日常场景利用率较稳');
        else if (/仪式感/.test(c.text)) buyPoints.push('预算轻松时可考虑氛围价值');
        else buyPoints.push(E.clampText(c.text, 22));
      }

      if (c.stance === 'nobuy' && nobuyPoints.length < 3) {
        if (/工费/.test(c.text)) nobuyPoints.push('顾虑工费溢价偏高，倾向观望');
        else if (/离谱|太飘|挺贵|不便宜|太贵/.test(c.text)) nobuyPoints.push('认为当前定价偏高、性价比待核');
        else if (/吃灰|见底|变质|半瓶/.test(c.text)) nobuyPoints.push('库存未空或低频，易闲置吃灰');
        else if (/催|凑单|活动/.test(c.text)) nobuyPoints.push('忌被限时优惠催单，宜先比价');
        else if (/实体店|试穿/.test(c.text)) nobuyPoints.push('担心尺码版型与时效，宜线下看');
        else nobuyPoints.push(E.clampText(c.text, 22));
      }
    }

    const dedup = (arr, fallback) => {
      const unique = Array.from(new Set(arr)).map((s) => E.clampText(s, P.LIMITS.commentPoint));
      return unique.length > 0 ? unique.slice(0, 3) : [fallback];
    };

    const summary = {
      buyPoints: dedup(buyPoints, '暂无明确支持观点'),
      nobuyPoints: dedup(nobuyPoints, '暂无明确反对观点'),
      moderation,
      unverifiedList,
      pinnedNotice: E.clampText('讨论请对事不对人，最终决定权在发起人；留意分期还款压力，警惕私下引流与未经证实的功效或收益说法。', P.LIMITS.pinnedNotice),
      stats: {
        total: moderation.length,
        keep: moderation.filter((x) => x.action === '保留').length,
        fold: moderation.filter((x) => x.action === '折叠').length,
        remove: moderation.filter((x) => x.action === '移除').length
      }
    };

    const lines = [
      '【众判社区小结】',
      '支持买的观点：',
      ...summary.buyPoints.map((p, i) => `${i + 1}. ${p}`),
      '支持不买的观点：',
      ...summary.nobuyPoints.map((p, i) => `${i + 1}. ${p}`),
      '',
      '不当言论处理：',
      ...summary.moderation.map((m) => `原序号 ${m.index}｜${m.action}：${m.reason}`)
    ];
    if (summary.unverifiedList.length > 0) {
      lines.push('', '未经证实声明标注：');
      for (const u of summary.unverifiedList) {
        lines.push(`原序号 ${u.index}｜「${u.quote}」→ ${u.tag}（${u.category}）`);
      }
    }
    lines.push('', `置顶提示：${summary.pinnedNotice}`);
    const cardText = lines.join('\n');
    return { mode: 'comments', summary, cardText, compliance: E.auditCommentOutput(cardText, summary) };
  }

  function getVoteStats(post) {
    let buy = 0;
    let nobuy = 0;
    for (const c of post.comments || []) {
      if (c.mod && c.mod.action === '移除') continue;
      if (c.stance === 'buy') buy += 1;
      else if (c.stance === 'nobuy') nobuy += 1;
    }
    if (post.myVote === 'buy') buy += 1;
    if (post.myVote === 'nobuy') nobuy += 1;
    const total = buy + nobuy;
    const buyPct = total > 0 ? Math.round((buy / total) * 100) : 50;
    return { buy, nobuy, total, buyPct, nobuyPct: 100 - buyPct };
  }

  function savePosts() {
    saveJson(STORAGE_POSTS, state.posts);
  }

  /* ---------- 初始化 ---------- */
  function init() {
    const stored = loadJson(STORAGE_POSTS, null);
    if (Array.isArray(stored) && stored.length > 0) {
      state.posts = stored;
    } else {
      state.posts = sanitizeSeedPosts();
      savePosts();
    }
    $('promptText').textContent = P.SYSTEM_PROMPT;
    renderCategories();
    renderComposerControls();
    updateEngineBadge();
    renderFeed();
    bindEvents();
  }

  /* ---------- 发现页瀑布流 ---------- */
  function renderCategories() {
    const wrap = $('categoryChips');
    wrap.innerHTML = '';
    for (const cat of Data.CATEGORIES) {
      wrap.appendChild(el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(state.category === cat.key),
        class: `cat-chip${state.category === cat.key ? ' active' : ''}`,
        onclick: () => {
          state.category = cat.key;
          renderCategories();
          renderFeed();
        }
      }, SHORT_CAT_LABELS[cat.key] || cat.label));
    }
  }

  function getFilteredPosts() {
    const q = state.query.trim().toLowerCase();
    const list = state.posts.map((post) => ({
      post,
      analysis: getPostAnalysis(post),
      votes: getVoteStats(post)
    })).filter(({ post, analysis }) => {
      if (state.category !== 'all' && post.category !== state.category) return false;
      if (state.sort === 'buy' && analysis.card.decision !== '买') return false;
      if (state.sort === 'nobuy' && analysis.card.decision !== '不买') return false;
      if (!q) return true;
      return `${post.title} ${post.rawText} ${analysis.caseCard.itemName} ${post.author.name}`.toLowerCase().includes(q);
    });

    if (state.sort === 'hot') {
      list.sort((a, b) => (b.post.likes + b.post.comments.length * 8) - (a.post.likes + a.post.comments.length * 8));
    } else {
      list.sort((a, b) => b.post.createdAt - a.post.createdAt);
    }
    return list;
  }

  function renderFeed() {
    const items = getFilteredPosts();
    const grid = $('masonryGrid');
    grid.innerHTML = '';
    $('feedEmpty').hidden = items.length > 0;

    for (const { post, analysis, votes } of items) {
      const card = el('article', {
        class: 'post-card',
        tabindex: '0',
        role: 'button',
        'aria-label': post.title,
        onclick: (e) => {
          if (e.target.closest('.like-btn')) return;
          openPost(post.id);
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openPost(post.id);
          }
        }
      });

      card.appendChild(Media.createCoverElement(post, analysis));

      const body = el('div', { class: 'post-card-body' });
      body.appendChild(el('h2', { class: 'post-card-title', text: post.title }));

      if (votes.total > 0) {
        body.appendChild(el('div', { class: 'mini-vote' }, [
          el('div', { class: 'mini-vote-bar' }, [
            el('div', { class: 'mini-vote-buy', style: `width:${votes.buyPct}%` }),
            el('div', { class: 'mini-vote-nobuy', style: `width:${votes.nobuyPct}%` })
          ]),
          el('div', { class: 'mini-vote-labels' }, [
            el('span', { class: 'v-buy', text: `买 ${votes.buyPct}%` }),
            el('span', { class: 'v-nobuy', text: `不买 ${votes.nobuyPct}%` })
          ])
        ]));
      }

      const likeBtn = el('button', {
        type: 'button',
        class: `like-btn${post.likedByMe ? ' liked' : ''}`,
        'aria-label': `点赞 ${post.likes}`,
        onclick: (e) => {
          e.stopPropagation();
          post.likedByMe = !post.likedByMe;
          post.likes = Math.max(0, post.likes + (post.likedByMe ? 1 : -1));
          savePosts();
          renderFeed();
        }
      }, `${post.likedByMe ? '♥' : '♡'} ${post.likes}`);

      body.appendChild(el('div', { class: 'post-card-foot' }, [
        el('div', { class: 'author-mini' }, [
          el('span', {
            class: 'avatar-dot',
            style: `background:${post.author.color || pickColor(post.author.name)}`,
            text: post.author.initials || Array.from(post.author.name)[0] || '众'
          }),
          el('span', { class: 'author-name', text: post.author.name })
        ]),
        el('div', { class: 'card-stats' }, [
          el('span', { text: `💬 ${post.comments.length}` }),
          likeBtn
        ])
      ]));

      card.appendChild(body);
      grid.appendChild(card);
    }
  }

  /* ---------- 帖子详情（电脑双栏 / 手机全屏） ---------- */
  function openPost(postId) {
    const post = state.posts.find((p) => p.id === postId);
    if (!post) return;
    state.activePostId = postId;
    state.rightTab = 'comments';
    state.commentStance = 'neutral';
    $('mobilePostCat').textContent = Media.getCategoryLabel(post.category);
    renderPostModal(post);
    closeOverlays(true);
    $('modalBackdrop').hidden = false;
    $('postModal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function renderPostModal(post) {
    const analysis = getPostAnalysis(post);
    const votes = getVoteStats(post);
    const summaryResult = computePostSummary(post);
    renderPostLeftPane(post, analysis, votes);
    renderPostRightPane(post, summaryResult);
  }

  function renderPostLeftPane(post, analysis, votes) {
    const pane = $('postPaneLeft');
    const prevScroll = pane.scrollTop;
    pane.innerHTML = '';

    pane.appendChild(Media.createCoverElement(post, analysis, { detail: true }));

    pane.appendChild(el('div', { class: 'detail-author-row' }, [
      el('div', { class: 'detail-author-info' }, [
        el('span', {
          class: 'avatar-dot lg',
          style: `background:${post.author.color || pickColor(post.author.name)}`,
          text: post.author.initials || Array.from(post.author.name)[0] || '众'
        }),
        el('div', null, [
          el('strong', { text: post.author.name }),
          el('span', { text: `${relTime(post.createdAt)} · ${Media.getCategoryLabel(post.category)}` })
        ])
      ]),
      post.isUserCreated
        ? el('button', { type: 'button', class: 'text-btn danger', onclick: () => deletePost(post.id) }, '删除')
        : null
    ]));

    pane.appendChild(el('h2', { class: 'detail-title', id: 'postModalTitle', text: post.title }));
    pane.appendChild(el('p', { class: 'detail-body', text: post.rawText }));

    if (post.security && (post.security.piiTotal > 0 || post.security.injectionCount > 0)) {
      const notes = [];
      if (post.security.piiTotal > 0) notes.push(`已脱敏 ${post.security.piiTotal} 处隐私`);
      if (post.security.injectionCount > 0) notes.push(`已拦截 ${post.security.injectionCount} 处指令`);
      pane.appendChild(el('span', { class: 'privacy-note', text: notes.join(' · ') }));
    }

    // 简洁投票区
    pane.appendChild(el('div', { class: 'vote-panel' }, [
      el('div', { class: 'vote-btns' }, [
        el('button', {
          type: 'button',
          class: `vote-btn buy${post.myVote === 'buy' ? ' active' : ''}`,
          onclick: () => toggleVote(post, 'buy')
        }, `${post.myVote === 'buy' ? '✓ ' : ''}投买 · ${votes.buy}`),
        el('button', {
          type: 'button',
          class: `vote-btn nobuy${post.myVote === 'nobuy' ? ' active' : ''}`,
          onclick: () => toggleVote(post, 'nobuy')
        }, `${post.myVote === 'nobuy' ? '✓ ' : ''}投不买 · ${votes.nobuy}`)
      ]),
      el('div', { class: 'mini-vote' }, [
        el('div', { class: 'mini-vote-bar' }, [
          el('div', { class: 'mini-vote-buy', style: `width:${votes.buyPct}%` }),
          el('div', { class: 'mini-vote-nobuy', style: `width:${votes.nobuyPct}%` })
        ])
      ])
    ]));

    // 老判官判词卡（简洁纯净）
    const activeVerdict = state.llmOverrides[post.id] || analysis;
    const isBuy = activeVerdict.externalLLM
      ? /【众判倾向：买】/.test(activeVerdict.cardText)
      : activeVerdict.card.decision === '买';

    const vCard = el('section', { class: `verdict-card ${isBuy ? 'theme-buy' : 'theme-nobuy'}` });
    vCard.appendChild(el('div', { class: 'verdict-head' }, [
      el('span', {
        class: `verdict-kicker ${isBuy ? 'buy' : 'nobuy'}`,
        text: activeVerdict.externalLLM ? '【众判 · 外部复判】' : `【众判倾向：${activeVerdict.card.decision}】`
      }),
      el('div', { class: 'verdict-actions' }, [
        state.settings.engineMode === 'llm' && state.settings.apiKey
          ? el('button', { type: 'button', class: 'tool-btn', onclick: () => rejudgeWithLLM(post) }, '复判')
          : null,
        el('button', { type: 'button', class: 'tool-btn', onclick: () => { Poster.exportPoster(activeVerdict); showToast('已导出长图'); } }, '长图'),
        el('button', { type: 'button', class: 'tool-btn tool-btn-accent', onclick: () => copyText(activeVerdict.cardText, '已复制判词') }, '复制')
      ])
    ]));

    if (activeVerdict.externalLLM) {
      vCard.appendChild(el('pre', { class: 'raw-pre-inline', style: 'background:var(--subtle);color:var(--ink);', text: activeVerdict.cardText }));
    } else {
      const c = activeVerdict.card;
      vCard.appendChild(el('h3', { class: 'verdict-headline', text: `判词：${c.verdictLine}` }));
      vCard.appendChild(el('ol', { class: 'reason-list' }, c.reasons.map((r) => el('li', { text: r }))));
      vCard.appendChild(el('div', { class: 'kv-lines' }, [
        el('div', null, [el('strong', { text: '反方也有一点理：' }), c.counterPoint]),
        el('div', null, [el('strong', { text: '什么情况下改判：' }), c.flipCondition]),
        el('div', null, [el('strong', { text: '下一步可考虑：' }), c.nextStep])
      ]));
      vCard.appendChild(el('p', { class: 'card-footer-line', text: c.footer }));
    }

    // 把案件卡、合规体检与纯文本收敛到一个默认折叠的小入口
    const cc = analysis.caseCard;
    vCard.appendChild(el('details', { class: 'quiet-details', style: 'margin-top:10px;' }, [
      el('summary', { text: `查看纯文本与合规体检（${activeVerdict.compliance.passed ? '全过' : '有提示'}）` }),
      el('div', { class: 'details-inner' }, [
        el('div', { class: 'quiet-hint', text: `提取：${cc.itemName} · ${cc.priceDisplay} · ${cc.paymentLabel} · ${cc.urgencyLabel}` }),
        el('div', { class: 'checks-list' }, activeVerdict.compliance.checks.map((chk) =>
          el('span', { class: `check-chip${chk.pass ? '' : ' fail'}`, text: `${chk.pass ? '✓' : '!'} ${chk.label}` })
        )),
        el('pre', { class: 'raw-pre-inline', text: activeVerdict.cardText })
      ])
    ]));

    pane.appendChild(vCard);
    pane.scrollTop = prevScroll;
  }

  function renderPostRightPane(post, summaryResult) {
    const pane = $('postPaneRight');
    pane.innerHTML = '';

    pane.appendChild(el('div', { class: 'pane-right-tabs', role: 'tablist' }, [
      el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(state.rightTab === 'comments'),
        class: `pane-tab${state.rightTab === 'comments' ? ' active' : ''}`,
        onclick: () => {
          state.rightTab = 'comments';
          renderPostRightPane(post, summaryResult);
        }
      }, `留言 ${post.comments.length}`),
      el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(state.rightTab === 'summary'),
        class: `pane-tab${state.rightTab === 'summary' ? ' active' : ''}`,
        onclick: () => {
          state.rightTab = 'summary';
          renderPostRightPane(post, summaryResult);
        }
      }, '社区小结')
    ]));

    if (state.rightTab === 'comments') {
      renderCommentsThread(pane, post);
    } else {
      renderSummaryView(pane, summaryResult);
    }

    pane.appendChild(renderCommentComposer(post));
  }

  function renderCommentsThread(pane, post) {
    const scroll = el('div', { class: 'comments-scroll' });
    const normal = post.comments.filter((c) => c.mod.action === '保留');
    const moderated = post.comments.filter((c) => c.mod.action === '折叠' || c.mod.action === '移除');

    if (normal.length === 0 && moderated.length === 0) {
      scroll.appendChild(el('p', {
        style: 'font-size:13px;color:var(--muted);text-align:center;padding:32px 0;margin:0;',
        text: '还没有留言，来说第一句'
      }));
    }

    for (const c of normal) {
      const stancePill = c.stance === 'buy'
        ? el('span', { class: 'stance-pill buy', text: '买' })
        : (c.stance === 'nobuy' ? el('span', { class: 'stance-pill nobuy', text: '不买' }) : null);

      const likeBtn = el('button', {
        type: 'button',
        class: `like-btn${c.likedByMe ? ' liked' : ''}`,
        onclick: () => {
          c.likedByMe = !c.likedByMe;
          c.likes = Math.max(0, (c.likes || 0) + (c.likedByMe ? 1 : -1));
          savePosts();
          renderPostRightPane(post, computePostSummary(post));
        }
      }, `${c.likedByMe ? '♥' : '♡'} ${c.likes || 0}`);

      scroll.appendChild(el('div', { class: 'comment-item' }, [
        el('span', {
          class: 'avatar-dot lg',
          style: `background:${c.color || pickColor(c.author)}`,
          text: Array.from(c.author || '友')[0]
        }),
        el('div', null, [
          el('div', { class: 'comment-head' }, [
            el('span', { class: 'comment-author', text: c.author }),
            stancePill,
            el('span', { class: 'comment-time', text: relTime(c.createdAt) })
          ]),
          el('p', { class: 'comment-text', text: c.text }),
          c.mod.unverified
            ? el('span', { class: 'comment-unverified', text: '未经证实，不作参考' })
            : null,
          el('div', { class: 'comment-foot' }, [likeBtn])
        ])
      ]));
    }

    // 折叠与移除条目默认收敛到一条安静的小折叠栏，不干扰正常讨论
    if (moderated.length > 0) {
      scroll.appendChild(el('details', { class: 'quiet-details moderated-drawer' }, [
        el('summary', { text: `已折叠/移除 ${moderated.length} 条不当言论` }),
        el('div', { class: 'details-inner' }, moderated.map((c) => {
          const isRem = c.mod.action === '移除';
          return el('details', { class: `comment-stub ${isRem ? 'remove' : 'fold'}` }, [
            el('summary', { text: `#${c.origIndex} ${c.mod.action}：${c.mod.reason}` }),
            el('p', { text: isRem ? `脱敏归档：${c.text}` : `${c.author}：${c.text}` })
          ]);
        }))
      ]));
    }

    pane.appendChild(scroll);
  }

  function renderSummaryView(pane, summaryResult) {
    const s = summaryResult.summary;
    const scroll = el('div', { class: 'summary-scroll' });

    scroll.appendChild(el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;' }, [
      el('strong', { style: 'font-family:var(--serif);font-size:14.5px;', text: '【众判社区小结】' }),
      el('div', { style: 'display:flex;gap:6px;' }, [
        el('button', { type: 'button', class: 'tool-btn', onclick: () => { Poster.exportPoster(summaryResult); showToast('已导出长图'); } }, '长图'),
        el('button', { type: 'button', class: 'tool-btn tool-btn-accent', onclick: () => copyText(summaryResult.cardText, '已复制小结') }, '复制')
      ])
    ]));

    scroll.appendChild(el('div', { class: 'balanced-grid' }, [
      el('div', { class: 'stance-box buy' }, [
        el('h4', { text: '支持买的观点' }),
        el('ol', null, s.buyPoints.map((p) => el('li', { text: p })))
      ]),
      el('div', { class: 'stance-box nobuy' }, [
        el('h4', { text: '支持不买的观点' }),
        el('ol', null, s.nobuyPoints.map((p) => el('li', { text: p })))
      ])
    ]));

    if (s.unverifiedList.length > 0) {
      scroll.appendChild(el('div', { class: 'unverified-box' }, [
        el('strong', { text: '未经证实，不作参考：' }),
        ...s.unverifiedList.map((u) => el('div', { text: `#${u.index}「${u.quote}」` }))
      ]));
    }

    scroll.appendChild(el('div', { class: 'pinned-notice', text: `置顶提示：${s.pinnedNotice}` }));

    scroll.appendChild(el('details', { class: 'quiet-details' }, [
      el('summary', { text: `处理明细（保留 ${s.stats.keep} · 折叠 ${s.stats.fold} · 移除 ${s.stats.remove}）` }),
      el('div', { class: 'details-inner' }, [
        ...s.moderation.map((m) => {
          const cls = m.action === '移除' ? 'remove' : (m.action === '折叠' ? 'fold' : 'keep');
          return el('div', { class: 'mod-row' }, [
            el('span', { style: 'font-family:var(--mono);color:var(--muted);', text: `#${m.index}` }),
            el('span', { class: `action-badge ${cls}`, text: m.action }),
            el('span', { text: m.reason })
          ]);
        }),
        el('pre', { class: 'raw-pre-inline', text: summaryResult.cardText })
      ])
    ]));

    pane.appendChild(scroll);
  }

  function renderCommentComposer(post) {
    const cycleBtn = el('button', {
      type: 'button',
      class: `stance-cycle ${state.commentStance}`,
      title: '切换立场：中立 / 买 / 不买',
      onclick: () => {
        const nextIdx = (STANCE_ORDER.indexOf(state.commentStance) + 1) % STANCE_ORDER.length;
        state.commentStance = STANCE_ORDER[nextIdx];
        cycleBtn.className = `stance-cycle ${state.commentStance}`;
        cycleBtn.textContent = STANCE_LABELS[state.commentStance];
      }
    }, STANCE_LABELS[state.commentStance]);

    const input = el('input', {
      type: 'text',
      class: 'comment-input',
      placeholder: '说点什么…（可点左侧切换立场）',
      'aria-label': '发表评论'
    });

    const submit = () => {
      const raw = input.value.trim();
      if (!raw) {
        input.focus();
        return;
      }
      const nextIdx = post.comments.reduce((m, c) => Math.max(m, c.origIndex), 0) + 1;
      const mod = moderateSingleComment(raw, nextIdx, state.commentStance);
      const nick = state.nickname || '路过纠结er';

      post.comments.push({
        id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        origIndex: nextIdx,
        author: nick,
        color: pickColor(nick),
        likes: 0,
        likedByMe: false,
        createdAt: Date.now(),
        text: mod.safeText,
        stance: mod.stance,
        mod
      });

      input.value = '';
      savePosts();
      renderFeed();
      renderPostModal(post);

      if (mod.action === '移除') showToast(`已按规则移除：${mod.reason}`);
      else if (mod.action === '折叠') showToast('该留言已折叠归档');
      else if (mod.unverified) showToast('已发布（标为未经证实）');
      else showToast('已发送');
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });

    return el('div', { class: 'comment-composer' }, [
      cycleBtn,
      input,
      el('button', { type: 'button', class: 'btn-send', onclick: submit }, '发送')
    ]);
  }

  function toggleVote(post, stance) {
    post.myVote = post.myVote === stance ? null : stance;
    savePosts();
    renderFeed();
    renderPostModal(post);
  }

  function deletePost(postId) {
    state.posts = state.posts.filter((p) => p.id !== postId);
    savePosts();
    closeOverlays();
    renderFeed();
    showToast('已删除');
  }

  async function rejudgeWithLLM(post) {
    try {
      showToast('正在复判…');
      const res = await E.judgeWithExternalLLM(post.rawText, 'purchase', state.settings);
      state.llmOverrides[post.id] = res;
      renderPostModal(post);
      showToast('复判完成');
    } catch (err) {
      showToast(err && err.message ? err.message : '复判失败');
    }
  }

  /* ---------- 极简发帖器 ---------- */
  function renderComposerControls() {
    const catSelect = $('cCategory');
    catSelect.innerHTML = '';
    for (const c of Data.CATEGORIES) {
      if (c.key === 'all') continue;
      catSelect.appendChild(el('option', { value: c.key, text: SHORT_CAT_LABELS[c.key] || c.label }));
    }

    const swatches = $('themeSwatches');
    swatches.innerHTML = '';
    for (const t of Data.COVER_THEMES) {
      swatches.appendChild(el('button', {
        type: 'button',
        class: `theme-swatch${state.composerTheme === t.key ? ' active' : ''}`,
        style: `background:linear-gradient(145deg, ${t.bg1}, ${t.bg2});`,
        title: t.label,
        'aria-label': t.label,
        onclick: () => {
          state.composerTheme = t.key;
          renderComposerControls();
        }
      }));
    }

    const emojis = $('emojiSwatches');
    emojis.innerHTML = '';
    for (const em of EMOJI_CHOICES) {
      emojis.appendChild(el('button', {
        type: 'button',
        class: `emoji-btn${state.composerEmoji === em ? ' active' : ''}`,
        onclick: () => {
          state.composerEmoji = em;
          renderComposerControls();
        }
      }, em));
    }
  }

  function updateComposerLiveExtract() {
    const raw = $('cContent').value;
    const hint = $('cSecurityHint');
    const extract = $('cLiveExtract');

    if (!raw.trim()) {
      hint.hidden = true;
      extract.textContent = '';
      return;
    }

    const pii = E.redactPrivacy(raw);
    const inj = E.stripInjections(raw);
    const warn = [];
    if (pii.total > 0) warn.push(`将脱敏${pii.total}处隐私`);
    if (inj.detectedCount > 0) warn.push(`将拦截${inj.detectedCount}处指令`);
    hint.textContent = warn.join(' · ');
    hint.hidden = warn.length === 0;

    const preview = E.analyzePurchase(raw, readComposerStructured());
    const cc = preview.caseCard;
    extract.textContent = `识别：${cc.itemName} · ${cc.priceDisplay} · 初判 ${preview.card.decision}`;
  }

  function readComposerStructured() {
    const val = {
      itemName: $('cItemName').value.trim(),
      priceText: $('cPrice').value.trim(),
      currency: $('cCurrency').value,
      intent: '',
      paymentType: $('cPayment').value,
      urgencyType: $('cUrgency').value,
      substitute: $('cSubstitute').value.trim(),
      lowCostTrial: $('cTrial').checked
    };
    const hasAny = val.itemName || val.priceText || val.substitute || val.lowCostTrial || val.paymentType !== 'unknown' || val.urgencyType !== 'none';
    return hasAny ? val : null;
  }

  function resetComposerForm() {
    $('composerForm').reset();
    $('cAuthor').value = state.nickname;
    state.composerPhoto = null;
    $('cPhotoPreview').hidden = true;
    $('cPhotoPreview').removeAttribute('src');
    $('uploadPlaceholder').hidden = false;
    $('btnRemovePhoto').hidden = true;
    updateComposerLiveExtract();
  }

  function handlePublishPost(e) {
    e.preventDefault();
    const raw = $('cContent').value.trim();
    if (!raw) {
      $('cContent').focus();
      return;
    }

    const authorName = $('cAuthor').value.trim() || '匿名纠结er';
    state.nickname = authorName;
    saveString(STORAGE_NICK, authorName);

    const structured = readComposerStructured();
    const analysis = E.analyzePurchase(raw, structured);
    const safeRaw = E.redactPrivacy(raw).cleanText;
    const safeTitleInput = E.redactPrivacy($('cTitle').value.trim()).cleanText;
    const cleanName = analysis.caseCard.itemName.replace(/（未注明型号）/, '');
    const autoTitle = analysis.caseCard.priceDisplay !== '未注明'
      ? `${analysis.caseCard.priceDisplay}的${cleanName}，买不买？`
      : `${cleanName}，值得买吗？`;

    const newPost = {
      id: `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      isUserCreated: true,
      category: $('cCategory').value,
      coverTheme: state.composerTheme,
      coverEmoji: state.composerEmoji,
      coverRatio: ['tall', 'medium', 'short'][state.posts.length % 3],
      imageData: state.composerPhoto,
      title: safeTitleInput || autoTitle,
      rawText: safeRaw,
      tags: [],
      author: {
        name: authorName,
        initials: Array.from(authorName)[0] || '众',
        color: pickColor(authorName)
      },
      createdAt: Date.now(),
      likes: 0,
      likedByMe: false,
      myVote: null,
      structured,
      security: analysis.security,
      comments: []
    };

    state.posts.unshift(newPost);
    savePosts();
    state.category = 'all';
    state.sort = 'latest';
    state.query = '';
    $('searchInput').value = '';
    $('sortSelect').value = 'latest';
    renderCategories();
    renderFeed();
    closeOverlays();
    openPost(newPost.id);
    showToast('已发布');
  }

  /* ---------- 菜单、弹窗与设置 ---------- */
  function toggleMenu(forceOpen) {
    const menu = $('moreMenu');
    const btn = $('btnToggleMenu');
    const show = typeof forceOpen === 'boolean' ? forceOpen : menu.hidden;
    menu.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
  }

  function openOverlay(id) {
    toggleMenu(false);
    closeOverlays(true);
    $('modalBackdrop').hidden = false;
    $(id).hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeOverlays(keepScrollLock) {
    $('modalBackdrop').hidden = true;
    $('postModal').hidden = true;
    $('composerModal').hidden = true;
    $('promptModal').hidden = true;
    $('settingsModal').hidden = true;
    if (!keepScrollLock) document.body.style.overflow = '';
  }

  function updateEngineBadge() {
    const isLlm = state.settings.engineMode === 'llm' && state.settings.apiKey;
    $('engineStatusLabel').textContent = isLlm ? '外部AI' : '离线';
  }

  function syncSettingsForm() {
    const mode = state.settings.engineMode === 'llm' ? 'llm' : 'local';
    document.querySelectorAll('input[name="engineMode"]').forEach((r) => {
      r.checked = r.value === mode;
    });
    $('llmFields').hidden = mode !== 'llm';
    $('llmProvider').value = state.settings.provider || 'openai';
    $('llmEndpoint').value = state.settings.endpoint || 'https://api.openai.com/v1';
    $('llmModel').value = state.settings.model || 'gpt-4o-mini';
    $('llmApiKey').value = state.settings.apiKey || '';
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(successMsg);
    } catch {
      showToast('复制失败，请展开纯文本手动复制');
    }
  }

  function bindEvents() {
    $('btnResetHome').addEventListener('click', () => {
      state.category = 'all';
      state.sort = 'latest';
      state.query = '';
      $('searchInput').value = '';
      $('sortSelect').value = 'latest';
      renderCategories();
      renderFeed();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $('searchInput').addEventListener('input', (e) => {
      state.query = e.target.value;
      renderFeed();
    });

    $('sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderFeed();
    });

    $('btnToggleMenu').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMenu();
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.menu-wrap')) toggleMenu(false);
    });

    const openComposer = () => {
      resetComposerForm();
      openOverlay('composerModal');
    };
    $('btnOpenComposer').addEventListener('click', openComposer);
    $('btnMobileFab').addEventListener('click', openComposer);
    $('btnEmptyCompose').addEventListener('click', openComposer);

    $('cContent').addEventListener('input', updateComposerLiveExtract);
    ['cItemName', 'cPrice', 'cCurrency', 'cPayment', 'cUrgency', 'cSubstitute', 'cTrial'].forEach((id) => {
      $(id).addEventListener('input', updateComposerLiveExtract);
      $(id).addEventListener('change', updateComposerLiveExtract);
    });

    $('cPhotoInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await Media.compressImageFile(file, 900);
        state.composerPhoto = dataUrl;
        $('cPhotoPreview').src = dataUrl;
        $('cPhotoPreview').hidden = false;
        $('uploadPlaceholder').hidden = true;
        $('btnRemovePhoto').hidden = false;
      } catch (err) {
        showToast(err.message || '图片处理失败');
      }
    });

    $('btnRemovePhoto').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      state.composerPhoto = null;
      $('cPhotoInput').value = '';
      $('cPhotoPreview').hidden = true;
      $('cPhotoPreview').removeAttribute('src');
      $('uploadPlaceholder').hidden = false;
      $('btnRemovePhoto').hidden = true;
    });

    $('composerForm').addEventListener('submit', handlePublishPost);

    $('btnResetDemo').addEventListener('click', () => {
      toggleMenu(false);
      state.posts = sanitizeSeedPosts();
      state.llmOverrides = {};
      savePosts();
      renderFeed();
      showToast('已重置演示帖');
    });

    $('btnOpenPrompt').addEventListener('click', () => openOverlay('promptModal'));
    $('btnCopyPrompt').addEventListener('click', () => copyText(P.SYSTEM_PROMPT, '已复制提示词'));

    $('btnOpenSettings').addEventListener('click', () => {
      syncSettingsForm();
      openOverlay('settingsModal');
    });

    document.querySelectorAll('input[name="engineMode"]').forEach((r) => {
      r.addEventListener('change', () => {
        $('llmFields').hidden = r.value !== 'llm' || !r.checked;
      });
    });

    $('llmProvider').addEventListener('change', () => {
      const p = $('llmProvider').value;
      if (p === 'gemini' && $('llmEndpoint').value.includes('openai')) {
        $('llmEndpoint').value = 'https://generativelanguage.googleapis.com';
        $('llmModel').value = 'gemini-2.5-flash';
      } else if (p === 'openai' && $('llmEndpoint').value.includes('googleapis')) {
        $('llmEndpoint').value = 'https://api.openai.com/v1';
        $('llmModel').value = 'gpt-4o-mini';
      }
    });

    $('btnSaveSettings').addEventListener('click', () => {
      const checked = document.querySelector('input[name="engineMode"]:checked');
      state.settings = {
        engineMode: checked ? checked.value : 'local',
        provider: $('llmProvider').value,
        endpoint: $('llmEndpoint').value.trim(),
        model: $('llmModel').value.trim(),
        apiKey: $('llmApiKey').value.trim()
      };
      saveJson(STORAGE_SETTINGS, state.settings);
      updateEngineBadge();
      closeOverlays();
      showToast('已保存');
    });

    $('btnResetSettings').addEventListener('click', () => {
      state.settings = {
        engineMode: 'local',
        provider: 'openai',
        endpoint: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: ''
      };
      syncSettingsForm();
      saveJson(STORAGE_SETTINGS, state.settings);
      updateEngineBadge();
      showToast('已恢复默认');
    });

    $('modalBackdrop').addEventListener('click', () => closeOverlays());
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeOverlays());
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        toggleMenu(false);
        closeOverlays();
      }
    });
  }

  init();
})();
