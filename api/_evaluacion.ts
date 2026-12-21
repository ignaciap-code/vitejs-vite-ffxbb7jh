import { randomInt } from 'node:crypto';

// Piezas compartidas de la evaluación pre/post. El guion bajo evita que Vercel
// publique este archivo como endpoint.
const MARCA = 'ZZZZZZ';
const LETRAS = 'BCDFGHJKLMNPQRSTVWXZ';
const DIAS_PRE_VIGENTE = 30;

export const limpiarRut = (r: string) => (r || '').replace(/[.\-\s]/g, '').toUpperCase();

export function nuevoCodigo(): string {
  const todo = LETRAS + '23456789';
  let c = LETRAS[randomInt(LETRAS.length)];
  while (c.length < 6) c += todo[randomInt(todo.length)];
  return c === MARCA ? nuevoCodigo() : c;
}

export async function cargarEnlaces(db: any): Promise<Record<string, string>> {
  const { data, error } = await db.from('evaluacion_enlaces').select('clave, url');
  if (error) throw new Error(error.message);
  return Object.fromEntries((data || []).map((e: any) => [e.clave, e.url]));
}

export const enlaceCon = (url: string, codigo: string) => url.replace(MARCA, codigo);

// Sesiones a las que la persona sí asistió. "No asistió" también marca
// realizada = true, por eso se descuentan las inasistencias del registro.
export async function soloAsistidas(db: any, slots: any[]) {
  if (!slots.length) return [];
  const { data, error } = await db.from('slots_log').select('slot_id, rut_estudiante')
    .eq('accion', 'no_show').in('slot_id', slots.map(s => s.id));
  if (error) throw new Error(error.message);
  const faltas = new Set((data || []).map((l: any) => `${l.slot_id}|${limpiarRut(l.rut_estudiante)}`));
  return slots.filter(s => !faltas.has(`${s.id}|${limpiarRut(s.rut_estudiante)}`));
}

// Al reservar: devuelve el código del proceso y, solo la primera vez, el enlace del pre.
// La reserva se busca en la base (no se confía en lo que manda el navegador).
export async function prepararPre(db: any, r: { psicologaId: number; correo: string; fecha: string; hora: string }) {
  const url = (await cargarEnlaces(db))[`pre_${r.psicologaId}`];
  if (!url) return null;
  const { data: slot } = await db.from('slots').select('id, rut_estudiante, correo_estudiante, disponible')
    .eq('psicologa_id', r.psicologaId).eq('fecha', r.fecha).eq('hora', r.hora).maybeSingle();
  if (!slot || slot.disponible || !slot.rut_estudiante) return null;
  if ((slot.correo_estudiante || '').trim().toLowerCase() !== r.correo.trim().toLowerCase()) return null;
  const rut = limpiarRut(slot.rut_estudiante);

  const { data: abierta } = await db.from('evaluaciones').select('*')
    .eq('rut_estudiante', rut).is('seguimiento_enviado_en', null).maybeSingle();
  if (abierta) {
    const { data: hechas } = await db.from('slots').select('id, rut_estudiante')
      .eq('rut_estudiante', rut).eq('realizada', true).gte('fecha', abierta.creado_en.slice(0, 10));
    const asistio = (await soloAsistidas(db, hechas || [])).length > 0;
    const dias = (Date.now() - new Date(abierta.creado_en).getTime()) / 86400000;
    if (asistio ? dias <= 120 : dias <= DIAS_PRE_VIGENTE) return { codigo: abierta.codigo as string, enlace: null };
    // El pre quedó viejo: se parte de nuevo.
    await db.from('evaluaciones').delete().eq('codigo', abierta.codigo);
  }
  const codigo = nuevoCodigo();
  const { error } = await db.from('evaluaciones').insert({
    codigo, rut_estudiante: rut, psicologa_id: r.psicologaId, pre_enviado_en: new Date().toISOString(),
  });
  if (error) return null;
  return { codigo, enlace: enlaceCon(url, codigo) };
}

const escapar = (t: string) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

const AVISO = 'Las respuestas se revisan solo en horario hábil. Si necesitas ayuda ahora, acércate a la UPA o llama gratis al *4141 desde tu celular, a cualquier hora.';

const boton = (url: string) =>
  `<a href="${escapar(url)}" style="display:block;text-align:center;padding:12px;background:#3d2f7a;border-radius:10px;font-weight:700;font-size:14px;color:white;text-decoration:none;margin:16px 0;">Responder</a>`;

export const bloquePre = (url: string) =>
  `<div style="background:white;border-radius:12px;padding:20px;margin:0 0 16px;border:1.5px solid #ede9f8;">
    <p style="color:#1a1040;font-size:15px;margin:0 0 8px;"><strong>Antes de tu hora: 2 minutos</strong></p>
    <p style="color:#4a4560;font-size:14px;line-height:1.6;margin:0;">Responde estas preguntas para que tu psicóloga prepare mejor la sesión. Es voluntario y no cambia tu atención.</p>
    ${boton(url)}
    <p style="color:#7b6fa0;font-size:12px;line-height:1.5;margin:0;">${AVISO}</p>
  </div>`;

function correo(nombre: string, parrafo: string, url: string) {
  return `<div style="font-family:'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#f9f8ff;border-radius:16px;">
    <div style="background:linear-gradient(135deg,#3d2f7a,#7C6FAF);border-radius:12px;padding:24px;text-align:center;margin-bottom:24px;">
      <h1 style="color:white;font-size:18px;margin:0;font-weight:900;">Salud Mental y Bienestar · DAE</h1>
    </div>
    <p style="color:#1a1040;font-size:15px;">Hola <strong>${escapar(nombre)}</strong>,</p>
    <p style="color:#1a1040;font-size:15px;line-height:1.6;">${parrafo}</p>
    ${boton(url)}
    <p style="color:#7b6fa0;font-size:13px;line-height:1.5;">${AVISO}</p>
    <p style="color:#a89ec0;font-size:12px;margin-top:24px;text-align:center;">Universidad Finis Terrae</p>
  </div>`;
}

export const correoCierre = (nombre: string, url: string) => ({
  asunto: '¿Cómo fue tu sesión? Cuéntanos en 1 minuto',
  html: correo(nombre, 'Gracias por venir. Queremos saber cómo fue la sesión para ti. Son 6 preguntas, es voluntario y tu psicóloga no tiene acceso a tus respuestas.', url),
});

export const correoSeguimiento = (nombre: string, url: string) => ({
  asunto: '¿Cómo has estado?',
  html: correo(nombre, 'Hace unas semanas tuviste una sesión con nosotros y queremos saber cómo has estado. Son 2 minutos y es voluntario. Al final puedes pedir otra hora si la necesitas.', url),
});
