#!/usr/bin/env node
/**
 * Alta de suscripciones de avisos, sin red y sin datos reales.
 * node scripts/test-avisos-suscripciones-seed.mjs
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { createAvisosService } from '../netlify/functions/lib/avisosService.js'
import { rowToAvisoSuscripcion } from '../netlify/functions/lib/sheetsRepo.js'
import {
  ARCHIVO_EJEMPLO,
  aplicarSuscripciones,
  enmascararDestino,
  evaluarLote,
} from './seed-avisos-suscripciones.mjs'

let passed = 0
async function test(name, fn) {
  await fn()
  passed += 1
  console.log(`✓ ${name}`)
}

function repoVacio() {
  const suscripciones = []
  return {
    suscripciones,
    async listAvisosSuscripciones() {
      return suscripciones.map(rowToAvisoSuscripcion).filter(Boolean)
    },
    async appendAvisoSuscripcion(row) {
      suscripciones.push(row.slice())
    },
    async updateAvisoSuscripcionById(id, row) {
      const idx = suscripciones.findIndex((item) => String(item[0]) === String(id))
      if (idx < 0) throw new Error('no está')
      suscripciones[idx] = row.slice()
    },
  }
}

await test('el ejemplo del repo no se puede aplicar y no trae destinos reales', () => {
  const doc = JSON.parse(readFileSync(ARCHIVO_EJEMPLO, 'utf8'))
  assert.equal(doc.ejemplo, true)
  const evaluacion = evaluarLote(doc)
  assert.equal(evaluacion.puedeAplicar, false)
  assert.match(evaluacion.motivo, /ejemplo/)
  assert.ok(evaluacion.errores.some((error) => /ejemplo/i.test(error.mensaje)))
  const plano = JSON.stringify(doc)
  assert.equal(plano.includes('@camircapital'), false)
  assert.equal(/\+52[1-9]/.test(plano), false)
})

await test('normaliza canal, tipo y yarda, y enmascara el destino', () => {
  const evaluacion = evaluarLote({
    suscripciones: [
      {
        id: 'resumen-calera',
        tipo: 'resumen_diario',
        yarda: 'Calera',
        canal: 'correo',
        destino: 'caseta@camircapital.com',
      },
    ],
  })
  assert.equal(evaluacion.puedeAplicar, true)
  assert.deepEqual(evaluacion.filas[0], {
    id: 'resumen-calera',
    tipo: 'RESUMEN_DIARIO',
    yarda: 'calera',
    canal: 'email',
    destino: 'caseta@camircapital.com',
    activo: 'SI',
  })
  assert.equal(enmascararDestino('email', 'caseta@camircapital.com'), 'c***@camircapital.com')
  assert.equal(enmascararDestino('whatsapp', '+52 614 000 1122'), '***1122')
})

await test('rechaza tipo, canal y whatsapp corto', () => {
  const evaluacion = evaluarLote({
    suscripciones: [
      { canal: 'sms', destino: 'hola', tipo: 'OTRO', yarda: 'calera' },
      { canal: 'whatsapp', destino: '123', tipo: '*', yarda: 'todas' },
    ],
  })
  assert.equal(evaluacion.puedeAplicar, false)
  assert.ok(evaluacion.errores.some((error) => error.mensaje.includes('canal')))
  assert.ok(evaluacion.errores.some((error) => error.mensaje.includes('Tipo')))
  assert.ok(evaluacion.errores.some((error) => error.mensaje.includes('dígitos')))
})

await test('aplicar escribe y actualiza la misma fila, sin red', async () => {
  const repo = repoVacio()
  const avisos = createAvisosService(repo, { newId: () => 'id-fijo' })
  const lote = evaluarLote({
    suscripciones: [{ id: 'resumen-todas', canal: 'whatsapp', destino: '+5216140001122', tipo: '*', yarda: 'todas' }],
  })
  assert.equal(lote.puedeAplicar, true)
  await aplicarSuscripciones(avisos, lote.filas)
  assert.equal(repo.suscripciones.length, 1)
  const cambiado = evaluarLote({
    suscripciones: [{ id: 'resumen-todas', canal: 'whatsapp', destino: '+5216140003344', tipo: 'RESUMEN_DIARIO', yarda: 'chihuahua' }],
  })
  await aplicarSuscripciones(avisos, cambiado.filas)
  assert.equal(repo.suscripciones.length, 1)
  assert.equal(repo.suscripciones[0][4], '+5216140003344')
  assert.equal(repo.suscripciones[0][1], 'RESUMEN_DIARIO')
})

await test('el CLI del ejemplo no escribe y --apply sale con error', () => {
  const seco = spawnSync(process.execPath, ['scripts/seed-avisos-suscripciones.mjs'], {
    encoding: 'utf8',
  })
  assert.equal(seco.status, 0, seco.stderr)
  assert.match(seco.stdout, /No se aplica: archivo de ejemplo/)
  assert.match(seco.stdout, /Modo lectura/)
  assert.equal(seco.stdout.includes('+520000000000'), false)
  assert.equal(seco.stdout.includes('avisos@example.com'), false)

  const aplicado = spawnSync(process.execPath, ['scripts/seed-avisos-suscripciones.mjs', '--apply'], {
    encoding: 'utf8',
  })
  assert.notEqual(aplicado.status, 0)
  assert.match(`${aplicado.stderr}\n${aplicado.stdout}`, /ejemplo/)
  assert.equal(`${aplicado.stdout}${aplicado.stderr}`.includes('Escritas'), false)
})

console.log(`${passed}/5 pruebas del seed pasaron`)
