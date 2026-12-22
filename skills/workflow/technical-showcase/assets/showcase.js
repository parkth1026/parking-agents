window.Showcase = {
  mount(render = () => {}) {
    const buttons = [...document.querySelectorAll('.showcase [data-lang]')];
    const key = '51world.showcase.language';
    function select(code, save) {
      const index = buttons.findIndex(b => b.dataset.lang === code);
      if (index < 0) return select('en', false);
      document.documentElement.lang = code;
      buttons.forEach((b,i) => b.setAttribute('aria-pressed', String(i === index)));
      const label = buttons[index].dataset.languageLabel || (code === 'zh-CN' ? '语言' : 'Language');
      buttons[0].parentElement.setAttribute('aria-label', label);
      render(index, code, save);
      if (save) try { localStorage.setItem(key, code); } catch {}
    }
    buttons.forEach(b => b.onclick = () => select(b.dataset.lang, true));
    let initial;
    try { initial = localStorage.getItem(key); } catch {}
    select(initial, false);
  }
};
