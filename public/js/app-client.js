'use strict';

// Keep shared browser behavior in one module that can be loaded on every page.
(function () {
  // Apply the selected theme to the root element and synchronize the toggle UI.
  function setTheme(theme, persist) {
    const activeTheme = theme === 'dark' ? 'dark' : 'light';
    const themeButton = document.getElementById('theme-toggle');

    document.documentElement.setAttribute('data-theme', activeTheme);

    if (themeButton) {
      themeButton.setAttribute('aria-pressed', String(activeTheme === 'dark'));
      themeButton.textContent = activeTheme === 'dark'
        ? 'Switch to light mode'
        : 'Switch to dark mode';
    }

    if (persist) {
      try {
        window.localStorage.setItem('theme', activeTheme);
      } catch (error) {
        console.error('Theme changed for this page but could not be saved.', error);
      }
    }
  }

  // Bind the theme control only when the shared navbar provides it.
  function initializeThemeToggle() {
    const themeButton = document.getElementById('theme-toggle');
    if (!themeButton) {
      return;
    }

    const savedTheme = document.documentElement.getAttribute('data-theme');
    setTheme(savedTheme === 'dark' ? 'dark' : 'light', false);

    themeButton.addEventListener('click', function () {
      const currentTheme = document.documentElement.getAttribute('data-theme');
      setTheme(currentTheme === 'dark' ? 'light' : 'dark', true);
    });
  }

document.addEventListener('DOMContentLoaded', () => {
  const burgers = document.querySelectorAll('.navbar-burger');
  for (const burger of burgers) {
    burger.addEventListener('click', (event) => {
      event.preventDefault();
      const targetId = burger.getAttribute('data-target');
      const navbar = burger.closest('.navbar');
      const menu = (targetId && document.getElementById(targetId)) ||
        (navbar && navbar.querySelector('.navbar-menu'));

      const isExpanded = burger.classList.toggle('is-active');
      burger.setAttribute('aria-expanded', String(isExpanded));
      if (menu) {
        menu.classList.toggle('is-active', isExpanded);
      }
    });
  }
});



  // Normalize a target attribute to a DOM id without interpreting it as a selector.
  function getTabPanelId(tab) {
    const target = tab.getAttribute('data-tab-target');
    if (!target) {
      return '';
    }

    return target.charAt(0) === '#' ? target.slice(1) : target;
  }

  // Activate one panel, hide its sibling panels, and keep tab accessibility state in sync.
  function activateTab(activeTab, tabGroup) {
    const activePanelId = getTabPanelId(activeTab);
    const activePanel = activePanelId ? document.getElementById(activePanelId) : null;

    if (!activePanel || !activePanel.classList.contains('tab-panel')) {
      console.error('Tab target must reference an element with class .tab-panel:', activePanelId);
      return false;
    }

    const groupPanelIds = new Set(tabGroup.map(getTabPanelId).filter(Boolean));
    document.querySelectorAll('.tab-panel').forEach(function (panel) {
      if (groupPanelIds.has(panel.id)) {
        const isActivePanel = panel === activePanel;
        panel.hidden = !isActivePanel;
        panel.classList.toggle('is-active', isActivePanel);
        panel.setAttribute('role', 'tabpanel');
      }
    });

    tabGroup.forEach(function (tab) {
      const isActive = tab === activeTab;
      const panelId = getTabPanelId(tab);

      if (!tab.id && panelId) {
        tab.id = `tab-${panelId}`;
      }

      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panelId);
      tab.setAttribute('aria-selected', String(isActive));
      tab.tabIndex = isActive ? 0 : -1;
    });

    activePanel.setAttribute('aria-labelledby', activeTab.id);
    return true;
  }

  // Bind click and arrow-key navigation, then preserve any server-rendered initial selection.
  function initializeTabs() {
    const allTabs = Array.from(document.querySelectorAll('[data-tab-target]'));
    const groups = new Map();

    allTabs.forEach(function (tab) {
      const tabList = tab.closest('[role="tablist"]') || document;
      if (!groups.has(tabList)) {
        groups.set(tabList, []);
      }
      groups.get(tabList).push(tab);
    });

    groups.forEach(function (tabGroup) {
      tabGroup.forEach(function (tab, index) {
        tab.addEventListener('click', function (event) {
          event.preventDefault();
          activateTab(tab, tabGroup);
        });

        tab.addEventListener('keydown', function (event) {
          let nextIndex = index;

          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            nextIndex = (index + 1) % tabGroup.length;
          } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            nextIndex = (index - 1 + tabGroup.length) % tabGroup.length;
          } else if (event.key === 'Home') {
            nextIndex = 0;
          } else if (event.key === 'End') {
            nextIndex = tabGroup.length - 1;
          } else {
            return;
          }

          event.preventDefault();
          const nextTab = tabGroup[nextIndex];
          nextTab.focus();
          activateTab(nextTab, tabGroup);
        });
      });

      const selectedTab = tabGroup.find(function (tab) {
        return tab.getAttribute('aria-selected') === 'true' ||
          tab.classList.contains('is-active');
      });

      if (tabGroup.length > 0) {
        activateTab(selectedTab || tabGroup[0], tabGroup);
      }
    });
  }

  // Reuse the head partial's render guard and configured KaTeX auto-render function.
  function renderPageMath() {
    const documentElement = document.documentElement;
    if (documentElement.dataset.mathRenderAttempted === 'true') {
      return;
    }

    documentElement.dataset.mathRenderAttempted = 'true';
    if (typeof window.renderMathInElement !== 'function') {
      console.error('KaTeX auto-render is unavailable; math remains unrendered.');
      return;
    }

    window.renderMathInElement(document.body, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false
    });
  }

  // Find each citation block by id and create an accessible live status beside its button.
  function getCitationText(button) {
    const rawTargetId = button.getAttribute('data-citation-target');
    const targetId = rawTargetId && rawTargetId.charAt(0) === '#'
      ? rawTargetId.slice(1)
      : rawTargetId;
    const citationElement = targetId ? document.getElementById(targetId) : null;

    if (!citationElement) {
      return null;
    }

    const citationText = citationElement.textContent;
    return citationText && citationText.trim() !== '' ? citationText.trim() : null;
  }

  // Reuse a supplied feedback region or create a screen-reader-friendly status element.
  function getCopyFeedback(button) {
    const parent = button.parentElement;
    if (!parent) {
      console.error('Citation copy button has no parent for feedback.');
      return null;
    }

    let feedback = parent.querySelector('[data-copy-feedback]');
    if (!feedback) {
      feedback = document.createElement('span');
      feedback.className = 'copy-feedback';
      feedback.setAttribute('data-copy-feedback', '');
      feedback.setAttribute('role', 'status');
      feedback.setAttribute('aria-live', 'polite');
      button.insertAdjacentElement('afterend', feedback);
    }

    return feedback;
  }

  // Copy citation text with explicit success/failure feedback for each citation control.
  async function copyCitation(button) {
    const feedback = getCopyFeedback(button);
    const citationText = getCitationText(button);
    const citationLabel = button.getAttribute('data-copy-citation') || 'Citation';

    if (!feedback) {
      return;
    }

    if (!citationText) {
      feedback.textContent = `${citationLabel} text was not found.`;
      console.error('Citation copy target is missing or empty:', button.getAttribute('data-citation-target'));
      return;
    }

    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      feedback.textContent = 'Clipboard access is unavailable in this browser context.';
      console.error('Clipboard API is unavailable; citation was not copied.');
      return;
    }

    try {
      await navigator.clipboard.writeText(citationText);
      feedback.textContent = `${citationLabel} copied to clipboard.`;
    } catch (error) {
      feedback.textContent = `Could not copy ${citationLabel}.`;
      console.error('Clipboard write failed.', error);
    }
  }

  // Attach copy handlers to optional BibTeX/APA controls on the current page.
  function initializeCitationCopy() {
    document.querySelectorAll('[data-copy-citation]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        copyCitation(button);
      });
    });
  }

  // Run after markup exists; deferred loading normally reaches this after parsing.
  function initializeAppClient() {
    initializeThemeToggle();
    initializeTabs();
    initializeCitationCopy();
    renderPageMath();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeAppClient, { once: true });
  } else {
    initializeAppClient();
  }
}());

