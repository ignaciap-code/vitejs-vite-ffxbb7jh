import { createClient } from '@supabase/supabase-js';
import { bloquePre, prepararPre } from './_evaluacion.js';

const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const CORREO_BIENESTAR = 'bienestaruft@gmail.com';

const CORREOS_PSICOLOGAS: Record<string, string> = {
  'Francesca Figueroa': 'ffigueroa@uft.cl',
  'Trinidad Montes': 'tmontes@uft.cl',
  'Andrea García': 'andreagarcia@uft.cl',
  'Antonia Escalona': 'antoniaescalona95@gmail.com',
  'Macarena Lisperguer': 'mlisperguer@uft.cl',
};

const ID_PSICOLOGAS: Record<string, number> = {
  'Francesca Figueroa': 1, 'Trinidad Montes': 2, 'Andrea García': 3, 'Antonia Escalona': 4, 'Macarena Lisperguer': 5,
};

function formatFecha(fecha: string) {
  const [y, m, d] = fecha.split('-');
  const dias = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  const meses = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  return `${dias[dt.getDay()]} ${d} de ${meses[Number(m) - 1]}`;
}

function buildCalendarLink(titulo: string, fechaRaw: string, horaRaw: string, descripcion: string, duracion = 60) {
  const [y, m, d] = fechaRaw.split('-').map(Number);
  const [h, min] = horaRaw.split(':').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${y}${pad(m)}${pad(d)}T${pad(h)}${pad(min)}00`;
  const end = new Date(y, m - 1, d, h, min + duracion);
  const endStr = `${end.getFullYear()}${pad(end.getMonth()+1)}${pad(end.getDate())}T${pad(end.getHours())}${pad(end.getMinutes())}00`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(titulo)}&dates=${start}/${endStr}&details=${encodeURIComponent(descripcion)}`;
}

