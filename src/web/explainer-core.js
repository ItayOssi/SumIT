// "סרטון הסבר" (macOS: lib/modules/explainer.js): a video of a minute or two that explains one idea of a lecture.
// The AI writes a short script (scenes with a layout, Hebrew text, formulas in a small part of LaTeX, a graph or a diagram)
// and the narration of each scene. This file checks the script (in the host, before it is kept) and draws the video on a
// canvas as a pure function of the time, so the player and the MP4 recording draw the same frames.
// Nothing is eval'd: the graphs use the expression parser of viz-runtime.js.
(function (root) {
  'use strict';
  var Viz = (typeof module !== 'undefined' && module.exports) ? require('./viz-runtime.js') : root.SumitViz;
  var Layouts = ['title', 'points', 'formula', 'steps', 'plot', 'diagram', 'compare'];
  var Shapes = ['box', 'circle', 'arrow', 'line', 'wire', 'text'];
  var Styles = ['board', 'light'];
  var MaxScenes = 10, MinScenes = 3, MaxSay = 420, MaxText = 160, MaxTex = 200, MaxTotalSay = 2600;
  var W = 1280, H = 720;

  // ----- the script -----
  function str(v, max) {
    if (v == null) return '';
    if (typeof v !== 'string' && typeof v !== 'number') throw new Error('ערך שאינו טקסט');
    return String(v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || MaxText);
  }
  function list(v, max, fn) {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new Error('רשימה שאינה מערך');
    return v.slice(0, max).map(fn).filter(function (x) { return x != null && x !== ''; });
  }
  function num(v, lo, hi, def) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    if (!isFinite(n)) return def;
    return Math.max(lo, Math.min(hi, n));
  }
  function color(v) { var c = str(v, 12).toLowerCase(); return Viz.Named[c] ? c : ''; }
  function pt(v) { if (!Array.isArray(v) || v.length < 2) throw new Error('נקודה צריכה להיות [x,y]'); return [num(v[0], 0, 16, 0), num(v[1], 0, 9, 0)]; }
  // The narration is read aloud: no LaTeX and no markup in it.
  function spoken(v) {
    return str(v, MaxSay).replace(/\$+/g, '').replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}^_\\]/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function tex(v) {
    var s = str(v, MaxTex).replace(/^\$+|\$+$/g, '');
    parseTex(s);   // throws on a formula it can't read
    return s;
  }

  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('התסריט אינו אובייקט');
    var out = { title: str(raw.title, 90) || 'סרטון הסבר', style: Styles.indexOf(raw.style) >= 0 ? raw.style : 'board', scenes: [] };
    if (!Array.isArray(raw.scenes)) throw new Error('חסרות סצנות');
    var total = 0;
    raw.scenes.slice(0, MaxScenes).forEach(function (s, i) {
      if (!s || typeof s !== 'object') throw new Error('סצנה ' + (i + 1) + ' אינה אובייקט');
      var layout = Layouts.indexOf(s.layout) >= 0 ? s.layout : '';
      if (!layout) throw new Error('סצנה ' + (i + 1) + ': layout לא מוכר (' + str(s.layout, 20) + ')');
      var sc = { layout: layout, head: str(s.head, 90), say: spoken(s.say) };
      if (!sc.say) throw new Error('סצנה ' + (i + 1) + ': חסר טקסט קריינות (say)');
      total += sc.say.length;
      if (layout === 'title') sc.sub = str(s.sub, 140);
      if (layout === 'points' || layout === 'plot') sc.points = list(s.points, layout === 'plot' ? 3 : 5, function (p) { return str(p); });
      if (layout === 'points' && !sc.points.length) throw new Error('סצנה ' + (i + 1) + ': אין נקודות');
      if (layout === 'formula') {
        sc.formulas = list(s.formulas, 3, function (f) { return f && typeof f === 'object' ? { tex: tex(f.tex), note: str(f.note) } : { tex: tex(f), note: '' }; });
        if (!sc.formulas.length) throw new Error('סצנה ' + (i + 1) + ': אין נוסחה');
      }
      if (layout === 'steps') {
        sc.steps = list(s.steps, 6, function (f) {
          if (typeof f === 'string') return { text: str(f), tex: '' };
          if (!f || typeof f !== 'object') return null;
          var o = { text: str(f.text), tex: f.tex ? tex(f.tex) : '' };
          return o.text || o.tex ? o : null;
        });
        if (!sc.steps.length) throw new Error('סצנה ' + (i + 1) + ': אין שלבים');
      }
      if (layout === 'plot') sc.plot = plot(s.plot, i);
      if (layout === 'diagram') {
        sc.shapes = list(s.shapes, 24, function (d) { return shape(d, i); });
        if (!sc.shapes.length) throw new Error('סצנה ' + (i + 1) + ': אין צורות בתרשים');
      }
      if (layout === 'compare') {
        var side = function (o) { o = o && typeof o === 'object' ? o : {}; return { title: str(o.title, 60), points: list(o.points, 4, function (p) { return str(p); }) }; };
        sc.left = side(s.left); sc.right = side(s.right);
        if (!sc.left.points.length && !sc.right.points.length) throw new Error('סצנה ' + (i + 1) + ': ההשוואה ריקה');
      }
      if (typeof s.t0 === 'number' && typeof s.t1 === 'number' && isFinite(s.t0) && isFinite(s.t1) && s.t1 > s.t0) { sc.t0 = s.t0; sc.t1 = s.t1; }
      out.scenes.push(sc);
    });
    if (out.scenes.length < MinScenes) throw new Error('צריך לפחות ' + MinScenes + ' סצנות');
    if (total > MaxTotalSay) throw new Error('הקריינות ארוכה מדי לסרטון של דקה או שתיים (' + total + ' תווים, עד ' + MaxTotalSay + ')');
    return out;
  }

  function plot(p, i) {
    if (!p || typeof p !== 'object') throw new Error('סצנה ' + (i + 1) + ': חסר plot');
    var x = Array.isArray(p.x) && p.x.length === 2 ? [num(p.x[0], -1e6, 1e6, -5), num(p.x[1], -1e6, 1e6, 5)] : [-5, 5];
    if (!(x[1] > x[0])) throw new Error('סצנה ' + (i + 1) + ': תחום x לא תקין');
    var param = null, vars = ['x'];
    if (p.param && typeof p.param === 'object') {
      var name = str(p.param.name, 12);
      if (!/^[a-zA-Z][a-zA-Z0-9]{0,7}$/.test(name) || name === 'x') throw new Error('סצנה ' + (i + 1) + ': שם פרמטר לא תקין');
      param = { name: name, from: num(p.param.from, -1e6, 1e6, 0), to: num(p.param.to, -1e6, 1e6, 1), label: str(p.param.label, 40) || name };
      vars.push(name);
    }
    var curves = list(p.curves, 4, function (c) {
      if (!c || typeof c !== 'object') return null;
      var e = str(c.expr, 240); Viz.compile(e, vars);
      return { expr: e, label: str(c.label, 40), color: color(c.color), dashed: !!c.dashed };
    });
    if (!curves.length) throw new Error('סצנה ' + (i + 1) + ': אין עקומות בגרף');
    var points = list(p.points, 4, function (q) {
      if (!q || typeof q !== 'object') return null;
      var a = str(q.x, 60), b = str(q.y, 60); Viz.compile(a, vars); Viz.compile(b, vars);
      return { x: a, y: b, label: str(q.label, 40) };
    });
    var y = Array.isArray(p.y) && p.y.length === 2 ? [num(p.y[0], -1e6, 1e6, -1), num(p.y[1], -1e6, 1e6, 1)] : null;
    if (y && !(y[1] > y[0])) y = null;
    return { x: x, y: y, xLabel: str(p.xLabel, 20), yLabel: str(p.yLabel, 20), curves: curves, points: points, param: param };
  }

  function shape(d, i) {
    if (!d || typeof d !== 'object') return null;
    var type = Shapes.indexOf(d.type) >= 0 ? d.type : '';
    if (!type) throw new Error('סצנה ' + (i + 1) + ': צורה לא מוכרת (' + str(d.type, 12) + ')');
    var o = { type: type, text: str(d.text, 60), color: color(d.color), dashed: !!d.dashed };
    if (type === 'arrow' || type === 'line') { o.from = pt(d.from); o.to = pt(d.to); }
    else if (type === 'wire') {
      // A wire of a circuit: a path through 2 to 12 points, drawn as it is narrated.
      o.points = list(d.points, 12, pt);
      if (o.points.length < 2) throw new Error('סצנה ' + (i + 1) + ': חוט צריך לפחות שתי נקודות');
    } else {
      o.at = pt(d.at);
      if (type === 'box') o.size = Array.isArray(d.size) ? [num(d.size[0], 0.5, 16, 3), num(d.size[1], 0.5, 9, 1.4)] : [3, 1.4];
      if (type === 'circle') o.r = num(d.r, 0.2, 4.5, 0.8);
      if (type === 'text' && !o.text) return null;
    }
    return o;
  }

  // ----- timing -----
  // Without the narration's own times (the demo, or no voice), a scene lasts as long as its text takes to read.
  function readSeconds(say) { return Math.max(3.5, 0.075 * String(say || '').length + 1.2); }
  function timeline(video) {
    var t = 0;
    video.scenes.forEach(function (s) {
      if (!(typeof s.t0 === 'number' && typeof s.t1 === 'number' && s.t1 > s.t0)) { s.t0 = t; s.t1 = t + readSeconds(s.say); }
      t = s.t1;
    });
    video.duration = t + 1.2;   // a last moment on the end card
    return video;
  }
  function sceneAt(video, t) {
    for (var i = 0; i < video.scenes.length; i++) if (t < video.scenes[i].t1 || i === video.scenes.length - 1) return i;
    return video.scenes.length - 1;
  }
  // How many items a scene reveals, one after another, while its narration is read.
  function itemsOf(s) {
    switch (s.layout) {
      case 'title': return s.sub ? 1 : 0;
      case 'points': return s.points.length;
      case 'formula': return s.formulas.length;
      case 'steps': return s.steps.length;
      case 'plot': return 1 + s.plot.points.length + (s.points || []).length;
      case 'diagram': return s.shapes.length;
      case 'compare': return 2 + s.left.points.length + s.right.points.length;
    }
    return 0;
  }
  function revealAt(s, k, n) {
    var span = Math.max(0.5, (s.t1 - s.t0) * 0.78 - 0.6);
    return s.t0 + 0.45 + (n <= 1 ? 0 : span * k / n);
  }

  // ----- LaTeX (a small part of it), laid out for the canvas -----
  var Sym = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝',
    infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔', iff: '⇔', implies: '⇒', mapsto: '↦',
    partial: '∂', nabla: '∇', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀', exists: '∃', emptyset: '∅',
    degree: '°', circ: '∘', ldots: '…', cdots: '⋯', dots: '…', prime: '′', hbar: 'ħ', ell: 'ℓ', angle: '∠', perp: '⊥', parallel: '∥',
    lim: 'lim', sin: 'sin', cos: 'cos', tan: 'tan', ln: 'ln', log: 'log', exp: 'exp', max: 'max', min: 'min', det: 'det',
    langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', vert: '|', mid: '|', '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', '_': '_',
  };
  var Big = { int: '∫', iint: '∬', oint: '∮', sum: '∑', prod: '∏' };
  var Words = { lim: 1, sin: 1, cos: 1, tan: 1, ln: 1, log: 1, exp: 1, max: 1, min: 1, det: 1 };
  var Rel = '=<>≤≥≠≈≡∼∝→←⇒⇔↦∈∉⊂⊆∥⊥';
  var Bin = '+-−±∓·×÷∪∩';

  function parseTex(src) {
    var s = String(src), i = 0, depth = 0;
    function cmd() {
      var m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
      if (!m) { i++; return '\\'; }
      i += m[0].length; return m[1];
    }
    function group() {
      while (s[i] === ' ') i++;
      if (s[i] === '{') {
        i++; if (++depth > 12) throw new Error('נוסחה מקוננת מדי');
        var g = seq('}'); if (s[i] !== '}') throw new Error('חסר } בנוסחה: ' + src);
        i++; depth--; return { t: 'g', items: g };
      }
      return atom();
    }
    function raw() {   // \text{...}: the letters as they are
      while (s[i] === ' ') i++;
      if (s[i] !== '{') return '';
      var d = 0, start = ++i;
      for (; i < s.length; i++) { if (s[i] === '{') d++; else if (s[i] === '}') { if (!d) break; d--; } }
      var out = s.slice(start, i); i++; return out;
    }
    function atom() {
      var c = s[i];
      if (c == null) return null;
      if (c === '\\') {
        var name = cmd();
        if (name === 'frac' || name === 'dfrac' || name === 'tfrac') return { t: 'frac', a: group(), b: group() };
        if (name === 'sqrt') { if (s[i] === '[') { var e = s.indexOf(']', i); i = e < 0 ? s.length : e + 1; } return { t: 'sqrt', a: group() }; }
        if (name === 'vec' || name === 'hat' || name === 'bar' || name === 'overline' || name === 'dot' || name === 'tilde') return { t: 'acc', k: name, a: group() };
        if (name === 'text' || name === 'mathrm' || name === 'textrm' || name === 'operatorname') return { t: 'text', v: raw() };
        if (name === 'mathbf' || name === 'boldsymbol' || name === 'mathit' || name === 'mathcal' || name === 'mathbb') return group();
        if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'bigg' || name === 'displaystyle') return { t: 'sp', w: 0 };
        if (name === ',' || name === ':' || name === ';' || name === ' ') return { t: 'sp', w: 0.2 };
        if (name === 'quad') return { t: 'sp', w: 1 };
        if (name === 'qquad') return { t: 'sp', w: 2 };
        if (name === '!') return { t: 'sp', w: -0.1 };
        if (name === '\\') return { t: 'sp', w: 1 };
        if (Big[name]) return { t: 'big', v: Big[name] };
        if (Words[name]) return { t: 'word', v: Sym[name] };
        if (Sym[name]) return { t: 'ch', v: Sym[name] };
        return { t: 'text', v: name };   // a command we don't know is shown as its name, never fails
      }
      i++;
      if (c === '{') { i--; return group(); }
      if (c === '}') throw new Error('} מיותר בנוסחה: ' + src);
      if (c === ' ') return { t: 'sp', w: 0 };
      if (/[0-9.]/.test(c)) { var n = c; while (/[0-9.]/.test(s[i] || '')) n += s[i++]; return { t: 'num', v: n }; }
      if (c === '-') return { t: 'ch', v: '−' };
      if (c === '*') return { t: 'ch', v: '·' };
      if (c === "'") return { t: 'ch', v: '′' };
      return { t: 'ch', v: c };
    }
    function seq(end) {
      var out = [];
      while (i < s.length && s[i] !== end) {
        var a = atom();
        if (!a) break;
        for (;;) {
          if (s[i] === '^') { i++; a = Object.assign({}, a.t === 'sup' ? a : { t: 'sup', base: a }, { sup: group() }); if (!a.base) a.base = a; continue; }
          if (s[i] === '_') { i++; a = a.t === 'sup' ? Object.assign({}, a, { sub: group() }) : { t: 'sup', base: a, sub: group() }; continue; }
          break;
        }
        out.push(a);
      }
      return out;
    }
    var all = seq(null);
    if (i < s.length) throw new Error('לא הצלחתי לקרוא את הנוסחה: ' + src);
    return { t: 'g', items: all };
  }

  // A box: w (width), a (above the baseline), d (below it), draw(ctx, x, y) with y the baseline.
  function mathFont(px, italic) { return (italic ? 'italic ' : '') + px.toFixed(1) + 'px ' + Fonts.math; }
  function layout(ctx, node, px) {
    if (!node) return { w: 0, a: 0, d: 0, draw: function () { } };
    switch (node.t) {
      case 'g': {
        var parts = node.items.map(function (n) { return layout(ctx, n, px); }), w = 0, a = px * 0.7, d = px * 0.2;
        parts.forEach(function (p) { w += p.w; a = Math.max(a, p.a); d = Math.max(d, p.d); });
        return { w: w, a: a, d: d, draw: function (c, x, y) { var at = x; parts.forEach(function (p) { p.draw(c, at, y); at += p.w; }); } };
      }
      case 'sp': return { w: px * node.w, a: 0, d: 0, draw: function () { } };
      case 'num': case 'word': case 'text': case 'ch': {
        var v = node.v, italic = node.t === 'ch' && /^[a-zA-Z]$/.test(v), pad = 0;
        if (node.t === 'ch' && Rel.indexOf(v) >= 0) pad = px * 0.28;
        else if (node.t === 'ch' && Bin.indexOf(v) >= 0) pad = px * 0.2;
        else if (node.t === 'word') pad = px * 0.08;
        var font = node.t === 'text' ? px.toFixed(1) + 'px ' + Fonts.body : mathFont(px, italic);
        ctx.font = font; var tw = ctx.measureText(v).width;
        return { w: tw + pad * 2, a: px * 0.72, d: px * 0.22, draw: function (c, x, y) { c.font = font; c.textAlign = 'left'; c.direction = 'ltr'; c.fillText(v, x + pad, y); } };
      }
      case 'big': {
        var bf = mathFont(px * 1.5, false); ctx.font = bf; var bw = ctx.measureText(node.v).width;
        return { w: bw + px * 0.15, a: px * 1.1, d: px * 0.45, draw: function (c, x, y) { c.font = bf; c.textAlign = 'left'; c.direction = 'ltr'; c.fillText(node.v, x, y + px * 0.28); } };
      }
      case 'frac': {
        var sz = px * 0.82, n = layout(ctx, node.a, sz), m = layout(ctx, node.b, sz), fw = Math.max(n.w, m.w) + px * 0.3, axis = px * 0.3, gap = px * 0.14;
        return { w: fw + px * 0.1, a: axis + gap + n.d + n.a, d: -axis + gap + m.a + m.d + px * 0.05, draw: function (c, x, y) {
          n.draw(c, x + px * 0.05 + (fw - n.w) / 2, y - axis - gap - n.d);
          m.draw(c, x + px * 0.05 + (fw - m.w) / 2, y - axis + gap + m.a);
          c.fillRect(x + px * 0.05, y - axis - px * 0.03, fw, Math.max(1.5, px * 0.055));
        } };
      }
      case 'sqrt': {
        var r = layout(ctx, node.a, px), lead = px * 0.6, top = r.a + px * 0.14;
        return { w: r.w + lead + px * 0.12, a: top + px * 0.06, d: r.d + px * 0.04, draw: function (c, x, y) {
          var lw = Math.max(1.5, px * 0.06);
          c.save(); c.lineWidth = lw; c.strokeStyle = c.fillStyle; c.lineJoin = 'round'; c.beginPath();
          c.moveTo(x, y - px * 0.25); c.lineTo(x + lead * 0.3, y - px * 0.35); c.lineTo(x + lead * 0.58, y + r.d); c.lineTo(x + lead * 0.95, y - top); c.lineTo(x + lead + r.w + px * 0.08, y - top);
          c.stroke(); c.restore(); r.draw(c, x + lead, y);
        } };
      }
      case 'acc': {
        var b = layout(ctx, node.a, px);
        return { w: b.w, a: b.a + px * 0.28, d: b.d, draw: function (c, x, y) {
          b.draw(c, x, y);
          var yy = y - b.a - px * 0.12, lw = Math.max(1.4, px * 0.05);
          c.save(); c.lineWidth = lw; c.strokeStyle = c.fillStyle; c.lineCap = 'round'; c.beginPath();
          if (node.k === 'vec') { c.moveTo(x + b.w * 0.1, yy); c.lineTo(x + b.w * 0.95, yy); c.moveTo(x + b.w * 0.95 - px * 0.16, yy - px * 0.1); c.lineTo(x + b.w * 0.95, yy); c.lineTo(x + b.w * 0.95 - px * 0.16, yy + px * 0.1); }
          else if (node.k === 'hat') { c.moveTo(x + b.w * 0.2, yy + px * 0.08); c.lineTo(x + b.w * 0.5, yy - px * 0.08); c.lineTo(x + b.w * 0.8, yy + px * 0.08); }
          else if (node.k === 'dot') { c.arc(x + b.w / 2, yy, lw, 0, 7); c.fill(); }
          else { c.moveTo(x + b.w * 0.08, yy); c.lineTo(x + b.w * 0.92, yy); }
          c.stroke(); c.restore();
        } };
      }
      case 'sup': {
        var base = layout(ctx, node.base === node ? null : node.base, px), up = node.sup ? layout(ctx, node.sup, px * 0.68) : null, dn = node.sub ? layout(ctx, node.sub, px * 0.68) : null;
        var big = node.base && node.base.t === 'big', rise = big ? base.a - px * 0.2 : px * 0.42, drop = big ? base.d + px * 0.1 : px * 0.2;
        var sw = Math.max(up ? up.w : 0, dn ? dn.w : 0);
        return { w: base.w + sw + px * 0.06, a: Math.max(base.a, up ? rise + up.a : 0), d: Math.max(base.d, dn ? drop + dn.d : 0), draw: function (c, x, y) {
          base.draw(c, x, y);
          if (up) up.draw(c, x + base.w + px * 0.03, y - rise);
          if (dn) dn.draw(c, x + base.w + px * 0.03, y + drop);
        } };
      }
    }
    return { w: 0, a: 0, d: 0, draw: function () { } };
  }
  function mathBox(ctx, src, px) {
    var box;
    try { box = layout(ctx, parseTex(src), px); } catch (e) { box = layout(ctx, { t: 'text', v: src }, px); }
    return box;
  }

  // ----- text in Hebrew with $math$ inside, wrapped right to left -----
  // Words of Hebrew are placed from the right; a run of Latin words, numbers or a formula stays in one piece, left to right.
  function tokensOf(ctx, text, px, weight) {
    var out = [], parts = String(text || '').split('$'), font = (weight || 400) + ' ' + px.toFixed(1) + 'px ' + Fonts.body;
    ctx.font = font;
    parts.forEach(function (p, k) {
      if (k % 2 === 1) { if (p.trim()) { var b = mathBox(ctx, p, px * 1.05); out.push({ math: b, w: b.w }); } return; }
      var words = p.split(/\s+/).filter(Boolean), run = null;
      words.forEach(function (w) {
        var heb = /[֐-׿]/.test(w), ltr = !heb && /[A-Za-z0-9]/.test(w);
        // A sign with no letters ("=", "+", "→") between Latin words stays in their run: "I = V/R" is not reversed.
        if (!heb && run) { run.text += ' ' + w; return; }
        run = null;
        var t = { text: w, ltr: ltr, font: font };
        if (ltr) run = t;
        out.push(t);
      });
    });
    out.forEach(function (t) { if (!t.math) { ctx.font = t.font; t.w = ctx.measureText(t.text).width; } });
    return out;
  }
  function wrap(ctx, text, px, maxW, weight) {
    var toks = tokensOf(ctx, text, px, weight), lines = [[]], used = 0, space = px * 0.3;
    toks.forEach(function (t) {
      var need = (lines[lines.length - 1].length ? space : 0) + t.w;
      if (used + need > maxW && lines[lines.length - 1].length) { lines.push([]); used = 0; need = t.w; }
      lines[lines.length - 1].push(t); used += need;
    });
    return lines.map(function (l) { var w = 0; l.forEach(function (t, i) { w += t.w + (i ? space : 0); }); return { toks: l, w: w, space: space }; });
  }
  function drawLine(ctx, line, right, y) {
    var x = right;
    line.toks.forEach(function (t, i) {
      if (i) x -= line.space;
      if (t.math) t.math.draw(ctx, x - t.w, y);
      else { ctx.font = t.font; ctx.direction = t.ltr ? 'ltr' : 'rtl'; ctx.textAlign = 'right'; ctx.fillText(t.text, x, y); }
      x -= t.w;
    });
  }
  // A block of text; returns its height. align: 'right' (default) or 'center'.
  function textBlock(ctx, text, px, right, y, maxW, opts) {
    opts = opts || {};
    var lines = wrap(ctx, text, px, maxW, opts.weight), lh = px * (opts.lh || 1.42);
    lines.forEach(function (l, i) {
      var r = opts.align === 'center' ? right - (maxW - l.w) / 2 : right;
      if (!opts.measure) drawLine(ctx, l, r, y + px + i * lh);
    });
    return lines.length * lh;
  }

  // ----- drawing -----
  var Fonts = { display: 'system-ui, sans-serif', body: 'system-ui, sans-serif', math: '"STIX Two Text", "Times New Roman", serif' };
  function setFonts(f) { Object.keys(f || {}).forEach(function (k) { if (f[k]) Fonts[k] = f[k]; }); }
  var Themes = {
    board: { bg: '#1d2b28', bg2: '#243632', ink: '#f1efe6', soft: 'rgba(241,239,230,.62)', faint: 'rgba(241,239,230,.14)', accent: '#e8c068', card: 'rgba(255,255,255,.05)', sub: 'rgba(10,16,15,.72)' },
    light: { bg: '#fbfaf6', bg2: '#f1eee5', ink: '#23262b', soft: 'rgba(35,38,43,.6)', faint: 'rgba(35,38,43,.12)', accent: '#b0711b', card: 'rgba(35,38,43,.04)', sub: 'rgba(255,255,255,.88)' },
  };
  var Palette = ['yellow', 'cyan', 'green', 'orange', 'purple', 'red', 'blue'];
  function hue(name, i, theme) {
    var c = Viz.Named[name] || Viz.Named[Palette[i % Palette.length]];
    return theme === Themes.light ? darker(c) : c;
  }
  function darker(hex) {
    var m = /^#(..)(..)(..)$/.exec(hex); if (!m) return hex;
    return '#' + [m[1], m[2], m[3]].map(function (h) { return Math.round(parseInt(h, 16) * 0.68).toString(16).padStart(2, '0'); }).join('');
  }
  function ease(t) { t = Math.max(0, Math.min(1, t)); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function since(t, at, dur) { return Math.max(0, Math.min(1, (t - at) / (dur || 0.6))); }

  // One frame. opts: { subs: true } shows the narration at the bottom.
  function draw(ctx, video, t, opts) {
    opts = opts || {};
    var th = Themes[video.style] || Themes.board;
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    background(ctx, th);
    var i = sceneAt(video, t), s = video.scenes[i];
    var fadeIn = i > 0 ? since(t, s.t0, 0.45) : 1;
    if (fadeIn < 1 && i > 0) { ctx.globalAlpha = 1 - fadeIn; scene(ctx, video, video.scenes[i - 1], 1e9, th, i - 1); }
    ctx.globalAlpha = ease(fadeIn);
    scene(ctx, video, s, t, th, i);
    ctx.globalAlpha = 1;
    if (t > s.t1 && i === video.scenes.length - 1) endCard(ctx, video, th, since(t, s.t1, 0.6));
    chrome(ctx, video, t, th, i);
    if (opts.subs) subtitle(ctx, s, t, th);
    ctx.restore();
  }

  function background(ctx, th) {
    var g = ctx.createRadialGradient(W * 0.7, H * 0.2, 60, W * 0.5, H * 0.5, W * 0.8);
    g.addColorStop(0, th.bg2); g.addColorStop(1, th.bg);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = th.faint; ctx.lineWidth = 1; ctx.globalAlpha = 0.35;
    for (var x = 40; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (var y = 40; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }

  function chrome(ctx, video, t, th, i) {
    ctx.fillStyle = th.soft; ctx.font = '500 18px ' + Fonts.body; ctx.direction = 'rtl'; ctx.textAlign = 'right';
    ctx.fillText(video.title, W - 48, 44);
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.font = '700 18px ' + Fonts.display; ctx.fillText('SumIT', 48, 44);
    // A dot for each scene: where the video is.
    var n = video.scenes.length, gap = 16, x0 = W / 2 - (n - 1) * gap / 2;
    for (var k = 0; k < n; k++) {
      ctx.beginPath(); ctx.fillStyle = k === i ? th.accent : th.faint; ctx.arc(x0 + (n - 1 - k) * gap, 38, k === i ? 5 : 4, 0, 7); ctx.fill();
    }
  }

  function heading(ctx, s, t, th) {
    if (!s.head) return 118;
    var a = ease(since(t, s.t0 + 0.05, 0.6));
    ctx.save(); ctx.globalAlpha *= a; ctx.translate(0, (1 - a) * 14);
    ctx.fillStyle = th.ink; ctx.font = '700 44px ' + Fonts.display; ctx.direction = 'rtl'; ctx.textAlign = 'right';
    ctx.fillText(s.head, W - 96, 140);
    ctx.fillStyle = th.accent; ctx.fillRect(W - 96 - Math.min(ctx.measureText(s.head).width, 900) * a, 158, Math.min(ctx.measureText(s.head).width, 900) * a, 4);
    ctx.restore();
    return 196;
  }

  function scene(ctx, video, s, t, th, idx) {
    var n = itemsOf(s), at = function (k) { return revealAt(s, k, n); };
    if (s.layout === 'title') return titleScene(ctx, s, t, th);
    var top = heading(ctx, s, t, th);
    ctx.fillStyle = th.ink;
    if (s.layout === 'points') {
      var y = top + 20;
      s.points.forEach(function (p, k) {
        var a = ease(since(t, at(k), 0.55)); if (a <= 0) return;
        ctx.save(); ctx.globalAlpha *= a; ctx.translate((1 - a) * -24, 0);
        ctx.fillStyle = hue('', k, th); ctx.beginPath(); ctx.arc(W - 108, y + 22, 8, 0, 7); ctx.fill();
        ctx.fillStyle = th.ink;
        var hgt = textBlock(ctx, p, 32, W - 136, y - 6, W - 290);
        ctx.restore();
        y += Math.max(hgt, 46) + 22;
      });
    }
    if (s.layout === 'formula') {
      var count = s.formulas.length, slot = (H - top - 110) / count;
      s.formulas.forEach(function (f, k) {
        var start = at(k), a = since(t, start, 0.9); if (a <= 0) return;
        var px = count === 1 ? 64 : count === 2 ? 52 : 44, box = mathBox(ctx, f.tex, px);
        if (box.w > W - 200) { px = Math.max(20, px * (W - 200) / box.w); box = mathBox(ctx, f.tex, px); }
        var cy = top + slot * k + slot * 0.42 + box.a / 2;
        var x = (W - box.w) / 2;
        ctx.save();
        // Written from left to right, like on a board.
        ctx.beginPath(); ctx.rect(x - 20, cy - box.a - 20, (box.w + 40) * ease(a), box.a + box.d + 40); ctx.clip();
        ctx.fillStyle = k === 0 || count === 1 ? th.ink : hue('', k, th);
        box.draw(ctx, x, cy);
        ctx.restore();
        if (f.note) {
          var b = ease(since(t, start + 0.7, 0.5)); if (b > 0) {
            ctx.save(); ctx.globalAlpha *= b; ctx.fillStyle = th.soft;
            textBlock(ctx, f.note, 26, W - 160, cy + box.d + 6, W - 320, { align: 'center' }); ctx.restore();
          }
        }
      });
    }
    if (s.layout === 'steps') {
      var y2 = top + 10, room = (H - top - 120) / s.steps.length;
      s.steps.forEach(function (st, k) {
        var a = ease(since(t, at(k), 0.55)); if (a <= 0) return;
        ctx.save(); ctx.globalAlpha *= a;
        ctx.fillStyle = th.accent; ctx.font = '700 26px ' + Fonts.display; ctx.direction = 'rtl'; ctx.textAlign = 'center';
        ctx.beginPath(); ctx.arc(W - 118, y2 + 28, 20, 0, 7); ctx.strokeStyle = th.accent; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillText(String(k + 1), W - 118, y2 + 37);
        ctx.fillStyle = th.ink;
        var used = 0;
        if (st.text) used = textBlock(ctx, st.text, 28, W - 158, y2 + 4, st.tex ? 520 : W - 320);
        if (st.tex) {
          var px2 = Math.min(40, Math.max(26, room * 0.42)), box2 = mathBox(ctx, st.tex, px2);
          var fit = st.text ? W - 158 - 560 - 96 : W - 158 - 96;
          if (box2.w > fit) { px2 = Math.max(16, px2 * fit / box2.w); box2 = mathBox(ctx, st.tex, px2); }
          var bx = st.text ? Math.max(96, W - 158 - 560 - box2.w) : W - 158 - box2.w;
          ctx.beginPath(); ctx.rect(bx - 10, y2 - 20, (box2.w + 20) * ease(since(t, at(k), 0.9)), room + 30); ctx.clip();
          box2.draw(ctx, bx, y2 + 28 + box2.a / 3);
        }
        ctx.restore();
        y2 += Math.max(room, used + 10);
      });
    }
    if (s.layout === 'plot') plotScene(ctx, s, t, th, top, at);
    if (s.layout === 'diagram') diagramScene(ctx, s, t, th, top, at);
    if (s.layout === 'compare') compareScene(ctx, s, t, th, top, at);
  }

  function titleScene(ctx, s, t, th) {
    var a = ease(since(t, s.t0 + 0.1, 0.8));
    ctx.save(); ctx.globalAlpha *= a; ctx.translate(0, (1 - a) * 20);
    ctx.fillStyle = th.accent; ctx.font = '600 22px ' + Fonts.body; ctx.direction = 'rtl'; ctx.textAlign = 'center';
    ctx.fillText('סרטון הסבר', W / 2, H / 2 - 126);
    ctx.fillStyle = th.ink; ctx.font = '700 64px ' + Fonts.display;
    var lines = wrap(ctx, s.head || '', 64, W - 260, 700);
    lines.forEach(function (l, i) { drawLine(ctx, l, W / 2 + l.w / 2, H / 2 - 40 + i * 82); });
    ctx.restore();
    if (s.sub) {
      var b = ease(since(t, revealAt(s, 0, 1) + 0.5, 0.7));
      ctx.save(); ctx.globalAlpha *= b; ctx.fillStyle = th.soft;
      textBlock(ctx, s.sub, 30, W - 200, H / 2 + 24 + (lines.length - 1) * 82, W - 400, { align: 'center' });
      ctx.restore();
    }
    var w = 160 * a; ctx.fillStyle = th.accent; ctx.fillRect(W / 2 - w / 2, H / 2 - 108, w, 3);
  }

  function endCard(ctx, video, th, a) {
    ctx.save(); ctx.globalAlpha = ease(a) * 0.9; ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = ease(a); ctx.fillStyle = th.ink; ctx.font = '700 46px ' + Fonts.display; ctx.direction = 'rtl'; ctx.textAlign = 'center';
    ctx.fillText(video.title, W / 2, H / 2);
    ctx.fillStyle = th.accent; ctx.font = '600 22px ' + Fonts.body; ctx.fillText('נעשה ב-SumIT', W / 2, H / 2 + 50);
    ctx.restore();
  }

  function subtitle(ctx, s, t, th) {
    var parts = s.say.match(/[^.!?…]+[.!?…]*/g) || [s.say], total = s.say.length, acc = 0, span = s.t1 - s.t0, cur = parts[0];
    for (var k = 0; k < parts.length; k++) { var start = s.t0 + span * acc / total; acc += parts[k].length; if (t >= start) cur = parts[k]; }
    cur = cur.trim(); if (!cur) return;
    ctx.save();
    var lines = wrap(ctx, cur, 26, W - 360, 500), lh = 36, hgt = lines.length * lh + 22, wmax = 0;
    lines.forEach(function (l) { wmax = Math.max(wmax, l.w); });
    ctx.fillStyle = th.sub; round(ctx, W / 2 - wmax / 2 - 22, H - 36 - hgt, wmax + 44, hgt, 14); ctx.fill();
    ctx.fillStyle = th.ink;
    lines.forEach(function (l, i) { drawLine(ctx, l, W / 2 + l.w / 2, H - 36 - hgt + 11 + 26 + i * lh - 4); });
    ctx.restore();
  }

  function round(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }

  function plotScene(ctx, s, t, th, top, at) {
    var p = s.plot, side = (s.points || []).length ? 380 : 0;
    var box = { x: 96, y: top + 4, w: W - 192 - side, h: H - top - 160 };
    var vars = ['x'].concat(p.param ? [p.param.name] : []);
    var fns = p.curves.map(function (c) { return Viz.compile(c.expr, vars); });
    var pv = p.param ? p.param.from : 0, drawStart = at(0), drawn = ease(since(t, drawStart, 1.6));
    if (p.param) { var ps = drawStart + 1.8, pe = Math.max(ps + 1, s.t1 - 0.8); pv = p.param.from + (p.param.to - p.param.from) * ease(since(t, ps, pe - ps)); }
    var scope = {}; if (p.param) scope[p.param.name] = pv;
    var ys = p.y;
    if (!ys) {   // the range of y from the curves themselves, at the param's both ends
      var lo = Infinity, hi = -Infinity;
      [p.param ? p.param.from : 0, p.param ? p.param.to : 0].forEach(function (v) {
        var sc = {}; if (p.param) sc[p.param.name] = v;
        fns.forEach(function (f) { for (var q = 0; q <= 120; q++) { sc.x = p.x[0] + (p.x[1] - p.x[0]) * q / 120; var y = f(sc); if (isFinite(y)) { lo = Math.min(lo, y); hi = Math.max(hi, y); } } });
      });
      if (!isFinite(lo)) { lo = -1; hi = 1; }
      if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
      var padY = (hi - lo) * 0.12; ys = [lo - padY, hi + padY];
    }
    var X = function (x) { return box.x + (x - p.x[0]) / (p.x[1] - p.x[0]) * box.w; };
    var Y = function (y) { return box.y + box.h - (y - ys[0]) / (ys[1] - ys[0]) * box.h; };
    var a0 = ease(since(t, s.t0 + 0.2, 0.6));
    ctx.save(); ctx.globalAlpha *= a0;
    ctx.strokeStyle = th.faint; ctx.lineWidth = 1; ctx.fillStyle = th.soft; ctx.font = '16px ' + Fonts.math; ctx.direction = 'ltr';
    ticksOf(p.x[0], p.x[1], 8).forEach(function (v) { ctx.beginPath(); ctx.moveTo(X(v), box.y); ctx.lineTo(X(v), box.y + box.h); ctx.stroke(); ctx.textAlign = 'center'; ctx.fillText(fmt(v), X(v), box.y + box.h + 24); });
    ticksOf(ys[0], ys[1], 6).forEach(function (v) { ctx.beginPath(); ctx.moveTo(box.x, Y(v)); ctx.lineTo(box.x + box.w, Y(v)); ctx.stroke(); ctx.textAlign = 'right'; ctx.fillText(fmt(v), box.x - 10, Y(v) + 5); });
    ctx.strokeStyle = th.soft; ctx.lineWidth = 2;
    var zx = Math.max(box.x, Math.min(box.x + box.w, X(0))), zy = Math.max(box.y, Math.min(box.y + box.h, Y(0)));
    ctx.beginPath(); ctx.moveTo(box.x, zy); ctx.lineTo(box.x + box.w, zy); ctx.moveTo(zx, box.y); ctx.lineTo(zx, box.y + box.h); ctx.stroke();
    ctx.fillStyle = th.ink; ctx.font = 'italic 20px ' + Fonts.math;
    if (p.xLabel) { ctx.textAlign = 'right'; ctx.fillText(p.xLabel, box.x + box.w, zy - 10); }
    if (p.yLabel) { ctx.textAlign = 'left'; ctx.fillText(p.yLabel, zx + 10, box.y + 18); }
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y - 10, box.w, box.h + 20); ctx.clip();
    p.curves.forEach(function (c, k) {
      var f = fns[k], col = hue(c.color, k, th), end = p.x[0] + (p.x[1] - p.x[0]) * drawn, first = true;
      if (drawn <= 0) return;
      ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.lineJoin = ctx.lineCap = 'round'; ctx.setLineDash(c.dashed ? [12, 10] : []);
      ctx.beginPath();
      for (var q = 0; q <= 400; q++) {
        var x = p.x[0] + (p.x[1] - p.x[0]) * q / 400; if (x > end) break;
        scope.x = x; var y = f(scope);
        if (!isFinite(y) || y < ys[0] - (ys[1] - ys[0]) * 2 || y > ys[1] + (ys[1] - ys[0]) * 2) { first = true; continue; }
        if (first) { ctx.moveTo(X(x), Y(y)); first = false; } else ctx.lineTo(X(x), Y(y));
      }
      ctx.stroke(); ctx.setLineDash([]);
    });
    ctx.restore();
    // The legend, and the value of the parameter while it moves.
    var ly = box.y + 8;
    p.curves.forEach(function (c, k) {
      if (!c.label || drawn <= 0) return;
      ctx.save(); ctx.globalAlpha *= ease(since(t, drawStart + 0.6, 0.5));
      ctx.fillStyle = hue(c.color, k, th); ctx.fillRect(box.x + box.w - 28, ly + 8, 22, 5);
      ctx.fillStyle = th.ink; textBlock(ctx, c.label, 20, box.x + box.w - 38, ly - 10, 300);
      ctx.restore(); ly += 32;
    });
    if (p.param) {
      ctx.save(); ctx.globalAlpha *= ease(since(t, drawStart + 1.8, 0.5));
      ctx.fillStyle = th.card; round(ctx, box.x + 14, box.y + 6, 220, 46, 12); ctx.fill();
      ctx.fillStyle = th.accent; ctx.font = '600 22px ' + Fonts.math; ctx.direction = 'ltr'; ctx.textAlign = 'left';
      ctx.fillText(p.param.label + ' = ' + fmt(pv), box.x + 30, box.y + 37);
      ctx.restore();
    }
    p.points.forEach(function (q, k) {
      var a = ease(since(t, at(1 + k), 0.5)); if (a <= 0) return;
      var sc = Object.assign({}, scope), x = Viz.compile(q.x, vars)(sc), y = Viz.compile(q.y, vars)(sc);
      if (!isFinite(x) || !isFinite(y)) return;
      ctx.save(); ctx.globalAlpha *= a;
      ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(X(x), Y(y), 8 + 6 * (1 - a), 0, 7); ctx.fill();
      ctx.strokeStyle = th.bg; ctx.lineWidth = 2; ctx.stroke();
      if (q.label) { ctx.fillStyle = th.ink; textBlock(ctx, q.label, 20, X(x) + 60, Y(y) - 48, 200, { align: 'center' }); }
      ctx.restore();
    });
    var ny = top + 14;
    (s.points || []).forEach(function (pt, k) {
      var a = ease(since(t, at(1 + p.points.length + k), 0.55)); if (a <= 0) return;
      ctx.save(); ctx.globalAlpha *= a; ctx.fillStyle = th.card; var hh = textBlock(ctx, pt, 24, W - 112, ny, side - 70, { measure: true });
      round(ctx, W - 96 - side + 40, ny - 4, side - 40, hh + 24, 14); ctx.fill();
      ctx.fillStyle = hue('', k + 1, th); ctx.fillRect(W - 100, ny + 6, 4, hh + 4);
      ctx.fillStyle = th.ink; textBlock(ctx, pt, 24, W - 112, ny + 4, side - 70);
      ctx.restore(); ny += hh + 40;
    });
  }

  function diagramScene(ctx, s, t, th, top, at) {
    // The 16×9 grid of the AI, on the area under the heading. x grows to the right, y down.
    // The shapes are fitted to the area (up to 1.6 times the grid), so a small drawing doesn't sit in a corner.
    var area = { x: 80, y: top - 6, w: W - 160, h: H - top - 110 }, ext = [16, 9, 0, 0];
    s.shapes.forEach(function (d) {
      var pts = d.points ? d.points : d.from ? [d.from, d.to] : d.size ? [[d.at[0] - d.size[0] / 2, d.at[1] - d.size[1] / 2], [d.at[0] + d.size[0] / 2, d.at[1] + d.size[1] / 2]]
        : d.r ? [[d.at[0] - d.r, d.at[1] - d.r], [d.at[0] + d.r, d.at[1] + d.r]] : [[d.at[0] - 2, d.at[1] - 0.5], [d.at[0] + 2, d.at[1] + 0.5]];
      pts.forEach(function (q) { ext[0] = Math.min(ext[0], q[0]); ext[1] = Math.min(ext[1], q[1]); ext[2] = Math.max(ext[2], q[0]); ext[3] = Math.max(ext[3], q[1]); });
    });
    var ew = Math.max(2, ext[2] - ext[0] + 1), eh = Math.max(1.5, ext[3] - ext[1] + 1.2), base = Math.min(area.w / 16, area.h / 9);
    var u = Math.min(base * 1.6, area.w / ew, area.h / eh);
    var ox = area.x + area.w / 2 - (ext[0] + ext[2]) / 2 * u, oy = area.y + area.h / 2 - (ext[1] + ext[3]) / 2 * u;
    var P = function (p) { return [ox + p[0] * u, oy + p[1] * u]; };
    s.shapes.forEach(function (d, k) {
      var a = since(t, at(k), d.type === 'arrow' || d.type === 'line' || d.type === 'wire' ? 0.8 : 0.5); if (a <= 0) return;
      var col = d.color ? hue(d.color, k, th) : th.ink, e = ease(a);
      ctx.save(); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 3.5; ctx.lineCap = ctx.lineJoin = 'round'; ctx.setLineDash(d.dashed ? [10, 9] : []);
      if (d.type === 'wire') {
        // Drawn along its length, segment after segment.
        var Q = d.points.map(P), lens = [], total = 0;
        for (var w = 1; w < Q.length; w++) { var l = Math.hypot(Q[w][0] - Q[w - 1][0], Q[w][1] - Q[w - 1][1]); lens.push(l); total += l; }
        var left = total * e;
        ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(Q[0][0], Q[0][1]);
        for (var w2 = 1; w2 < Q.length && left > 0; w2++) {
          var f = Math.min(1, left / (lens[w2 - 1] || 1)); left -= lens[w2 - 1];
          ctx.lineTo(Q[w2 - 1][0] + (Q[w2][0] - Q[w2 - 1][0]) * f, Q[w2 - 1][1] + (Q[w2][1] - Q[w2 - 1][1]) * f);
        }
        ctx.stroke();
        if (d.text && e > 0.6) {
          var mid = Q[Math.floor((Q.length - 1) / 2)], nxt = Q[Math.floor((Q.length - 1) / 2) + 1];
          ctx.globalAlpha *= since(t, at(k) + 0.5, 0.4); ctx.fillStyle = th.ink;
          textBlock(ctx, d.text, 22, (mid[0] + nxt[0]) / 2 + 130, (mid[1] + nxt[1]) / 2 - 40, 260, { align: 'center' });
        }
      } else if (d.type === 'arrow' || d.type === 'line') {
        var A = P(d.from), B = P(d.to), Bx = A[0] + (B[0] - A[0]) * e, By = A[1] + (B[1] - A[1]) * e;
        ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(Bx, By); ctx.stroke(); ctx.setLineDash([]);
        if (d.type === 'arrow' && e > 0.2) {
          var ang = Math.atan2(By - A[1], Bx - A[0]), hs = 16;
          ctx.beginPath(); ctx.moveTo(Bx, By); ctx.lineTo(Bx - hs * Math.cos(ang - 0.45), By - hs * Math.sin(ang - 0.45)); ctx.lineTo(Bx - hs * Math.cos(ang + 0.45), By - hs * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill();
        }
        if (d.text && e > 0.6) {
          ctx.globalAlpha *= since(t, at(k) + 0.5, 0.4); ctx.fillStyle = th.ink;
          var mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2;
          textBlock(ctx, d.text, 22, mx + 130, my - 44, 260, { align: 'center' });
        }
      } else if (d.type === 'box') {
        var c = P(d.at), bw = d.size[0] * u, bh = d.size[1] * u;
        ctx.translate(c[0], c[1]); ctx.scale(0.85 + 0.15 * e, 0.85 + 0.15 * e); ctx.globalAlpha *= e;
        ctx.fillStyle = th.card; round(ctx, -bw / 2, -bh / 2, bw, bh, 14); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        if (d.text) {
          ctx.fillStyle = th.ink;
          ctx.font = '500 24px ' + Fonts.body;
          var lw = ctx.measureText(d.text.replace(/\$/g, '')).width;
          if (lw <= bw - 20 && bh >= 40) { var hb = textBlock(ctx, d.text, 24, 0, 0, bw - 24, { measure: true }); textBlock(ctx, d.text, 24, bw / 2 - 12, -hb / 2 - 6, bw - 24, { align: 'center' }); }
          // A small part (a resistor of a circuit): its label goes next to it, above a wide one and beside a tall one.
          else if (bw >= bh) { var hs2 = textBlock(ctx, d.text, 22, 0, 0, 240, { measure: true }); textBlock(ctx, d.text, 22, 120, -bh / 2 - hs2 - 10, 240, { align: 'center' }); }
          else { var hs3 = textBlock(ctx, d.text, 22, 0, 0, 200, { measure: true }); textBlock(ctx, d.text, 22, -bw / 2 - 10, -hs3 / 2 - 6, 200); }
        }
      } else if (d.type === 'circle') {
        var cc = P(d.at); ctx.globalAlpha *= e;
        ctx.beginPath(); ctx.arc(cc[0], cc[1], d.r * u * (0.7 + 0.3 * e), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e); ctx.stroke(); ctx.setLineDash([]);
        if (d.text) { ctx.fillStyle = th.ink; var hc = textBlock(ctx, d.text, 22, 0, 0, d.r * u * 1.8, { measure: true }); textBlock(ctx, d.text, 22, cc[0] + d.r * u * 0.9, cc[1] - hc / 2 - 6, d.r * u * 1.8, { align: 'center' }); }
      } else if (d.type === 'text') {
        var tc = P(d.at); ctx.globalAlpha *= e; ctx.fillStyle = d.color ? col : th.ink;
        var ht = textBlock(ctx, d.text, 26, 0, 0, 7 * u, { measure: true }); textBlock(ctx, d.text, 26, tc[0] + 3.5 * u, tc[1] - ht / 2 - 8, 7 * u, { align: 'center' });
      }
      ctx.restore();
    });
  }

  function compareScene(ctx, s, t, th, top, at) {
    var colW = (W - 96 * 2 - 40) / 2, k = 0;
    [[s.right, W - 96, 0], [s.left, 96 + colW, 1]].forEach(function (c) {
      var side = c[0], right = c[1], idx = c[2], a = ease(since(t, at(k++), 0.6));
      if (a <= 0) { k += side.points.length; return; }
      ctx.save(); ctx.globalAlpha *= a;
      ctx.fillStyle = th.card; round(ctx, right - colW, top, colW, H - top - 110, 20); ctx.fill();
      ctx.fillStyle = hue('', idx === 0 ? 1 : 3, th); ctx.fillRect(right - colW, top, colW, 6);
      ctx.fillStyle = th.ink; ctx.font = '700 32px ' + Fonts.display; ctx.direction = 'rtl'; ctx.textAlign = 'right';
      ctx.fillText(side.title, right - 28, top + 56);
      ctx.restore();
      var y = top + 84;
      side.points.forEach(function (p) {
        var b = ease(since(t, at(k++), 0.5)); if (b <= 0) return;
        ctx.save(); ctx.globalAlpha *= b; ctx.fillStyle = th.ink;
        ctx.fillText('•', right - 28, y + 28);
        var hh = textBlock(ctx, p, 26, right - 52, y, colW - 80); ctx.restore(); y += hh + 16;
      });
    });
  }

  function ticksOf(a, b, count) {
    var span = b - a, raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag, st = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag, out = [];
    for (var v = Math.ceil(a / st) * st; v <= b + st * 1e-9; v += st) out.push(Math.abs(v) < st * 1e-9 ? 0 : v);
    return out;
  }
  function fmt(v) { if (!isFinite(v)) return '—'; var a = Math.abs(v); if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(1); return String(Math.round(v * 100) / 100); }

  var api = { normalize: normalize, timeline: timeline, sceneAt: sceneAt, itemsOf: itemsOf, readSeconds: readSeconds, parseTex: parseTex, draw: draw, setFonts: setFonts,
    W: W, H: H, Layouts: Layouts, MaxScenes: MaxScenes, MaxTotalSay: MaxTotalSay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SumitExplainer = api;
})(this);
