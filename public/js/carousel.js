document.addEventListener('DOMContentLoaded',()=>{
 document.querySelectorAll('[data-carousel]').forEach(carousel=>{
  const track=carousel.querySelector('.carousel-track');
  const slides=[...carousel.querySelectorAll('.carousel-slide')];
  if(!track||slides.length<2)return;
  let index=0,timer=null;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function go(i){index=(i+slides.length)%slides.length;track.scrollTo({left:index*track.clientWidth,behavior:reduced?'auto':'smooth'});}
  function start(){if(reduced||timer)return;timer=setInterval(()=>go(index+1),4000);}
  function stop(){clearInterval(timer);timer=null;}
  track.addEventListener('scroll',()=>{index=Math.round(track.scrollLeft/track.clientWidth);},{passive:true});
  carousel.addEventListener('pointerenter',stop);
  carousel.addEventListener('pointerleave',start);
  carousel.addEventListener('touchstart',stop,{passive:true});
  carousel.addEventListener('touchend',()=>setTimeout(start,6000),{passive:true});
  document.addEventListener('visibilitychange',()=>document.hidden?stop():start());
  start();
 });
});