// Registra en Vercel la respuesta de Brevo (sin datos personales) para detectar correos que no salen.
async function enviarCorreo(to: string, toName: string, subject: string, html: string): Promise<boolean> {
  try {
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': BREVO_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'Salud Mental y Bienestar Estudiantil UFT', email: 'bienestaruft@gmail.com' },
      to: [{ email: to, name: toName }],
      subject,
      htmlContent: html,
    }),
  });
  if (r.ok) console.log('Brevo aceptó el correo', r.status);
  else console.error('Brevo rechazó el correo', r.status, (await r.text()).slice(0, 300));
  return r.ok;
  } catch (e) {
    console.error('No se pudo contactar a Brevo', e);
    return false;
  }
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { nombre, correo, psicologa, fechaRaw, horaRaw } = req.body;
  if (!nombre || !correo || !psicologa || !fechaRaw || !horaRaw) {
    return res.status(400).json({ error: 'Faltan datos' });
  }

  const fechaFormateada = formatFecha(fechaRaw);
  const calendarLinkPsicologa = buildCalendarLink(
    `Sesión con ${nombre}`, fechaRaw, horaRaw,
    `Estudiante: ${nombre}\nCorreo: ${correo}\nPsicóloga: ${psicologa}`,
  );
  const calendarLinkEstudiante = buildCalendarLink(
    `Consejería · Salud Mental y Bienestar Estudiantil — ${psicologa}`, fechaRaw, horaRaw,
    `Sesión de atención psicológica en Salud Mental y Bienestar Estudiantil UFT.\nPsicóloga: ${psicologa}\nContacto: ${CORREO_BIENESTAR}`,
  );

  // Evaluación pre/post: si algo falla, la confirmación sale igual que siempre.
  let evaluacion: { codigo: string; enlace: string | null } | null = null;
  try {
    const db = createClient('https://rumestjktglrodfoatre.supabase.co', process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    evaluacion = await prepararPre(db, { psicologaId: ID_PSICOLOGAS[psicologa], correo, fecha: fechaRaw, hora: horaRaw });
  } catch (e) {
    console.error('Evaluación pre no preparada', e);
  }

  // 1. Correo al estudiante
  const correoEnviado = await enviarCorreo(correo, nombre,
    'Confirmación de hora — Salud Mental y Bienestar Estudiantil UFT',
    `<div style="font-family:'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#f9f8ff;border-radius:16px;">
      <div style="background:linear-gradient(135deg,#3d2f7a,#7C6FAF);border-radius:12px;padding:24px;text-align:center;margin-bottom:24px;">
        <div style="font-size:32px;margin-bottom:8px;">🌿</div>
        <h1 style="color:white;font-size:18px;margin:0;font-weight:900;">Salud Mental y Bienestar Estudiantil UFT</h1>
      </div>
      <p style="color:#1a1040;font-size:15px;">Hola <strong>${nombre}</strong>,</p>
      <p style="color:#1a1040;font-size:15px;">Tu hora ha sido agendada exitosamente.</p>
      <div style="background:white;border-radius:12px;padding:20px;margin:20px 0;border:1.5px solid #ede9f8;">
        <div style="margin-bottom:10px;"><span style="color:#7b6fa0;font-size:13px;">Psicóloga</span><br/><strong>${psicologa}</strong></div>
        <div style="margin-bottom:10px;"><span style="color:#7b6fa0;font-size:13px;">Fecha</span><br/><strong>${fechaFormateada}</strong></div>
        <div><span style="color:#7b6fa0;font-size:13px;">Hora</span><br/><strong>${horaRaw}</strong></div>
      </div>
      <a href="${calendarLinkEstudiante}" style="display:block;text-align:center;padding:12px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:10px;font-weight:700;font-size:14px;color:#166534;text-decoration:none;margin-bottom:16px;">📅 Agregar a Google Calendar</a>
      ${evaluacion?.enlace ? bloquePre(evaluacion.enlace) : ''}
      <p style="color:#7b6fa0;font-size:13px;">Si necesitas cancelar con más de 24 horas, puedes hacerlo desde la app. Si es con menos de 24 horas, escríbenos a <a href="mailto:bienestarysaludmental@uft.cl" style="color:#3d2f7a;">bienestarysaludmental@uft.cl</a>.</p>
      <p style="color:#a89ec0;font-size:12px;margin-top:24px;text-align:center;">Salud Mental y Bienestar Estudiantil UFT</p>
    </div>`
  );

  // 2. Correo a bienestar
  await enviarCorreo(CORREO_BIENESTAR, 'Bienestar UFT',
    `Nueva reserva — ${nombre} con ${psicologa}`,
    `<div style="font-family:'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#f9f8ff;border-radius:16px;">
      <h2 style="color:#1a1040;font-size:17px;margin-bottom:16px;">🗓 Nueva reserva agendada</h2>
      <div style="background:white;border-radius:12px;padding:20px;border:1.5px solid #ede9f8;margin-bottom:16px;">
        <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Estudiante</span><br/><strong>${nombre}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Correo</span><br/><strong>${correo}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Psicóloga</span><br/><strong>${psicologa}</strong></div>
        <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Fecha</span><br/><strong>${fechaFormateada}</strong></div>
        <div><span style="color:#7b6fa0;font-size:13px;">Hora</span><br/><strong>${horaRaw}</strong></div>
      </div>
      <p style="color:#a89ec0;font-size:12px;text-align:center;">Salud Mental y Bienestar Estudiantil UFT</p>
    </div>`
  );

  // 3. Correo a la psicóloga
  const correoPsicologa = CORREOS_PSICOLOGAS[psicologa];
  if (correoPsicologa) {
    await enviarCorreo(correoPsicologa, psicologa,
      `Nueva sesión agendada — ${nombre} · ${fechaFormateada} ${horaRaw}`,
      `<div style="font-family:'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#f9f8ff;border-radius:16px;">
        <h2 style="color:#1a1040;font-size:17px;margin-bottom:16px;">🗓 Nueva sesión agendada</h2>
        <div style="background:white;border-radius:12px;padding:20px;border:1.5px solid #ede9f8;margin-bottom:16px;">
          <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Estudiante</span><br/><strong>${nombre}</strong></div>
          <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Correo</span><br/><strong>${correo}</strong></div>
          <div style="margin-bottom:8px;"><span style="color:#7b6fa0;font-size:13px;">Fecha</span><br/><strong>${fechaFormateada}</strong></div>
          <div><span style="color:#7b6fa0;font-size:13px;">Hora</span><br/><strong>${horaRaw}</strong></div>
          ${evaluacion ? `<div style="margin-top:8px;"><span style="color:#7b6fa0;font-size:13px;">Código de evaluación</span><br/><strong>${evaluacion.codigo}</strong></div>` : ''}
        </div>
        <a href="${calendarLinkPsicologa}" style="display:block;text-align:center;padding:12px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:10px;font-weight:700;font-size:14px;color:#166534;text-decoration:none;margin-bottom:16px;">📅 Agregar a Google Calendar</a>
        <p style="color:#a89ec0;font-size:12px;text-align:center;">Salud Mental y Bienestar Estudiantil UFT</p>
      </div>`
    );
  }

  return res.status(200).json({ ok: true, correoEnviado, encuesta: evaluacion?.enlace || null });
}
