document.addEventListener('DOMContentLoaded', () => {
  const b = document.querySelector('.menu-btn'), n = document.querySelector('.navlinks');
  if (b && n) b.addEventListener('click', () => {
    const o = n.classList.toggle('open');
    b.setAttribute('aria-expanded', o);
  });
  const f = document.querySelector('#demo');
  if (f) f.addEventListener('submit', e => {
    e.preventDefault();
    const d = new FormData(f);
    const body = `Name: ${d.get('name')}\nEmail: ${d.get('email')}\n\n${d.get('message')}`;
    location.href = 'mailto:chukwuka.okoro@code.berlin?subject=' + encodeURIComponent('Melody demo request') + '&body=' + encodeURIComponent(body);
  });
  if (n) n.addEventListener('click', e => { if (e.target.tagName === 'A') n.classList.remove('open'); });
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) e.target.classList.add('in'); }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));
});
