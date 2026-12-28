import { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';

const PSICOLOGAS = [
  { id: 2, nombre: 'Trinidad Montes', color: '#4A8FA3', avatar: 'TM' },
  { id: 3, nombre: 'Andrea García', color: '#A06B8A', avatar: 'AG' },
  { id: 5, nombre: 'Macarena Lisperguer', color: '#6B8F5E', avatar: 'ML' },
];

const CARRERAS = [
  'Ingeniería Civil','Ingeniería Comercial','Medicina','Derecho','Psicología',
  'Diseño','Arquitectura','Periodismo','Educación','Enfermería',
  'Bioquímica','Trabajo Social','Administración','Contabilidad','Otra',
];

const CORREO_BIENESTAR = 'bienestarysaludmental@uft.cl';

const SEMANAS_VENTANA_FIJA = 4;

const PLANTILLA_FIJA: Record<number, { dia: number; hora: string }[]> = {
  2: [ // Trinidad Montes
    { dia: 1, hora: '12:00' }, { dia: 1, hora: '15:00' },
    { dia: 3, hora: '11:00' }, { dia: 3, hora: '13:00' },
    { dia: 4, hora: '10:00' }, { dia: 4, hora: '13:00' },
    { dia: 5, hora: '10:00' },
  ],
  3: [ // Andrea García
    { dia: 1, hora: '15:00' },
    { dia: 2, hora: '10:00' }, { dia: 2, hora: '13:00' },
    { dia: 4, hora: '10:00' }, { dia: 4, hora: '12:00' },
    { dia: 5, hora: '10:00' }, { dia: 5, hora: '12:00' },
  ],
  5: [ // Macarena Lisperguer (desde el 12-11-2026)
    { dia: 2, hora: '11:00' }, { dia: 2, hora: '15:00' },
    { dia: 3, hora: '10:00' }, { dia: 3, hora: '11:00' }, { dia: 3, hora: '15:00' },
    { dia: 4, hora: '15:00' },
    { dia: 5, hora: '12:00' },
  ],
};

// Fecha desde la que se generan horarios fijos para psicólogas que se incorporan.
const INICIO_PLANTILLA: Record<number, string> = {
  5: '2026-11-12', // Macarena Lisperguer
};

function generarVentanaFija(semanas = SEMANAS_VENTANA_FIJA) {
  const dias: { fecha: string; dow: number }[] = [];
  const hoy = new Date();
  const totalDias = semanas * 7;
  for (let i = 0; i <= totalDias; i++) {
    const f = new Date(hoy);
    f.setDate(hoy.getDate() + i);
    const dow = f.getDay();
    if (dow === 0 || dow === 6) continue;
    dias.push({ fecha: fmtLocal(f), dow });
  }
  return dias;
}

interface DiaBloqueado {
  id: string;
  psicologa_id: number;
  fecha_inicio: string;
  fecha_fin: string;
  motivo: string | null;
  hora?: string | null;
  hora_hasta?: string | null;
}

async function cargarDiasBloqueados(): Promise<DiaBloqueado[]> {
  const { data } = await supabase.from('dias_bloqueados').select('*').order('fecha_inicio');
  return (data as DiaBloqueado[]) || [];
}

function horaEnRangoBloqueo(hora: string, desde?: string | null, hasta?: string | null) {
  if (!desde) return true;
  if (!hasta) return hora === desde;
  return hora >= desde && hora <= hasta;
}

function horaBloqueada(psiId: number, fecha: string, hora: string, bloqueos: DiaBloqueado[]) {
  return bloqueos.some(b =>
    b.psicologa_id === psiId && fecha >= b.fecha_inicio && fecha <= b.fecha_fin &&
    horaEnRangoBloqueo(hora, b.hora, b.hora_hasta)
  );
}

async function asegurarHorariosFijos(slotsActuales: Slot[], bloqueos: DiaBloqueado[] = []) {
  const ventana = generarVentanaFija();
  const existentes = new Set(slotsActuales.map(s => `${s.psicologa_id}|${s.fecha}|${s.hora}`));
  const nuevos: any[] = [];

  for (const psiIdStr of Object.keys(PLANTILLA_FIJA)) {
    const psiId = Number(psiIdStr);
    for (const bloque of PLANTILLA_FIJA[psiId]) {
      for (const { fecha, dow } of ventana) {
        if (dow !== bloque.dia) continue;
        if (INICIO_PLANTILLA[psiId] && fecha < INICIO_PLANTILLA[psiId]) continue;
        if (horaBloqueada(psiId, fecha, bloque.hora, bloqueos)) continue;
        const key = `${psiId}|${fecha}|${bloque.hora}`;
        if (existentes.has(key)) continue;
        existentes.add(key);
        nuevos.push({
          psicologa_id: psiId, fecha, hora: bloque.hora,
          disponible: true, realizada: false, reserva_tipo: 'fijo',
          nombre_estudiante: null, rut_estudiante: null, carrera: null, correo_estudiante: null,
        });
      }
    }
  }

  if (nuevos.length > 0) {
    await supabase
      .from('slots')
      .upsert(nuevos, { onConflict: 'psicologa_id,fecha,hora', ignoreDuplicates: true });
  }
  return nuevos.length;
}

async function limpiarVencidosSinReserva(slotsActuales: Slot[]) {
  const hoy = fmtLocal(new Date());
  const vencidos = slotsActuales.filter(s => s.disponible && !s.realizada && s.fecha < hoy);
  if (vencidos.length === 0) return 0;

  await supabase.from('slots_log').insert(vencidos.map(s => ({
    slot_id: s.id, psicologa_id: s.psicologa_id, fecha: s.fecha,
    hora: s.hora, reserva_tipo: s.reserva_tipo, accion: 'no_agendada',
  })));
  await supabase.from('slots').delete().in('id', vencidos.map(s => s.id));
  return vencidos.length;
}

const HORAS_DISPONIBLES = [
  '08:00','08:30','09:00','09:30','10:00','10:30','11:00','11:30',
  '12:00','12:30','13:00','14:00','14:30','15:00','15:30','16:00','16:30','17:00',
];

function formatFecha(fecha: string) {
  const [y, m, d] = fecha.split('-');
  const dias = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  const meses = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  return `${dias[dt.getDay()]} ${d} de ${meses[Number(m) - 1]}`;
}

function horasHasta(fecha: string, hora: string) {
  const ahora = new Date();
  const dt = new Date(`${fecha}T${hora}:00`);
  return (dt.getTime() - ahora.getTime()) / (1000 * 60 * 60);
}

function validarRut(rut: string) {
  const r = rut.replace(/[.\-]/g, '').toUpperCase();
  if (!/^\d{7,8}[0-9K]$/.test(r)) return false;
  const cuerpo = r.slice(0, -1);
  const dv = r.slice(-1);
  let suma = 0, mul = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const dvEsp = 11 - (suma % 11);
  const dvReal = dvEsp === 11 ? '0' : dvEsp === 10 ? 'K' : String(dvEsp);
  return dv === dvReal;
}

function fmtLocal(d: Date) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getFechasProximas(dias = 21) {
  const fechas: string[] = [];
  const hoy = new Date();
  for (let d = 0; d <= dias; d++) {
    const f = new Date(hoy);
    f.setDate(hoy.getDate() + d);
    if (f.getDay() === 0 || f.getDay() === 6) continue;
    fechas.push(fmtLocal(f));
  }
  return fechas;
}

function buildGoogleCalendarUrl({ titulo, fecha, hora, descripcion, duracion = 60 }: {
  titulo: string; fecha: string; hora: string; descripcion: string; duracion?: number;
}) {
  const [y, m, d] = fecha.split('-').map(Number);
  const [h, min] = hora.split(':').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${y}${pad(m)}${pad(d)}T${pad(h)}${pad(min)}00`;
  const end = new Date(y, m - 1, d, h, min + duracion);
  const endStr = `${end.getFullYear()}${pad(end.getMonth()+1)}${pad(end.getDate())}T${pad(end.getHours())}${pad(end.getMinutes())}00`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(titulo)}&dates=${start}/${endStr}&details=${encodeURIComponent(descripcion)}`;
}

interface Slot {
  id: string;
  psicologa_id: number;
  fecha: string;
  hora: string;
  disponible: boolean;
  nombre_estudiante: string | null;
  rut_estudiante: string | null;
  carrera: string | null;
  correo_estudiante: string | null;
  realizada: boolean;
  reserva_tipo: string | null;
  revisado?: boolean;
}

async function cargarSlots(): Promise<Slot[]> {
  const { data } = await supabase.from('slots').select('*').order('fecha').order('hora');
  return (data as Slot[]) || [];
}

async function cargarSlotsPublicos(): Promise<Slot[]> {
  const { data } = await supabase.from('slots_disponibles').select('*').order('fecha').order('hora');
  return ((data || []) as Array<{ id: string; psicologa_id: number; fecha: string; hora: string; disponible: boolean }>)
    .map(s => ({
      ...s,
      nombre_estudiante: null, rut_estudiante: null, carrera: null, correo_estudiante: null,
      realizada: false, reserva_tipo: null,
    }));
}

// ─── POLÍTICA DE PRIVACIDAD ───────────────────────────────────────────────────
function PoliticaPrivacidad({ onClose }: { onClose: () => void }) {
  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 2000, padding: 16,
    }}>
      <div style={{
        background: 'white', borderRadius: 20, padding: 28,
        width: '100%', maxWidth: 560, maxHeight: '85vh', overflowY: 'auto',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h2 style={{ fontSize: 17, fontWeight: 900, color: '#1a1040', margin: 0 }}>Política de Privacidad</h2>
          <button onClick={onClose} style={{
            background: '#f5f3ff', border: 'none', borderRadius: 8,
            width: 32, height: 32, fontSize: 18, cursor: 'pointer', color: '#7b6fa0',
          }}>×</button>
        </div>
        <div style={{ fontSize: 13, color: '#4a4560', lineHeight: 1.7 }}>
          <p style={{ color: '#7b6fa0', fontSize: 12, marginBottom: 16 }}>
            Salud Mental y Bienestar Estudiantil — Dirección de Asuntos Estudiantiles — Universidad Finis Terrae<br/>
            Última actualización: diciembre 2026
          </p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6 }}>1. Responsable del tratamiento</h3>
          <p>El equipo de <strong>Salud Mental y Bienestar Estudiantil</strong>, dependiente de la Dirección de Asuntos Estudiantiles de la Universidad Finis Terrae, es responsable del tratamiento de los datos personales recopilados a través de esta plataforma. Contacto: <a href="mailto:bienestarysaludmental@uft.cl" style={{ color: '#3d2f7a' }}>bienestarysaludmental@uft.cl</a></p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>2. Datos que recopilamos</h3>
          <p>Al agendar una hora, recopilamos exclusivamente: nombre completo, RUT, carrera y correo electrónico institucional. En esta plataforma <strong>no recopilamos</strong> información sobre el motivo de consulta, diagnósticos ni ningún dato de salud mental. Las encuestas voluntarias se responden en formularios de Google separados, identificadas con un código y no con su nombre, y piden su autorización antes de comenzar.</p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>3. Finalidad del tratamiento</h3>
          <p>Sus datos se utilizan exclusivamente para: gestionar y confirmar la reserva de hora de atención, enviar recordatorios de la sesión agendada y enviarle encuestas breves y voluntarias para preparar su atención y evaluar el servicio. No responderlas no afecta su atención.</p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>4. Base de legitimación</h3>
          <p>El tratamiento se basa en el <strong>consentimiento expreso, libre, específico e informado</strong> que usted otorga al momento de agendar su hora, conforme a la Ley N° 21.719 sobre Protección de Datos Personales de Chile.</p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>5. Almacenamiento y seguridad</h3>
          <p>Sus datos se almacenan en servidores seguros provistos por <strong>Supabase</strong> (infraestructura en la nube bajo estándares de seguridad internacionales). El acceso está restringido exclusivamente al equipo de Salud Mental y Bienestar Estudiantil.</p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>6. Conservación de datos</h3>
          <p>Su nombre, RUT, correo y carrera se conservan hasta <strong>1 año</strong> desde la fecha de la sesión agendada. Transcurrido ese plazo, estos datos se anonimizan automáticamente, conservándose únicamente el registro estadístico (fecha, hora y psicóloga) sin ninguna información que permita identificarlo.</p>
          <h3 style={{ fontSize: 13, fontWeight: 800, color: '#1a1040', marginBottom: 6, marginTop: 16 }}>7. Sus derechos</h3>
          <p>Conforme a la Ley N° 21.719, usted tiene derecho a <strong>acceder, rectificar, cancelar y oponerse</strong> al tratamiento de sus datos (derechos ARCO), así como a revocar su consentimiento en cualquier momento. Para ejercer estos derechos, contáctenos en: <a href="mailto:bienestarysaludmental@uft.cl" style={{ color: '#3d2f7a' }}>bienestarysaludmental@uft.cl</a></p>
        </div>
        <button onClick={onClose} style={{
          width: '100%', marginTop: 20, padding: 11, background: '#3d2f7a',
          color: 'white', border: 'none', borderRadius: 10,
          fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit',
        }}>Cerrar</button>
      </div>
    </div>
  );
}

