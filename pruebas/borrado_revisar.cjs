// Prueba del borrado en bloque de estudios «para revisar» (issue #82). Solo casos ficticios.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('node:http'), assert = require('node:assert/strict');
const {archivoWeb} = require('./web_pruebas.cjs');

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/audio/')) { res.statusCode = 404; res.end(); return; }
  const [tipo, cuerpo] = archivoWeb(req.url);
  res.setHeader('Content-Type', tipo);
  res.end(cuerpo);
});

const caso = (nombre, paciente, estado, extra = {}) => ({
  nombre, titulo: nombre, paciente, estado, fecha: 1793800000, origen: 'Servidor',
  marcas: 1, puede_borrar: true, bloqueado_por: null, estudios: 'Eco abdominal', medico: '', ...extra
});

setTimeout(() => { console.error('La prueba de borrado en bloque tardó demasiado.'); process.exit(1); }, 90000).unref();

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}}), errores = [];
    page.on('pageerror', e => errores.push(e.message));

    let mi = {pc: 'Servidor', remoto: false, medico: ''};
    let casos = [
      caso('rev-1', 'Paciente Uno', 'listo'),
      caso('rev-2', 'Paciente Dos', 'listo'),
      caso('rev-bloq', 'Paciente Bloqueado', 'listo', {bloqueado_por: 'info-02'}),
      caso('rev-ajeno', 'Paciente Ajeno', 'listo', {origen: 'info-02', puede_borrar: false}),
      caso('ya-rev', 'Paciente Guardado', 'revisado'),
      caso('con-err', 'Paciente Error', 'error', {msg: 'fallo ficticio'})
    ];
    const pedidosBorrar = [];

    await page.route('**/api/**', async route => {
      const req = route.request(), u = new URL(req.url());
      let r = {ok: true};
      if (u.pathname === '/api/casos') r = {casos, ollama: true, ia_estado: 'ok'};
      if (u.pathname === '/api/mi_pc') r = mi;
      if (u.pathname === '/api/medicos') r = {medicos: []};
      if (u.pathname === '/api/formato') r = {palabras_titulo: [], prefijos: [], exactas: []};
      if (u.pathname === '/api/borrar') {
        const d = req.postDataJSON();
        pedidosBorrar.push(d);
        // Simula carrera: rev-2 fue revisado antes de confirmar, rev-1 se borra.
        casos = casos.filter(c => c.nombre !== 'rev-1');
        casos = casos.map(c => c.nombre === 'rev-2' ? {...c, estado: 'revisado'} : c);
        r = {ok: true, borrados: ['rev-1'], fallidos: [{nombre: 'rev-2', error: 'Ya fue revisado y guardado.'}]};
      }
      await route.fulfill({json: r});
    });

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => !document.querySelector('#bLimpiarRevisar').hidden);

    // 1) Botón muestra solo los 2 estudios en «para revisar» elegibles (excluye bloqueado, sin permiso y otras etiquetas).
    assert.equal(await page.locator('#bLimpiarRevisar').textContent(), 'Borrar «para revisar» · 2');
    assert.equal(await page.locator('#bLimpiar').textContent(), 'Borrar revisados · 1');

    // 2) Al hacer clic muestra cantidad y lista; cancelar conserva todos los estudios sin llamar a /api/borrar.
    await page.locator('#bLimpiarRevisar').click();
    await page.waitForSelector('#confirma.abierto');
    assert.equal(await page.locator('#cfTit').textContent(), 'Borrar 2 estudios para revisar');
    const textoModal = await page.locator('#cfTxt').textContent();
    assert(textoModal.includes('2 estudios'));
    assert(textoModal.includes('Paciente Uno') && textoModal.includes('Paciente Dos'));
    assert(!textoModal.includes('Paciente Guardado') && !textoModal.includes('Paciente Bloqueado'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'cfNo');
    await page.locator('#cfNo').click();
    await page.waitForFunction(() => !document.querySelector('#confirma').classList.contains('abierto'));
    assert.equal(pedidosBorrar.length, 0);
    assert.equal(await page.locator('#casos li').count(), 6);

    // 3) Al confirmar envía solo_estado='listo' y respeta el resultado parcial del servidor.
    await page.locator('#bLimpiarRevisar').click();
    await page.waitForSelector('#confirma.abierto');
    await page.locator('#cfSi').click();
    await page.waitForFunction(() => document.querySelector('#bLimpiarRevisar').hidden);
    assert.equal(pedidosBorrar.length, 1);
    assert.deepEqual(pedidosBorrar[0], {nombres: ['rev-1', 'rev-2'], solo_estado: 'listo'});
    const aviso = await page.locator('#toastTxt').textContent();
    assert(aviso.includes('Se borró 1 informe.') && aviso.includes('Ya fue revisado y guardado.'));
    // Se conservan los estudios con otras etiquetas, el bloqueado, el sin permiso y el que cambió a revisado.
    const restantes = await page.locator('#casos li').evaluateAll(ls => ls.map(li => li.dataset.n));
    assert.deepEqual(restantes, ['rev-2', 'rev-bloq', 'rev-ajeno', 'ya-rev', 'con-err']);

    // 4) En una PC remota muestra la leyenda «de esta PC» y solo incluye los propios.
    mi = {pc: 'info-01', remoto: true, medico: ''};
    casos = [
      caso('mio-1', 'Paciente Propio', 'listo', {origen: 'info-01', puede_borrar: true}),
      caso('otro-1', 'Paciente Otra PC', 'listo', {origen: 'info-02', puede_borrar: false}),
      caso('mio-rev', 'Paciente Revisado', 'revisado', {origen: 'info-01', puede_borrar: true})
    ];
    await page.evaluate(async () => { await cargarMiPc(); await cargarLista(); });
    await page.waitForFunction(() => !document.querySelector('#bLimpiarRevisar').hidden);
    assert.equal(await page.locator('#bLimpiarRevisar').textContent(), 'Borrar «para revisar» de esta PC · 1');
    await page.locator('#bLimpiarRevisar').click();
    await page.waitForSelector('#confirma.abierto');
    assert.equal(await page.locator('#cfTit').textContent(), 'Borrar 1 estudio para revisar');
    await page.locator('#cfNo').click();

    assert.deepEqual(errores, []);
    console.log('OK: borrado en bloque de estudios «para revisar» (confirmación, cancelar, filtro solo_estado, permisos y bloqueos).');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
