#!/usr/bin/env node
/**
 * Alta de destinatarios de avisos. No escribe salvo --apply.
 *
 *   npm run seed:avisos
 *   node scripts/seed-avisos-suscripciones.mjs --file mis-destinos.json
 *   node scripts/seed-avisos-suscripciones.mjs --apply --file mis-destinos.json
 *
 * --apply usa el mismo backend que las migraciones (Sheet) y, si
 * DATA_BACKEND=dual, copia la fila a patio_avisos_suscripciones.
 * El cron lee la pestaña AvisosSuscripciones, no la tabla de Supabase.
 * El JSON de ejemplo se rechaza. No pongas teléfonos ni correos reales en git.
 */

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { TIPOS_AVISO } from '../netlify/functions/lib/avisosService.js'

export const ARCHIVO_EJEMPLO = new URL('./avisos-suscripciones.example.json', import.meta.url)

const YARDAS_CONOCIDAS = new Set(['todas', '*', 'chihuahua', 'calera', 'calpulalpan'])

export function enmascararDestino(canal, destino) {
  const raw = String(destino || '').trim()
  if (canal === 'email') {
    const [user, domain] = raw.split('@')
    if (!domain) return '***'
    const visible = user ? user.slice(0, 1) : ''
    return `${visible}***@${domain}`
  }
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 4) return '***'
  return `***${digits.slice(-4)}`
}

function destinoDeMentira(destino) {
  const raw = String(destino || '').trim().toLowerCase()
  if (!raw) return true
  if (raw.includes('example.com') || raw.includes('example.org') || raw.includes('example.net')) return true
  if (/ejemplo|placeholder|cambiar|aqui|aquí|tu-correo|tu_correo/.test(raw)) return true
  const digits = raw.replace(/\D/g, '')
  if (digits && (/^0+$/.test(digits) || /^52?0+$/.test(digits))) return true
  return false
}

function normalizarFila(input, indice) {
  const origen = input && typeof input === 'object' ? input : {}
  const errores = []
  const destino = String(origen.destino || '').trim()
  if (!destino) errores.push('Falta destino (celular o correo).')
  const canalRaw = String(origen.canal || '').trim().toLowerCase()
  const canal = canalRaw === 'correo' ? 'email' : canalRaw
  if (!['whatsapp', 'email'].includes(canal)) errores.push('El canal es whatsapp o email.')
  let tipo = String(origen.tipo || '*').trim().toUpperCase() || '*'
  if (tipo !== '*' && !TIPOS_AVISO.includes(tipo)) errores.push(`Tipo no válido: ${tipo}.`)
  let yarda = String(origen.yarda || 'todas').trim().toLowerCase() || 'todas'
  if (!/^[a-z0-9_*_-]{1,40}$/.test(yarda)) errores.push('Yarda inválida.')
  const activo = String(origen.activo || 'SI').trim().toUpperCase() === 'NO' ? 'NO' : 'SI'
  const id = String(origen.id || '').trim()
  if (id && !/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) errores.push('Id inválido.')
  if (canal === 'whatsapp' && destino) {
    const digits = destino.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) errores.push('El WhatsApp necesita entre 10 y 15 dígitos, con código de país.')
  }
  if (canal === 'email' && destino && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) {
    errores.push('El correo no tiene forma de email.')
  }
  if (destino && destinoDeMentira(destino)) errores.push('El destino parece de ejemplo. Sustitúyelo antes de aplicar.')
  if (id.toLowerCase().startsWith('ejemplo')) errores.push('El id de ejemplo no se puede aplicar.')
  const advertencias = []
  if (!YARDAS_CONOCIDAS.has(yarda)) {
    advertencias.push(`La yarda "${yarda}" no es chihuahua, calera, calpulalpan, todas ni *.`)
  }
  return {
    errores: errores.map((mensaje) => ({ indice, mensaje })),
    advertencias,
    fila: errores.length
      ? null
      : {
          ...(id ? { id } : {}),
          tipo,
          yarda,
          canal,
          destino,
          activo,
        },
  }
}