// ─── BANNER DE CRISIS ─────────────────────────────────────────────────────────
function BannerCrisis() {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <div style={{ background: '#fff7ed', borderBottom: '1.5px solid #fed7aa', padding: '12px 24px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ fontSize: 13, color: '#92400e', lineHeight: 1.5 }}>
          <span style={{ fontWeight: 800 }}>🆘 ¿Estás en crisis?</span>
          {' '}En horario hábil dirígete a <strong>UPA o DAE</strong>.
          Fuera de horario ve a <strong>urgencias</strong>, llama al{' '}
          <a href="tel:*4141" style={{ color: '#92400e', fontWeight: 800 }}>*4141</a>
          {' '}o accede al{' '}
          <a href="https://www.programaquedatechile.cl" target="_blank" rel="noopener noreferrer"
            style={{ color: '#92400e', fontWeight: 800, textDecoration: 'underline' }}>
            chat del Programa Quédate
          </a>.
        </div>
        <button onClick={() => setVisible(false)} style={{
          background: 'none', border: 'none', cursor: 'pointer',
          color: '#92400e', fontSize: 18, padding: 0, flexShrink: 0,
        }}>×</button>
      </div>
    </div>
  );
}

// ─── MODAL DE RESERVA ─────────────────────────────────────────────────────────
function ModalReserva({ slot, onClose, onExito }: { slot: Slot; onClose: () => void; onExito: (s: Slot, encuesta: Promise<string | null>) => void }) {
  const p = PSICOLOGAS.find(x => x.id === slot.psicologa_id)!;
  const [nombre, setNombre] = useState('');
  const [rut, setRut] = useState('');
  const [carrera, setCarrera] = useState('');
  const [correo, setCorreo] = useState('');
  const [aceptaTerminos, setAceptaTerminos] = useState(false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [cargando, setCargando] = useState(false);
  const [verPolitica, setVerPolitica] = useState(false);

  async function handleReservar() {
    const e: Record<string, string> = {};
    if (!nombre.trim()) e.nombre = 'Requerido';
    if (!validarRut(rut)) e.rut = 'RUT inválido';
    if (!carrera) e.carrera = 'Requerido';
    if (!correo.includes('@')) e.correo = 'Correo inválido';
    if (!aceptaTerminos) e.terminos = 'Debes aceptar la política de privacidad para continuar';
    if (Object.keys(e).length) { setErrores(e); return; }
    setCargando(true);

    if (await rutEstaBloqueado(rut)) {
      setErrores({ rut: 'Tu RUT está bloqueado porque no avisaste y no llegaste a tu hora. Acércate a pedir una nueva hora.' });
      setCargando(false);
      return;
    }

    // ── RESERVA ATÓMICA vía RPC ──────────────────────────────────────────────
    // La función reservar_slot en Supabase hace el UPDATE con WHERE disponible=true
    // en una sola operación atómica, evitando que dos estudiantes tomen el mismo slot.
    const { data, error } = await supabase.rpc('reservar_slot', {
      p_slot_id: slot.id,
      p_nombre: nombre.trim(),
      p_rut: rut.trim(),
      p_carrera: carrera,
      p_correo: correo.trim(),
    });

    if (error || !data?.ok) {
      if (data?.error === 'hora_tomada') {
        setErrores({ nombre: 'Esta hora ya fue tomada por otro estudiante. Por favor elige otro horario.' });
      } else if (data?.error === 'muy_pronto') {
        setErrores({ nombre: 'Esta hora empieza en menos de 2 horas y ya no se puede reservar. Por favor elige otro horario.' });
      } else {
        setErrores({ nombre: 'No se pudo reservar. Intenta nuevamente.' });
      }
      setCargando(false);
      return;
    }
    // ─────────────────────────────────────────────────────────────────────────

    const psi = PSICOLOGAS.find(x => x.id === slot.psicologa_id);
    // Envía los correos y devuelve el enlace de la encuesta (null si no corresponde o si falla).
    const encuesta: Promise<string | null> = fetch('/api/send-confirmation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: nombre.trim(),
        correo: correo.trim(),
        psicologa: psi?.nombre,
        fechaRaw: slot.fecha,
        horaRaw: slot.hora,
      }),
    }).then(r => r.json()).then(r => r.encuesta || null).catch(() => null);
    onExito(slot, encuesta);
    setCargando(false);
  }

  return (
    <>
      {verPolitica && <PoliticaPrivacidad onClose={() => setVerPolitica(false)} />}
      <div style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000, padding: 16,
      }}>
        <div style={{
          background: 'white', borderRadius: 20, padding: 24,
          width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{
                width: 40, height: 40, borderRadius: 12, background: p.color, color: 'white',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 13,
              }}>{p.avatar}</div>
              <div>
                <div style={{ fontWeight: 800, fontSize: 15, color: '#1a1040' }}>{p.nombre}</div>
                <div style={{ fontSize: 13, color: '#7b6fa0' }}>{formatFecha(slot.fecha)} · {slot.hora}</div>
              </div>
            </div>
            <button onClick={onClose} style={{
              background: '#f5f3ff', border: 'none', borderRadius: 8,
              width: 32, height: 32, fontSize: 18, cursor: 'pointer', color: '#7b6fa0',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>×</button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Nombre completo</label>
              <input type="text" value={nombre} onChange={e => { setNombre(e.target.value); setErrores(p => ({...p, nombre: ''})); }}
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, boxSizing: 'border-box',
                  border: `1.5px solid ${errores.nombre ? '#e05a5a' : '#dcd7f0'}`, fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
              {errores.nombre && <div style={{ fontSize: 11, color: '#e05a5a', marginTop: 2 }}>{errores.nombre}</div>}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>RUT</label>
                <input type="text" value={rut} placeholder="12.345.678-9"
                  onChange={e => { setRut(e.target.value); setErrores(p => ({...p, rut: ''})); }}
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 8, boxSizing: 'border-box',
                    border: `1.5px solid ${errores.rut ? '#e05a5a' : '#dcd7f0'}`, fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
                {errores.rut && <div style={{ fontSize: 11, color: '#e05a5a', marginTop: 2 }}>{errores.rut}</div>}
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Correo institucional</label>
                <input type="email" value={correo}
                  onChange={e => { setCorreo(e.target.value); setErrores(p => ({...p, correo: ''})); }}
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 8, boxSizing: 'border-box',
                    border: `1.5px solid ${errores.correo ? '#e05a5a' : '#dcd7f0'}`, fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
                {errores.correo && <div style={{ fontSize: 11, color: '#e05a5a', marginTop: 2 }}>{errores.correo}</div>}
              </div>
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Carrera</label>
              <select value={carrera} onChange={e => { setCarrera(e.target.value); setErrores(p => ({...p, carrera: ''})); }}
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, boxSizing: 'border-box',
                  border: `1.5px solid ${errores.carrera ? '#e05a5a' : '#dcd7f0'}`, fontSize: 14, fontFamily: 'inherit', outline: 'none', background: 'white' }}>
                <option value="">Selecciona...</option>
                {CARRERAS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              {errores.carrera && <div style={{ fontSize: 11, color: '#e05a5a', marginTop: 2 }}>{errores.carrera}</div>}
            </div>

            {/* Aviso de una sola hora */}
            <div style={{
              background: '#f0edfc', border: '1.5px solid #c4b8e8',
              borderRadius: 10, padding: '10px 14px',
            }}>
              <span style={{ fontSize: 12, color: '#3d2f7a', lineHeight: 1.5 }}>
                🗓 <strong>Por favor agenda solo una hora.</strong> Nosotras nos aseguraremos de que puedas tomar la siguiente cuando corresponda.
              </span>
            </div>

            <div style={{
              background: '#fff7ed', border: '1.5px solid #fdba74',
              borderRadius: 10, padding: '10px 14px',
            }}>
              <span style={{ fontSize: 12, color: '#9a3412', lineHeight: 1.5 }}>
                ⚠️ Si no llegas a tu hora y no avisas con anticipación, tu RUT quedará bloqueado para agendar en línea y deberás solicitar tu próxima hora presencialmente en la DAE.
              </span>
            </div>

            <div style={{
              background: errores.terminos ? '#fff1f1' : '#f9f8ff',
              border: `1.5px solid ${errores.terminos ? '#fca5a5' : '#ede9f8'}`,
              borderRadius: 10, padding: '12px 14px',
            }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={aceptaTerminos}
                  onChange={e => { setAceptaTerminos(e.target.checked); setErrores(p => ({...p, terminos: ''})); }}
                  style={{ marginTop: 2, width: 16, height: 16, cursor: 'pointer', flexShrink: 0 }}
                />
                <span style={{ fontSize: 12, color: '#4a4560', lineHeight: 1.5 }}>
                  He leído y acepto que mis datos personales (nombre, RUT, carrera y correo) serán tratados por el equipo de Salud Mental y Bienestar Estudiantil UFT, para gestionar mi atención y enviarme encuestas voluntarias sobre ella.
                </span>
              </label>
              {errores.terminos && <div style={{ fontSize: 11, color: '#e05a5a', marginTop: 6 }}>{errores.terminos}</div>}
            </div>
          </div>

          <button onClick={handleReservar} disabled={cargando} style={{
            width: '100%', marginTop: 20, padding: 13,
            background: cargando ? '#a89ec0' : '#3d2f7a', color: 'white',
            border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 15,
            cursor: cargando ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
          }}>{cargando ? 'Agendando...' : 'Confirmar reserva'}</button>
        </div>
      </div>
    </>
  );
}

// ─── VISTA ESTUDIANTE ─────────────────────────────────────────────────────────
function VistaEstudiante({ slots, recargar }: { slots: Slot[]; recargar: () => void }) {
  const [psicologaFiltro, setPsicologaFiltro] = useState<number | null>(null);
  const [slotSel, setSlotSel] = useState<Slot | null>(null);
  const [exito, setExito] = useState<Slot | null>(null);
  const [encuesta, setEncuesta] = useState<{ slotId: Slot['id']; url: string } | null>(null);

  const disponibles = slots.filter(s => s.disponible && !s.realizada);
  const filtrados = psicologaFiltro ? disponibles.filter(s => s.psicologa_id === psicologaFiltro) : disponibles;

  function handleExito(s: Slot, enlace: Promise<string | null>) {
    setSlotSel(null);
    setExito(s);
    enlace.then(url => { if (url) setEncuesta({ slotId: s.id, url }); });
    recargar();
  }

  if (exito) return (
    <div style={{ textAlign: 'center', padding: '60px 24px' }}>
      <div style={{ fontSize: 56, marginBottom: 16 }}>✅</div>
      <h2 style={{ fontSize: 22, fontWeight: 900, color: '#1a1040', marginBottom: 8 }}>¡Hora agendada!</h2>
      <p style={{ color: '#7b6fa0', marginBottom: 8 }}>{PSICOLOGAS.find(p => p.id === exito.psicologa_id)?.nombre}</p>
      <p style={{ fontWeight: 700, color: '#3d2f7a', marginBottom: 20 }}>{formatFecha(exito.fecha)} a las {exito.hora}</p>
      <a href={buildGoogleCalendarUrl({
        titulo: `Consejería · Salud Mental y Bienestar Estudiantil — ${PSICOLOGAS.find(p => p.id === exito.psicologa_id)?.nombre}`,
        fecha: exito.fecha, hora: exito.hora,
        descripcion: `Sesión de atención psicológica en Salud Mental y Bienestar Estudiantil UFT.\nPsicóloga: ${PSICOLOGAS.find(p => p.id === exito.psicologa_id)?.nombre}\nContacto: ${CORREO_BIENESTAR}`,
      })} target="_blank" rel="noopener noreferrer" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
        width: '100%', padding: '12px', background: '#f0fdf4', border: '1.5px solid #86efac',
        borderRadius: 12, fontWeight: 700, fontSize: 14, color: '#166534',
        textDecoration: 'none', boxSizing: 'border-box', marginBottom: 12,
      }}>📅 Agregar a Google Calendar</a>
      {encuesta?.slotId === exito.id && (
        <div style={{
          background: 'white', border: '1.5px solid #ede9f8', borderRadius: 12,
          padding: 16, marginBottom: 12, textAlign: 'left',
        }}>
          <div style={{ fontWeight: 800, fontSize: 15, color: '#1a1040', marginBottom: 6 }}>Antes de tu hora: 2 minutos</div>
          <p style={{ fontSize: 14, color: '#4a4560', lineHeight: 1.6, margin: '0 0 12px' }}>
            Responde estas preguntas para que tu psicóloga prepare mejor la sesión. Es voluntario y no cambia tu atención.
          </p>
          <a href={encuesta.url} target="_blank" rel="noopener noreferrer" style={{
            display: 'block', textAlign: 'center', padding: 12, background: '#3d2f7a', color: 'white',
            borderRadius: 10, fontWeight: 700, fontSize: 14, textDecoration: 'none',
          }}>📝 Responder encuesta</a>
        </div>
      )}
      <button onClick={() => setExito(null)} style={{
        width: '100%', padding: '12px 28px', background: '#3d2f7a', color: 'white',
        border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14,
        cursor: 'pointer', fontFamily: 'inherit',
      }}>Agendar otra hora</button>
    </div>
  );

  return (
    <div>
      {slotSel && <ModalReserva slot={slotSel} onClose={() => setSlotSel(null)} onExito={handleExito} />}
      <h2 style={{ fontSize: 20, fontWeight: 900, color: '#1a1040', marginBottom: 4 }}>Agendar hora</h2>
      <p style={{ color: '#7b6fa0', marginBottom: 20, fontSize: 14 }}>Selecciona un horario disponible</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        <button onClick={() => setPsicologaFiltro(null)} style={{
          padding: '8px 14px', borderRadius: 8, border: '1.5px solid',
          borderColor: psicologaFiltro === null ? '#3d2f7a' : '#dcd7f0',
          background: psicologaFiltro === null ? '#3d2f7a' : 'white',
          color: psicologaFiltro === null ? 'white' : '#7b6fa0',
          fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
        }}>Cualquier psicóloga</button>
        {PSICOLOGAS.map(p => (
          <button key={p.id} onClick={() => setPsicologaFiltro(p.id)} style={{
            padding: '8px 14px', borderRadius: 8, border: '1.5px solid',
            borderColor: psicologaFiltro === p.id ? p.color : '#dcd7f0',
            background: psicologaFiltro === p.id ? p.color : 'white',
            color: psicologaFiltro === p.id ? 'white' : '#7b6fa0',
            fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
          }}>{p.nombre}</button>
        ))}
      </div>
      {filtrados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>No hay horarios disponibles</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtrados.map(s => {
            const p = PSICOLOGAS.find(x => x.id === s.psicologa_id)!;
            return (
              <div key={s.id} style={{
                background: 'white', borderRadius: 14, padding: 16, border: '1.5px solid #ede9f8',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{
                    width: 36, height: 36, borderRadius: 10, background: p.color, color: 'white',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 12,
                  }}>{p.avatar}</div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1040' }}>{p.nombre}</div>
                    <div style={{ fontSize: 12, color: '#7b6fa0' }}>{formatFecha(s.fecha)} · {s.hora}</div>
                  </div>
                </div>
                <button onClick={() => setSlotSel(s)} style={{
                  padding: '8px 16px', background: '#3d2f7a', color: 'white',
                  border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13,
                  cursor: 'pointer', fontFamily: 'inherit',
                }}>Reservar</button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── VISTA CANCELAR ───────────────────────────────────────────────────────────
function VistaCancelar({ recargar }: { recargar: () => void }) {
  const [rut, setRut] = useState('');
  const [correo, setCorreo] = useState('');
  const [buscado, setBuscado] = useState<{ rut: string; correo: string } | null>(null);
  const [misReservas, setMisReservas] = useState<Slot[]>([]);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [buscando, setBuscando] = useState(false);

  async function buscar() {
    if (!validarRut(rut)) { setError('RUT inválido'); return; }
    if (!correo.includes('@')) { setError('Escribe el correo con que reservaste'); return; }
    setError(''); setBuscando(true); setBuscado({ rut, correo });
    try {
      const resp = await fetch('/api/buscar-reserva', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rut, correo }),
      });
      const body = await resp.json();
      if (!resp.ok) { setError(body.error || 'Error al buscar'); setMisReservas([]); }
      else setMisReservas((body.reservas || []) as Slot[]);
    } catch {
      setError('Error de red al buscar');
      setMisReservas([]);
    }
    setBuscando(false);
  }

  async function handleCancelar(s: Slot) {
    setCargando(true);
    const resp = await fetch('/api/cancelar-reserva', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: s.id, ...buscado }),
    });
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}));
      setError(body.error || 'No se pudo cancelar');
      setCargando(false);
      return;
    }
    fetch('/api/send-cancellation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: s.nombre_estudiante,
        correo: s.correo_estudiante,
        psicologaId: s.psicologa_id,
        fechaRaw: s.fecha,
        horaRaw: s.hora,
      }),
    });
    setMisReservas(prev => prev.filter(r => r.id !== s.id));
    recargar();
    setCargando(false);
  }

  function buildCorreo(s: Slot) {
    const p = PSICOLOGAS.find(x => x.id === s.psicologa_id);
    const subject = encodeURIComponent(`Solicitud de cancelación — ${s.nombre_estudiante}`);
    const body = encodeURIComponent(
      `Estimado equipo de Salud Mental y Bienestar Estudiantil,\n\nSolicito cancelar mi sesión con menos de 24 horas de anticipación.\n\n` +
      `Mis datos:\n• Nombre: ${s.nombre_estudiante}\n• RUT: ${s.rut_estudiante}\n` +
      `• Correo: ${s.correo_estudiante}\n• Psicóloga: ${p?.nombre}\n` +
      `• Fecha y hora: ${formatFecha(s.fecha)} a las ${s.hora}\n\nSaludos`
    );
    return `mailto:${CORREO_BIENESTAR}?subject=${subject}&body=${body}`;
  }

  return (
    <div>
      <h2 style={{ fontSize: 20, fontWeight: 900, color: '#1a1040', marginBottom: 4 }}>Cancelar hora</h2>
      <p style={{ color: '#7b6fa0', marginBottom: 20, fontSize: 14 }}>Para proteger tu información, te pedimos los mismos datos con que reservaste.</p>
      <form onSubmit={e => { e.preventDefault(); buscar(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 700, color: '#5d5282' }}>RUT
          <input value={rut} onChange={e => { setRut(e.target.value); setError(''); }} placeholder="12.345.678-9"
            style={{ padding: '11px 14px', borderRadius: 10, boxSizing: 'border-box', width: '100%',
              border: `1.5px solid ${error ? '#e05a5a' : '#dcd7f0'}`, fontSize: 16, fontFamily: 'inherit' }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 700, color: '#5d5282' }}>Correo con que reservaste
          <input type="email" autoComplete="email" value={correo} onChange={e => { setCorreo(e.target.value); setError(''); }}
            style={{ padding: '11px 14px', borderRadius: 10, boxSizing: 'border-box', width: '100%',
              border: `1.5px solid ${error ? '#e05a5a' : '#dcd7f0'}`, fontSize: 16, fontFamily: 'inherit' }} />
        </label>
        <button type="submit" disabled={buscando} style={{
          padding: '12px 20px', background: '#3d2f7a', color: 'white',
          border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 15,
          cursor: 'pointer', fontFamily: 'inherit',
        }}>{buscando ? 'Buscando…' : 'Buscar mi hora'}</button>
      </form>
      {error && <div style={{ fontSize: 12, color: '#e05a5a', marginBottom: 12 }}>{error}</div>}
      {buscado && !buscando && misReservas.length === 0 && !error && (
        <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>No encontramos horas activas con esos datos. Revisa que el correo sea el mismo con que reservaste.</div>
      )}
      {misReservas.map(s => {
        const p = PSICOLOGAS.find(x => x.id === s.psicologa_id)!;
        const urgente = horasHasta(s.fecha, s.hora) < 24;
        return (
          <div key={s.id} style={{ background: 'white', borderRadius: 14, padding: 16, border: '1.5px solid #ede9f8', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: p.color, color: 'white',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 12 }}>{p.avatar}</div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1040' }}>{p.nombre}</div>
                <div style={{ fontSize: 12, color: '#7b6fa0' }}>{formatFecha(s.fecha)} · {s.hora}</div>
              </div>
            </div>
            {urgente && (
              <div style={{ background: '#fef3c7', border: '1.5px solid #fcd34d', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontSize: 13 }}>
                ⚠️ Faltan menos de 24 horas. Debes contactar a bienestar por correo.
                <div style={{ fontSize: 12, fontWeight: 700, color: '#92400e', marginTop: 4 }}>📧 {CORREO_BIENESTAR}</div>
              </div>
            )}
            {urgente ? (
              <a href={buildCorreo(s)} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                width: '100%', padding: '11px', background: '#fef3c7', border: '1.5px solid #fcd34d',
                borderRadius: 10, fontWeight: 700, fontSize: 13, color: '#92400e',
                textDecoration: 'none', boxSizing: 'border-box',
              }}>✉️ Enviar correo de cancelación</a>
            ) : (
              <button onClick={() => handleCancelar(s)} disabled={cargando} style={{
                width: '100%', padding: '11px', background: '#fff1f1', border: '1.5px solid #fca5a5',
                borderRadius: 10, fontWeight: 700, fontSize: 13, color: '#b91c1c',
                cursor: 'pointer', fontFamily: 'inherit',
              }}>Cancelar esta hora</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function getRangoSemanaActual() {
  const hoy = new Date();
  const dow = hoy.getDay();
  const offsetLunes = dow === 0 ? -6 : 1 - dow;
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() + offsetLunes);
  const viernes = new Date(lunes);
  viernes.setDate(lunes.getDate() + 4);
  return { inicio: fmtLocal(lunes), fin: fmtLocal(viernes) };
}

interface SlotLog {
  id: string;
  slot_id: string | null;
  psicologa_id: number;
  fecha: string;
  hora: string | null;
  reserva_tipo: string | null;
  accion: string;
  eliminado_en: string;
  fecha_fin?: string | null;
  motivo?: string | null;
  nombre_estudiante?: string | null;
  correo_estudiante?: string | null;
  rut_estudiante?: string | null;
  hora_hasta?: string | null;
}

interface RutBloqueado {
  rut: string;
  nombre_estudiante: string | null;
  motivo: string | null;
  fecha_bloqueo: string;
  slot_id_origen: string | null;
  activo: boolean;
  fecha_desbloqueo: string | null;
}

async function registrarEliminacion(slot: Slot, accion: 'eliminado' | 'cancelada_bloqueo' | 'cancelada_equipo' = 'eliminado') {
  await supabase.from('slots_log').insert({
    slot_id: slot.id, psicologa_id: slot.psicologa_id, fecha: slot.fecha,
    hora: slot.hora, reserva_tipo: slot.reserva_tipo, accion,
    nombre_estudiante: slot.nombre_estudiante || null,
    correo_estudiante: slot.correo_estudiante || null,
    rut_estudiante: slot.rut_estudiante || null,
  });
}

async function registrarBloqueo(psicologaId: number, fechaInicio: string, fechaFin: string, motivo: string, accion: 'bloqueo_creado' | 'bloqueo_eliminado', hora?: string, horaHasta?: string) {
  await supabase.from('slots_log').insert({
    psicologa_id: psicologaId, fecha: fechaInicio, fecha_fin: fechaFin,
    motivo: motivo || null, accion, hora: hora || null, hora_hasta: horaHasta || null,
  });
}

const ACCIONES_SEGUIMIENTO: Record<string, { label: string; color: string }> = {
  cancelada_estudiante: { label: 'Cancelada por el estudiante', color: '#b45309' },
  cancelada_equipo: { label: 'Cancelada por el equipo', color: '#7c3aed' },
  cancelada_bloqueo: { label: 'Cancelada por bloqueo de horario', color: '#0e7490' },
  eliminado: { label: 'Hora eliminada con reserva', color: '#475569' },
  no_show: { label: 'No asistió', color: '#b91c1c' },
};

async function cargarSeguimiento(): Promise<SlotLog[]> {
  const { data } = await supabase.from('slots_log').select('*')
    .in('accion', Object.keys(ACCIONES_SEGUIMIENTO))
    .not('nombre_estudiante', 'is', null)
    .order('eliminado_en', { ascending: false }).limit(500);
  return (data as SlotLog[]) || [];
}

async function cargarBitacora(): Promise<SlotLog[]> {
  const { data } = await supabase.from('slots_log').select('*').order('eliminado_en', { ascending: false }).limit(100);
  return (data as SlotLog[]) || [];
}

async function rutEstaBloqueado(rut: string): Promise<boolean> {
  try {
    const resp = await fetch('/api/verificar-bloqueo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rut }),
    });
    if (!resp.ok) return false;
    const body = await resp.json();
    return !!body.bloqueado;
  } catch {
    return false;
  }
}

async function marcarNoAsistio(slot: Slot) {
  const rutLimpio = (slot.rut_estudiante || '').replace(/[.\-]/g, '').toUpperCase();
  await supabase.from('slots_log').insert({
    slot_id: slot.id, psicologa_id: slot.psicologa_id, fecha: slot.fecha,
    hora: slot.hora, reserva_tipo: slot.reserva_tipo, accion: 'no_show',
    nombre_estudiante: slot.nombre_estudiante || null,
    correo_estudiante: slot.correo_estudiante || null,
    rut_estudiante: slot.rut_estudiante || null,
  });
  await supabase.from('slots').update({ realizada: true }).eq('id', slot.id);
  if (rutLimpio) {
    await supabase.from('ruts_bloqueados').upsert({
      rut: rutLimpio,
      nombre_estudiante: slot.nombre_estudiante || null,
      motivo: 'Inasistencia sin aviso',
      fecha_bloqueo: new Date().toISOString(),
      slot_id_origen: slot.id,
      activo: true,
      fecha_desbloqueo: null,
    }, { onConflict: 'rut' });
  }
}

async function cargarRutsBloqueados(): Promise<RutBloqueado[]> {
  const { data } = await supabase.from('ruts_bloqueados').select('*').eq('activo', true).order('fecha_bloqueo', { ascending: false });
  return (data as RutBloqueado[]) || [];
}

async function desbloquearRut(rut: string) {
  await supabase.from('ruts_bloqueados').update({
    activo: false, fecha_desbloqueo: new Date().toISOString(),
  }).eq('rut', rut);
}

// ─── PANEL ADMIN ──────────────────────────────────────────────────────────────
function PanelAdmin({ slots, recargar, recargarConAutosanado, diasBloqueados }: { slots: Slot[]; recargar: () => void; recargarConAutosanado: () => void; diasBloqueados: DiaBloqueado[] }) {
  const mostrarBitacora = typeof window !== 'undefined' && window.location.search.includes('bitacora');
  const [tab, setTab] = useState<'horarios' | 'reservas' | 'bitacora' | 'bloqueados' | 'seguimiento'>('reservas');
  const [psicologaFiltro, setPsicologaFiltro] = useState<number>(1);
  const [cargando, setCargando] = useState(false);
  const [nuevaFecha, setNuevaFecha] = useState('');
  const [nuevaHora, setNuevaHora] = useState('');
  const [nuevaPsi, setNuevaPsi] = useState<number>(1);
  const [msgExito, setMsgExito] = useState('');
  const [bloqueoInicio, setBloqueoInicio] = useState('');
  const [bloqueoFin, setBloqueoFin] = useState('');
  const [bloqueoMotivo, setBloqueoMotivo] = useState('');
  const [bloqueoHoraDesde, setBloqueoHoraDesde] = useState('');
  const [bloqueoHoraHasta, setBloqueoHoraHasta] = useState('');
  const [bitacora, setBitacora] = useState<SlotLog[]>([]);
  const [seguimiento, setSeguimiento] = useState<SlotLog[]>([]);
  const [segTipo, setSegTipo] = useState('');
  const [segPsi, setSegPsi] = useState(0);
  const [rutsBloqueados, setRutsBloqueados] = useState<RutBloqueado[]>([]);
  const [notificarEstudiantes, setNotificarEstudiantes] = useState(true);

  useEffect(() => {
    if (tab === 'bitacora') cargarBitacora().then(setBitacora);
    if (tab === 'seguimiento') cargarSeguimiento().then(setSeguimiento);
    if (tab === 'bloqueados') cargarRutsBloqueados().then(setRutsBloqueados);
  }, [tab]);

  async function handleDesbloquear(rut: string) {
    if (!confirm('¿Confirmas que el estudiante vino presencialmente y quieres desbloquear su RUT?')) return;
    setCargando(true);
    await desbloquearRut(rut);
    setRutsBloqueados(await cargarRutsBloqueados());
    setCargando(false);
  }

  const { inicio: inicioSemana, fin: finSemana } = getRangoSemanaActual();
  const conteoSemanal = (psiId: number) =>
    slots.filter(s => s.psicologa_id === psiId && s.fecha >= inicioSemana && s.fecha <= finSemana).length;

  const reservasActivas = slots
    .filter(s => s.psicologa_id === psicologaFiltro && !s.disponible && !s.realizada)
    .sort((a, b) => Number(!!a.revisado) - Number(!!b.revisado));
  const horariosDisponibles = slots.filter(s => s.psicologa_id === psicologaFiltro && s.disponible);

  async function bloquearRango() {
    if (!bloqueoInicio || !bloqueoFin) return;
    setCargando(true);
    const aEliminar = slots.filter(s =>
      s.psicologa_id === psicologaFiltro && s.disponible &&
      s.fecha >= bloqueoInicio && s.fecha <= bloqueoFin &&
      horaEnRangoBloqueo(s.hora, bloqueoHoraDesde, bloqueoHoraHasta)
    );
    for (const s of aEliminar) {
      await registrarEliminacion(s);
      await supabase.from('slots').delete().eq('id', s.id);
    }

    const aCancelar = slots.filter(s =>
      s.psicologa_id === psicologaFiltro && !s.disponible && !s.realizada &&
      s.fecha >= bloqueoInicio && s.fecha <= bloqueoFin &&
      horaEnRangoBloqueo(s.hora, bloqueoHoraDesde, bloqueoHoraHasta)
    );
    let notificados = 0;
    const erroresCorreo: string[] = [];
    for (const s of aCancelar) {
      if (notificarEstudiantes && s.correo_estudiante) {
          try {
            const resp = await fetch('/api/send-cancelacion-fuerza-mayor', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                nombre: s.nombre_estudiante, correo: s.correo_estudiante,
                psicologaId: s.psicologa_id, fechaRaw: s.fecha, horaRaw: s.hora,
                motivo: bloqueoMotivo,
              }),
            });
            if (resp.ok) notificados++;
            else {
              const cuerpo = await resp.json().catch(() => ({}));
              erroresCorreo.push(`${s.correo_estudiante}: ${cuerpo.error || resp.status}`);
            }
          } catch (e: any) {
            erroresCorreo.push(`${s.correo_estudiante}: ${e?.message || 'error de red'}`);
          }
      }
      // La hora queda dentro del bloqueo: se elimina, NO se vuelve a dejar disponible.
      await registrarEliminacion(s, 'cancelada_bloqueo');
      await supabase.from('slots').delete().eq('id', s.id);
    }

    await supabase.from('dias_bloqueados').insert({
      psicologa_id: psicologaFiltro, fecha_inicio: bloqueoInicio, fecha_fin: bloqueoFin,
      motivo: bloqueoMotivo || null, hora: bloqueoHoraDesde || null, hora_hasta: bloqueoHoraHasta || null,
    });
    await registrarBloqueo(psicologaFiltro, bloqueoInicio, bloqueoFin, bloqueoMotivo, 'bloqueo_creado', bloqueoHoraDesde, bloqueoHoraHasta);
    const hayErrores = erroresCorreo.length > 0;
    const etiquetaHora = bloqueoHoraHasta ? `de ${bloqueoHoraDesde} a ${bloqueoHoraHasta}` : bloqueoHoraDesde ? `solo ${bloqueoHoraDesde}` : '';
    setMsgExito(
      `${hayErrores ? '⚠️' : '✅'} Bloqueado del ${bloqueoInicio} al ${bloqueoFin}` +
      (etiquetaHora ? ` (${etiquetaHora})` : '') +
      ` (${aEliminar.length} horarios liberados` +
      (notificarEstudiantes && aCancelar.length > 0 ? `, ${notificados}/${aCancelar.length} estudiante(s) notificado(s))` : ')') +
      (hayErrores ? ` — Errores: ${erroresCorreo.join(' | ')}` : '')
    );
    setTimeout(() => setMsgExito(''), hayErrores ? 15000 : 5000);
    setBloqueoInicio(''); setBloqueoFin(''); setBloqueoMotivo(''); setBloqueoHoraDesde(''); setBloqueoHoraHasta('');
    recargarConAutosanado();
    setCargando(false);
  }

  async function desbloquear(id: string) {
    setCargando(true);
    const b = diasBloqueados.find(x => x.id === id);
    if (b) await registrarBloqueo(b.psicologa_id, b.fecha_inicio, b.fecha_fin, b.motivo || '', 'bloqueo_eliminado', b.hora || undefined, b.hora_hasta || undefined);
    await supabase.from('dias_bloqueados').delete().eq('id', id);
    recargarConAutosanado();
    setCargando(false);
  }

  const bloqueosPsicologa = diasBloqueados.filter(b => b.psicologa_id === psicologaFiltro);
  const reservasEnRangoBloqueo = (b: DiaBloqueado) =>
    slots.filter(s => s.psicologa_id === b.psicologa_id && !s.disponible && !s.realizada &&
      s.fecha >= b.fecha_inicio && s.fecha <= b.fecha_fin && horaEnRangoBloqueo(s.hora, b.hora, b.hora_hasta));

  async function agregarHorario() {
    if (!nuevaFecha || !nuevaHora) return;
    const existe = slots.find(s => s.psicologa_id === nuevaPsi && s.fecha === nuevaFecha && s.hora === nuevaHora);
    if (existe) { setMsgExito('⚠️ Ese horario ya existe'); setTimeout(() => setMsgExito(''), 3000); return; }
    setCargando(true);
    await supabase.from('slots').insert({
      psicologa_id: nuevaPsi, fecha: nuevaFecha, hora: nuevaHora,
      disponible: true, realizada: false, reserva_tipo: 'manual',
      nombre_estudiante: null, rut_estudiante: null, carrera: null, correo_estudiante: null,
    });
    setMsgExito('✅ Horario agregado');
    setTimeout(() => setMsgExito(''), 3000);
    setNuevaFecha(''); setNuevaHora('');
    recargar();
    setCargando(false);
  }

  async function eliminarHorario(id: string) {
    const slot = slots.find(s => s.id === id);
    setCargando(true);
    if (slot) await registrarEliminacion(slot);
    await supabase.from('slots').delete().eq('id', id);
    recargar();
    setCargando(false);
  }

  async function marcarRealizada(id: string) {
    setCargando(true);
    await supabase.from('slots').update({ realizada: true }).eq('id', id);
    recargar();
    setCargando(false);
  }

  async function toggleRevisado(id: string, actual: boolean) {
    setCargando(true);
    await supabase.from('slots').update({ revisado: !actual }).eq('id', id);
    recargar();
    setCargando(false);
  }

  async function noAsistio(s: Slot) {
    if (!confirm(`¿Confirmas que ${s.nombre_estudiante} no llegó y no avisó?\n\nSu RUT quedará bloqueado y se le enviará un correo automático.`)) return;
    setCargando(true);
    await marcarNoAsistio(s);
    if (s.correo_estudiante) {
      const psi = PSICOLOGAS.find(p => p.id === s.psicologa_id);
      fetch('/api/send-noshow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: s.nombre_estudiante,
          correo: s.correo_estudiante,
          psicologa: psi?.nombre,
          fechaRaw: s.fecha,
          horaRaw: s.hora,
        }),
      });
    }
    recargar();
    setCargando(false);
  }

  async function cancelarAdmin(id: string) {
    setCargando(true);
    const slotCancelado = slots.find(s => s.id === id);
    if (slotCancelado) await registrarEliminacion(slotCancelado, 'cancelada_equipo');
    await supabase.from('slots').update({
      disponible: true, nombre_estudiante: null,
      rut_estudiante: null, carrera: null, correo_estudiante: null,
    }).eq('id', id);
    recargar();
    setCargando(false);
  }

  const fechasProximas = getFechasProximas(60);

  return (
    <div>
      <h2 style={{ fontSize: 20, fontWeight: 900, color: '#1a1040', marginBottom: 4 }}>Panel de psicólogas</h2>
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, borderBottom: '2px solid #ede9f8' }}>
        {([['reservas', '📋 Reservas activas'], ['horarios', '🗓 Gestionar horarios'], ['bloqueados', '🚫 RUTs bloqueados'], ['seguimiento', '🔎 Seguimiento'], ...(mostrarBitacora ? [['bitacora', '🕵️ Bitácora']] : [])] as [typeof tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '10px 16px', border: 'none', background: 'none',
            fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
            color: tab === t ? '#3d2f7a' : '#a89ec0',
            borderBottom: tab === t ? '2px solid #3d2f7a' : '2px solid transparent',
            marginBottom: -2,
          }}>{label}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        {PSICOLOGAS.map(p => {
          const conteo = conteoSemanal(p.id);
          const objetivo = PLANTILLA_FIJA[p.id]?.length ?? 6;
          return (
            <button key={p.id} onClick={() => setPsicologaFiltro(p.id)} style={{
              padding: '8px 14px', borderRadius: 8, border: '1.5px solid',
              borderColor: psicologaFiltro === p.id ? p.color : '#dcd7f0',
              background: psicologaFiltro === p.id ? p.color : 'white',
              color: psicologaFiltro === p.id ? 'white' : '#7b6fa0',
              fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', gap: 6,
            }}>
              {p.nombre}
              <span style={{
                fontSize: 11, fontWeight: 900, padding: '1px 7px', borderRadius: 20,
                background: psicologaFiltro === p.id ? 'rgba(255,255,255,0.25)' : (conteo < objetivo ? '#fff1f1' : '#f0fdf4'),
                color: psicologaFiltro === p.id ? 'white' : (conteo < objetivo ? '#b91c1c' : '#166534'),
              }}>{conteo}/{objetivo}</span>
            </button>
          );
        })}
      </div>

      {tab === 'seguimiento' && (() => {
        const filtrados = seguimiento.filter(l => (!segTipo || l.accion === segTipo) && (!segPsi || l.psicologa_id === segPsi));
        const selStyle = { padding: '8px 10px', borderRadius: 8, border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', background: 'white' };
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, color: '#a89ec0' }}>Estudiantes con horas canceladas, eliminadas o con inasistencia. Las cancelaciones se registran desde el 9 de noviembre de 2026.</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
              <select value={segTipo} onChange={e => setSegTipo(e.target.value)} style={selStyle}>
                <option value=''>Todos los tipos</option>
                {Object.entries(ACCIONES_SEGUIMIENTO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              <select value={segPsi} onChange={e => setSegPsi(Number(e.target.value))} style={selStyle}>
                <option value={0}>Todas las psicólogas</option>
                {PSICOLOGAS.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
              <span style={{ fontSize: 12, color: '#7b6fa0', alignSelf: 'center' }}>{filtrados.length} registro(s)</span>
            </div>
            {filtrados.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>Sin registros</div>
            ) : filtrados.map(log => {
              const tipo = ACCIONES_SEGUIMIENTO[log.accion];
              return (
                <div key={log.id} style={{ background: 'white', borderRadius: 10, padding: '10px 14px', border: '1.5px solid #ede9f8', borderLeft: `4px solid ${tipo.color}`, fontSize: 13 }}>
                  <div style={{ fontWeight: 700, color: tipo.color, fontSize: 12 }}>{tipo.label}</div>
                  <div style={{ marginTop: 2 }}><strong>{log.nombre_estudiante}</strong>{log.rut_estudiante ? ` · ${log.rut_estudiante}` : ''}{log.correo_estudiante ? ` · ${log.correo_estudiante}` : ''}</div>
                  <div style={{ fontSize: 12, color: '#7b6fa0', marginTop: 2 }}>Hora: {formatFecha(log.fecha)} · {log.hora} · {PSICOLOGAS.find(p => p.id === log.psicologa_id)?.nombre ?? 'Psicóloga anterior'}</div>
                  <div style={{ fontSize: 11, color: '#a89ec0', marginTop: 2 }}>Registrado: {new Date(log.eliminado_en).toLocaleString('es-CL')}</div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {tab === 'bitacora' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: '#a89ec0', marginBottom: 4 }}>Últimos movimientos (todas las psicólogas)</div>
          {bitacora.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>Sin movimientos registrados</div>
          ) : (
            bitacora.map(log => (
              <div key={log.id} style={{ background: 'white', borderRadius: 10, padding: '10px 14px', border: '1.5px solid #ede9f8', fontSize: 13 }}>
                <strong>{PSICOLOGAS.find(p => p.id === log.psicologa_id)?.nombre}</strong>
                {log.accion === 'eliminado' && (<>{' · 🗑 eliminó '}{formatFecha(log.fecha)} · {log.hora}{log.reserva_tipo === 'fijo' && <span style={{ color: '#b91c1c', fontWeight: 700 }}> (era fijo)</span>}{log.nombre_estudiante && (<div style={{ fontSize: 12, color: '#7b6fa0', marginTop: 2 }}>Estudiante: {log.nombre_estudiante}{log.correo_estudiante ? ` · ${log.correo_estudiante}` : ''}</div>)}</>)}
                {log.accion === 'bloqueo_creado' && (<>{' · 🏖 bloqueó del '}{formatFecha(log.fecha)}{' al '}{log.fecha_fin && formatFecha(log.fecha_fin)}{log.hora && <span style={{ color: '#92702a' }}> ({log.hora_hasta ? `de ${log.hora} a ${log.hora_hasta}` : `solo ${log.hora}`})</span>}{log.motivo && <span style={{ color: '#7b6fa0' }}> — {log.motivo}</span>}</>)}
                {log.accion === 'bloqueo_eliminado' && (<>{' · ✅ desbloqueó del '}{formatFecha(log.fecha)}{' al '}{log.fecha_fin && formatFecha(log.fecha_fin)}{log.hora && <span style={{ color: '#92702a' }}> ({log.hora_hasta ? `de ${log.hora} a ${log.hora_hasta}` : `solo ${log.hora}`})</span>}{log.motivo && <span style={{ color: '#7b6fa0' }}> — {log.motivo}</span>}</>)}
                {ACCIONES_SEGUIMIENTO[log.accion] && log.accion !== 'eliminado' && (<>{' · '}{ACCIONES_SEGUIMIENTO[log.accion].label.toLowerCase()}{' '}{formatFecha(log.fecha)} · {log.hora}{log.nombre_estudiante && (<div style={{ fontSize: 12, color: '#7b6fa0', marginTop: 2 }}>Estudiante: {log.nombre_estudiante}{log.correo_estudiante ? ` · ${log.correo_estudiante}` : ''}</div>)}</>)}
                {log.accion === 'no_agendada' && (<>{' · 📭 venció sin agendar '}{formatFecha(log.fecha)} · {log.hora}</>)}
                <div style={{ fontSize: 11, color: '#a89ec0', marginTop: 2 }}>{new Date(log.eliminado_en).toLocaleString('es-CL')}</div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'bloqueados' && (
        <div>
          <div style={{ fontSize: 12, color: '#a89ec0', marginBottom: 12 }}>
            Estudiantes que no llegaron y no avisaron. No pueden agendar en línea hasta que se desbloqueen.
          </div>
          {rutsBloqueados.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>No hay RUTs bloqueados</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {rutsBloqueados.map(r => (
                <div key={r.rut} style={{ background: 'white', borderRadius: 14, padding: 16, border: '1.5px solid #fdba74' }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: '#1a1040', marginBottom: 4 }}>{r.nombre_estudiante || '(sin nombre)'}</div>
                  <div style={{ fontSize: 13, color: '#7b6fa0', marginBottom: 2 }}>RUT: {r.rut}</div>
                  <div style={{ fontSize: 13, color: '#7b6fa0', marginBottom: 2 }}>Motivo: {r.motivo}</div>
                  <div style={{ fontSize: 12, color: '#a89ec0', marginBottom: 12 }}>Bloqueado: {new Date(r.fecha_bloqueo).toLocaleString('es-CL')}</div>
                  <button onClick={() => handleDesbloquear(r.rut)} disabled={cargando} style={{
                    width: '100%', padding: '9px', background: '#f0fdf4', border: '1.5px solid #86efac',
                    borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#166534', cursor: 'pointer', fontFamily: 'inherit',
                  }}>✓ Desbloquear (vino presencialmente)</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'reservas' && (
        <>
          {reservasActivas.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>No hay reservas activas</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {reservasActivas.map(s => (
                <div key={s.id} style={{
                  background: s.revisado ? '#f7f5fc' : 'white', borderRadius: 14, padding: 16,
                  border: s.revisado ? '1.5px solid #ede9f8' : '1.5px solid #b7a9e0',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: '#1a1040' }}>{s.nombre_estudiante}</div>
                    <button onClick={() => toggleRevisado(s.id, !!s.revisado)} disabled={cargando} style={{
                      padding: '4px 10px', borderRadius: 20, fontWeight: 700, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
                      border: s.revisado ? '1.5px solid #c4b8e8' : '1.5px solid #7C6FAF',
                      background: s.revisado ? '#ede9f8' : 'white',
                      color: s.revisado ? '#6b5fa0' : '#7C6FAF', whiteSpace: 'nowrap',
                    }}>{s.revisado ? '👁 Revisada' : 'Marcar revisada'}</button>
                  </div>
                  <div style={{ fontSize: 13, color: '#7b6fa0', marginBottom: 2 }}>{formatFecha(s.fecha)} · {s.hora}</div>
                  <div style={{ fontSize: 13, color: '#7b6fa0', marginBottom: 2 }}>RUT: {s.rut_estudiante} · Carrera: {s.carrera}</div>
                  <div style={{ fontSize: 13, color: '#7b6fa0', marginBottom: 12 }}>📧 {s.correo_estudiante}</div>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <a href={buildGoogleCalendarUrl({
                      titulo: `Sesión con ${s.nombre_estudiante}`,
                      fecha: s.fecha, hora: s.hora,
                      descripcion: `Estudiante: ${s.nombre_estudiante}\nRUT: ${s.rut_estudiante}\nCarrera: ${s.carrera}\nCorreo: ${s.correo_estudiante}`,
                    })} target="_blank" rel="noopener noreferrer" style={{
                      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      padding: '9px', background: '#f0fdf4', border: '1.5px solid #86efac',
                      borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#166534',
                      textDecoration: 'none', boxSizing: 'border-box',
                    }}>📅 Google Calendar</a>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => marcarRealizada(s.id)} disabled={cargando} style={{
                      flex: 1, padding: '9px', background: '#f0fdf4', border: '1.5px solid #86efac',
                      borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#166534', cursor: 'pointer', fontFamily: 'inherit',
                    }}>✓ Marcar como realizada</button>
                    <button onClick={() => cancelarAdmin(s.id)} disabled={cargando} style={{
                      flex: 1, padding: '9px', background: '#fff1f1', border: '1.5px solid #fca5a5',
                      borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#b91c1c', cursor: 'pointer', fontFamily: 'inherit',
                    }}>🗑 Cancelar reserva</button>
                  </div>
                  <button onClick={() => noAsistio(s)} disabled={cargando} style={{
                    width: '100%', marginTop: 8, padding: '9px', background: '#fff7ed', border: '1.5px solid #fdba74',
                    borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#9a3412', cursor: 'pointer', fontFamily: 'inherit',
                  }}>❌ No llegó / no avisó (bloquea RUT)</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'horarios' && (
        <>
          <div style={{ background: '#fffbea', borderRadius: 14, padding: 16, border: '1.5px solid #fde68a', marginBottom: 20 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1040', marginBottom: 4 }}>
              🏖 Bloquear días ({PSICOLOGAS.find(p => p.id === psicologaFiltro)?.nombre})
            </div>
            <div style={{ fontSize: 12, color: '#92702a', marginBottom: 12 }}>
              Para vacaciones o licencias: deja las horas vacías y bloquea el día completo. Para un choque puntual (ej. un taller), pon solo "Desde"; para un tramo, pon "Desde" y "Hasta".
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 0.8fr 0.8fr 1.2fr', gap: 10, marginBottom: 12 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Desde (fecha)</label>
                <input type="date" value={bloqueoInicio} onChange={e => { setBloqueoInicio(e.target.value); if (!bloqueoFin) setBloqueoFin(e.target.value); }} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Hasta (fecha)</label>
                <input type="date" value={bloqueoFin} onChange={e => setBloqueoFin(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }} />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Hora desde</label>
                <select value={bloqueoHoraDesde} onChange={e => setBloqueoHoraDesde(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }}>
                  <option value="">Todo el día</option>
                  {HORAS_DISPONIBLES.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Hora hasta</label>
                <select value={bloqueoHoraHasta} onChange={e => setBloqueoHoraHasta(e.target.value)} disabled={!bloqueoHoraDesde} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: !bloqueoHoraDesde ? '#f4f2fb' : 'white' }}>
                  <option value="">Solo esa hora</option>
                  {HORAS_DISPONIBLES.filter(h => !bloqueoHoraDesde || h >= bloqueoHoraDesde).map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Motivo (opcional)</label>
                <input type="text" value={bloqueoMotivo} onChange={e => setBloqueoMotivo(e.target.value)} placeholder="Vacaciones / Taller" style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }} />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={notificarEstudiantes} onChange={e => setNotificarEstudiantes(e.target.checked)} />
              <span style={{ fontSize: 12, color: '#92702a' }}>Si hay estudiantes ya agendados en el rango, cancelar sus horas y avisarles por correo</span>
            </label>
            <button onClick={bloquearRango} disabled={cargando || !bloqueoInicio || !bloqueoFin} style={{
              width: '100%', padding: 11, background: !bloqueoInicio || !bloqueoFin ? '#f0e6c0' : '#92702a',
              color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14,
              cursor: !bloqueoInicio || !bloqueoFin ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
            }}>Bloquear rango</button>

            {bloqueosPsicologa.length > 0 && (
              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {bloqueosPsicologa.map(b => {
                  const reservasAfectadas = reservasEnRangoBloqueo(b);
                  return (
                    <div key={b.id} style={{ background: '#fef3c7', borderRadius: 10, padding: '10px 14px', borderLeft: '4px solid #d97706', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#7c4a03' }}>
                          🔒 {formatFecha(b.fecha_inicio)} → {formatFecha(b.fecha_fin)}
                          {b.hora && <span style={{ color: '#92702a' }}> · {b.hora_hasta ? `de ${b.hora} a ${b.hora_hasta}` : `solo ${b.hora}`}</span>}
                        </div>
                        {b.motivo && <div style={{ fontSize: 12, color: '#92702a' }}>{b.motivo}</div>}
                        {reservasAfectadas.length > 0 && (
                          <div style={{ fontSize: 11, color: '#b91c1c', marginTop: 2 }}>
                            ⚠️ {reservasAfectadas.length} reserva(s) ya confirmada(s) en este rango
                          </div>
                        )}
                      </div>
                      <button onClick={() => desbloquear(b.id)} disabled={cargando} style={{ padding: '6px 12px', background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: 8, fontWeight: 700, fontSize: 12, color: '#166534', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>Desbloquear</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={{ background: 'white', borderRadius: 14, padding: 16, border: '1.5px solid #ede9f8', marginBottom: 20 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1040', marginBottom: 12 }}>➕ Agregar nuevo horario</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 12 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Psicóloga</label>
                <select value={nuevaPsi} onChange={e => setNuevaPsi(Number(e.target.value))} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }}>
                  {PSICOLOGAS.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Fecha</label>
                <select value={nuevaFecha} onChange={e => setNuevaFecha(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }}>
                  <option value="">Selecciona...</option>
                  {fechasProximas.map(f => <option key={f} value={f}>{formatFecha(f)}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#7b6fa0', display: 'block', marginBottom: 4 }}>Hora</label>
                <select value={nuevaHora} onChange={e => setNuevaHora(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: 8, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 13, fontFamily: 'inherit', outline: 'none', background: 'white' }}>
                  <option value="">Selecciona...</option>
                  {HORAS_DISPONIBLES.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
            </div>
            <button onClick={agregarHorario} disabled={cargando || !nuevaFecha || !nuevaHora} style={{
              width: '100%', padding: 11, background: !nuevaFecha || !nuevaHora ? '#dcd7f0' : '#3d2f7a',
              color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14,
              cursor: !nuevaFecha || !nuevaHora ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
            }}>Agregar horario</button>
            {msgExito && <div style={{ fontSize: 13, textAlign: 'center', marginTop: 8, color: '#166534' }}>{msgExito}</div>}
          </div>

          <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1040', marginBottom: 12 }}>
            Horarios disponibles de {PSICOLOGAS.find(p => p.id === psicologaFiltro)?.nombre}
          </div>
          {horariosDisponibles.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#a89ec0' }}>No hay horarios — agrega uno arriba</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {horariosDisponibles.map(s => (
                <div key={s.id} style={{ background: 'white', borderRadius: 12, padding: '12px 16px', border: '1.5px solid #ede9f8', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 14, color: '#1a1040', fontWeight: 600 }}>{formatFecha(s.fecha)} · {s.hora}</div>
                    {s.reserva_tipo === 'fijo' && (
                      <div style={{ fontSize: 11, color: '#a89ec0', marginTop: 2 }}>🔁 Horario fijo — se vuelve a generar solo si se elimina</div>
                    )}
                  </div>
                  <button onClick={() => eliminarHorario(s.id)} disabled={cargando} style={{
                    padding: '6px 12px', background: '#fff1f1', border: '1.5px solid #fca5a5',
                    borderRadius: 8, fontWeight: 700, fontSize: 12, color: '#b91c1c',
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}>🗑 Eliminar</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── APP PRINCIPAL ────────────────────────────────────────────────────────────
export default function App() {
  const [slotsPublicos, setSlotsPublicos] = useState<Slot[] | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [diasBloqueados, setDiasBloqueados] = useState<DiaBloqueado[]>([]);
  const [vista, setVista] = useState<'estudiante' | 'cancelar' | 'admin'>('estudiante');
  const [session, setSession] = useState<import('@supabase/supabase-js').Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [adminError, setAdminError] = useState('');
  const adminAuth = !!session;

  async function recargarPublico() {
    setSlotsPublicos(await cargarSlotsPublicos());
  }

  async function recargar() {
    const [data, bloqueos] = await Promise.all([cargarSlots(), cargarDiasBloqueados()]);
    setDiasBloqueados(bloqueos);
    setSlots(data);
  }

  async function recargarConAutosanado() {
    const [data, bloqueos] = await Promise.all([cargarSlots(), cargarDiasBloqueados()]);
    setDiasBloqueados(bloqueos);
    const agregados = await asegurarHorariosFijos(data, bloqueos);
    const vencidos = await limpiarVencidosSinReserva(data);
    setSlots(agregados > 0 || vencidos > 0 ? await cargarSlots() : data);
  }

  useEffect(() => { recargarPublico(); }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setSessionLoaded(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (vista !== 'admin' || !adminAuth) return;
    recargarConAutosanado();
    const id = setInterval(recargar, 10000);
    return () => clearInterval(id);
  }, [vista, adminAuth]);

  async function handleAdminLogin() {
    setAdminError('');
    const { error } = await supabase.auth.signInWithPassword({ email: adminEmail, password: adminPass });
    if (error) setAdminError('Correo o contraseña incorrectos');
    else setAdminPass('');
  }

  async function handleAdminLogout() {
    await supabase.auth.signOut();
    setAdminEmail(''); setAdminPass('');
  }

  if (slotsPublicos === null) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(160deg,#f0edfc,#e8f4fb)' }}>
      <div style={{ textAlign: 'center', color: '#7b6fa0' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>🌿</div>
        <div style={{ fontWeight: 700 }}>Cargando…</div>
      </div>
    </div>
  );

  const NAV: [typeof vista, string][] = [
    ['estudiante', 'Agendar'],
    ['cancelar', 'Cancelar hora'],
    ['admin', 'Panel'],
  ];

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(160deg,#f0edfc 0%,#e8f4fb 60%,#f9f0f5 100%)', fontFamily: "'Segoe UI',system-ui,sans-serif" }}>
      <div style={{ background: 'white', borderBottom: '1.5px solid #e8e4f0', padding: '0 24px', position: 'sticky', top: 0, zIndex: 100 }}>
        <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px 12px', minHeight: 62, padding: '8px 0', boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, background: 'linear-gradient(135deg,#3d2f7a,#7C6FAF)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17 }}>🌿</div>
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontWeight: 900, fontSize: 15, lineHeight: 1.2, color: '#1a1040' }}>Salud Mental</div>
              <div style={{ fontWeight: 700, fontSize: 11, color: '#5d5282' }}>y Bienestar Estudiantil</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {NAV.map(([val, label]) => (
              <button key={val} onClick={() => setVista(val)} style={{
                padding: '7px 12px', borderRadius: 8,
                background: vista === val ? '#3d2f7a' : 'transparent',
                color: vista === val ? 'white' : '#7b6fa0',
                border: 'none', fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
              }}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      <BannerCrisis />

      <div style={{ maxWidth: 720, margin: '0 auto', padding: '32px 24px 80px' }}>
        {vista === 'estudiante' && <VistaEstudiante slots={slotsPublicos} recargar={recargarPublico} />}
        {vista === 'cancelar' && <VistaCancelar recargar={recargarPublico} />}
        {vista === 'admin' && !sessionLoaded && (
          <div style={{ textAlign: 'center', padding: 60, color: '#a89ec0' }}>Cargando…</div>
        )}
        {vista === 'admin' && sessionLoaded && !adminAuth && (
          <div style={{ maxWidth: 360, margin: '60px auto', textAlign: 'center' }}>
            <div style={{ fontSize: 48, marginBottom: 16 }}>🔒</div>
            <h2 style={{ fontSize: 20, fontWeight: 900, color: '#1a1040', marginBottom: 6 }}>Panel de psicólogas</h2>
            <p style={{ color: '#7b6fa0', marginBottom: 24, fontSize: 14 }}>Ingresa con tu cuenta institucional.</p>
            <input type="email" value={adminEmail} onChange={e => { setAdminEmail(e.target.value); setAdminError(''); }} placeholder="correo@uft.cl" autoComplete="username"
              style={{ width: '100%', padding: '12px 16px', borderRadius: 10, boxSizing: 'border-box', border: '1.5px solid #dcd7f0', fontSize: 14, marginBottom: 8, fontFamily: 'inherit', outline: 'none' }} />
            <input type="password" value={adminPass} onChange={e => { setAdminPass(e.target.value); setAdminError(''); }} onKeyDown={e => e.key === 'Enter' && handleAdminLogin()} placeholder="Contraseña" autoComplete="current-password"
              style={{ width: '100%', padding: '12px 16px', borderRadius: 10, boxSizing: 'border-box', border: `1.5px solid ${adminError ? '#e05a5a' : '#dcd7f0'}`, fontSize: 14, marginBottom: 8, fontFamily: 'inherit', outline: 'none' }} />
            {adminError && <div style={{ fontSize: 12, color: '#e05a5a', marginBottom: 8 }}>{adminError}</div>}
            <button onClick={handleAdminLogin} style={{
              width: '100%', padding: 12, background: '#3d2f7a', color: 'white',
              border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit',
            }}>Ingresar</button>
          </div>
        )}
        {vista === 'admin' && adminAuth && slots === null && (
          <div style={{ textAlign: 'center', padding: 60, color: '#a89ec0' }}>Cargando panel…</div>
        )}
        {vista === 'admin' && adminAuth && slots !== null && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button onClick={handleAdminLogout} style={{
                padding: '6px 12px', background: 'none', color: '#a89ec0',
                border: '1.5px solid #ede9f8', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
              }}>Cerrar sesión ({session?.user.email})</button>
            </div>
            <PanelAdmin slots={slots} recargar={recargar} recargarConAutosanado={recargarConAutosanado} diasBloqueados={diasBloqueados} />
          </div>
        )}
      </div>
    </div>
  );
}
