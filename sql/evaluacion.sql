-- Evaluación pre/post de consejerías. Solo el servidor (service_role) accede:
-- RLS activo y sin políticas, así que ni la app ni el panel pueden leer estas tablas.
create table public.evaluaciones (
  codigo text primary key check (codigo ~ '^[A-Z2-9]{6}$'),
  rut_estudiante text not null,
  psicologa_id integer not null,
  creado_en timestamptz not null default now(),
  pre_enviado_en timestamptz,
  seguimiento_enviado_en timestamptz
);
create index evaluaciones_rut_idx on public.evaluaciones (rut_estudiante, creado_en desc);
-- un solo proceso abierto por estudiante
create unique index evaluaciones_abierta_idx on public.evaluaciones (rut_estudiante) where seguimiento_enviado_en is null;

create table public.evaluacion_cierres (
  slot_id uuid not null,
  codigo text not null references public.evaluaciones(codigo) on delete cascade,
  enviado_en timestamptz not null default now(),
  primary key (slot_id, codigo)
);

-- Enlaces de los formularios. Sin enlaces no se envía nada: es el interruptor.
-- Claves: 'pre_2', 'pre_3', 'pre_5' (id de psicóloga), 'cierre', 'seguimiento'.
create table public.evaluacion_enlaces (
  clave text primary key,
  url text not null check (position('ZZZZZZ' in url) > 0)
);

alter table public.evaluaciones enable row level security;
alter table public.evaluacion_cierres enable row level security;
alter table public.evaluacion_enlaces enable row level security;
revoke all on public.evaluaciones, public.evaluacion_cierres, public.evaluacion_enlaces from anon, authenticated;
grant select, insert, update, delete on public.evaluaciones, public.evaluacion_cierres, public.evaluacion_enlaces to service_role;
