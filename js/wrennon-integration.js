// ============================================
// WRENNON — Official Live Integration Layer
// Connects wrennon.com <-> api.wrennon.com (CRM, KB, Widget, Catalog)
// Always falls back gracefully to Formspree / Apps Script if API is unreachable.
// ============================================
(function () {
  'use strict';

  var API_BASE = 'https://api.wrennon.com';
  var SKIP_WIDGET_PAGES = /(?:^|\/)(?:demo-customer|demo-agent|demo-admin|live-demo)(?:\.html)?$/i;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderSimpleMarkdown(md) {
    var safe = escapeHtml(md || '');
    safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" style="color:var(--accent);text-decoration:underline;">$1</a>');
    var lines = safe.split(/\r?\n/);
    var out = [];
    var inList = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) {
        if (inList) { out.push('</ul>'); inList = false; }
        continue;
      }
      if (line.indexOf('## ') === 0) {
        if (inList) { out.push('</ul>'); inList = false; }
        out.push('<p style="font-weight:600;margin-top:10px;">' + line.slice(3) + '</p>');
      } else if (line.indexOf('# ') === 0) {
        if (inList) { out.push('</ul>'); inList = false; }
        // Skip duplicate top heading (already shown in question button)
      } else if (line.indexOf('- ') === 0) {
        if (!inList) { out.push('<ul style="margin:6px 0 6px 18px;">'); inList = true; }
        out.push('<li>' + line.slice(2) + '</li>');
      } else if (line.indexOf('|') === 0) {
        if (inList) { out.push('</ul>'); inList = false; }
        if (line.indexOf('---') === -1) {
          out.push('<p style="font-family:var(--mono,monospace);font-size:12.5px;margin:2px 0;">' + line + '</p>');
        }
      } else {
        if (inList) { out.push('</ul>'); inList = false; }
        out.push('<p>' + line + '</p>');
      }
    }
    if (inList) out.push('</ul>');
    return out.join('');
  }

  async function postJson(path, payload, timeoutMs) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs || 8000) : null;
    try {
      var res = await fetch(API_BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) {
        throw new Error('Wrennon API HTTP ' + res.status);
      }
      return await res.json().catch(function () { return { ok: true }; });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function postFormFallback(form) {
    if (!form || !form.action) throw new Error('No fallback form action');
    var res = await fetch(form.action, {
      method: 'POST',
      body: new FormData(form),
      headers: { 'Accept': 'application/json' }
    });
    if (!res.ok) throw new Error('Fallback submission failed');
    return res;
  }

  async function submitContact(payload, form) {
    try {
      return await postJson('/api/public/leads/contact', payload, 8000);
    } catch (err) {
      if (form) {
        await postFormFallback(form);
        return { ok: true, fallback: true };
      }
      throw err;
    }
  }

  async function submitCheckout(payload, form) {
    try {
      return await postJson('/api/public/leads/checkout', payload, 8000);
    } catch (err) {
      if (form) {
        await postFormFallback(form);
        return { ok: true, fallback: true };
      }
      throw err;
    }
  }

  async function submitNewsletter(email, source, form) {
    try {
      return await postJson('/api/public/leads/newsletter', { email: email, source: source || window.location.pathname }, 8000);
    } catch (err) {
      if (form) {
        await postFormFallback(form);
        return { ok: true, fallback: true };
      }
      throw err;
    }
  }

  async function submitDemoUpload(formData, fallbackFn) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 25000) : null;
    try {
      var res = await fetch(API_BASE + '/api/public/leads/demo-upload', {
        method: 'POST',
        body: formData,
        headers: { 'Accept': 'application/json' },
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) throw new Error('Wrennon API upload HTTP ' + res.status);
      return await res.json().catch(function () { return { ok: true }; });
    } catch (err) {
      if (typeof fallbackFn === 'function') {
        return await fallbackFn();
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Hook footer newsletter form on every page
  function bindFooterNewsletter() {
    var forms = document.querySelectorAll('form.footer-newsletter');
    for (var i = 0; i < forms.length; i++) {
      (function (form) {
        if (form.dataset.wrennonBound) return;
        form.dataset.wrennonBound = '1';
        form.addEventListener('submit', async function (e) {
          e.preventDefault();
          var input = form.querySelector('input[type="email"]');
          var btn = form.querySelector('button[type="submit"]');
          var note = form.parentElement ? form.parentElement.querySelector('.footer-newsletter-note') : null;
          var email = input ? input.value.trim() : '';
          if (!email) return;
          if (btn) btn.disabled = true;
          try {
            await submitNewsletter(email, 'footer:' + window.location.pathname, form);
            form.reset();
            if (note) {
              note.textContent = "You're subscribed — thanks for joining Wrennon!";
              note.style.color = 'var(--accent)';
            }
          } catch (err) {
            if (note) {
              note.textContent = 'Something went wrong — email hello@wrennon.com directly.';
              note.style.color = '#8B3A1E';
            }
          } finally {
            if (btn) btn.disabled = false;
          }
        });
      })(forms[i]);
    }
  }

  // Dynamically load live published Help Center articles from Wrennon Oracle
  async function hydrateLiveHelpCenter() {
    var path = window.location.pathname || '';
    if (path.indexOf('help-center') === -1) return;
    var anchor = document.querySelector('.help-still-need');
    var container = anchor ? anchor.closest('section') : null;
    if (!container || document.getElementById('live-kb-section')) return;

    try {
      var res = await fetch(API_BASE + '/api/public/help/articles?tenant_slug=wrennon', {
        headers: { 'Accept': 'application/json' }
      });
      if (!res.ok) return;
      var data = await res.json();
      var items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) return;

      var sec = document.createElement('section');
      sec.className = 'section-tight';
      sec.id = 'live-kb-section';
      var listHtml = items.map(function (art) {
        return (
          '<div class="help-article" data-article>' +
            '<button class="help-article-q" data-toggle>' +
              '<span>' + escapeHtml(art.title) + ' <em style="font-style:normal;opacity:.6;font-size:12px;">(' + escapeHtml(art.category || 'Guide') + ')</em></span>' +
              '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
            '</button>' +
            '<div class="help-article-a"><div class="help-article-a-inner">' +
              renderSimpleMarkdown(art.body_md || art.summary || '') +
            '</div></div>' +
          '</div>'
        );
      }).join('');

      sec.innerHTML =
        '<div class="wrap-narrow">' +
          '<div class="section-head" style="margin-bottom:24px;">' +
            '<div class="section-eyebrow">Live Knowledge Base</div>' +
            '<h2 class="section-title" style="font-size:clamp(24px,3vw,34px);">Official platform <em>guides</em>.</h2>' +
            '<p class="section-sub">Synced directly from the Wrennon Oracle Help Center &amp; AI knowledge base.</p>' +
          '</div>' +
          '<div data-article-list>' + listHtml + '</div>' +
        '</div>';

      container.parentNode.insertBefore(sec, container);

      // Attach accordion toggle listeners to dynamically injected items
      var toggles = sec.querySelectorAll('[data-toggle]');
      for (var t = 0; t < toggles.length; t++) {
        toggles[t].addEventListener('click', function () {
          var article = this.closest('.help-article');
          if (!article) return;
          article.classList.toggle('open');
          var ans = article.querySelector('.help-article-a');
          if (ans) {
            ans.style.maxHeight = article.classList.contains('open') ? (ans.scrollHeight + 24) + 'px' : '';
          }
        });
      }
    } catch (err) {
      // Keep static Help Center intact if API is unreachable
    }
  }

  // Embed live Wrennon chat widget using public_key from workspace-config
  async function mountLiveWidget() {
    if (SKIP_WIDGET_PAGES.test(window.location.pathname || '')) return;
    if (document.getElementById('wrennon-widget') || document.querySelector('script[data-wrennon-live-widget="1"]')) return;
    try {
      var res = await fetch(API_BASE + '/api/public/workspace-config?slug=wrennon', {
        headers: { 'Accept': 'application/json' }
      });
      if (!res.ok) return;
      var cfg = await res.json();
      if (!cfg || !cfg.public_key) return;

      var s = document.createElement('script');
      s.src = API_BASE + '/widget.js';
      s.async = true;
      s.setAttribute('data-tenant-key', cfg.public_key);
      s.setAttribute('data-backend-url', API_BASE);
      s.setAttribute('data-wrennon-live-widget', '1');
      document.body.appendChild(s);
    } catch (err) {
      // Silent fail — never break marketing page rendering
    }
  }

  window.WrennonSite = {
    API_BASE: API_BASE,
    submitContact: submitContact,
    submitCheckout: submitCheckout,
    submitNewsletter: submitNewsletter,
    submitDemoUpload: submitDemoUpload
  };

  function boot() {
    bindFooterNewsletter();
    hydrateLiveHelpCenter();
    mountLiveWidget();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
