// Integración del editor A4 con audio, marcas y dictado. Solo datos ficticios.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const web=path.resolve(__dirname,'../web'), guardados=new Map();
const {archivoWeb}=require('./web_pruebas.cjs');
const configuracion=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../configuracion.ejemplo.json'),'utf8'));
const pagina=configuracion.pagina;
const palabras=['Hallazgo','dudoso','de','prueba.'].map((p,i)=>({p:p+' ',n:p.toLowerCase().replace('.',''),ini:i*.4,fin:(i+1)*.4,conf:1}));
const lineas=[{segs:[{t:'Informe ficticio'}]}, {segs:[{t:''}]},
  {segs:[{t:'Hallazgo '},{t:'dudoso',tipo:'dudoso',motivo:'Verificar el dictado ficticio',seg:.4},{t:' de prueba.'}]},
  {segs:[{t:'Cierre ficticio.'}]}];
function crearWav(segundos,sr=16000){
  const b=Buffer.alloc(44+sr*2*segundos);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(sr,24);b.writeUInt32LE(sr*2,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
  return b;
}
const wavs={'caso-uno':crearWav(10),'caso-dos':crearWav(25),'caso-tres':crearWav(222,8000)};
const durs={'caso-uno':10,'caso-dos':25,'caso-tres':222};
const server=http.createServer((req,res)=>{
  if(req.url.startsWith('/audio/')){
    const nombre=decodeURIComponent(req.url.slice(7));
    const wav=wavs[nombre]||wavs['caso-uno'];
    res.setHeader('Content-Type','audio/wav');res.setHeader('Accept-Ranges','bytes');
    const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');
    if(range){
      const inicio=+range[1],fin=range[2]?Math.min(+range[2],wav.length-1):wav.length-1;
      res.statusCode=206;res.setHeader('Content-Range',`bytes ${inicio}-${fin}/${wav.length}`);
      res.setHeader('Content-Length',fin-inicio+1);res.end(wav.subarray(inicio,fin+1));
    }else{res.setHeader('Content-Length',wav.length);res.end(wav);}return;
  }
  const [tipo,cuerpo]=archivoWeb(req.url);
  res.setHeader('Content-Type',tipo);res.end(cuerpo);
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),errores=[];
    page.on('pageerror',e=>errores.push(e.message));
    await page.route('**/api/**',async route=>{
      const req=route.request(),u=new URL(req.url()),d=req.postDataJSON(),nombre=d?.nombre||u.searchParams.get('nombre');let r={ok:true};
      if(u.pathname==='/api/casos')r={casos:[],ollama:true,ia_estado:'ok'};
      if(u.pathname==='/api/mi_pc')r={pc:'Servidor',remoto:false,medico:''};
      if(u.pathname==='/api/medicos')r={medicos:[]};
      if(u.pathname==='/api/formato')r={palabras_titulo:['rx'],negrita_titulos:true,prefijos:[],exactas:[]};
      if(u.pathname==='/api/caso')r={nombre,titulo:nombre,paciente:'Caso ficticio',dur:nombre==='caso-tres'?222:null,palabras,lineas,omisiones:[],omisiones_ok:[],estudios_nuevos:[],borrador:guardados.get(nombre)?.html||null};
      if(u.pathname==='/api/onda')r={dur:durs[nombre]||10,picos:Array(1600).fill(25)};
      if(u.pathname==='/api/vista_previa')r={pagina,fuente:'Tahoma',tamano:12,encabezado:configuracion.lineas_vacias_para_encabezado,parrafos:d.texto.split('\n').map(t=>{
        if(!t)return null;const f=guardados.get(nombre)?.formato?.parrafos.find(p=>p.t===t);return {t,b:false,a0:'',a:f?.a||'',r:f?.r||null};
      })};
      if(u.pathname==='/api/borrador')guardados.set(nombre,{...guardados.get(nombre),html:d.html});
      if(u.pathname==='/api/formato_caso')guardados.set(nombre,{...guardados.get(nombre),formato:d.formato});
      await route.fulfill({json:r});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>typeof FMT!=='undefined');
    await page.evaluate(()=>abrirCaso2('caso-uno'));
    await page.waitForFunction(()=>audio.readyState>=2);
    // La duración total del audio se ve al abrir el estudio, antes de pulsar Play (#77).
    assert(await page.evaluate(()=>audio.paused));
    assert.equal(await page.locator('#tiempo').textContent(),'0:00 / 0:10');
    const ondaCache = await page.evaluate(async()=>{
      const original=pintarFondoOnda;let dibujos=0;
      pintarFondoOnda=(...args)=>{dibujos++;return original(...args);};
      dibujarOnda(true);for(let i=0;i<60;i++)dibujarOnda(false);
      const estable=dibujos;
      editor.firstElementChild.dataset.pruebaOnda='cambio';await Promise.resolve();dibujarOnda(false);
      const invalidada=dibujos;pintarFondoOnda=original;
      // Simular una descarga tardía: al liberar, no debe repoblar buffers de un caso cerrado.
      const fetchOriginal=window.fetch;let abortada=false;
      window.fetch=(url,op)=>new Promise((resolve,reject)=>op.signal.addEventListener('abort',()=>{abortada=true;reject(new Error('cancelada ficticia'));}));
      const pendiente=bufferScrub();liberarScrub();await pendiente;window.fetch=fetchOriginal;
      return {estable,invalidada,abortada,libre:scrub.buf===null && scrub.rev===null && scrub.cargando===null};
    });
    assert.equal(ondaCache.estable,2);assert.equal(ondaCache.invalidada,4);
    assert(ondaCache.abortada && ondaCache.libre);
    const buffers = await page.evaluate(async()=>{
      const b=await bufferScrub(), sinReversa=scrub.rev===null;
      if(!b) return {decodificado:false};
      granoScrub(.5,.4);
      const reversa=scrub.rev?.length===b.length;
      liberarScrub();return {decodificado:true,sinReversa,reversa,libre:scrub.buf===null && scrub.rev===null};
    });
    assert.deepEqual(buffers,{decodificado:true,sinReversa:true,reversa:true,libre:true});
    assert(await page.locator('#vp').evaluate(e=>e.classList.contains('integrado')&&!e.classList.contains('ampliado')));
    assert(await page.locator('.player').isVisible());assert(await page.locator('#dictado').isVisible());assert(await page.locator('#ondaCaja').isVisible());
    assert.equal(await page.locator('#vpHojas mark.m-dudoso').count(),1);
    // Margen superior de 2,5 cm sin renglones reservados en la revisión integrada.
    assert.equal(await page.locator('.vp-enc').count(),0);
    assert(Math.abs(await page.locator('.vp-pag').first().evaluate(e=>parseFloat(getComputedStyle(e).paddingTop))-2.5*96/2.54)<0.1);
    // Atajos de Word en español: Ctrl+S subraya; Q/T/D/J alinean el párrafo.
    await page.evaluate(()=>restaurarSel({a:{k:2,o:0},b:{k:2,o:8}}));
    await page.keyboard.press('Control+s');assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.u)));
    await page.keyboard.press('Control+s');assert(await page.evaluate(()=>VP.parrafos[2].r.every(r=>!r.u)));
    for(const [tecla,alineacion] of [['q','left'],['t','center'],['d','right'],['j','justify']]){
      await page.keyboard.press('Control+'+tecla);assert.equal(await page.evaluate(()=>VP.parrafos[2].a),alineacion);
    }
    assert.equal(await page.locator('#vpMenu [data-al] svg').count(),4);
    assert(await page.locator('#vpMenu [data-al]').evaluateAll(bs=>bs.every(b=>!b.textContent.trim()&&b.title&&b.getAttribute('aria-label'))));
    // Las dos paletas ofrecen los mismos doce colores, sin abrir el selector del sistema.
    for(const id of ['vpColoresPredeterminados','vpMenuColores']){
      assert.equal(await page.locator('#'+id+' button').count(),12);
      for(const color of ['#FF0000','#FFFF00','#0070C0','#000000']) assert.equal(await page.locator('#'+id+` [data-c="${color}"]`).count(),1);
    }
    await page.locator('#vpHojas p[data-k="2"]').click({button:'right'});
    await page.locator('#vpMenuColores [data-c="#FF0000"]').click();
    assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.c==='#FF0000')));
    // Junto al audio, las herramientas de formato arrancan ocultas; el botón «Formato» las muestra.
    assert(await page.locator('#vpFmt').isHidden());assert.equal(await page.locator('#vpAlternarFormato').getAttribute('aria-expanded'),'false');
    await page.locator('#vpAlternarFormato').click();assert(await page.locator('#vpFmt').isVisible());
    await page.locator('#vpColorBtn').click();await page.locator('#vpColoresPredeterminados [data-c="#0070C0"]').click();
    assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.c==='#0070C0')));
    const doc=await page.locator('#vp').boundingBox(),dict=await page.locator('.dict').boundingBox();assert(doc.x+doc.width<=dict.x);
    await page.locator('#vpCerrar').click();assert(await page.locator('#vp').evaluate(e=>e.classList.contains('ampliado')));
    await page.locator('#vpCerrar').click();assert(await page.locator('#vp').evaluate(e=>!e.classList.contains('ampliado')));
    // Reproducción desde las hojas y cambio de presentación sin pausar el audio.
    await page.evaluate(()=>restaurarSel({a:{k:2,o:0},b:{k:2,o:0}}));await page.keyboard.press('F5');
    await page.waitForFunction(()=>!audio.paused);await page.keyboard.press('F9');
    assert(await page.locator('#vp').evaluate(e=>e.classList.contains('ampliado')));assert(await page.evaluate(()=>!audio.paused));
    await page.keyboard.press('Escape');assert(await page.locator('.player').isVisible());assert(await page.evaluate(()=>!audio.paused));
    await page.keyboard.press('F5');assert(await page.evaluate(()=>audio.paused));
    // Saltos y velocidad desde el editor, sin modificar su texto.
    await page.evaluate(()=>{window.llamadasAtajos=[];window.playOriginal=bPlay.onclick;window.siguienteOriginal=siguiente;bPlay.onclick=()=>llamadasAtajos.push('play');siguiente=()=>llamadasAtajos.push('marca');});
    await page.keyboard.press('Control+Space');
    await page.keyboard.press('Shift+F2');
    assert.deepEqual(await page.evaluate(()=>llamadasAtajos),[]);
    await page.keyboard.press('F5');await page.keyboard.press('F2');
    assert.deepEqual(await page.evaluate(()=>llamadasAtajos),['play','marca']);
    await page.evaluate(()=>{bPlay.onclick=playOriginal;siguiente=siguienteOriginal;});
    await page.evaluate(()=>new Promise(r=>{audio.addEventListener('seeked',r,{once:true});audio.currentTime=5;}));
    await page.keyboard.press('F6');assert.equal(await page.evaluate(()=>audio.currentTime),2);
    await page.keyboard.press('F7');assert.equal(await page.evaluate(()=>audio.currentTime),5);
    await page.keyboard.press('F3');assert.equal(await page.evaluate(()=>audio.playbackRate),0.75);
    await page.keyboard.press('F4');assert.equal(await page.evaluate(()=>audio.playbackRate),1);
    for(let i=0;i<15;i++)await page.keyboard.press('F3');
    assert.equal(await page.evaluate(()=>audio.playbackRate),0.25);
    for(let i=0;i<15;i++)await page.keyboard.press('F4');
    assert.equal(await page.evaluate(()=>audio.playbackRate),2.5);
    assert.equal(await page.evaluate(()=>leerLS('velUltima')),'2.5');
    // Cursor -> tramo del dictado, y audio -> línea del documento sin barra lateral superpuesta (#74).
    await page.evaluate(()=>{restaurarSel({a:{k:2,o:3},b:{k:2,o:3}});seguirCursor();marcarLineaSonando(1);});
    assert(await page.locator('#dictado .eco').count()>0);assert(await page.locator('#vpHojas p.sonando').count()>0);
    const barrasLaterales = await page.evaluate(() => {
      const vp = getComputedStyle(document.querySelector('#vpHojas p.sonando'));
      const ln = document.querySelector('#editor .ln.sonando');
      const edSon = getComputedStyle(ln);
      const prov = document.createElement('div');
      prov.className = 'ln l-plantilla';
      editor.appendChild(prov);
      const edPl = getComputedStyle(prov);
      const pl = {borde: edPl.borderLeftWidth, margen: edPl.marginLeft, sombra: edPl.boxShadow};
      prov.className = 'ln l-verificar';
      const edVf = getComputedStyle(prov);
      const vf = {borde: edVf.borderLeftWidth, margen: edVf.marginLeft, sombra: edVf.boxShadow};
      prov.remove();
      return {
        vp: {borde: vp.borderLeftWidth, sombra: vp.boxShadow},
        edSon: {borde: edSon.borderLeftWidth, margen: edSon.marginLeft, sombra: edSon.boxShadow},
        pl, vf
      };
    });
    assert.deepEqual(barrasLaterales.vp, {borde: '0px', sombra: 'none'});
    assert.deepEqual(barrasLaterales.edSon, {borde: '0px', margen: '0px', sombra: 'none'});
    assert.deepEqual(barrasLaterales.pl, {borde: '0px', margen: '0px', sombra: 'none'});
    assert.equal(barrasLaterales.vf.borde, '0px');
    assert.equal(barrasLaterales.vf.margen, '0px');
    assert(!barrasLaterales.vf.sombra.includes('3px 0px'));
    await page.evaluate(()=>audio.pause());
    await page.locator('#bSig').click();
    assert(await page.evaluate(()=>audio.paused && Math.abs(audio.currentTime-.4)<.01));
    // F2 selecciona una marca en la hoja visible; F10 la resuelve en ambos modelos.
    await page.keyboard.press('F2');assert.equal(await page.evaluate(()=>getSelection().toString()),'dudoso');
    await page.waitForFunction(()=>document.querySelector('#explica').style.display==='block');
    assert(await page.evaluate(()=>audio.paused && Math.abs(audio.currentTime-.4)<.01));
    const pasaje=await page.evaluate(()=>selVp());
    await page.keyboard.press('F10');assert.equal(await page.locator('#vpHojas mark').count(),0);assert.equal(await page.locator('#editor mark').count(),0);
    await page.evaluate(()=>audio.pause());
    assert.deepEqual(await page.evaluate(()=>selVp()),pasaje);
    // Formato por clic derecho y escritura directa mientras el reproductor sigue disponible.
    await page.evaluate(()=>restaurarSel({a:{k:2,o:0},b:{k:2,o:8}}));
    await page.locator('#vpHojas p[data-k="2"]').click({button:'right'});await page.locator('#vpMenu [data-cmd=bold]').click();
    assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.b)));
    assert(await page.locator('#vpMenu').isVisible());
    assert.equal(await page.evaluate(()=>getSelection().toString()),'Hallazgo');
    await page.locator('#vpMenu [data-cmd=italic]').click();
    await page.locator('#vpMenuColores [data-c="#FF0000"]').click();
    await page.locator('#vpMenuFuente').selectOption('Arial');
    await page.locator('#vpMenuTamano').fill('16');
    await page.locator('#vpMenuTamano').dispatchEvent('change');
    assert(await page.locator('#vpMenu').isVisible());
    assert.equal(await page.evaluate(()=>getSelection().toString()),'Hallazgo');
    assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.b&&r.i&&r.c==='#FF0000'&&r.f==='Arial'&&r.s===16)));
    await page.keyboard.press('Escape');assert(await page.locator('#vpMenu').isVisible());
    // Portapapeles real con permisos limitados al origen local de la prueba.
    await page.context().grantPermissions(['clipboard-read','clipboard-write']);
    await page.locator('#vpMenuCopiar').click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Hallazgo');
    assert(await page.locator('#vpMenu').isVisible());
    await page.evaluate(()=>navigator.clipboard.writeText('Pegado ficticio'));
    await page.locator('#vpMenuPegar').click();
    await page.waitForFunction(()=>VP.parrafos[2].t.startsWith('Pegado ficticio'));
    assert(await page.locator('#vpMenu').isVisible());
    await page.evaluate(()=>deshacerFmt(true));
    await page.locator('#vpMenuLimpiar').click();
    assert(await page.locator('#vpMenu').isVisible());
    await page.evaluate(()=>deshacerFmt(true));
    await page.locator('#bPlay').click();assert(await page.locator('#vpMenu').isHidden());
    await page.evaluate(()=>audio.pause());
    await page.evaluate(()=>restaurarSel({a:{k:3,o:0},b:{k:3,o:0}}));await page.keyboard.type('Nuevo ');
    assert(await page.evaluate(()=>textoFinal().includes('Nuevo Cierre ficticio.')));
    await page.locator('#bPlay').focus();
    await page.locator('#bCopiar').click();
    await page.waitForFunction(async()=>(await navigator.clipboard.readText()).includes('Nuevo Cierre ficticio.'));
    const htmlCopiado=await page.evaluate(async()=> (await (await navigator.clipboard.read())[0].getType('text/html')).text());
    assert.match(htmlCopiado,/Hallazgo/);assert.match(htmlCopiado,/<b>/i);
    // Las autocorrecciones de Word siguen insertando texto y formato en las hojas.
    await page.evaluate(()=>{ponerAutocorreccion({entradas:[{g:'PRUEBA',p:[{t:'Texto expandido',r:[{t:'Texto expandido',i:1}]}]}]});restaurarSel({a:{k:3,o:0},b:{k:3,o:0}});});
    await page.keyboard.type('PRUEBA ');
    assert(await page.evaluate(()=>VP.parrafos[3].t.startsWith('Texto expandido ')));
    assert(await page.evaluate(()=>VP.parrafos[3].r.some(r=>r.i)));
    await page.evaluate(()=>guardarFormato(true));
    // Cambiar de caso no pierde el formato, actualiza la duración antes de Play y vuelve a abrirse integrado, sin F9.
    await page.evaluate(()=>abrirCaso2('caso-dos'));
    await page.waitForFunction(()=>audio.readyState>=2 && Math.abs(audio.duration-25)<0.2);
    assert(await page.evaluate(()=>audio.paused));
    assert.equal(await page.locator('#tiempo').textContent(),'0:00 / 0:25');
    await page.evaluate(()=>abrirCaso2('caso-tres'));
    await page.waitForFunction(()=>audio.readyState>=2 && Math.abs(audio.duration-222)<0.2);
    assert(await page.evaluate(()=>audio.paused));
    assert.equal(await page.locator('#tiempo').textContent(),'0:00 / 3:42');
    await page.evaluate(()=>abrirCaso2('caso-uno'));
    await page.waitForFunction(()=>audio.readyState>=2 && Math.abs(audio.duration-10)<0.2);
    assert.equal(await page.locator('#tiempo').textContent(),'0:00 / 0:10');
    assert(await page.evaluate(()=>VP.parrafos[2].r.some(r=>r.b)));
    assert(await page.evaluate(()=>textoFinal().includes('Texto expandido')));
    assert(await page.locator('#vp').evaluate(e=>!e.classList.contains('ampliado')));
    // Pegar desde Word sobre un título centrado y en negrita conserva el origen,
    // incluidos párrafos vacíos, espacios, tabulaciones y estilos mixtos.
    const original=await page.evaluate(()=>JSON.stringify(VP.parrafos));
    const htmlWord=`<html><head><style>p.MsoNormal {font-family:Calibri;font-size:11pt;text-align:left;font-weight:normal} p.Titulo {text-align:center;font-weight:bold}</style></head><body>
      <p class="MsoNormal Titulo">Título externo</p>
      <p class="MsoNormal">Texto <b>en negrita</b> y <i><u>cursiva subrayada</u></i>.</p>
      <p class="MsoNormal"><br></p>
      <p class="MsoNormal" style="text-align:right;color:#0070C0">Final&nbsp;  con\ttabulación.</p></body></html>`;
    await page.evaluate(html=>{
      restaurarSel({a:{k:0,o:0},b:{k:0,o:VP.parrafos[0].t.length}});
      cambiarFormato(alinearParrafos('center')); cambiarFormato(estilo('bold',true));
      window.modeloAntesPegado=JSON.stringify(VP.parrafos);
      const datos=new DataTransfer();datos.setData('text/html',html);datos.setData('text/plain','Título externo\nTexto en negrita y cursiva subrayada.\n\nFinal\u00a0  con\ttabulación.');
      document.querySelector('#vpHojas .vp-ed').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:datos}));
    },htmlWord);
    const pegados=await page.evaluate(()=>copiaWord(VP.parrafos.slice(0,4)));
    assert.equal(pegados[0].a,'center');assert(pegados[0].r.every(r=>r.b));
    assert.equal(pegados[1].t,'Texto en negrita y cursiva subrayada.');assert.equal(pegados[1].a,'left');
    assert(pegados[1].r.some(r=>r.t==='Texto '&&!r.b));assert(pegados[1].r.some(r=>r.t==='en negrita'&&r.b));
    assert(pegados[1].r.some(r=>r.i&&r.u));assert(pegados[1].r.every(r=>r.f==='Calibri'&&r.s===11));
    assert.equal(pegados[2].t,'');assert.equal(pegados[3].t,'Final\u00a0  con\ttabulación.');assert.equal(pegados[3].a,'right');
    assert(pegados[3].r.every(r=>r.c==='#0070C0'));
    await page.evaluate(()=>guardarFormato(true));
    assert(guardados.get('caso-uno').formato.parrafos.some(p=>p.t==='Texto en negrita y cursiva subrayada.'&&p.a==='left'&&p.r.some(r=>!r.b)));
    await page.evaluate(()=>deshacerFmt(true));assert.equal(await page.evaluate(()=>JSON.stringify(VP.parrafos)),await page.evaluate(()=>modeloAntesPegado));
    // El menú contextual lee HTML real del portapapeles, además del texto plano.
    await page.evaluate(html=>navigator.clipboard.write([new ClipboardItem({
      'text/html':new Blob([html],{type:'text/html'}),
      'text/plain':new Blob(['Título externo\nTexto en negrita y cursiva subrayada.\n\nFinal\u00a0  con\ttabulación.'],{type:'text/plain'})
    })]),htmlWord);
    await page.locator('#vpHojas p[data-k="0"]').first().click({button:'right'});
    await page.locator('#vpMenuPegar').click();
    await page.waitForFunction(()=>VP.parrafos[0].t==='Título externo');
    assert.equal(await page.evaluate(()=>VP.parrafos[1].a),'left');
    assert(await page.evaluate(()=>VP.parrafos[1].r.some(r=>r.b)&&VP.parrafos[1].r.some(r=>!r.b)));
    await page.evaluate(()=>{cerrarMenuWord();deshacerFmt(true);});
    // Texto sin HTML también evita heredar el formato del título de destino.
    await page.evaluate(()=>pegarWord('', 'Texto plano\nSegundo párrafo'));
    assert(await page.evaluate(()=>VP.parrafos.slice(0,2).every(p=>p.a==='left'&&p.r.every(r=>!r.b))));
    await page.evaluate(()=>{deshacerFmt(true);deshacerFmt(true);deshacerFmt(true);});
    assert.equal(await page.evaluate(()=>JSON.stringify(VP.parrafos)),original);
    // El HTML externo no puede ejecutar acciones ni agregar elementos ajenos al texto.
    assert.equal(await page.evaluate(()=>interpretarPegadoWord('<p onclick="window.pegadoInseguro=1">Seguro<script>window.pegadoInseguro=1</script><img src=x onerror="window.pegadoInseguro=1"></p>','Seguro')[0].t),'Seguro');
    assert.equal(await page.evaluate(()=>window.pegadoInseguro),undefined);
    // Editor integrado: formato, lupa (tamaño de la vista) y «Ampliar» en una sola franja angosta; el título queda para
    // la vista ampliada. Ocultar las herramientas libera esa fila y se recuerda. Audio y vista ampliada siguen disponibles.
    assert(await page.locator('#vpFmt').isVisible());assert(await page.locator('#vpTit').isHidden());
    assert(await page.locator('#vpFmtEstado').isHidden());assert(await page.locator('.player').isVisible());
    const franja=await page.evaluate(()=>[$('#vpFmt').getBoundingClientRect().top,$('.vp-lupa').getBoundingClientRect().top,$('#vpCerrar').getBoundingClientRect().top]);
    assert(Math.abs(franja[0]-franja[1])<8&&Math.abs(franja[0]-franja[2])<8,'formato, lupa y Ampliar en la misma franja');
    const altura=await page.locator('#vpHojas').evaluate(e=>e.clientHeight);
    await page.locator('#vpAlternarFormato').click();assert(await page.locator('#vpFmt').isHidden());
    assert.equal(await page.locator('#vpAlternarFormato').getAttribute('aria-expanded'),'false');
    assert(await page.locator('#vpHojas').evaluate((e,a)=>e.clientHeight>a,altura));assert(await page.locator('.vp-lupa').isVisible());
    await page.evaluate(()=>mostrarEstadoFmt('No se pudo guardar: prueba'));assert(await page.locator('#vpFmtEstado').isVisible());
    await page.evaluate(()=>mostrarEstadoFmt());assert(await page.locator('#vpFmt').isHidden());
    await page.keyboard.press('F9');assert(await page.locator('#vpFmt').isVisible());assert(await page.locator('#vpTit').isVisible());
    await page.keyboard.press('Escape');assert(await page.locator('#vpFmt').isHidden());assert(await page.locator('#vpTit').isHidden());
    await page.evaluate(()=>abrirCaso2('caso-dos'));assert(await page.locator('#vpFmt').isHidden());
    await page.locator('#vpAlternarFormato').click();assert(await page.locator('#vpFmt').isVisible());
    // «Todas bien»: da por buenas todas las marcas pendientes, con confirmación; sin marcas queda deshabilitado.
    await page.evaluate(()=>{(editor.querySelector('.ln')||editor).insertAdjacentHTML('beforeend',' <mark class="m-dudoso">a</mark> <mark class="m-numero">b</mark>');actualizarPend();});
    assert(await page.locator('#bAcepTodas').isEnabled());
    await page.locator('#bAcepTodas').click();await page.click('#cfSi');
    await page.waitForFunction(()=>!marcasPend().length);assert(await page.locator('#bAcepTodas').isDisabled());
    assert(await page.locator('#bCerrar').isVisible());
    await page.screenshot({path:path.join(__dirname,'revision_word_resultado.png'),fullPage:true});
    assert.deepEqual(errores,[]);
    // Configuración, conflictos, ayudas, persistencia y restablecimiento de atajos.
    await page.locator('#bConfig').click();await page.locator('#tab-teclado').click();
    assert.equal(await page.locator('#atajo-play').inputValue(),'F5');
    await page.locator('#atajo-play').selectOption('F6');
    assert.equal(await page.locator('#atajo-play').inputValue(),'F5');
    await page.locator('#atajo-play').selectOption('F8');
    assert.equal(await page.locator('#bPlay').getAttribute('aria-keyshortcuts'),'F8');
    assert(await page.locator('[data-atajo=play]').evaluateAll(es=>es.every(e=>e.textContent==='F8')));
    const velocidad=await page.evaluate(()=>audio.playbackRate);
    await page.keyboard.press('F3');assert.equal(await page.evaluate(()=>audio.playbackRate),velocidad);
    await page.locator('#cfgListo').click();
    await page.keyboard.press('F8');await page.waitForFunction(()=>!audio.paused);
    await page.keyboard.press('F8');assert(await page.evaluate(()=>audio.paused));
    await page.reload();await page.waitForFunction(()=>typeof FMT!=='undefined');
    assert.equal(await page.evaluate(()=>atajos.play),'F8');
    await page.locator('#bConfig').click();await page.locator('#tab-teclado').click();
    await page.locator('#cfgAtajosRestablecer').click();
    assert.equal(await page.locator('#atajo-play').inputValue(),'F5');
    await page.locator('#cfgListo').click();
    await page.evaluate(()=>abrirCaso2('edicion'));
    await page.evaluate(()=>{
      editor.lastElementChild.innerHTML='<mark class="m-dudoso">Cierre</mark> ficticio.';
      refrescarMarcasWord();
    });
    await page.keyboard.press('F2');
    const posicionInicial=await page.evaluate(()=>selVp());
    await page.locator('#bAcep').click();
    assert.equal(await page.evaluate(()=>marcasPend().length),1);
    assert.deepEqual(await page.evaluate(()=>selVp()),posicionInicial);
    await page.keyboard.press('F2');
    assert.equal(await page.evaluate(()=>getSelection().toString()),'Cierre');
    await page.evaluate(()=>{
      restaurarSel({a:{k:3,o:3},b:{k:3,o:3}});
      cambiarFormato(alinearParrafos('center'));
    });
    await page.keyboard.type('XY');
    await page.keyboard.press('Backspace');
    await page.evaluate(()=>pegarWord('', 'Z'));
    assert.deepEqual(await page.evaluate(()=>selVp().a),{k:3,o:5});
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(()=>selVp().a),{k:4,o:0});
    await page.evaluate(()=>cerrarCaso(true));
    await page.evaluate(()=>abrirCaso2('edicion'));
    assert.deepEqual(await page.evaluate(()=>VP.parrafos.slice(3).map(p=>[p.t,p.a])),[['CieXZ','center'],['rre ficticio.','center']]);
    await page.evaluate(()=>cerrarCaso(true));
    await page.waitForFunction(()=>$('#tiempo').textContent==='0:00 / 0:00');
    assert.deepEqual(errores,[]);
    console.log('OK: atajos configurables, saltos, velocidad y límites, persistencia, menú sin cierre, selección, copiar/pegar, editor y audio.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
