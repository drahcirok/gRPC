// Prueba de integración: inicia ambos servicios en puertos aislados.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..');
const procesos = [];
let logPedidos = '';
let logInventario = '';

function iniciar(servicio, variables, registrar) {
  const proceso = spawn(process.execPath, ['dist/index.js'], {
    cwd: path.join(raiz, servicio), env: { ...process.env, ...variables },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  procesos.push(proceso);
  proceso.stdout.on('data', registrar);
  proceso.stderr.on('data', registrar);
}
const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
async function peticion(url, opciones) {
  const respuesta = await fetch(url, opciones);
  return { status: respuesta.status, headers: respuesta.headers, body: await respuesta.json() };
}
async function pedido(clave, sku, cantidad) {
  return peticion('http://127.0.0.1:13000/pedidos', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(clave === undefined ? {} : { 'Idempotency-Key': clave }) },
    body: JSON.stringify({ sku, cantidad }),
  });
}
async function caos(lentas) {
  const resultado = await peticion('http://127.0.0.1:13001/caos', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lentas }),
  });
  assert.equal(resultado.status, 200);
}
async function listo(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await esperar(50);
  }
  throw new Error(`El servicio no inició: ${url}`);
}

(async () => {
  iniciar('inventario', { PORT: '13001', GRPC_PORT: '15051', RETARDO_MS: '40', CAOS_RETARDO_MS: '600' }, d => { logInventario += d; });
  iniciar('pedidos', { PORT: '13000', INVENTARIO_GRPC: '127.0.0.1:15051', TIMEOUT_MS: '200' }, d => { logPedidos += d; });
  await Promise.all([listo('http://127.0.0.1:13000/health'), listo('http://127.0.0.1:13001/health')]);

  await caos(3);
  assert.equal((await pedido('burgos-001', 'BURGOS-USB', 5)).status, 504);
  let conflicto = await pedido('burgos-001', 'BURGOS-USB', 7);
  assert.equal(conflicto.status, 422);
  assert.equal(conflicto.body.error, 'ALREADY_EXISTS');
  const primero = await pedido('burgos-001', 'BURGOS-USB', 5);
  assert.equal(primero.status, 201);
  const replay = await pedido('burgos-001', 'BURGOS-USB', 5);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('Idempotent-Replayed'), 'true');
  assert.deepEqual(replay.body, primero.body);
  conflicto = await pedido('burgos-001', 'BURGOS-USB', 7);
  assert.equal(conflicto.status, 422);
  assert.equal(conflicto.body.error, 'IDEMPOTENCY_KEY_CONFLICT');
  assert.equal((await pedido('burgos-001', 'MOUSE-USB', 5)).status, 422);

  await caos(1);
  const pendiente = pedido('burgos-002', 'BURGOS-USB', 1);
  await esperar(50);
  assert.equal((await pedido('burgos-002', 'BURGOS-USB', 1)).status, 409);
  assert.equal((await pendiente).status, 201);
  const stock = await peticion('http://127.0.0.1:13001/stock/BURGOS-USB');
  const pedidos = await peticion('http://127.0.0.1:13000/pedidos');
  assert.equal(stock.body.disponible, 19);
  assert.equal(pedidos.body.reduce((total, p) => total + p.cantidad, 0), 6);
  assert.match(logPedidos, /ALREADY_EXISTS/);
  assert.match(logInventario, /reserva reproducida/);

  // Sin clave, cada solicitud debe crear un pedido independiente.
  assert.equal((await pedido(undefined, 'MOUSE-USB', 1)).status, 201);
  assert.equal((await pedido('', 'MOUSE-USB', 1)).status, 201);
  const mouse = await peticion('http://127.0.0.1:13001/stock/MOUSE-USB');
  assert.equal(mouse.body.disponible, 38);
  console.log('Integración correcta: 504, 422 de Inventario, 201, replay, 422 de Pedidos, 409/201 y cuadre 25 - 6 = 19.');
})().catch(error => {
  console.error(error);
  console.error('Pedidos:\n' + logPedidos + '\nInventario:\n' + logInventario);
  process.exitCode = 1;
}).finally(() => procesos.forEach(proceso => proceso.kill()));
