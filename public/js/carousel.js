document.addEventListener('DOMContentLoaded',()=>{
 document.querySelectorAll('[data-carousel]').forEach(carousel=>{
  const track=carousel.querySelector('.carousel-track');
  const slides=[...carousel.querySelectorAll('.carousel-slide')];
  const prev=carousel.querySelector('.prev'),next=carousel.querySelector('.next');
  const dotsBox=carousel.querySelector('.carousel-dots');
  if(!track||slides.length<2)return;
  const dots=slides.map((_,i)=>{
   const d=document.createElement('button');
   d.type='button';d.className='carousel-dot';d.setAttribute('role','tab');
   d.setAttribute('aria-label',`Show image ${i+1} of ${slides.length}`);
   d.addEventListener('click',()=>go(i));dotsBox.appendChild(d);return d;
  });
  let index=0;
  function go(i){index=Math.max(0,Math.min(slides.length-1,i));track.scrollTo({left:index*track.clientWidth,behavior:'smooth'});update();}
  function update(){dots.forEach((d,i)=>d.setAttribute('aria-selected',i===index?'true':'false'));prev.disabled=index===0;next.disabled=index===slides.length-1;}
  prev.addEventListener('click',()=>go(index-1));
  next.addEventListener('click',()=>go(index+1));
  carousel.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')go(index-1);if(e.key==='ArrowRight')go(index+1);});
  let ticking=false;
  track.addEventListener('scroll',()=>{if(ticking)return;ticking=true;requestAnimationFrame(()=>{index=Math.round(track.scrollLeft/track.clientWidth);update();ticking=false;});},{passive:true});
  update();
 });
});
