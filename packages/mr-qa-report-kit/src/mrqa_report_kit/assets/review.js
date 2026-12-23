// The saved file owns the draft. No storage, server or access to the preview parent.
(() => {
  const element = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const start = element('button', 'Review report');
  document.querySelector('.controls').append(start);
  start.addEventListener('click', () => {
    start.remove();
    const review = element('section', '');
    review.className = 'panel review';
    const heading = element('h2', 'Inspector review · Draft');
    const editor = element('div', '');
    editor.className = 'editor';
    editor.append(element('p', 'Add remarks below each section. Changes stay in this tab until you download a final copy.'));
    review.append(heading, editor);
    document.querySelector('main').prepend(review);

    // Remarks typed since the last final copy. The browser asks before discarding them.
    let unsaved = false;
    addEventListener('beforeunload', event => {
      if (unsaved) event.preventDefault();
    });

    // Keep a plain-text copy for print, including remarks on sections omitted in a summary.
    const field = (parent, name, single = false) => {
      const label = element('label', name);
      label.className = 'editor';
      const input = element(single ? 'input' : 'textarea', '');
      input.autocomplete = 'off';
      label.append(input);
      parent.append(label);
      const note = element('p', '');
      note.className = 'remark';
      review.append(note);
      input.addEventListener('input', () => {
        unsaved = true;
        note.textContent = input.value.trim() ? name + ' · ' + input.value.trim() : '';
      });
      return input;
    };

    const inspector = field(editor, 'Inspector name', true);
    inspector.required = true;
    inspector.pattern = '.*\\S.*';
    field(editor, 'Assessment and recommendations');
    for (const section of document.querySelectorAll('main > section[id]')) {
      const title = section.querySelector('h2').textContent.trim();
      field(section, title + ' remarks');
    }
    const finish = element('button', 'Finalize report');
    editor.append(finish);
    inspector.focus();

    finish.addEventListener('click', () => {
      if (!inspector.reportValidity()) return;
      const final = document.documentElement.cloneNode(true);
      final.querySelectorAll('.editor, script, .remark:empty').forEach(node => node.remove());
      final.querySelector('.review h2').textContent = 'Inspector review · ' +
        new Date().toLocaleDateString('en-CA', { dateStyle: 'long' });
      const blob = new Blob(['<!doctype html>\n', final.outerHTML], { type: 'text/html;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = document.title.replace(/[\\/:*?"<>|]/g, '_') + ' - final.html';
      link.click();
      unsaved = false;
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
  }, { once: true });
})();
