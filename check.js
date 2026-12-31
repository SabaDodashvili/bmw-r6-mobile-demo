'use strict';
// Optional on-device check. No analytics, uploads or extra media requests.
const panel=document.createElement('section');
panel.innerHTML='<button type="button">Проверить на этом устройстве</button><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 monospace" aria-live="polite"></pre>';
document.querySelector('footer').after(panel);
const runCheck=panel.querySelector('button'),note=panel.querySelector('pre');
runCheck.id='run-check';
note.id='check-report';
runCheck.onclick=async()=>{
  if(moving)return;
  runCheck.disabled=true;
  const steps=[48,96,0,96,48,0],report=[];
  const previous=$('speed').value;
  try{
    if(f!==0 && !await go(0))throw Error('Не удалось начать с переднего ракурса');
    $('speed').value='2';
    for(const to of steps){
      note.textContent='Проверка '+(report.length+1)+' из '+steps.length;
      const r=await go(to);
      if(!r)throw Error('Поворот остановлен');
      const gaps=r.timeline.slice(2).map((v,i)=>v.t-r.timeline[i+1].t).sort((a,b)=>a-b);
      const dir=Math.sign(r.to-r.from);
      if(!r.timeline.every(({n},i)=>n===r.from+dir*i)||r.skipped||r.mapMisses||r.submitted!==r.target)
        throw Error('Нарушена последовательность кадров');
      report.push(r.from+'→'+to+'   '+r.submitted+'/'+r.target+'   '+r.firstMs+'   '+r.totalMs+'   '+gaps[Math.ceil(gaps.length*.95)-1]+'   '+gaps.at(-1));
    }
    const s=review.state();
    if(s.glerr||errors.length)throw Error('Ошибка рендеринга');
    note.textContent=['R6 · '+s.layout+' · '+renderWidth+'×'+renderHeight,
      'Кадры по порядку, индексы масок совпали.',
      'Маршрут · кадры · старт · всего · p95 · макс. (мс)',
      ...report,'Пик позиций в видеобуфере — '+s.peakImages,
      'Замеры выполнены локально.'].join('\n');
    note.dataset.result='pass';
  }catch(e){
    note.textContent=e.message;
    note.dataset.result='fail';
  }finally{
    $('speed').value=previous;
    runCheck.disabled=false;
  }
};
