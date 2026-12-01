# Destinatarios de avisos

El cron `avisos-diario` (07:00, hora del centro) arma el resumen y los parados, y siempre deja una fila en `AvisosLog` / `patio_avisos_log`. El envío a WhatsApp o correo sale solo si hay un destino.

Hoy la app no tiene pantalla para dar de alta destinatarios. Con `AvisosSuscripciones` vacía, el servicio usa `AVISOS_WHATSAPP_TO` o `AVISOS_EMAIL_TO` (`SMTP_TO` también vale para correo). Si esas variables tampoco están, o el canal no está configurado, la fila queda `canal=log`, `destino` vacío y no sale nada. Eso es compatible con un log que crece y con `patio_avisos_suscripciones` en cero.

## De dónde lee el cron

La lectura es la pestaña `AvisosSuscripciones` del Sheet. `patio_avisos_suscripciones` es la copia: solo se llena cuando una escritura del servidor corre con `DATA_BACKEND=dual`. Insertar filas solo en Supabase no hace que el cron envíe.

Columnas: `id`, `tipo`, `yarda`, `canal`, `destino`, `activo`.

| Campo | Valores |
| --- | --- |
| `canal` | `whatsapp` o `email` |
| `destino` | Celular con código de país (10 a 15 dígitos) o correo |
| `tipo` | Un tipo de abajo, o `*` para todos |
| `yarda` | `chihuahua`, `calera`, `calpulalpan`, `todas` o `*` |
| `activo` | `SI` o `NO` |
| `id` | Opcional. Si se repite, la misma fila se actualiza |

Tipos que el servicio acepta: `ETR_VENCIDA`, `UNIDAD_LISTA`, `SELLO_DISTINTO`, `OVERRIDE_GATE`, `PARADO_AGING`, `THERMO_FUERA`, `PREVENTIVO_VENCIDO`, `RESUMEN_DIARIO`, `MOV_NO_REGISTRADO`, `SIN_CONFIRMACION_GPS`.

Una fila aplica si está activa, el tipo coincide (o es `*`) y la yarda coincide (o es `todas` / `*`). Si ninguna fila aplica, entran los destinos de entorno.

Para que el intento salga de `log` hacen falta, además del destino, las variables del canal: `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_ID`, o `SENDGRID_API_KEY` y `SENDGRID_FROM`, o `SMTP` / `SMTP_HOST` con `SMTP_FROM`. Esas variables viven en Netlify. No las pegues en git ni en el chat.

## Desde la sesión (admin o encargado de yarda)

`POST /api/avisos/suscripciones` con la cookie de sesión:

```json
{
  "id": "resumen-calera-correo",
  "tipo": "RESUMEN_DIARIO",
  "yarda": "calera",
  "canal": "email",
  "destino": "persona@dominio",
  "activo": "SI"
}
```

`canal: "correo"` se guarda como `email`. Sin `id`, cada alta es una fila nueva.

## Con el script, sin datos en el repo

`scripts/avisos-suscripciones.example.json` lleva `"ejemplo": true` y destinos falsos. No se aplica.

1. Copia ese archivo fuera del repo.
2. Quita `"ejemplo": true`.
3. Pon una fila por persona y tipo de aviso. Usa un `id` estable si vas a correr el script otra vez.
4. Revisa el plan, que enmascara el destino:

```bash
npm run seed:avisos -- --file /ruta/fuera-del-repo/destinos.json
```

5. Escribe solo cuando el plan esté bien. Hacen falta las mismas credenciales del Sheet que `npm run migrate:fase4` (`PATIO_APPS_SCRIPT_URL`, `PATIO_APPS_SCRIPT_SECRET` y `PATIO_SPREADSHEET_ID`, o la cuenta de servicio). Para llenar también Supabase, `DATA_BACKEND=dual` más `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en el entorno de esa corrida, no en el JSON.

```bash
npm run seed:avisos -- --apply --file /ruta/fuera-del-repo/destinos.json
```

Sin `--apply` no hay escritura. `--apply` sobre el ejemplo termina con error.

## Qué hace falta para llenar la lista

Por cada persona que deba recibir algo:

- nombre, solo para saber de quién es la fila
- canal: WhatsApp o correo
- destino: celular con código de país, o correo
- qué avisos: un tipo de la tabla, o todos
- yarda: Chihuahua, Calera, Calpulalpan o todas
- si esa fila queda activa

Con eso se arma el JSON o el `POST`. Si todo el patio comparte un solo WhatsApp y un solo correo, bastan `AVISOS_WHATSAPP_TO` y `AVISOS_EMAIL_TO` en Netlify y no hace falta ninguna fila. Esas variables solo se usan cuando no hay una suscripción que aplique.
