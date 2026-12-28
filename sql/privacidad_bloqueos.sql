-- Los bloqueos del equipo (y su motivo) dejan de leerse sin iniciar sesión.
-- La agenda pública no los necesita: slots_disponibles y reservar_slot usan
-- slot_en_bloqueo(), que corre con permisos propios.
drop policy if exists anon_lectura_dias_bloqueados on public.dias_bloqueados;
revoke all on public.dias_bloqueados from anon;