(function initPdfSprites() {
  const spriteContainers = Array.from(document.querySelectorAll('[data-pdf-sprite]'));
  if (spriteContainers.length === 0) return;

  const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `${PDFJS_CDN}/pdf.min.js`;
      script.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/pdf.worker.min.js`;
        resolve(window.pdfjsLib);
      };
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  async function renderFirstPage(container) {
    if (container.dataset.pdfLoaded === '1') return;
    container.dataset.pdfLoaded = '1';

    const pdfUrl = container.getAttribute('data-pdf-sprite');
    const canvas = container.querySelector('canvas');
    if (!pdfUrl || !canvas) return;

    try {
      const pdfjsLib = await loadPdfJs();
      const loadingTask = pdfjsLib.getDocument({
        url: pdfUrl,
        disableAutoFetch: true,
        disableStream: true
      });
      const pdf = await loadingTask.promise;
      const page = await pdf.getPage(1);

      const targetWidth = 220;
      const unscaledViewport = page.getViewport({ scale: 1 });
      const scale = targetWidth / unscaledViewport.width;
      const viewport = page.getViewport({ scale });

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      const ctx = canvas.getContext('2d', { alpha: false });
      await page.render({ canvasContext: ctx, viewport }).promise;

      container.classList.add('is-rendered');
      await pdf.destroy();
    } catch (_) {
      // Keep the styled PDF fallback cover visible if the file cannot be fetched.
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer.unobserve(entry.target);
          renderFirstPage(entry.target);
        }
      }
    },
    { rootMargin: '200px 0px' }
  );

  for (const container of spriteContainers) {
    observer.observe(container);
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  const targets = document.querySelectorAll('[data-render-markdown]');
  if (targets.length === 0) return;

  const escapeMathHtml = (str) =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function renderRichText(element) {
    const rawSource = element.textContent || '';
    if (!rawSource.trim()) return;

    // 1. Extract LaTeX blocks before Marked parses underscores or backslashes.
    const mathTokens = [];
    const mathPattern = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$)/g;
    const protectedText = rawSource.replace(mathPattern, (match) => {
      const token = `@@MATH_TOKEN_${mathTokens.length}@@`;
      mathTokens.push(match);
      return token;
    });

    // 2. Parse Markdown and sanitize HTML with DOMPurify.
    let html = window.marked
      ? window.marked.parse(protectedText, { gfm: true, breaks: true })
      : escapeMathHtml(protectedText).replace(/\n/g, '<br>');

    if (window.DOMPurify) {
      html = window.DOMPurify.sanitize(html, {
        USE_PROFILES: { html: true }
      });
    }

    // 3. Restore LaTeX tokens safely.
    html = html.replace(/@@MATH_TOKEN_(\d+)@@/g, (_, idx) => {
      const tex = mathTokens[Number(idx)] || '';
      return escapeMathHtml(tex);
    });

    element.innerHTML = html;
    element.classList.add('is-rendered');

    // 4. Render LaTeX formulas with KaTeX auto-render.
    if (typeof window.renderMathInElement === 'function') {
      window.renderMathInElement(element, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false }
        ],
        throwOnError: false
      });
    }
  }

  targets.forEach(renderRichText);
});