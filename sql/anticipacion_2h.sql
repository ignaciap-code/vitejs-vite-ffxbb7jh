-- Una hora solo se puede reservar si faltan 2 horas o más (hora de Chile).
create or replace function public.con_anticipacion(p_fecha date, p_hora text)
returns boolean language sql stable set search_path to 'public' as $$
  select ((p_fecha + p_hora::time) at time zone 'America/Santiago') >= now() + interval '2 hours';
$$;

create or replace view public.slots_disponibles as
  select id, psicologa_id, fecha, hora, disponible from slots
  where disponible = true and not slot_en_bloqueo(psicologa_id, fecha, hora) and con_anticipacion(fecha, hora);

create or replace function public.reservar_slot(p_slot_id uuid, p_nombre text, p_rut text, p_carrera text, p_correo text)
returns json language plpgsql security definer set search_path to 'public' as $function$
DECLARE
  filas_afectadas integer;
BEGIN
  IF EXISTS (SELECT 1 FROM slots WHERE id = p_slot_id AND disponible AND NOT public.con_anticipacion(fecha, hora)) THEN
    RETURN json_build_object('ok', false, 'error', 'muy_pronto');
  END IF;

  UPDATE slots
  SET disponible = false,
      nombre_estudiante = p_nombre,
      rut_estudiante = p_rut,
      carrera = p_carrera,
      correo_estudiante = p_correo
  WHERE id = p_slot_id
    AND disponible = true
    AND NOT public.slot_en_bloqueo(psicologa_id, fecha, hora);

  GET DIAGNOSTICS filas_afectadas = ROW_COUNT;
  IF filas_afectadas = 0 THEN
    RETURN json_build_object('ok', false, 'error', 'hora_tomada');
  END IF;
  RETURN json_build_object('ok', true);
END;
$function$;
