document.addEventListener('DOMContentLoaded',()=>{
 const b=document.querySelector('.menu-btn'),n=document.querySelector('.navlinks');
 if(b&&n)b.addEventListener('click',()=>{const o=n.classList.toggle('open');b.setAttribute('aria-expanded',o)});
 n&&n.addEventListener('click',e=>{if(e.target.tagName==='A')n.classList.remove('open')});
 const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)e.target.classList.add('in')}),{threshold:.12});
 document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
});
