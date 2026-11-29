'use strict';

// Keep composer behavior isolated from the shared archive-wide client script.
(function () {
  // Resolve the editor controls once and bind only when the composer is present.
  function initializeEditor() {
    const form = document.querySelector('.compose-form');
    const trackSelect = document.getElementById('paper-track');
    const disciplineSelect = document.getElementById('paper-discipline');
    const categorySelect = document.getElementById('paper-category');
    const titleInput = document.getElementById('paper-title');
    const abstractInput = document.getElementById('paper-abstract');
    const editor = document.getElementById('paper-body');
    const preview = document.getElementById('markdown-preview');

    if (!form || !trackSelect || !disciplineSelect || !categorySelect ||
        !titleInput || !abstractInput || !editor || !preview) {
      return;
    }

    // Build inline Markdown with text nodes so user-supplied HTML is never interpreted.
    function appendInlineMarkdown(parent, text) {
      const tokenPattern = /(\$[^$\n]+\$|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|_[^_\n]+_)/g;
      let cursor = 0;
      let match;

      while ((match = tokenPattern.exec(text)) !== null) {
        if (match.index > cursor) {
          parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
        }

        const token = match[0];
        const content = token.slice(token.startsWith('**') ? 2 : 1, -(
          token.startsWith('**') ? 2 : 1
        ));

        if (token.startsWith('$')) {
          parent.appendChild(document.createTextNode(token));
        } else if (token.startsWith('`')) {
          const code = document.createElement('code');
          code.textContent = content;
          parent.appendChild(code);
        } else if (token.startsWith('**')) {
          const strong = document.createElement('strong');
          strong.textContent = content;
          parent.appendChild(strong);
        } else {
          const emphasis = document.createElement('em');
          emphasis.textContent = content;
          parent.appendChild(emphasis);
        }

        cursor = tokenPattern.lastIndex;
      }

      if (cursor < text.length) {
        parent.appendChild(document.createTextNode(text.slice(cursor)));
      }
    }

    // Recognize a small Markdown block set without relying on HTML parsing or a new dependency.
    function renderMarkdown(markdown, target) {
      const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
      let index = 0;
      target.replaceChildren();

      while (index < lines.length) {
        const line = lines[index];

        if (line.trim() === '') {
          index += 1;
          continue;
        }

        if (/^```/.test(line)) {
          const codeLines = [];
          index += 1;
          while (index < lines.length && !/^```/.test(lines[index])) {
            codeLines.push(lines[index]);
            index += 1;
          }
          if (index < lines.length) {
            index += 1;
          }
          const pre = document.createElement('pre');
          const code = document.createElement('code');
          code.textContent = codeLines.join('\n');
          pre.appendChild(code);
          target.appendChild(pre);
          continue;
        }

        if (line.trim() === '$$') {
          const mathLines = [];
          index += 1;
          while (index < lines.length && lines[index].trim() !== '$$') {
            mathLines.push(lines[index]);
            index += 1;
          }
          if (index < lines.length) {
            index += 1;
          }
          const mathBlock = document.createElement('div');
          mathBlock.className = 'composer-math-block';
          mathBlock.textContent = `$$\n${mathLines.join('\n')}\n$$`;
          target.appendChild(mathBlock);
          continue;
        }

        const boxMatch = line.match(/^:::\s*(problem|proof)\s*$/i);
        if (boxMatch) {
          const boxType = boxMatch[1].toLowerCase();
          const boxLines = [];
          index += 1;
          while (index < lines.length && lines[index].trim() !== ':::') {
            boxLines.push(lines[index]);
            index += 1;
          }
          if (index < lines.length) {
            index += 1;
          }

          const box = document.createElement('aside');
          box.className = `problem-proof-box problem-proof-box--${boxType}`;
          const label = document.createElement('h2');
          label.textContent = boxType === 'problem' ? 'Problem' : 'Proof';
          const content = document.createElement('p');
          appendInlineMarkdown(content, boxLines.join(' '));
          box.append(label, content);
          target.appendChild(box);
          continue;
        }

        const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
        if (headingMatch) {
          const heading = document.createElement(`h${headingMatch[1].length}`);
          appendInlineMarkdown(heading, headingMatch[2]);
          target.appendChild(heading);
          index += 1;
          continue;
        }

        if (/^\s*[-*]\s+/.test(line)) {
          const list = document.createElement('ul');
          while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
            const item = document.createElement('li');
            appendInlineMarkdown(item, lines[index].replace(/^\s*[-*]\s+/, ''));
            list.appendChild(item);
            index += 1;
          }
          target.appendChild(list);
          continue;
        }

        if (/^\s*>\s?/.test(line)) {
          const quote = document.createElement('blockquote');
          const quoteLines = [];
          while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
            quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
            index += 1;
          }
          appendInlineMarkdown(quote, quoteLines.join(' '));
          target.appendChild(quote);
          continue;
        }

        const paragraphLines = [line];
        index += 1;
        while (index < lines.length && lines[index].trim() !== '' &&
            !/^(#{1,6}\s|```|\$\$|:::\s*(problem|proof)\s*$|\s*[-*]\s+|\s*>\s?)/i.test(lines[index])) {
          paragraphLines.push(lines[index]);
          index += 1;
        }
        const paragraph = document.createElement('p');
        appendInlineMarkdown(paragraph, paragraphLines.join(' '));
        target.appendChild(paragraph);
      }
    }

    // Render current manuscript text and ask the shared KaTeX library to typeset the preview.
    function refreshPreview() {
      renderMarkdown(editor.value, preview);

      if (typeof window.renderMathInElement === 'function') {
        window.renderMathInElement(preview, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false }
          ],
          throwOnError: false
        });
      } else if (/\$/.test(editor.value)) {
        console.error('KaTeX auto-render is unavailable; manuscript math remains in source form.');
      }

      const wordCount = editor.value.trim()
        ? editor.value.trim().split(/\s+/).length
        : 0;
      const count = document.getElementById('manuscript-count');
      if (count) {
        count.textContent = `${wordCount} ${wordCount === 1 ? 'word' : 'words'}`;
      }
    }

    // Keep clean print-only metadata synchronized with the form controls.
    function refreshPrintMetadata() {
      document.getElementById('print-title').textContent = titleInput.value.trim();
      document.getElementById('print-abstract').textContent = abstractInput.value.trim();
      document.getElementById('print-track').textContent =
        trackSelect.options[trackSelect.selectedIndex].text;
      document.getElementById('print-discipline').textContent =
        disciplineSelect.value ? disciplineSelect.selectedOptions[0].text : '';
      document.getElementById('print-category').textContent =
        categorySelect.value ? categorySelect.selectedOptions[0].text : '';
    }

    // Enable only the taxonomy group matching the selected track and require a fresh choice.
    function updateDisciplineOptions() {
      const selectedTrack = trackSelect.value;
      disciplineSelect.querySelectorAll('optgroup[data-track-option]').forEach(function (group) {
        const isCurrentTrack = group.dataset.trackOption === selectedTrack;
        group.disabled = !isCurrentTrack;
        group.hidden = !isCurrentTrack;
      });
      disciplineSelect.value = '';
      refreshPrintMetadata();
    }

    // Apply wrapping syntax to selected text, or place a clear editable example at the caret.
    function wrapSelection(prefix, suffix, placeholder) {
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const selectedText = editor.value.slice(start, end) || placeholder;
      const replacement = `${prefix}${selectedText}${suffix}`;
      editor.setRangeText(replacement, start, end, 'select');
      editor.focus();
      editor.setSelectionRange(start + prefix.length, start + prefix.length + selectedText.length);
      refreshPreview();
    }

    // Prefix each selected line for headings and bullet lists while preserving the selection.
    function prefixSelectedLines(prefix) {
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const lineStart = editor.value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const nextLineBreak = editor.value.indexOf('\n', end);
      const lineEnd = nextLineBreak === -1 ? editor.value.length : nextLineBreak;
      const selectedLines = editor.value.slice(lineStart, lineEnd);
      const replacement = selectedLines.split('\n').map(function (line) {
        return `${prefix}${line}`;
      }).join('\n');

      editor.setRangeText(replacement, lineStart, lineEnd, 'select');
      editor.focus();
      editor.setSelectionRange(lineStart, lineStart + replacement.length);
      refreshPreview();
    }

    // Add a labeled problem/proof block in the same lightweight syntax recognized by preview.
    function insertLabeledBox(type) {
      const label = type === 'problem' ? 'State the problem here.' : 'Write the proof here.';
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const selectedText = editor.value.slice(start, end) || label;
      const prefix = `::: ${type}\n`;
      const suffix = '\n:::';
      editor.setRangeText(`${prefix}${selectedText}${suffix}`, start, end, 'select');
      editor.focus();
      editor.setSelectionRange(start + prefix.length, start + prefix.length + selectedText.length);
      refreshPreview();
    }

    // Bind toolbar actions to Markdown insertion, keeping all edits in the submitted textarea.
    function initializeFormattingToolbar() {
      document.querySelectorAll('[data-editor-action]').forEach(function (button) {
        button.addEventListener('click', function () {
          const action = button.dataset.editorAction;
          if (action === 'heading1') {
            prefixSelectedLines('# ');
          } else if (action === 'heading2') {
            prefixSelectedLines('## ');
          } else if (action === 'bold') {
            wrapSelection('**', '**', 'bold text');
          } else if (action === 'italic') {
            wrapSelection('*', '*', 'italic text');
          } else if (action === 'bullet') {
            prefixSelectedLines('- ');
          } else if (action === 'inline-math') {
            wrapSelection('$', '$', 'x^2 + y^2');
          } else if (action === 'block-math') {
            wrapSelection('$$\n', '\n$$', 'x^2 + y^2 = z^2');
          } else if (action === 'problem' || action === 'proof') {
            insertLabeledBox(action);
          } else {
            console.error('Unknown manuscript formatting action:', action);
          }
        });
      });
    }

    // Switch editor visibility and pressed states without changing the manuscript source.
    function initializeModeControls() {
      const modeButtons = Array.from(document.querySelectorAll('[data-editor-mode]'));
      modeButtons.forEach(function (button) {
        button.addEventListener('click', function () {
          const showPreview = button.dataset.editorMode === 'preview';
          editor.hidden = showPreview;
          preview.hidden = !showPreview;
          modeButtons.forEach(function (modeButton) {
            const isActive = modeButton === button;
            modeButton.setAttribute('aria-pressed', String(isActive));
            modeButton.classList.toggle('is-selected', isActive);
          });
          if (showPreview) {
            refreshPreview();
          }
        });
      });
    }

    // Report chosen filenames and create/revoke object URLs for the optional image preview.
    function initializeFileFeedback() {
      document.querySelectorAll('input[type="file"][data-file-status]').forEach(function (input) {
        input.addEventListener('change', function () {
          const status = document.querySelector(
            `[data-file-status-text="${input.id}"]`
          );
          if (!status) {
            console.error('File status element was not found for:', input.id);
            return;
          }
          status.textContent = input.files.length
            ? `${input.files[0].name} selected`
            : 'No file selected';
        });
      });

      const thumbnailInput = document.querySelector('[data-thumbnail-input]');
      const thumbnailPreview = document.querySelector('[data-thumbnail-preview]');
      const thumbnailStatus = document.querySelector('[data-thumbnail-status]');
      let currentThumbnailUrl = null;

      if (!thumbnailInput || !thumbnailPreview || !thumbnailStatus) {
        console.error('Thumbnail input, preview, or status element is missing.');
        return;
      }

      thumbnailInput.addEventListener('change', function () {
        if (currentThumbnailUrl) {
          URL.revokeObjectURL(currentThumbnailUrl);
          currentThumbnailUrl = null;
        }

        const file = thumbnailInput.files[0];
        if (!file) {
          thumbnailPreview.hidden = true;
          thumbnailPreview.removeAttribute('src');
          thumbnailStatus.textContent = 'JPG, PNG, or WebP (optional)';
          return;
        }

        if (!/\.(jpe?g|png|webp)$/i.test(file.name)) {
          thumbnailPreview.hidden = true;
          thumbnailPreview.removeAttribute('src');
          thumbnailStatus.textContent = 'Choose a JPG, PNG, or WebP image.';
          return;
        }

        currentThumbnailUrl = URL.createObjectURL(file);
        thumbnailPreview.src = currentThumbnailUrl;
        thumbnailPreview.hidden = false;
        thumbnailStatus.textContent = `${file.name} selected`;
      });

      window.addEventListener('beforeunload', function () {
        if (currentThumbnailUrl) {
          URL.revokeObjectURL(currentThumbnailUrl);
        }
      });
    }

    // Keep the printable representation current and send the browser to its PDF print flow.
    function initializePrintButton() {
      const printButton = document.querySelector('[data-print-document]');
      if (!printButton) {
        return;
      }

      printButton.addEventListener('click', function () {
        refreshPreview();
        refreshPrintMetadata();
        window.print();
      });
    }

    // Bind metadata events before initializing their dependent selected-track state.
    function initializeComposer() {
      trackSelect.addEventListener('change', updateDisciplineOptions);
      disciplineSelect.addEventListener('change', refreshPrintMetadata);
      categorySelect.addEventListener('change', refreshPrintMetadata);
      titleInput.addEventListener('input', refreshPrintMetadata);
      abstractInput.addEventListener('input', refreshPrintMetadata);
      editor.addEventListener('input', refreshPreview);

      updateDisciplineOptions();
      initializeFormattingToolbar();
      initializeModeControls();
      initializeFileFeedback();
      initializePrintButton();
      refreshPreview();
    }

    initializeComposer();
  }

  // Initialize after template parsing so every composer control is available for binding.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeEditor, { once: true });
  } else {
    initializeEditor();
  }
}());
