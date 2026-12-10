(() => {
  const stages = [
    ['clean',6500,'Reinigen','Vuil en oude waxresten verwijderen: een schone basis voor nieuw onderhoud.'],
    ['repair',6500,'Schade herstellen waar nodig','Een geschikte belagreparatie vult de beschadiging. Na afkoelen werken we de plek vlak af. Diepe schade of schade aan de kant beoordelen we apart.'],
    ['tune',6000,'Kanten verzorgen waar nodig','Een gelijkmatig afgewerkte stalen kant geeft grip en controle. De behandeling hangt af van de staat van je materiaal en het gekozen pakket.'],
    ['wax',7500,'Nieuwe wax in en aan het belag','Het waxijzer verdeelt de hotwax. Bij geschikte belagsoorten wordt een deel in de oppervlaktelaag opgenomen. Het belag is geen spons met grote open gaten.'],
    ['finish',6500,'Afkoelen, overtollige wax weg, structuur vrij','Na afkoelen verwijderen we het overschot en borstelen we het glijvlak. Wax blijft in en aan het belag; een dikke laag bovenop is niet het doel.'],
    ['glide',8000,'Skiën en snowboarden','Sneeuw schuift onder het glijvlak door. Wax helpt het glijgedrag; de ondergrond en sneeuwcondities bepalen mee hoe het materiaal loopt.'],
    ['worn',8000,'De sneeuw neemt kleine hoeveelheden wax mee','Sneeuwcontact slijt de wax aan het oppervlak geleidelijk weg. De kleine amberkleurige sporen maken dat zichtbaar. Wax hoeft daarvoor niet eerst te smelten.'],
    ['impact',7000,'Contact met een steentje','Een harde steen kan het belag openkrassen en de kant beschadigen. De grootte en diepte hangen van de impact af. Wax alleen herstelt dit niet: terug naar de werkbank.']
  ];
  document.querySelectorAll('.wax-storyboard').forEach(story => {
    const canvas=story.querySelector('canvas'), ctx=canvas?.getContext('2d');
    const buttons=[...story.querySelectorAll('[data-wax-select]')], playback=story.querySelector('[data-wax-playback]');
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    let index=Math.max(0,stages.findIndex(s=>s[0]===story.dataset.waxStage)), elapsed=0, playing=false, visible=false, frame=null,last=null;
    const clamp=n=>Math.max(0,Math.min(1,n)), ease=n=>{n=clamp(n);return n*n*(3-2*n);};
    function select(i){index=i;elapsed=0;story.dataset.waxStage=stages[i][0];buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.waxSelect===stages[i][0])));story.querySelector('[data-film-title]').textContent=stages[i][2];story.querySelector('[data-film-copy]').textContent=stages[i][3];story.querySelector('[data-film-counter]').textContent=`${i+1} / ${stages.length}`;draw();}
    function update(){const running=playing&&visible&&!document.hidden;story.dataset.waxRunning=String(running);playback.textContent=playing?'Ⅱ Pauzeren':'▶ Afspelen';playback.setAttribute('aria-label',playing?'Animatie pauzeren':'Animatie afspelen');if(frame!==null){cancelAnimationFrame(frame);frame=null;}last=null;if(running)frame=requestAnimationFrame(tick);else draw();}
    function tick(now){if(last!==null)elapsed+=Math.min(now-last,100);last=now;if(elapsed>=stages[index][1])select((index+1)%stages.length);draw();frame=requestAnimationFrame(tick);}
    function gradient(y,h,colors){const g=ctx.createLinearGradient(0,y,0,y+h);colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g;}
    function path(points,fill,stroke,width=1){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}}
    function line(x,y,x2,y2,color,width=1){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();}
    function label(text,x,y,color='#ccd9df',size=14){const narrow=canvas.getBoundingClientRect().width<600;if(narrow&&text.length>22)return;ctx.font=`500 ${narrow?Math.max(size,32):size}px system-ui,sans-serif`;ctx.fillStyle=color;ctx.fillText(text,x,y);}
    function ellipse(x,y,rx,ry,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();}
    function board(x,y,length,width,kind){ctx.save();ctx.translate(x,y);ctx.transform(1,-.12,.62,.48,0,0);ctx.shadowColor='#0009';ctx.shadowBlur=22;ctx.shadowOffsetY=18;
      ctx.beginPath();ctx.roundRect(0,0,length,width,width/2);ctx.fillStyle=gradient(0,width,['#a4b0b6','#222f36','#080f14','#56636a']);ctx.fill();ctx.shadowBlur=0;ctx.shadowOffsetY=0;
      ctx.beginPath();ctx.roundRect(3,3,length-6,width-8,(width-8)/2);ctx.fillStyle=gradient(0,width,['#4b5a62','#19242b','#0b151c','#3d4b52']);ctx.fill();ctx.strokeStyle='#bdc9ce';ctx.lineWidth=2;ctx.stroke();ctx.save();ctx.clip();
      for(let j=0;j<90;j++){const yy=9+j*(width-18)/90;line(15,yy,length-15,yy,j%4===0?'#99abb514':'#020b1233',.65);}
      const progress=ease(elapsed/stages[index][1]);const tint=index===3?progress:index<3?.12:index===4?1-.6*progress:index===5?.4:index===6?.4-.33*progress:.06;
      ctx.fillStyle=`rgba(234,177,73,${tint*.24})`;ctx.fillRect(0,0,length,width);
      const damage=index===0?1:index===1?1-progress:index===7?ease((progress-.35)*3):0;
      if(damage>0){line(length*.57,width*.25,length*.73,width*.76,`rgba(0,0,0,${damage})`,7);line(length*.57+3,width*.25,length*.73+3,width*.76,`rgba(188,196,198,${damage})`,1);}
      const shine=ctx.createLinearGradient(0,0,length,width);shine.addColorStop(0,'#e7f5ff00');shine.addColorStop(.4,'#e7f5ff03');shine.addColorStop(.48,'#e7f5ff29');shine.addColorStop(.56,'#e7f5ff02');shine.addColorStop(1,'#e7f5ff00');ctx.fillStyle=shine;ctx.fillRect(0,0,length,width);
      ctx.restore();ctx.restore();label(kind,x+length*.4,y+width*.55+24,'#adbdc5',12);
    }
    function binding(x,y){ctx.save();ctx.translate(x,y);ctx.rotate(-.12);path([[-21,-9],[16,-9],[26,10],[-18,14]],'#899da7','#d1dce0',2);path([[-18,-9],[-21,-35],[-9,-39],[1,-10]],'#263b48','#93adbc',2);path([[-13,-7],[12,-9],[19,4],[-11,7]],'#d5ab59');ctx.restore();}
    function tool(x,y,type){ctx.save();ctx.translate(x,y);ctx.rotate(-.08);ctx.shadowColor='#0009';ctx.shadowBlur=12;ctx.shadowOffsetY=10;
      if(type==='iron'){path([[-40,15],[30,15],[49,47],[-58,47]],gradient(15,32,['#e2e8eb','#566974','#dce5e9']),'#bccbd3',2);ctx.fillStyle=gradient(-28,58,['#327798','#143b52']);ctx.beginPath();ctx.roundRect(-33,-24,60,55,9);ctx.fill();ctx.strokeStyle='#a5bdc9';ctx.lineWidth=8;ctx.beginPath();ctx.roundRect(-17,-44,34,32,8);ctx.stroke();}
      else if(type==='brush'){ctx.fillStyle='#be915e';ctx.beginPath();ctx.roundRect(-43,-14,86,33,7);ctx.fill();for(let j=-38;j<40;j+=4)line(j,19,j+6,44,'#c7c1ae',2);}
      else if(type==='cloth'){path([[-49,-17],[29,-28],[53,25],[-31,36]],gradient(-25,62,['#e5e9df','#8da4a6','#dae5e1']),'#b2c6c7');}
      else if(type==='repair'){path([[-8,-60],[7,-60],[9,27],[-7,27]],'#313d46','#8799a6',2);ellipse(0,30,7,5,'#b4a694');}
      else {path([[-65,-10],[52,-10],[65,22],[-52,22]],gradient(-10,32,['#dce4e7','#758c99','#b8c5cc']),'#d4e0e5',1);for(let j=-50;j<40;j+=7)line(j,-5,j+13,17,'#243f5080');}
      ctx.restore();}
    function draw(){if(!ctx)return;ctx.clearRect(0,0,1200,650);const stage=stages[index][0],p=clamp(elapsed/stages[index][1]),q=ease(p),onSnow=index>=5;
      ctx.fillStyle=gradient(0,650,onSnow?['#172c3c','#426475','#d2e0e6']:['#16232b','#263942','#111d25']);ctx.fillRect(0,0,1200,650);
      if(onSnow){path([[0,195],[175,80],[290,170],[480,65],[720,190],[950,85],[1200,180],[1200,350],[0,350]],'#b9ccd5');path([[386,122],[480,65],[544,122],[494,105],[468,117],[456,99]],'#e5eff3');ctx.fillStyle=gradient(225,220,['#e4edf0','#9fbac8']);ctx.fillRect(0,225,1200,245);
        for(let j=0;j<150;j++){const x=((j*83.73-elapsed*.14)%1280+1280)%1280-40,y=250+(j*31.7)%210;line(x,y,x+12+(j%8)*5,y-2,'#fff7',1);}
      }else{ctx.fillStyle=gradient(230,220,['#a27e57','#5b4431']);ctx.fillRect(0,230,1200,220);for(let j=0;j<45;j++)line(0,230+j*5,1200,220+j*5,'#251b1920',1);for(let j=1;j<5;j++)line(j*260,230,j*260+90,450,'#211b1b66',2);}
      label(onSnow?'OP DE PISTE · SNEEUWCONTACT':'IN DE WERKPLAATS · BELAGZIJDE BOVEN',32,34,'#d7e4eb',13);
      label(stages[index][2],48,112,'#e8c987',30);
      board(90,240,840,100,'SKI');board(100,300,840,180,'SNOWBOARD');
      if(onSnow){binding(390,217);binding(655,185);binding(410,302);binding(670,269);}
      const tx=170+q*700,ty=270-(tx-170)*.12;
      if(stage==='clean')tool(tx,ty+18,'cloth');if(stage==='repair')tool(580,250,'repair');if(stage==='tune')tool(tx,ty-15,'file');
      if(stage==='wax'){for(let j=0;j<15;j++)ellipse(180+j*47,294-j*5.7,8,2.5,`rgba(234,191,103,${.8*(j/15>q?1:.2)})`);tool(tx,ty,'iron');}
      if(stage==='finish')tool(tx,ty,p<.52?'file':'brush');
      if(stage==='impact'){const travel=ease(p*1.9),rx=1000-travel*420,ry=355-travel*80;path([[rx-18,ry],[rx-13,ry-24],[rx+6,ry-32],[rx+26,ry-13],[rx+20,ry+5]],gradient(ry-32,40,['#9da4a0','#3d484b']),'#bac1b8',1);if(p>.5)for(let j=0;j<8;j++){const d=(p-.5)*140;ellipse(580-d-j*7,275+d*.4+j*4,2,1.4,'#ccd5d5');}}
      ctx.fillStyle='#101b23';ctx.beginPath();ctx.roundRect(28,424,1144,202,12);ctx.fill();label('UITVERGROOT · OPPERVLAKTELAAG VAN HET BELAG',48,453,'#e8c987',14);
      const left=48,right=1152,top=476,bottom=546;ctx.fillStyle=gradient(top,bottom-top,['#63717a','#33424b','#17262e']);ctx.fillRect(left,top,right-left,bottom-top);
      for(let j=0;j<230;j++){const x=left+(j*47.127)%(right-left),y=top+(j*19.317)%64;line(x,y,x+5,y-1,'#b9c9ce12',.8);}
      const wax=index===3?q:index<3?.08:index===4?1:index===5?.9:index===6?.9-.75*q:.15;
      // Wax is a diffuse tint in the polymer, never giant open pores.
      const tint=ctx.createLinearGradient(0,510,0,546);tint.addColorStop(0,'#e2ad4d00');tint.addColorStop(1,`rgba(236,179,73,${wax*.4})`);ctx.fillStyle=tint;ctx.fillRect(left,510,right-left,36);
      const layer=index===3?1+q*9:index===4?10*(1-q)+1:1;line(left,bottom,right,bottom,`rgba(245,199,102,${.12+wax*.75})`,layer);
      const scar=index===0?1:index===1?1-q:index===7?ease((p-.45)*4):0;
      if(scar>0)path([[605,546],[630,546-30*scar],[660,546]],'#091218','#89989e',1);
      label('Belag',65,499,'#d3dce0',13);label('Amber = wax, zichtbaar gemaakt',850,499,'#ddc286',13);
      if(onSnow){ctx.fillStyle=gradient(554,50,['#e0ebee','#8eacbb']);ctx.fillRect(left,558,right-left,45);for(let j=0;j<42;j++){const x=left+((j*37-elapsed*.06)%(right-left)+(right-left))%(right-left);path([[x-12,574],[x,548+(j%4)*2],[x+15,577]],j%2?'#f0f7f8':'#bfd2dc');}
        if(stage==='worn')for(let j=0;j<22;j++){const t=((elapsed/1100+j*.173)%1),x=left+((j*79-t*90)%(right-left)+(right-left))%(right-left);ellipse(x,550+t*42,1.5,1.3,`rgba(241,192,93,${(1-t)*.8})`);}
        if(stage==='impact'&&p<.65){const x=1120-ease(p/.65)*490;path([[x-20,575],[x-3,531],[x+19,554],[x+24,579]],'#69797e','#b9c6c9');}
        label(stage==='worn'?'Microscopische waxslijtage door sneeuwcontact':stage==='impact'?'Steen kan door de waxlaag heen het belag beschadigen':'Sneeuw beweegt langs het glijvlak',65,616,'#b7c9d4',12);
      }else{
        if(stage==='wax'){const x=left+q*(right-left);ctx.fillStyle=gradient(461,22,['#c8d3d8','#627b89']);ctx.fillRect(x-55,461,110,15);label('Warmte helpt wax verdelen en opnemen',65,590,'#c4d2d9',14);}
        if(stage==='finish'){const x=left+q*(right-left);line(x,503,x-8,548,'#cedde3',5);for(let j=0;j<12;j++)ellipse(x-15-j*3,554+(j%4)*5,3,1.5,'#d8b15e');label('Overtollige wax verwijderen · structuur vrijmaken',65,590,'#c4d2d9',14);}
        if(stage==='clean'){const x=left+q*(right-left);ctx.fillStyle='#c1d9d366';ctx.fillRect(x-65,536,130,16);label('Vuil en waxresten verwijderen',65,590,'#c4d2d9',14);}
        if(stage==='repair')label('Reparatiemateriaal vult schade · daarna vlak afwerken',65,590,'#c4d2d9',14);
        if(stage==='tune'){ctx.fillStyle=gradient(476,70,['#dce7eb','#738995','#d1dce0']);ctx.fillRect(right-70,476,70,70);tool(right-27,510,'file');label('Stalen kant · verfijnde, gelijkmatige afwerking',65,590,'#c4d2d9',14);}
      }
    }
    buttons.forEach(b=>b.addEventListener('click',()=>{playing=false;select(stages.findIndex(s=>s[0]===b.dataset.waxSelect));update();}));
    playback.addEventListener('click',()=>{playing=!playing;update();});motion.addEventListener('change',()=>{playing=false;update();});document.addEventListener('visibilitychange',update);
    if('IntersectionObserver' in window)new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;update();},{threshold:.08}).observe(canvas);else visible=true;
    playback.hidden=false;select(index);update();
  });
})();
