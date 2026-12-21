import { createClient } from '@supabase/supabase-js';
import { cargarEnlaces, correoCierre, correoSeguimiento, enlaceCon, limpiarRut, soloAsistidas } from './_evaluacion.js';

// Corre una vez al día (ver vercel.json):
//  1. Cierre: a quienes asistieron a una sesión en los últimos 7 días.
//  2. Seguimiento: 21 días después de la última sesión, si no hay otra hora tomada.
//  3. Borra los procesos de más de un año.
// Cada envío se registra antes de mandarlo, para no repetirlo si corre dos veces.
const DIAS_SEGUIMIENTO = 21;
const DIAS_MAX_SEGUIMIENTO = 45;

const db = createClient(
  'https://rumestjktglrodfoatre.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY || 'falta'
);

const hoyChile = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
function restar(fecha: string, dias: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

async function enviar(para: string, nombre: string, c: { asunto: string; html: string }) {
  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Salud Mental y Bienestar UFT', email: 'bienestaruft@gmail.com' },
        to: [{ email: para, name: nombre }], subject: c.asunto, htmlContent: c.html,
      }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

function ok<T>(r: { data: T; error: any }): NonNullable<T> {
  if (r.error) throw new Error(r.error.message);
  return (r.data || []) as NonNullable<T>;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const secreto = process.env.CRON_SECRET;
  if (secreto && req.headers.authorization !== `Bearer ${secreto}`) return res.status(401).json({ error: 'No autorizado' });

  try {
    const enlaces = await cargarEnlaces(db);
    const hoy = hoyChile();
    let cierres = 0, seguimientos = 0, fallidos = 0;

    const abiertas: any[] = ok(await db.from('evaluaciones').select('*').is('seguimiento_enviado_en', null));
    for (const ev of abiertas) {
      const inicio = new Date(ev.creado_en).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
      const propias: any[] = ok(await db.from('slots')
        .select('id, fecha, hora, realizada, disponible, nombre_estudiante, correo_estudiante, rut_estudiante')
        .eq('rut_estudiante', limpiarRut(ev.rut_estudiante)).gte('fecha', inicio));
      const asistidas = (await soloAsistidas(db, propias.filter(s => s.realizada && s.correo_estudiante && s.fecha <= hoy)))
        .sort((a, b) => a.fecha.localeCompare(b.fecha));
      if (!asistidas.length) continue;

      if (enlaces.cierre) {
        for (const s of asistidas.filter(x => x.fecha >= restar(hoy, 7))) {
          const { error } = await db.from('evaluacion_cierres').insert({ slot_id: s.id, codigo: ev.codigo });
          if (error) continue; // ya se había enviado
          if (await enviar(s.correo_estudiante, s.nombre_estudiante, correoCierre(s.nombre_estudiante, enlaceCon(enlaces.cierre, ev.codigo)))) cierres++;
          else { fallidos++; await db.from('evaluacion_cierres').delete().eq('slot_id', s.id).eq('codigo', ev.codigo); }
        }
      }

      const ultima = asistidas[asistidas.length - 1];
      const tieneOtra = propias.some(s => !s.disponible && !s.realizada && s.fecha >= hoy);
      if (enlaces.seguimiento && !tieneOtra &&
          ultima.fecha <= restar(hoy, DIAS_SEGUIMIENTO) && ultima.fecha >= restar(hoy, DIAS_MAX_SEGUIMIENTO)) {
        const tomada: any[] = ok(await db.from('evaluaciones').update({ seguimiento_enviado_en: new Date().toISOString() })
          .eq('codigo', ev.codigo).is('seguimiento_enviado_en', null).select('codigo'));
        if (!tomada.length) continue;
        if (await enviar(ultima.correo_estudiante, ultima.nombre_estudiante, correoSeguimiento(ultima.nombre_estudiante, enlaceCon(enlaces.seguimiento, ev.codigo)))) seguimientos++;
        else { fallidos++; await db.from('evaluaciones').update({ seguimiento_enviado_en: null }).eq('codigo', ev.codigo); }
      }
    }

    ok(await db.from('evaluaciones').delete().lt('creado_en', `${restar(hoy, 365)}T00:00:00Z`).select('codigo'));
    return res.status(200).json({ ok: true, cierres, seguimientos, fallidos });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
}