export function evaluarLote(doc) {
  const lista = Array.isArray(doc?.suscripciones) ? doc.suscripciones : null
  if (!lista) {
    return {
      ejemplo: Boolean(doc?.ejemplo),
      filas: [],
      errores: [{ indice: -1, mensaje: 'El JSON necesita un arreglo suscripciones.' }],
      advertencias: [],
      puedeAplicar: false,
      motivo: 'JSON inválido',
    }
  }
  if (lista.length === 0) {
    return {
      ejemplo: Boolean(doc?.ejemplo),
      filas: [],
      errores: [{ indice: -1, mensaje: 'No hay suscripciones en el archivo.' }],
      advertencias: [],
      puedeAplicar: false,
      motivo: 'archivo vacío',
    }
  }
  const filas = []
  const errores = []
  const advertencias = []
  lista.forEach((item, indice) => {
    const resultado = normalizarFila(item, indice)
    errores.push(...resultado.errores)
    advertencias.push(...resultado.advertencias)
    if (resultado.fila) filas.push(resultado.fila)
  })
  const ejemplo = Boolean(doc?.ejemplo)
  let motivo = ''
  let puedeAplicar = errores.length === 0 && !ejemplo
  if (ejemplo) motivo = 'archivo de ejemplo: quita "ejemplo" y pon destinos reales fuera de git'
  else if (errores.length) motivo = 'hay filas inválidas'
  return { ejemplo, filas, errores, advertencias, puedeAplicar, motivo }
}

export async function aplicarSuscripciones(avisos, filas) {
  const guardadas = []
  for (const fila of filas) {
    guardadas.push(await avisos.upsertSuscripcion(fila))
  }
  return guardadas
}

function leerJson(ruta) {
  const raw = readFileSync(ruta, 'utf8')
  return JSON.parse(raw)
}

function imprimirPlan(evaluacion) {
  console.log(evaluacion.puedeAplicar ? 'Listo para aplicar. Aún no se escribió nada.' : `No se aplica: ${evaluacion.motivo}`)
  for (const aviso of evaluacion.advertencias) console.log(`aviso: ${aviso}`)
  for (const error of evaluacion.errores) {
    const donde = error.indice < 0 ? 'archivo' : `fila ${error.indice + 1}`
    console.log(`${donde}: ${error.mensaje}`)
  }
  for (const fila of evaluacion.filas) {
    console.log(
      `${fila.tipo} · ${fila.yarda} · ${fila.canal} · ${enmascararDestino(fila.canal, fila.destino)} · ${fila.activo}${fila.id ? ` · ${fila.id}` : ''}`,
    )
  }
  console.log(`${evaluacion.filas.length} fila(s) válida(s).`)
}

function parseArgs(argv) {
  let aplicar = false
  let archivo = ''
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') aplicar = true
    else if (arg === '--file') archivo = argv[++i] || ''
    else if (arg.startsWith('--file=')) archivo = arg.slice('--file='.length)
    else if (arg === '--help' || arg === '-h') return { help: true, aplicar, archivo }
    else throw new Error(`Argumento no reconocido: ${arg}`)
  }
  return { help: false, aplicar, archivo }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('Uso: node scripts/seed-avisos-suscripciones.mjs [--apply] [--file ruta.json]')
    console.log('Sin --apply solo muestra el plan. El archivo de ejemplo no se puede aplicar.')
    return
  }
  const ruta = args.archivo || ARCHIVO_EJEMPLO
  const evaluacion = evaluarLote(leerJson(ruta))
  imprimirPlan(evaluacion)
  if (!args.aplicar) {
    console.log('Modo lectura. Para escribir: --apply --file <json-real>')
    return
  }
  if (!evaluacion.puedeAplicar) {
    throw new Error(evaluacion.motivo || 'No se puede aplicar este archivo.')
  }
  const { getSheetsRepo } = await import('../netlify/functions/lib/sheetsRepo.js')
  const { createAvisosService } = await import('../netlify/functions/lib/avisosService.js')
  const guardadas = await aplicarSuscripciones(createAvisosService(getSheetsRepo()), evaluacion.filas)
  console.log(`Escritas ${guardadas.length} suscripción(es) en AvisosSuscripciones.`)
  if (String(process.env.DATA_BACKEND || '').trim().toLowerCase() === 'dual') {
    console.log('DATA_BACKEND=dual: cada alta también se copia a patio_avisos_suscripciones.')
  } else {
    console.log('Sin DATA_BACKEND=dual la tabla patio_avisos_suscripciones no cambia. El cron igual lee el Sheet.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err?.message || err)
    process.exit(1)
  })
}
