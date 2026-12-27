document.addEventListener('DOMContentLoaded', () => {
  const b = document.querySelector('.menu-btn'), n = document.querySelector('.navlinks');
  if (b && n) b.addEventListener('click', () => {
    const o = n.classList.toggle('open');
    b.setAttribute('aria-expanded', o);
  });
  const f = document.querySelector('#demo');
  if (f) f.addEventListener('submit', async e => {
    e.preventDefault();
    const status = f.querySelector('.form-status');
    const btn = f.querySelector('button[type="submit"]');
    const d = new FormData(f);
    const payload = { name: d.get('name'), email: d.get('email'), message: d.get('message'), website: d.get('website') || '' };
    btn.disabled = true;
    status.className = 'form-status';
    status.textContent = 'Sending…';
    try {
      const res = await fetch('/api/demo-request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        const subject = encodeURIComponent('Portfolio operation enquiry from ' + payload.name);
        const body = encodeURIComponent('Name: ' + payload.name + '\nEmail: ' + payload.email + '\n\n' + payload.message);
        window.location.href = 'mailto:chuka.okoro.careers@gmail.com?subject=' + subject + '&body=' + body;
        status.textContent = 'Your email app should open with your message addressed to me — please press send there.';
        return;
      }
      if (!res.ok || !data.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      f.reset();
      status.textContent = 'Thank you — your message has been received.';
    } catch (err) {
      status.className = 'form-status error';
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
  if (n) n.addEventListener('click', e => { if (e.target.tagName === 'A') n.classList.remove('open'); });
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) e.target.classList.add('in'); }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));
  const sections = ['melody', 'saipem', 'atlas-house', 'swingpay'];
  const pathSection = window.location.pathname.replace(/^\/|\/$/g, '');
  const section = new URLSearchParams(window.location.search).get('section')
    || (sections.includes(pathSection) ? pathSection : null);
  if (sections.includes(section)) {
    const target = document.getElementById(section);
    if (target) {
      target.classList.add('in');
      const scrollToSection = () => target.scrollIntoView({ behavior: 'auto', block: 'start' });
      requestAnimationFrame(scrollToSection);
      window.addEventListener('load', scrollToSection, { once: true });
    }
  }
});
