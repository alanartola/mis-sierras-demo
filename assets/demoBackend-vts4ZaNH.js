import{n as e,r as t,t as n}from"./pglite-suTXpSCF.js";import{E as r,o as i,p as a,t as o}from"./dates-yU69jmdO.js";var s=`-- =============================================================================
-- Mis Sierras · Migración 0001 · Esquema base
-- Convenciones:
--   * Importes monetarios: numeric(14,2). Nunca float.
--   * Intervalos de ocupación: [fecha_ingreso, fecha_egreso)  (egreso excluido).
--   * Toda tabla editable tiene "version" (control de concurrencia optimista).
-- =============================================================================

create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- Tipos enumerados
-- ---------------------------------------------------------------------------
create type public.reservation_status as enum
  ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show');

create type public.block_reason as enum
  ('maintenance', 'cleaning', 'personal', 'repair', 'other');

create type public.payment_kind as enum ('payment', 'refund', 'adjustment');

create type public.expense_status as enum ('to_confirm', 'pending', 'paid', 'void');

create type public.expense_scope as enum ('cabin', 'general');

create type public.expense_nature as enum ('operating', 'capital');

create type public.allocation_method as enum ('equal', 'percent', 'occupied_nights', 'manual');

create type public.rate_kind as enum
  ('base', 'season', 'weekend', 'long_weekend', 'holiday', 'carnival', 'easter',
   'date_override', 'promotion');

create type public.demand_kind as enum
  ('national_holiday', 'provincial_holiday', 'long_weekend', 'carnival', 'easter',
   'summer_vacation', 'winter_vacation', 'christmas', 'new_year', 'local_event',
   'regional_event', 'season', 'other');

-- ---------------------------------------------------------------------------
-- Catálogos generales
-- ---------------------------------------------------------------------------
create table public.currencies (
  code       text primary key check (code ~ '^[A-Z]{3}$'),
  name       text not null,
  symbol     text not null,
  active     boolean not null default true,
  sort_order int not null default 0
);

create table public.payment_methods (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  active     boolean not null default true,
  sort_order int not null default 0
);

create table public.reservation_channels (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  active     boolean not null default true,
  sort_order int not null default 0
);

-- ---------------------------------------------------------------------------
-- Configuración (fila única)
-- ---------------------------------------------------------------------------
create table public.app_settings (
  id                    smallint primary key default 1 check (id = 1),
  business_name         text not null default 'Mis Sierras',
  logo_path             text,
  contact_phone         text,
  contact_email         text,
  whatsapp              text,
  address               text,
  city                  text not null default 'Mina Clavero',
  province              text not null default 'Córdoba',
  country               text not null default 'Argentina',
  bank_info             text,
  check_in_time         time not null default '14:00',
  check_out_time        time not null default '10:00',
  booking_policy        text,
  cancellation_policy   text,
  deposit_percent       numeric(5,2) not null default 30 check (deposit_percent between 0 and 100),
  default_currency      text not null default 'ARS' references public.currencies(code),
  hold_hours_default    int not null default 24 check (hold_hours_default between 1 and 720),
  heatmap_enabled       boolean not null default true,
  -- Configuración del mapa de calor: intensidades 0..3 por tipo de fecha
  demand_config         jsonb not null default
    '{"weekend":1,"holiday":2,"long_weekend":3,"long_weekend_days_before":2,"long_weekend_days_after":1,
      "carnival":3,"easter":3,"christmas":2,"christmas_days_before":3,"new_year":3,"new_year_days_before":4}'::jsonb,
  -- Ajustes sugeridos de tarifa según intensidad de demanda (porcentajes)
  demand_adjust_enabled boolean not null default false,
  demand_adjust_pct_1   numeric(6,2) not null default 15,
  demand_adjust_pct_2   numeric(6,2) not null default 35,
  demand_adjust_pct_3   numeric(6,2) not null default 60,
  require_mfa_admin     boolean not null default true,
  notification_config   jsonb not null default
    '{"upcoming_checkin_days":3,"upcoming_checkout_days":2,"balance_alert_days":7,
      "hold_expiry_hours":12,"expense_due_days":7,"holiday_days":30,"low_occupancy_threshold":50}'::jsonb,
  version               int not null default 1,
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);

-- ---------------------------------------------------------------------------
-- Usuarios, roles y permisos
-- ---------------------------------------------------------------------------
create table public.roles (
  key         text primary key,
  name        text not null,
  description text,
  is_system   boolean not null default false
);

create table public.permissions (
  key         text primary key,
  name        text not null,
  module      text not null,
  sort_order  int not null default 0
);

create table public.role_permissions (
  role_key text not null references public.roles(key) on delete cascade,
  perm_key text not null references public.permissions(key) on delete cascade,
  primary key (role_key, perm_key)
);

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  full_name    text not null default '',
  role_key     text not null default 'operator' references public.roles(key),
  active       boolean not null default false,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  version      int not null default 1
);

create table public.user_permission_overrides (
  user_id  uuid not null references public.profiles(id) on delete cascade,
  perm_key text not null references public.permissions(key) on delete cascade,
  granted  boolean not null,
  primary key (user_id, perm_key)
);

-- ---------------------------------------------------------------------------
-- Cabañas
-- ---------------------------------------------------------------------------
create table public.cabins (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  short_name  text,
  color       text not null default '#5f7a63' check (color ~ '^#[0-9a-fA-F]{6}$'),
  photo_path  text,
  capacity    int check (capacity is null or capacity between 1 and 50),  -- null = sin configurar
  bedrooms    int check (bedrooms is null or bedrooms between 0 and 20),
  features    text,
  services    text,
  notes       text,
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  version     int not null default 1
);
create unique index cabins_name_uq on public.cabins (lower(name));

-- ---------------------------------------------------------------------------
-- Clientes (cartera)
-- ---------------------------------------------------------------------------
create table public.clients (
  id                    uuid primary key default gen_random_uuid(),
  full_name             text not null check (length(trim(full_name)) > 1),
  phone                 text,
  phone_normalized      text,
  whatsapp              text,
  email                 text check (email is null or email ~* '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'),
  city                  text,
  province              text,
  country               text default 'Argentina',
  notes                 text,
  marketing_consent     boolean not null default false,
  marketing_consent_at  timestamptz,
  anonymized_at         timestamptz,
  is_demo               boolean not null default false,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  version               int not null default 1
);
create index clients_phone_idx on public.clients (phone_normalized);
create index clients_email_idx on public.clients (lower(email));
create index clients_name_idx  on public.clients (lower(full_name));

-- ---------------------------------------------------------------------------
-- Reservas
-- ---------------------------------------------------------------------------
create table public.reservations (
  id                   uuid primary key default gen_random_uuid(),
  number               bigint generated by default as identity unique,
  cabin_id             uuid not null references public.cabins(id),
  client_id            uuid not null references public.clients(id),
  check_in             date not null,
  check_out            date not null,
  nights               int generated always as (check_out - check_in) stored,
  arrival_time         time,
  adults               int not null default 1 check (adults between 1 and 50),
  minors               int not null default 0 check (minors between 0 and 50),
  guests               int generated always as (adults + minors) stored,
  currency             text not null default 'ARS' references public.currencies(code),
  lodging_total        numeric(14,2) not null default 0 check (lodging_total >= 0),
  discount             numeric(14,2) not null default 0 check (discount >= 0),
  extra_charges        numeric(14,2) not null default 0 check (extra_charges >= 0),
  extra_charges_detail text,
  total                numeric(14,2) generated always as (lodging_total - discount + extra_charges) stored,
  deposit_required     numeric(14,2) not null default 0 check (deposit_required >= 0),
  status               public.reservation_status not null default 'pending',
  -- Bloqueo provisorio para reservas pendientes de seña
  hold_enabled         boolean not null default true,
  hold_expires_at      timestamptz,
  hold_released_at     timestamptz,
  occupies             boolean generated always as (
                          status in ('confirmed', 'checked_in', 'checked_out')
                          or (status = 'pending' and hold_enabled and hold_released_at is null)
                        ) stored,
  channel_id           uuid references public.reservation_channels(id),
  payment_method_id    uuid references public.payment_methods(id),
  notes                text,
  price_overridden     boolean not null default false,
  price_overridden_by  uuid,
  price_overridden_at  timestamptz,
  confirmed_at         timestamptz,
  checked_in_at        timestamptz,
  checked_out_at       timestamptz,
  cancelled_at         timestamptz,
  cancel_reason        text,
  is_demo              boolean not null default false,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  version              int not null default 1,
  constraint reservations_dates_chk check (check_out > check_in),
  constraint reservations_total_chk check (lodging_total - discount + extra_charges >= 0),
  constraint reservations_nights_chk check (check_out - check_in <= 365)
);
create index reservations_cabin_dates_idx on public.reservations (cabin_id, check_in, check_out);
create index reservations_client_idx on public.reservations (client_id);
create index reservations_status_idx on public.reservations (status);
create index reservations_checkin_idx on public.reservations (check_in);

-- Precio pactado por noche (valor histórico CONGELADO al confirmar la reserva).
-- rate               = tarifa pactada de esa noche (antes de descuento/cargos de la reserva)
-- recognized_amount  = ingreso devengado de esa noche = rate prorrateado con descuento y cargos.
--                      La suma de recognized_amount es EXACTAMENTE el total de la reserva.
create table public.reservation_nights (
  reservation_id     uuid not null references public.reservations(id) on delete cascade,
  night              date not null,
  rate               numeric(14,2) not null check (rate >= 0),
  recognized_amount  numeric(14,2) not null check (recognized_amount >= 0),
  rate_source        text,
  primary key (reservation_id, night)
);
create index reservation_nights_night_idx on public.reservation_nights (night);

create table public.reservation_guests (
  id             uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  full_name      text not null,
  is_minor       boolean not null default false,
  notes          text
);

-- ---------------------------------------------------------------------------
-- Bloqueos de disponibilidad
-- ---------------------------------------------------------------------------
create table public.availability_blocks (
  id           uuid primary key default gen_random_uuid(),
  cabin_id     uuid not null references public.cabins(id),
  start_date   date not null,
  end_date     date not null,          -- exclusivo (igual que egreso)
  reason       public.block_reason not null default 'maintenance',
  notes        text,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  version      int not null default 1,
  constraint blocks_dates_chk check (end_date > start_date)
);

-- ---------------------------------------------------------------------------
-- OCUPACIÓN UNIFICADA: una única restricción de exclusión para reservas y
-- bloqueos. Mantenida por triggers. Garantiza en PostgreSQL (no en la interfaz)
-- que no existan dos ocupaciones superpuestas de una misma cabaña, aun con
-- transacciones concurrentes.
-- ---------------------------------------------------------------------------
create table public.cabin_occupancy (
  id             bigint generated always as identity primary key,
  cabin_id       uuid not null references public.cabins(id),
  period         daterange not null,
  reservation_id uuid unique references public.reservations(id) on delete cascade,
  block_id       uuid unique references public.availability_blocks(id) on delete cascade,
  constraint cabin_occupancy_one_source check (num_nonnulls(reservation_id, block_id) = 1),
  constraint cabin_occupancy_no_overlap exclude using gist (cabin_id with =, period with &&)
);

-- ---------------------------------------------------------------------------
-- Cobros, devoluciones y ajustes (nunca se eliminan: se anulan con auditoría)
-- ---------------------------------------------------------------------------
create table public.payments (
  id                 uuid primary key default gen_random_uuid(),
  reservation_id     uuid not null references public.reservations(id),
  kind               public.payment_kind not null default 'payment',
  paid_at            date not null,
  amount             numeric(14,2) not null,
  currency           text not null references public.currencies(code),
  exchange_rate      numeric(16,6) check (exchange_rate is null or exchange_rate > 0),
  amount_applied     numeric(14,2) not null,   -- en moneda de la reserva
  method_id          uuid references public.payment_methods(id),
  reference          text,
  notes              text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  voided_at          timestamptz,
  voided_by          uuid,
  void_reason        text,
  constraint payments_amount_sign check (
    (kind = 'adjustment' and amount <> 0) or (kind <> 'adjustment' and amount > 0)),
  constraint payments_void_reason check (voided_at is null or length(coalesce(void_reason, '')) > 2)
);
create index payments_reservation_idx on public.payments (reservation_id);
create index payments_paid_at_idx on public.payments (paid_at);

-- Tipos de cambio registrados explícitamente (1 from_currency = rate to_currency)
create table public.exchange_rates (
  id            uuid primary key default gen_random_uuid(),
  rate_date     date not null,
  from_currency text not null references public.currencies(code),
  to_currency   text not null references public.currencies(code),
  rate          numeric(16,6) not null check (rate > 0),
  source        text,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  unique (rate_date, from_currency, to_currency),
  check (from_currency <> to_currency)
);

-- ---------------------------------------------------------------------------
-- Gastos
-- ---------------------------------------------------------------------------
create table public.expense_categories (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  default_nature public.expense_nature not null default 'operating',
  active         boolean not null default true,
  sort_order     int not null default 0
);
create unique index expense_categories_name_uq on public.expense_categories (lower(name));

create table public.recurring_expenses (
  id                uuid primary key default gen_random_uuid(),
  description       text not null,
  category_id       uuid not null references public.expense_categories(id),
  amount            numeric(14,2) not null check (amount > 0),
  currency          text not null default 'ARS' references public.currencies(code),
  supplier          text,
  payment_method_id uuid references public.payment_methods(id),
  scope             public.expense_scope not null default 'general',
  cabin_id          uuid references public.cabins(id),
  allocation_method public.allocation_method,
  allocation_percents jsonb,     -- {cabin_id: porcentaje} si allocation_method = 'percent'
  nature            public.expense_nature not null default 'operating',
  frequency_months  int not null default 1 check (frequency_months in (1, 2, 3, 6, 12)),
  day_of_month      int not null default 10 check (day_of_month between 1 and 28),
  next_date         date not null,
  end_date          date,
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  version           int not null default 1,
  check ((scope = 'cabin' and cabin_id is not null) or (scope = 'general'))
);

create table public.expenses (
  id                uuid primary key default gen_random_uuid(),
  expense_date      date not null,
  period_start      date not null,
  period_end        date not null,
  due_date          date,
  paid_date         date,
  category_id       uuid not null references public.expense_categories(id),
  description       text not null check (length(trim(description)) > 1),
  amount            numeric(14,2) not null check (amount > 0),
  currency          text not null default 'ARS' references public.currencies(code),
  supplier          text,
  payment_method_id uuid references public.payment_methods(id),
  status            public.expense_status not null default 'pending',
  scope             public.expense_scope not null default 'general',
  cabin_id          uuid references public.cabins(id),
  allocation_method public.allocation_method,
  nature            public.expense_nature not null default 'operating',
  recurring_id      uuid references public.recurring_expenses(id),
  notes             text,
  is_demo           boolean not null default false,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  version           int not null default 1,
  constraint expenses_period_chk check (period_end >= period_start),
  constraint expenses_scope_chk check (
    (scope = 'cabin' and cabin_id is not null and allocation_method is null)
    or (scope = 'general' and cabin_id is null and allocation_method is not null)),
  constraint expenses_paid_chk check (status <> 'paid' or paid_date is not null)
);
create index expenses_period_idx on public.expenses (period_start, period_end);
create index expenses_paid_idx on public.expenses (paid_date);
create unique index expenses_recurring_uq on public.expenses (recurring_id, period_start)
  where recurring_id is not null;

-- Distribución de gastos generales entre cabañas. La suma debe ser EXACTAMENTE
-- el importe del gasto (validado por trigger diferido).
create table public.expense_allocations (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  cabin_id   uuid not null references public.cabins(id),
  percent    numeric(7,4),
  amount     numeric(14,2) not null check (amount >= 0),
  primary key (expense_id, cabin_id)
);

-- ---------------------------------------------------------------------------
-- Tarifas y temporadas
-- ---------------------------------------------------------------------------
create table public.seasons (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  start_date  date not null,
  end_date    date not null,  -- inclusive
  notes       text,
  active      boolean not null default true,
  check (end_date >= start_date)
);

-- Reglas de tarifa. Prioridad documentada en docs/REGLAS_DE_NEGOCIO.md:
--   1. date_override (precio fijo para fechas puntuales) — precio final, sin ajustes.
--   2. Tarifa de evento: carnival > easter > long_weekend > holiday (precio por noche).
--   3. season > weekend > base.
--   4. Ajuste sugerido por demanda: sólo sobre reglas de nivel 3 y si está activado.
--   5. Recargo por huésped adicional.
--   6. Promociones (porcentaje) y descuentos por estadía prolongada: NO se acumulan;
--      se aplica el mayor beneficio.
create table public.rate_rules (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  cabin_id           uuid references public.cabins(id),   -- null = todas las cabañas
  kind               public.rate_kind not null,
  season_id          uuid references public.seasons(id),
  start_date         date,
  end_date           date,       -- inclusive
  weekdays           int[],      -- ISO 1=lunes … 7=domingo (para 'weekend')
  price              numeric(14,2) check (price is null or price >= 0),
  discount_pct       numeric(5,2) check (discount_pct is null or discount_pct between 0 and 100),
  included_guests    int check (included_guests is null or included_guests >= 1),
  extra_guest_price  numeric(14,2) check (extra_guest_price is null or extra_guest_price >= 0),
  min_nights         int check (min_nights is null or min_nights >= 1),
  currency           text not null default 'ARS' references public.currencies(code),
  priority           int not null default 0,
  active             boolean not null default true,
  notes              text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  version            int not null default 1,
  check (kind = 'promotion' or price is not null),
  check (kind <> 'promotion' or discount_pct is not null),
  check (start_date is null or end_date is null or end_date >= start_date)
);

create table public.stay_discounts (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  min_nights  int not null check (min_nights >= 2),
  percent     numeric(5,2) not null check (percent > 0 and percent <= 100),
  cabin_id    uuid references public.cabins(id),
  active      boolean not null default true
);

create table public.extra_charge_types (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique,
  default_amount numeric(14,2) not null default 0 check (default_amount >= 0),
  per            text not null default 'stay' check (per in ('stay', 'night', 'guest')),
  active         boolean not null default true
);

-- ---------------------------------------------------------------------------
-- Feriados y eventos de demanda (mapa de calor)
-- ---------------------------------------------------------------------------
create table public.holidays (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  name        text not null,
  kind        text not null check (kind in ('inamovible', 'trasladable', 'no_laborable', 'puente', 'provincial')),
  scope       text not null default 'nacional' check (scope in ('nacional', 'cordoba', 'local')),
  source      text not null,
  source_url  text,
  verified    boolean not null default false,
  fetched_at  timestamptz not null default now(),
  unique (date, name)
);

create table public.demand_events (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        public.demand_kind not null default 'other',
  start_date  date not null,
  end_date    date not null,   -- inclusive
  intensity   smallint not null check (intensity between 1 and 3),
  days_before smallint not null default 0 check (days_before between 0 and 30),
  days_after  smallint not null default 0 check (days_after between 0 and 30),
  source      text,
  source_url  text,
  verified    boolean not null default false,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.demand_overrides (
  date       date primary key,
  intensity  smallint not null check (intensity between 0 and 3),
  reason     text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table public.holiday_sync_log (
  id         uuid primary key default gen_random_uuid(),
  year       int not null,
  source     text not null,
  source_url text,
  records    int not null,
  synced_at  timestamptz not null default now(),
  synced_by  uuid
);

-- ---------------------------------------------------------------------------
-- Plantillas de mensajes
-- ---------------------------------------------------------------------------
create table public.message_templates (
  key        text primary key,
  name       text not null,
  body       text not null,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  version    int not null default 1
);

-- ---------------------------------------------------------------------------
-- Adjuntos / comprobantes (archivos en Supabase Storage, bucket privado)
-- ---------------------------------------------------------------------------
create table public.attachments (
  id           uuid primary key default gen_random_uuid(),
  entity_type  text not null check (entity_type in ('payment', 'expense', 'reservation', 'cabin')),
  entity_id    uuid not null,
  storage_path text not null unique,
  file_name    text not null,
  mime_type    text,
  size_bytes   int,
  uploaded_by  uuid,
  created_at   timestamptz not null default now()
);
create index attachments_entity_idx on public.attachments (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- Notificaciones (alertas descartadas y suscripciones push futuras)
-- ---------------------------------------------------------------------------
create table public.alert_dismissals (
  user_id      uuid not null references public.profiles(id) on delete cascade,
  alert_key    text not null,
  dismissed_at timestamptz not null default now(),
  primary key (user_id, alert_key)
);

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  keys       jsonb not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Importaciones
-- ---------------------------------------------------------------------------
create table public.import_batches (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('clients', 'reservations', 'payments', 'expenses')),
  file_name     text,
  rows_total    int not null,
  rows_imported int not null,
  rows_rejected int not null,
  summary       jsonb,
  created_at    timestamptz not null default now(),
  created_by    uuid
);

-- ---------------------------------------------------------------------------
-- Auditoría (inmutable)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id             bigint generated always as identity primary key,
  at             timestamptz not null default now(),
  user_id        uuid,
  user_email     text,
  action         text not null,
  table_name     text not null,
  record_id      text,
  old_data       jsonb,
  new_data       jsonb,
  changed_fields text[],
  context        text
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_record_idx on public.audit_log (table_name, record_id);
`,c=`-- =============================================================================
-- Mis Sierras · Migración 0002 · Funciones auxiliares y triggers de integridad
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
create or replace function public.current_aal()
returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1');
$$;

-- ¿El usuario actual tiene el permiso indicado?
-- * El perfil debe estar activo.
-- * Override por usuario > permisos del rol.
-- * Administradores: si la configuración exige doble factor, sin sesión AAL2 no
--   obtienen ningún permiso (la interfaz les pide completar el segundo factor).
create or replace function public.has_perm(p_perm text)
returns boolean
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_active boolean;
  v_override boolean;
  v_require_mfa boolean;
begin
  if v_uid is null then
    return false;
  end if;
  select role_key, active into v_role, v_active from profiles where id = v_uid;
  if v_role is null or not v_active then
    return false;
  end if;
  if v_role = 'admin' then
    select require_mfa_admin into v_require_mfa from app_settings where id = 1;
    if coalesce(v_require_mfa, true) and public.current_aal() <> 'aal2' then
      return false;
    end if;
  end if;
  select granted into v_override from user_permission_overrides
   where user_id = v_uid and perm_key = p_perm;
  if v_override is not null then
    return v_override;
  end if;
  return exists (select 1 from role_permissions where role_key = v_role and perm_key = p_perm);
end $$;

create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active);
$$;

create or replace function public.my_permissions()
returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.key order by p.key), '{}')
    from permissions p where public.has_perm(p.key);
$$;

create or replace function public.require_perm(p_perm text)
returns void language plpgsql stable as $$
begin
  if not public.has_perm(p_perm) then
    raise exception 'No tenés permiso para realizar esta acción (%).', p_perm
      using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Normalización de teléfonos argentinos (misma lógica que src/lib/phone.ts)
-- Resultado: +549XXXXXXXXXX para móviles/fijos argentinos de 10 dígitos,
-- +<dígitos> para números extranjeros, null si no es interpretable.
-- ---------------------------------------------------------------------------
create or replace function public.normalize_phone(p text)
returns text language plpgsql immutable as $$
declare
  raw text := coalesce(p, '');
  d text;
  plus boolean;
  i int;
begin
  plus := ltrim(raw) like '+%';
  d := regexp_replace(raw, '\\D', '', 'g');
  if d = '' then return null; end if;
  if left(d, 2) = '00' then d := substr(d, 3); plus := true; end if;
  if left(d, 2) = '54' and (plus or length(d) >= 12) then
    d := substr(d, 3);
    if left(d, 1) = '9' then d := substr(d, 2); end if;
  elsif plus then
    return case when length(d) >= 7 then '+' || d else null end;
  end if;
  if left(d, 1) = '0' then d := substr(d, 2); end if;
  if length(d) = 12 then
    -- Formato con "15" después de la característica (2, 3 o 4 dígitos)
    for i in 2..4 loop
      if substr(d, i + 1, 2) = '15' then
        d := left(d, i) || substr(d, i + 3);
        exit;
      end if;
    end loop;
  end if;
  if length(d) <> 10 then
    return case when length(d) >= 6 then d else null end;
  end if;
  return '+549' || d;
end $$;

-- ---------------------------------------------------------------------------
-- Triggers genéricos
-- ---------------------------------------------------------------------------
create or replace function public.tg_bump_version()
returns trigger language plpgsql as $$
begin
  new.version := old.version + 1;
  return new;
end $$;

create or replace function public.tg_touch_updated()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create trigger cabins_version before update on public.cabins for each row execute function public.tg_bump_version();
create trigger clients_version before update on public.clients for each row execute function public.tg_bump_version();
create trigger reservations_version before update on public.reservations for each row execute function public.tg_bump_version();
create trigger reservations_touch before update on public.reservations for each row execute function public.tg_touch_updated();
create trigger blocks_version before update on public.availability_blocks for each row execute function public.tg_bump_version();
create trigger expenses_version before update on public.expenses for each row execute function public.tg_bump_version();
create trigger expenses_touch before update on public.expenses for each row execute function public.tg_touch_updated();
create trigger recurring_version before update on public.recurring_expenses for each row execute function public.tg_bump_version();
create trigger rate_rules_version before update on public.rate_rules for each row execute function public.tg_bump_version();
create trigger templates_version before update on public.message_templates for each row execute function public.tg_bump_version();
create trigger settings_version before update on public.app_settings for each row execute function public.tg_bump_version();
create trigger profiles_version before update on public.profiles for each row execute function public.tg_bump_version();

-- ---------------------------------------------------------------------------
-- Clientes: normalización de teléfono y consentimiento comercial
-- ---------------------------------------------------------------------------
create or replace function public.tg_clients_normalize()
returns trigger language plpgsql as $$
begin
  new.full_name := trim(regexp_replace(new.full_name, '\\s+', ' ', 'g'));
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  new.phone := nullif(trim(coalesce(new.phone, '')), '');
  new.phone_normalized := public.normalize_phone(coalesce(new.whatsapp, new.phone));
  if new.marketing_consent and (tg_op = 'INSERT' or not old.marketing_consent) then
    new.marketing_consent_at := now();
  elsif not new.marketing_consent then
    new.marketing_consent_at := null;
  end if;
  if tg_op = 'INSERT' and new.created_by is null then
    new.created_by := auth.uid();
  end if;
  return new;
end $$;

create trigger clients_normalize before insert or update on public.clients
  for each row execute function public.tg_clients_normalize();

-- ---------------------------------------------------------------------------
-- Reservas: validaciones, marcas de tiempo y ocupación
-- ---------------------------------------------------------------------------
create or replace function public.tg_reservations_validate()
returns trigger language plpgsql as $$
declare
  v_capacity int;
begin
  select capacity into v_capacity from cabins where id = new.cabin_id;
  if v_capacity is not null and new.adults + new.minors > v_capacity
     and new.status not in ('cancelled', 'no_show') then
    raise exception 'La cantidad de huéspedes (%) supera la capacidad de la cabaña (%).',
      new.adults + new.minors, v_capacity using errcode = 'MS003';
  end if;
  if new.deposit_required > new.lodging_total - new.discount + new.extra_charges then
    raise exception 'La seña requerida no puede superar el total de la reserva.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if new.status = 'confirmed' then new.confirmed_at := coalesce(new.confirmed_at, now()); end if;
  else
    if new.status is distinct from old.status then
      case new.status
        when 'confirmed' then new.confirmed_at := coalesce(new.confirmed_at, now());
        when 'checked_in' then new.checked_in_at := now();
        when 'checked_out' then new.checked_out_at := now();
        when 'cancelled' then new.cancelled_at := now();
        when 'no_show' then new.cancelled_at := now();
        else null;
      end case;
    end if;
    -- Si se vuelve a activar un bloqueo provisorio, se limpia la liberación.
    if new.status = 'pending' and new.hold_enabled
       and (new.hold_expires_at is distinct from old.hold_expires_at)
       and (new.hold_expires_at is null or new.hold_expires_at > now()) then
      new.hold_released_at := null;
    end if;
  end if;
  return new;
end $$;

create trigger reservations_validate before insert or update on public.reservations
  for each row execute function public.tg_reservations_validate();

create or replace function public.tg_reservations_occupancy()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.occupies then
    insert into cabin_occupancy (cabin_id, period, reservation_id)
    values (new.cabin_id, daterange(new.check_in, new.check_out, '[)'), new.id)
    on conflict (reservation_id) do update
      set cabin_id = excluded.cabin_id, period = excluded.period;
  else
    delete from cabin_occupancy where reservation_id = new.id;
  end if;
  return null;
end $$;

create trigger reservations_occupancy after insert or update on public.reservations
  for each row execute function public.tg_reservations_occupancy();

create or replace function public.tg_blocks_occupancy()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  return new;
end $$;

create trigger blocks_defaults before insert on public.availability_blocks
  for each row execute function public.tg_blocks_occupancy();

create or replace function public.tg_blocks_occupancy_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.active then
    insert into cabin_occupancy (cabin_id, period, block_id)
    values (new.cabin_id, daterange(new.start_date, new.end_date, '[)'), new.id)
    on conflict (block_id) do update
      set cabin_id = excluded.cabin_id, period = excluded.period;
  else
    delete from cabin_occupancy where block_id = new.id;
  end if;
  return null;
end $$;

create trigger blocks_occupancy after insert or update on public.availability_blocks
  for each row execute function public.tg_blocks_occupancy_sync();

-- Las reservas no se eliminan: se cancelan (salvo datos de demostración).
create or replace function public.tg_prevent_delete()
returns trigger language plpgsql as $$
begin
  if tg_table_name in ('reservations', 'expenses') and old.is_demo then
    return old;
  end if;
  raise exception 'Los registros de % no pueden eliminarse definitivamente. Utilizá la anulación o cancelación.', tg_table_name
    using errcode = 'MS004';
end $$;

create trigger reservations_no_delete before delete on public.reservations
  for each row execute function public.tg_prevent_delete();

-- ---------------------------------------------------------------------------
-- Cobros: conversión de moneda, inmutabilidad y anulación auditada
-- ---------------------------------------------------------------------------
create or replace function public.tg_payments_before_insert()
returns trigger language plpgsql as $$
declare
  v_res_currency text;
  v_status reservation_status;
begin
  select currency, status into v_res_currency, v_status from reservations where id = new.reservation_id;
  if v_res_currency is null then
    raise exception 'Reserva inexistente.' using errcode = '23503';
  end if;
  if new.currency = v_res_currency then
    new.exchange_rate := null;
    new.amount_applied := new.amount;
  else
    if new.exchange_rate is null then
      raise exception 'El cobro está en % y la reserva en %: indicá el tipo de cambio aplicado.',
        new.currency, v_res_currency using errcode = 'MS005';
    end if;
    new.amount_applied := round(new.amount * new.exchange_rate, 2);
  end if;
  new.created_by := coalesce(new.created_by, auth.uid());
  new.created_at := now();
  new.voided_at := null; new.voided_by := null; new.void_reason := null;
  return new;
end $$;

create trigger payments_before_insert before insert on public.payments
  for each row execute function public.tg_payments_before_insert();

create or replace function public.tg_payments_immutable()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Los movimientos financieros no pueden eliminarse. Utilizá "Anular movimiento".'
      using errcode = 'MS004';
  end if;
  -- Única modificación permitida: anulación (una sola vez)
  if old.voided_at is not null then
    raise exception 'El movimiento ya fue anulado.' using errcode = 'MS004';
  end if;
  if (to_jsonb(new) - array['voided_at', 'voided_by', 'void_reason'])
     is distinct from (to_jsonb(old) - array['voided_at', 'voided_by', 'void_reason']) then
    raise exception 'Los movimientos financieros no pueden modificarse. Anulalo y registrá uno nuevo.'
      using errcode = 'MS004';
  end if;
  return new;
end $$;

create trigger payments_immutable before update or delete on public.payments
  for each row execute function public.tg_payments_immutable();

-- ---------------------------------------------------------------------------
-- Gastos: validación diferida de la distribución (no duplicar importes)
-- ---------------------------------------------------------------------------
create or replace function public.tg_expense_allocations_check()
returns trigger language plpgsql as $$
declare
  v_id uuid;
  v_scope expense_scope;
  v_amount numeric;
  v_sum numeric;
  v_count int;
begin
  if tg_table_name = 'expenses' then
    v_id := new.id;
  elsif tg_op = 'DELETE' then
    v_id := old.expense_id;
  else
    v_id := new.expense_id;
  end if;
  select scope, amount into v_scope, v_amount from expenses where id = v_id;
  if v_scope is null then
    return null; -- gasto eliminado (demo)
  end if;
  select coalesce(sum(amount), 0), count(*) into v_sum, v_count
    from expense_allocations where expense_id = v_id;
  if v_scope = 'general' and v_sum <> v_amount then
    raise exception 'La distribución del gasto (%) no coincide con su importe (%).', v_sum, v_amount
      using errcode = 'MS006';
  end if;
  if v_scope = 'cabin' and v_count > 0 then
    raise exception 'Un gasto individual de cabaña no puede tener distribución.' using errcode = 'MS006';
  end if;
  return null;
end $$;

create constraint trigger expenses_allocation_check
  after insert or update on public.expenses
  deferrable initially deferred
  for each row execute function public.tg_expense_allocations_check();

create constraint trigger expense_allocations_check
  after insert or update or delete on public.expense_allocations
  deferrable initially deferred
  for each row execute function public.tg_expense_allocations_check();

create or replace function public.tg_expenses_defaults()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  if new.status = 'paid' and new.paid_date is null then
    new.paid_date := current_date;
  end if;
  if new.status <> 'paid' then
    new.paid_date := null;
  end if;
  return new;
end $$;

create trigger expenses_defaults before insert or update on public.expenses
  for each row execute function public.tg_expenses_defaults();

create trigger expenses_no_delete before delete on public.expenses
  for each row execute function public.tg_prevent_delete();

-- ---------------------------------------------------------------------------
-- Auditoría
-- ---------------------------------------------------------------------------
create or replace function public.tg_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_id text;
  v_uid uuid := auth.uid();
  v_email text;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
      from jsonb_each(v_new) n
     where n.value is distinct from (v_old -> n.key)
       and key not in ('version', 'updated_at', 'updated_by');
    if v_changed is null then
      return null; -- sin cambios reales
    end if;
  end if;
  v_id := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key',
                   v_new ->> 'reservation_id', v_old ->> 'reservation_id',
                   v_new ->> 'expense_id', v_old ->> 'expense_id',
                   v_new ->> 'user_id', v_old ->> 'user_id', v_new ->> 'role_key', v_old ->> 'role_key');
  select email into v_email from profiles where id = v_uid;
  insert into audit_log (user_id, user_email, action, table_name, record_id, old_data, new_data, changed_fields, context)
  values (v_uid, v_email, tg_op, tg_table_name, v_id, v_old, v_new, v_changed,
          nullif(current_setting('mis_sierras.audit_context', true), ''));
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'reservations', 'reservation_nights', 'payments', 'expenses', 'expense_allocations',
    'recurring_expenses', 'clients', 'cabins', 'availability_blocks', 'rate_rules',
    'stay_discounts', 'seasons', 'demand_events', 'demand_overrides', 'holidays',
    'profiles', 'role_permissions', 'user_permission_overrides', 'roles',
    'app_settings', 'message_templates', 'payment_methods', 'expense_categories',
    'exchange_rates', 'import_batches', 'attachments', 'extra_charge_types'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I
         for each row execute function public.tg_audit()', t || '_audit', t);
  end loop;
end $$;

create or replace function public.tg_audit_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'El registro de auditoría no puede modificarse ni eliminarse.' using errcode = 'MS004';
end $$;

create trigger audit_log_immutable before update or delete on public.audit_log
  for each row execute function public.tg_audit_immutable();

-- Evento de auditoría explícito (acciones de negocio: cancelación, check-in, etc.)
create or replace function public.log_event(p_action text, p_table text, p_record text, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (user_id, user_email, action, table_name, record_id, new_data)
  values (auth.uid(), (select email from profiles where id = auth.uid()), p_action, p_table, p_record, p_data);
end $$;

-- ---------------------------------------------------------------------------
-- Alta de perfiles cuando se crea un usuario de autenticación.
-- El primer usuario del sistema se convierte en administrador activo.
-- Los siguientes se crean INACTIVOS: sólo la Edge Function invite-user (que usa
-- la clave de servicio en el servidor y verifica que quien invita sea
-- administrador) los activa y les asigna el rol. Nunca se confía en metadatos
-- que el propio usuario pueda escribir (raw_user_meta_data).
-- ---------------------------------------------------------------------------
create or replace function public.tg_handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_first boolean;
begin
  v_first := not exists (select 1 from profiles);
  insert into profiles (id, email, full_name, role_key, active)
  values (
    new.id,
    coalesce(new.email, ''),
    split_part(coalesce(new.email, ''), '@', 1),
    case when v_first then 'admin' else 'operator' end,
    v_first
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.tg_handle_new_user();
`,l=`-- =============================================================================
-- Mis Sierras · Migración 0003 · Seguridad a nivel de filas (RLS) y privilegios
-- Los permisos se validan en la base de datos, no sólo en la interfaz.
-- =============================================================================

-- Privilegios base: anon no accede a nada; authenticated accede vía RLS.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Tablas manejadas exclusivamente por funciones/trigger SECURITY DEFINER
revoke all on public.cabin_occupancy from authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke update, delete on public.payments from authenticated;
revoke delete on public.reservations, public.clients, public.expenses from authenticated;
revoke update, delete on public.import_batches from authenticated;
revoke insert, update, delete on public.holiday_sync_log from authenticated;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Catálogos de lectura general (cualquier usuario activo) y edición por permiso
-- ---------------------------------------------------------------------------
create policy currencies_read on public.currencies for select to authenticated using (public.is_active_user());
create policy currencies_write on public.currencies for all to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create policy pm_read on public.payment_methods for select to authenticated using (public.is_active_user());
create policy pm_write on public.payment_methods for all to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create policy ch_read on public.reservation_channels for select to authenticated using (public.is_active_user());
create policy ch_write on public.reservation_channels for all to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create policy settings_read on public.app_settings for select to authenticated using (public.is_active_user());
create policy settings_write on public.app_settings for update to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create policy cabins_read on public.cabins for select to authenticated using (public.is_active_user());
create policy cabins_insert on public.cabins for insert to authenticated with check (public.has_perm('settings.edit'));
create policy cabins_update on public.cabins for update to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create policy templates_read on public.message_templates for select to authenticated using (public.is_active_user());
create policy templates_write on public.message_templates for all to authenticated
  using (public.has_perm('templates.edit')) with check (public.has_perm('templates.edit'));

-- ---------------------------------------------------------------------------
-- Usuarios, roles y permisos
-- ---------------------------------------------------------------------------
create policy roles_read on public.roles for select to authenticated using (public.is_active_user());
create policy roles_write on public.roles for all to authenticated
  using (public.has_perm('users.manage')) with check (public.has_perm('users.manage'));

create policy perms_read on public.permissions for select to authenticated using (public.is_active_user());

create policy role_perms_read on public.role_permissions for select to authenticated using (public.is_active_user());
create policy role_perms_write on public.role_permissions for all to authenticated
  using (public.has_perm('users.manage')) with check (public.has_perm('users.manage'));

-- Un usuario ve su propio perfil aunque esté inactivo (para informarle el estado)
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_perm('users.manage'));
create policy profiles_update_admin on public.profiles for update to authenticated
  using (public.has_perm('users.manage')) with check (public.has_perm('users.manage'));
revoke insert, delete on public.profiles from authenticated;

create policy overrides_read on public.user_permission_overrides for select to authenticated
  using (user_id = auth.uid() or public.has_perm('users.manage'));
create policy overrides_write on public.user_permission_overrides for all to authenticated
  using (public.has_perm('users.manage')) with check (public.has_perm('users.manage'));

-- ---------------------------------------------------------------------------
-- Clientes (datos personales)
-- ---------------------------------------------------------------------------
create policy clients_read on public.clients for select to authenticated
  using (public.has_perm('clients.view'));
create policy clients_insert on public.clients for insert to authenticated
  with check (public.has_perm('clients.edit') or public.has_perm('reservations.edit'));
create policy clients_update on public.clients for update to authenticated
  using (public.has_perm('clients.edit')) with check (public.has_perm('clients.edit'));

-- ---------------------------------------------------------------------------
-- Reservas
-- ---------------------------------------------------------------------------
create policy reservations_read on public.reservations for select to authenticated
  using (public.has_perm('reservations.view'));
create policy reservations_insert on public.reservations for insert to authenticated
  with check (public.has_perm('reservations.edit'));
create policy reservations_update on public.reservations for update to authenticated
  using (public.has_perm('reservations.edit')) with check (public.has_perm('reservations.edit'));

create policy nights_read on public.reservation_nights for select to authenticated
  using (public.has_perm('reservations.view') or public.has_perm('finance.view'));
create policy nights_write on public.reservation_nights for all to authenticated
  using (public.has_perm('reservations.edit')) with check (public.has_perm('reservations.edit'));

create policy guests_read on public.reservation_guests for select to authenticated
  using (public.has_perm('reservations.view') and public.has_perm('clients.view'));
create policy guests_write on public.reservation_guests for all to authenticated
  using (public.has_perm('reservations.edit')) with check (public.has_perm('reservations.edit'));

create policy blocks_read on public.availability_blocks for select to authenticated
  using (public.has_perm('availability.view') or public.has_perm('operations.view') or public.has_perm('reservations.view'));
create policy blocks_insert on public.availability_blocks for insert to authenticated
  with check (public.has_perm('calendar.blocks'));
create policy blocks_update on public.availability_blocks for update to authenticated
  using (public.has_perm('calendar.blocks')) with check (public.has_perm('calendar.blocks'));
revoke delete on public.availability_blocks from authenticated;

-- ---------------------------------------------------------------------------
-- Cobros (sólo inserción directa; anulación mediante función auditada)
-- ---------------------------------------------------------------------------
create policy payments_read on public.payments for select to authenticated
  using (public.has_perm('payments.view'));
create policy payments_insert on public.payments for insert to authenticated
  with check (
    public.has_perm('payments.create')
    and (kind = 'payment' or public.has_perm('payments.refund'))
  );

create policy fx_read on public.exchange_rates for select to authenticated
  using (public.has_perm('finance.view') or public.has_perm('payments.create'));
create policy fx_write on public.exchange_rates for insert to authenticated
  with check (public.has_perm('finance.view') or public.has_perm('payments.create'));
create policy fx_update on public.exchange_rates for update to authenticated
  using (public.has_perm('finance.view')) with check (public.has_perm('finance.view'));

-- ---------------------------------------------------------------------------
-- Gastos
-- ---------------------------------------------------------------------------
create policy cat_read on public.expense_categories for select to authenticated using (public.is_active_user());
create policy cat_write on public.expense_categories for all to authenticated
  using (public.has_perm('expenses.edit')) with check (public.has_perm('expenses.edit'));

create policy expenses_read on public.expenses for select to authenticated
  using (public.has_perm('expenses.view'));
create policy expenses_insert on public.expenses for insert to authenticated
  with check (public.has_perm('expenses.edit'));
create policy expenses_update on public.expenses for update to authenticated
  using (public.has_perm('expenses.edit')) with check (public.has_perm('expenses.edit'));

create policy alloc_read on public.expense_allocations for select to authenticated
  using (public.has_perm('expenses.view'));
create policy alloc_write on public.expense_allocations for all to authenticated
  using (public.has_perm('expenses.edit')) with check (public.has_perm('expenses.edit'));

create policy recurring_read on public.recurring_expenses for select to authenticated
  using (public.has_perm('expenses.view'));
create policy recurring_write on public.recurring_expenses for all to authenticated
  using (public.has_perm('expenses.edit')) with check (public.has_perm('expenses.edit'));

-- ---------------------------------------------------------------------------
-- Tarifas, temporadas, demanda
-- ---------------------------------------------------------------------------
create policy seasons_read on public.seasons for select to authenticated using (public.is_active_user());
create policy seasons_write on public.seasons for all to authenticated
  using (public.has_perm('rates.edit')) with check (public.has_perm('rates.edit'));

create policy rates_read on public.rate_rules for select to authenticated using (public.has_perm('rates.view'));
create policy rates_write on public.rate_rules for all to authenticated
  using (public.has_perm('rates.edit')) with check (public.has_perm('rates.edit'));

create policy stay_disc_read on public.stay_discounts for select to authenticated using (public.has_perm('rates.view'));
create policy stay_disc_write on public.stay_discounts for all to authenticated
  using (public.has_perm('rates.edit')) with check (public.has_perm('rates.edit'));

create policy charges_read on public.extra_charge_types for select to authenticated using (public.is_active_user());
create policy charges_write on public.extra_charge_types for all to authenticated
  using (public.has_perm('rates.edit')) with check (public.has_perm('rates.edit'));

create policy holidays_read on public.holidays for select to authenticated using (public.is_active_user());
create policy holidays_write on public.holidays for all to authenticated
  using (public.has_perm('demand.edit')) with check (public.has_perm('demand.edit'));

create policy events_read on public.demand_events for select to authenticated using (public.is_active_user());
create policy events_write on public.demand_events for all to authenticated
  using (public.has_perm('demand.edit')) with check (public.has_perm('demand.edit'));

create policy overrides_d_read on public.demand_overrides for select to authenticated using (public.is_active_user());
create policy overrides_d_write on public.demand_overrides for all to authenticated
  using (public.has_perm('demand.edit')) with check (public.has_perm('demand.edit'));

create policy sync_read on public.holiday_sync_log for select to authenticated using (public.is_active_user());

-- ---------------------------------------------------------------------------
-- Adjuntos, alertas, importaciones, auditoría
-- ---------------------------------------------------------------------------
create policy attach_read on public.attachments for select to authenticated using (
  (entity_type = 'payment' and public.has_perm('payments.view'))
  or (entity_type = 'expense' and public.has_perm('expenses.view'))
  or (entity_type = 'reservation' and public.has_perm('reservations.view'))
  or (entity_type = 'cabin' and public.is_active_user()));
create policy attach_insert on public.attachments for insert to authenticated with check (
  (entity_type = 'payment' and public.has_perm('payments.create'))
  or (entity_type = 'expense' and public.has_perm('expenses.edit'))
  or (entity_type = 'reservation' and public.has_perm('reservations.edit'))
  or (entity_type = 'cabin' and public.has_perm('settings.edit')));
revoke update, delete on public.attachments from authenticated;

create policy dismiss_own on public.alert_dismissals for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy imports_read on public.import_batches for select to authenticated using (public.has_perm('import.run'));
create policy imports_insert on public.import_batches for insert to authenticated with check (public.has_perm('import.run'));

create policy audit_read on public.audit_log for select to authenticated using (public.has_perm('audit.view'));
`,u=`-- =============================================================================
-- Mis Sierras · Migración 0004 · API de negocio (funciones RPC) y vistas
-- Códigos de error propios (SQLSTATE):
--   MS001 disponibilidad cambió (superposición)   MS002 conflicto de versión
--   MS003 capacidad insuficiente                   MS004 operación no permitida
--   MS005 falta tipo de cambio                     MS006 distribución inválida
--   MS007 datos inválidos                          MS008 transición de estado inválida
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Importe neto cobrado de una reserva (en moneda de la reserva)
-- ---------------------------------------------------------------------------
create or replace function public.reservation_paid(p_reservation uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(case kind when 'refund' then -amount_applied else amount_applied end), 0)::numeric(14,2)
    from payments where reservation_id = p_reservation and voided_at is null;
$$;

-- ---------------------------------------------------------------------------
-- Vencimiento de bloqueos provisorios. Libera la disponibilidad conservando la
-- reserva (estado "pendiente") y su historial. Se ejecuta antes de cada consulta
-- o alta y periódicamente mediante pg_cron (si está disponible).
-- ---------------------------------------------------------------------------
create or replace function public.release_expired_holds()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  with released as (
    update reservations
       set hold_released_at = now()
     where status = 'pending' and hold_enabled and hold_released_at is null
       and hold_expires_at is not null and hold_expires_at <= now()
    returning id, number
  )
  insert into audit_log (action, table_name, record_id, new_data, context)
  select 'HOLD_EXPIRED', 'reservations', id::text, jsonb_build_object('number', number), 'Vencimiento automático'
    from released;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- Disponibilidad: devuelve todas las cabañas activas con las ocupaciones que
-- interfieren con [check_in, check_out). No expone datos personales.
-- La clasificación (disponible/ocupada/capacidad) se hace en src/lib/availability.ts.
-- ---------------------------------------------------------------------------
create or replace function public.occupancy_json(p_cabin uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', case when o.reservation_id is not null then 'reservation' else 'block' end,
           'id', coalesce(o.reservation_id, o.block_id),
           'start', lower(o.period),
           'end', upper(o.period),
           'status', r.status,
           'hold_expires_at', case when r.status = 'pending' then r.hold_expires_at end,
           'reason', b.reason
         ) order by lower(o.period)), '[]'::jsonb)
    from cabin_occupancy o
    left join reservations r on r.id = o.reservation_id
    left join availability_blocks b on b.id = o.block_id
   where o.cabin_id = p_cabin and o.period && daterange(p_from, p_to, '[)');
$$;

create or replace function public.check_availability(p_check_in date, p_check_out date, p_guests int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('availability.view') or public.has_perm('reservations.edit')) then
    raise exception 'No tenés permiso para consultar disponibilidad.' using errcode = '42501';
  end if;
  if p_check_in is null or p_check_out is null or p_check_out <= p_check_in then
    raise exception 'La fecha de egreso debe ser posterior a la de ingreso.' using errcode = 'MS007';
  end if;
  perform public.release_expired_holds();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'cabin_id', c.id, 'name', c.name, 'capacity', c.capacity, 'color', c.color,
             'photo_path', c.photo_path, 'sort_order', c.sort_order,
             'conflicts', public.occupancy_json(c.id, p_check_in, p_check_out))
           order by c.sort_order, c.name)
      from cabins c where c.active), '[]'::jsonb);
end $$;

-- Ocupación de un rango (sin datos personales): sugerencias, calendario
-- offline y perfil de mantenimiento.
create or replace function public.get_occupancy(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not (public.has_perm('availability.view') or public.has_perm('operations.view')
          or public.has_perm('reservations.view')) then
    raise exception 'Sin permiso.' using errcode = '42501';
  end if;
  perform public.release_expired_holds();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'cabin_id', c.id, 'name', c.name, 'capacity', c.capacity, 'color', c.color,
             'sort_order', c.sort_order,
             'conflicts', public.occupancy_json(c.id, p_from, p_to))
           order by c.sort_order, c.name)
      from cabins c where c.active), '[]'::jsonb);
end $$;

-- Cronograma operativo (perfil mantenimiento): sin nombres ni contactos.
create or replace function public.get_operational_schedule(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('operations.view');
  return jsonb_build_object(
    'reservations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'number', r.number, 'cabin_id', r.cabin_id, 'check_in', r.check_in,
        'check_out', r.check_out, 'adults', r.adults, 'minors', r.minors, 'guests', r.guests,
        'status', r.status, 'arrival_time', r.arrival_time, 'nights', r.nights,
        'hold_expires_at', r.hold_expires_at, 'occupies', r.occupies) order by r.check_in)
        from reservations r
       where r.check_in < p_to and r.check_out > p_from
         and r.status not in ('cancelled', 'no_show')), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.start_date)
        from availability_blocks b
       where b.active and b.start_date < p_to and b.end_date > p_from), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Reparto exacto de un importe por pesos (método del mayor resto).
-- p_weights: {"<clave>": peso, ...}  → {"<clave>": importe, ...}  (suma exacta)
-- ---------------------------------------------------------------------------
create or replace function public.allocate_amount(p_amount numeric, p_weights jsonb)
returns jsonb language plpgsql immutable as $$
declare
  v_total_w numeric;
  v_cents bigint := round(p_amount * 100);
  v_result jsonb;
begin
  select sum(value::numeric) into v_total_w from jsonb_each_text(p_weights) where value::numeric > 0;
  if v_total_w is null or v_total_w <= 0 then
    raise exception 'No hay base para distribuir el importe.' using errcode = 'MS006';
  end if;
  with b as (
    select key as k,
           floor(v_cents * value::numeric / v_total_w)::bigint as base,
           (v_cents * value::numeric / v_total_w) - floor(v_cents * value::numeric / v_total_w) as frac
      from jsonb_each_text(p_weights) where value::numeric > 0
  ), r as (
    select k, base, row_number() over (order by frac desc, k) as rn,
           v_cents - sum(base) over () as leftover
      from b
  )
  select jsonb_object_agg(k, ((base + case when rn <= leftover then 1 else 0 end)::numeric / 100))
    into v_result from r;
  return v_result;
end $$;

-- ---------------------------------------------------------------------------
-- Alta / modificación de reservas (transaccional)
-- p: {id?, version?, cabin_id, client_id? | client{...}, check_in, check_out,
--     arrival_time?, adults, minors, currency, nights:[{night, rate, source?}],
--     discount, extra_charges, extra_charges_detail, deposit_required, status?,
--     hold_enabled, hold_expires_at, channel_id, payment_method_id, notes,
--     price_overridden}
-- ---------------------------------------------------------------------------
create or replace function public.save_reservation(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_check_in date := (p ->> 'check_in')::date;
  v_check_out date := (p ->> 'check_out')::date;
  v_nights jsonb := coalesce(p -> 'nights', '[]'::jsonb);
  v_count int; v_distinct int; v_min date; v_max date; v_neg int;
  v_lodging numeric(14,2);
  v_discount numeric(14,2) := coalesce(nullif(p ->> 'discount', '')::numeric, 0);
  v_extra numeric(14,2) := coalesce(nullif(p ->> 'extra_charges', '')::numeric, 0);
  v_total numeric(14,2);
  v_override boolean := coalesce((p ->> 'price_overridden')::boolean, false);
  v_status reservation_status := coalesce(nullif(p ->> 'status', ''), 'pending')::reservation_status;
  v_hold_enabled boolean := coalesce((p ->> 'hold_enabled')::boolean, true);
  v_hold_expires timestamptz := nullif(p ->> 'hold_expires_at', '')::timestamptz;
  v_old reservations;
  v_row reservations;
  v_sum numeric(14,2);
begin
  perform public.require_perm('reservations.edit');
  perform public.release_expired_holds();

  if v_check_in is null or v_check_out is null or v_check_out <= v_check_in then
    raise exception 'La fecha de egreso debe ser posterior a la de ingreso.' using errcode = 'MS007';
  end if;

  -- Cliente: existente o nuevo
  if v_client is null then
    if p -> 'client' is null or coalesce(trim(p -> 'client' ->> 'full_name'), '') = '' then
      raise exception 'Indicá el nombre y apellido del titular.' using errcode = 'MS007';
    end if;
    insert into clients (full_name, phone, whatsapp, email, city, province, country,
                         marketing_consent, notes, is_demo)
    values (p -> 'client' ->> 'full_name', p -> 'client' ->> 'phone', p -> 'client' ->> 'whatsapp',
            p -> 'client' ->> 'email', p -> 'client' ->> 'city', p -> 'client' ->> 'province',
            coalesce(nullif(p -> 'client' ->> 'country', ''), 'Argentina'),
            coalesce((p -> 'client' ->> 'marketing_consent')::boolean, false),
            p -> 'client' ->> 'notes', coalesce((p ->> 'is_demo')::boolean, false))
    returning id into v_client;
  end if;

  -- Validación de las tarifas por noche: deben cubrir exactamente [ingreso, egreso)
  select count(*), count(distinct (e ->> 'night')::date), min((e ->> 'night')::date),
         max((e ->> 'night')::date), coalesce(sum(round((e ->> 'rate')::numeric, 2)), 0),
         count(*) filter (where (e ->> 'rate')::numeric < 0)
    into v_count, v_distinct, v_min, v_max, v_lodging, v_neg
    from jsonb_array_elements(v_nights) e;
  if v_count <> (v_check_out - v_check_in) or v_distinct <> v_count
     or v_min <> v_check_in or v_max <> v_check_out - 1 or v_neg > 0 then
    raise exception 'Las tarifas por noche no coinciden con las fechas de la estadía.' using errcode = 'MS007';
  end if;
  v_total := v_lodging - v_discount + v_extra;
  if v_total < 0 then
    raise exception 'El descuento no puede superar el importe de la estadía.' using errcode = 'MS007';
  end if;
  if v_override and not public.has_perm('reservations.override_price') then
    raise exception 'No tenés permiso para modificar manualmente la tarifa.' using errcode = '42501';
  end if;
  if v_status = 'pending' and v_hold_enabled and v_hold_expires is null then
    select now() + make_interval(hours => hold_hours_default) into v_hold_expires
      from app_settings where id = 1;
  end if;

  begin
    if v_id is null then
      if v_status not in ('pending', 'confirmed') then
        raise exception 'Una reserva nueva debe estar pendiente o confirmada.' using errcode = 'MS008';
      end if;
      insert into reservations (
        cabin_id, client_id, check_in, check_out, arrival_time, adults, minors, currency,
        lodging_total, discount, extra_charges, extra_charges_detail, deposit_required, status,
        hold_enabled, hold_expires_at, channel_id, payment_method_id, notes,
        price_overridden, price_overridden_by, price_overridden_at, is_demo)
      values (
        (p ->> 'cabin_id')::uuid, v_client, v_check_in, v_check_out,
        nullif(p ->> 'arrival_time', '')::time,
        coalesce((p ->> 'adults')::int, 1), coalesce((p ->> 'minors')::int, 0),
        coalesce(nullif(p ->> 'currency', ''), 'ARS'),
        v_lodging, v_discount, v_extra, p ->> 'extra_charges_detail',
        coalesce(nullif(p ->> 'deposit_required', '')::numeric, 0), v_status,
        v_hold_enabled, v_hold_expires,
        nullif(p ->> 'channel_id', '')::uuid, nullif(p ->> 'payment_method_id', '')::uuid,
        p ->> 'notes', v_override,
        case when v_override then auth.uid() end, case when v_override then now() end,
        coalesce((p ->> 'is_demo')::boolean, false))
      returning * into v_row;
    else
      select * into v_old from reservations where id = v_id for update;
      if not found then
        raise exception 'La reserva no existe.' using errcode = 'MS007';
      end if;
      if v_old.version <> coalesce((p ->> 'version')::int, -1) then
        raise exception 'Otro usuario modificó esta reserva. Actualizá la ficha antes de guardar.'
          using errcode = 'MS002';
      end if;
      if v_old.status in ('cancelled', 'no_show', 'checked_out')
         and (v_old.check_in <> v_check_in or v_old.check_out <> v_check_out
              or v_old.cabin_id <> (p ->> 'cabin_id')::uuid or v_old.total <> v_total) then
        raise exception 'No se pueden modificar fechas, cabaña o importes de una reserva cancelada o finalizada.'
          using errcode = 'MS004';
      end if;
      update reservations set
        cabin_id = (p ->> 'cabin_id')::uuid,
        client_id = v_client,
        check_in = v_check_in, check_out = v_check_out,
        arrival_time = nullif(p ->> 'arrival_time', '')::time,
        adults = coalesce((p ->> 'adults')::int, 1),
        minors = coalesce((p ->> 'minors')::int, 0),
        currency = coalesce(nullif(p ->> 'currency', ''), currency),
        lodging_total = v_lodging, discount = v_discount, extra_charges = v_extra,
        extra_charges_detail = p ->> 'extra_charges_detail',
        deposit_required = coalesce(nullif(p ->> 'deposit_required', '')::numeric, 0),
        hold_enabled = v_hold_enabled,
        hold_expires_at = case when status = 'pending' then v_hold_expires else hold_expires_at end,
        channel_id = nullif(p ->> 'channel_id', '')::uuid,
        payment_method_id = nullif(p ->> 'payment_method_id', '')::uuid,
        notes = p ->> 'notes',
        price_overridden = v_override,
        price_overridden_by = case when v_override and (not v_old.price_overridden or v_old.lodging_total <> v_lodging)
                                   then auth.uid() else price_overridden_by end,
        price_overridden_at = case when v_override and (not v_old.price_overridden or v_old.lodging_total <> v_lodging)
                                   then now() else price_overridden_at end
      where id = v_id
      returning * into v_row;
    end if;
  exception when exclusion_violation then
    raise exception 'La disponibilidad ha cambiado. Otro operador acaba de reservar esta cabaña para las fechas seleccionadas. Por favor, realizá una nueva consulta.'
      using errcode = 'MS001';
  end;

  -- Noches con precio pactado (congelado) e ingreso devengado prorrateado
  delete from reservation_nights where reservation_id = v_row.id;
  insert into reservation_nights (reservation_id, night, rate, recognized_amount, rate_source)
  select v_row.id, a.night, a.rate, a.amt, a.src
    from (
      select (e ->> 'night')::date as night,
             round((e ->> 'rate')::numeric, 2) as rate,
             e ->> 'source' as src,
             case when v_lodging > 0 then round(round((e ->> 'rate')::numeric, 2) * v_total / v_lodging, 2)
                  else round(v_total / v_count, 2) end as amt
        from jsonb_array_elements(v_nights) e
    ) a;
  select sum(recognized_amount) into v_sum from reservation_nights where reservation_id = v_row.id;
  if v_sum <> v_total then
    -- El residuo de redondeo se imputa a la noche de mayor importe
    update reservation_nights set recognized_amount = recognized_amount + (v_total - v_sum)
     where reservation_id = v_row.id
       and night = (select night from reservation_nights where reservation_id = v_row.id
                     order by recognized_amount desc, night limit 1);
  end if;

  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------------------
-- Cambios de estado (confirmar, check-in, check-out, cancelar, no presentado)
-- ---------------------------------------------------------------------------
create or replace function public.set_reservation_status(
  p_id uuid, p_status reservation_status, p_version int, p_reason text default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_old reservations;
  v_row reservations;
  v_allowed boolean;
begin
  if p_status in ('cancelled', 'no_show') then
    perform public.require_perm('reservations.cancel');
  else
    perform public.require_perm('reservations.edit');
  end if;
  perform public.release_expired_holds();
  select * into v_old from reservations where id = p_id for update;
  if not found then
    raise exception 'La reserva no existe.' using errcode = 'MS007';
  end if;
  if v_old.version <> p_version then
    raise exception 'Otro usuario modificó esta reserva. Actualizá la ficha antes de continuar.' using errcode = 'MS002';
  end if;
  v_allowed := case v_old.status
    when 'pending' then p_status in ('confirmed', 'cancelled')
    when 'confirmed' then p_status in ('checked_in', 'cancelled', 'no_show', 'pending')
    when 'checked_in' then p_status in ('checked_out', 'confirmed')
    else false end;
  if not v_allowed then
    raise exception 'No es posible pasar la reserva de "%" a "%".', v_old.status, p_status using errcode = 'MS008';
  end if;
  if p_status in ('cancelled', 'no_show') and coalesce(trim(p_reason), '') = '' then
    raise exception 'Indicá el motivo.' using errcode = 'MS007';
  end if;
  begin
    update reservations
       set status = p_status,
           cancel_reason = case when p_status in ('cancelled', 'no_show') then p_reason else cancel_reason end,
           -- Al volver a "pendiente" se reactiva un bloqueo provisorio por defecto
           hold_enabled = case when p_status = 'pending' then true else hold_enabled end,
           hold_released_at = case when p_status = 'pending' then null else hold_released_at end,
           hold_expires_at = case when p_status = 'pending'
                                  then now() + make_interval(hours => (select hold_hours_default from app_settings where id = 1))
                                  else hold_expires_at end,
           checked_in_at = case when p_status = 'confirmed' and v_old.status = 'checked_in' then null else checked_in_at end
     where id = p_id
     returning * into v_row;
  exception when exclusion_violation then
    raise exception 'La disponibilidad ha cambiado. Otro operador acaba de reservar esta cabaña para las fechas seleccionadas. Por favor, realizá una nueva consulta.'
      using errcode = 'MS001';
  end;
  perform public.log_event('STATUS_' || upper(p_status::text), 'reservations', p_id::text,
    jsonb_build_object('from', v_old.status, 'to', p_status, 'reason', p_reason, 'number', v_old.number));
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------------------
-- Anulación de movimientos financieros (nunca se eliminan)
-- ---------------------------------------------------------------------------
create or replace function public.void_payment(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row payments;
begin
  perform public.require_perm('payments.void');
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'Indicá el motivo de la anulación.' using errcode = 'MS007';
  end if;
  update payments set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason)
   where id = p_id and voided_at is null
  returning * into v_row;
  if not found then
    raise exception 'El movimiento no existe o ya fue anulado.' using errcode = 'MS004';
  end if;
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------------------
-- Gastos con distribución exacta entre cabañas
-- p: {id?, version?, expense_date, period_start, period_end, due_date, paid_date,
--     category_id, description, amount, currency, supplier, payment_method_id,
--     status, scope, cabin_id, allocation_method, allocations:[{cabin_id, percent|amount}],
--     nature, notes, recurring_id}
-- ---------------------------------------------------------------------------
create or replace function public.compute_expense_weights(
  p_method allocation_method, p_period_start date, p_period_end date, p_allocations jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_weights jsonb;
begin
  if p_method = 'equal' then
    select jsonb_object_agg(id::text, 1) into v_weights from cabins where active;
  elsif p_method = 'percent' then
    select jsonb_object_agg(e ->> 'cabin_id', (e ->> 'percent')::numeric) into v_weights
      from jsonb_array_elements(p_allocations) e where (e ->> 'percent')::numeric > 0;
    if (select sum((e ->> 'percent')::numeric) from jsonb_array_elements(p_allocations) e) <> 100 then
      raise exception 'Los porcentajes de distribución deben sumar 100%%.' using errcode = 'MS006';
    end if;
  elsif p_method = 'occupied_nights' then
    select jsonb_object_agg(c.id::text, n.nights) into v_weights
      from cabins c
      join (select r.cabin_id, count(*) as nights
              from reservation_nights rn join reservations r on r.id = rn.reservation_id
             where rn.night between p_period_start and p_period_end
               and r.status in ('confirmed', 'checked_in', 'checked_out')
             group by r.cabin_id) n on n.cabin_id = c.id;
    if v_weights is null then
      -- Sin noches ocupadas en el período: se distribuye en partes iguales
      select jsonb_object_agg(id::text, 1) into v_weights from cabins where active;
    end if;
  end if;
  return v_weights;
end $$;

create or replace function public.save_expense(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_row expenses;
  v_old expenses;
  v_scope expense_scope := coalesce(nullif(p ->> 'scope', ''), 'general')::expense_scope;
  v_method allocation_method := nullif(p ->> 'allocation_method', '')::allocation_method;
  v_amount numeric(14,2) := (p ->> 'amount')::numeric;
  v_alloc jsonb;
  v_weights jsonb;
begin
  perform public.require_perm('expenses.edit');
  if v_amount is null or v_amount <= 0 then
    raise exception 'El importe debe ser mayor a cero.' using errcode = 'MS007';
  end if;
  if v_scope = 'general' and v_method is null then
    v_method := 'equal';
  end if;
  if v_scope = 'cabin' then
    v_method := null;
  end if;
  if v_id is null then
    insert into expenses (expense_date, period_start, period_end, due_date, paid_date, category_id,
      description, amount, currency, supplier, payment_method_id, status, scope, cabin_id,
      allocation_method, nature, notes, recurring_id, is_demo)
    values ((p ->> 'expense_date')::date,
      coalesce(nullif(p ->> 'period_start', '')::date, (p ->> 'expense_date')::date),
      coalesce(nullif(p ->> 'period_end', '')::date, nullif(p ->> 'period_start', '')::date, (p ->> 'expense_date')::date),
      nullif(p ->> 'due_date', '')::date, nullif(p ->> 'paid_date', '')::date,
      (p ->> 'category_id')::uuid, p ->> 'description', v_amount,
      coalesce(nullif(p ->> 'currency', ''), 'ARS'), p ->> 'supplier',
      nullif(p ->> 'payment_method_id', '')::uuid,
      coalesce(nullif(p ->> 'status', ''), 'pending')::expense_status, v_scope,
      case when v_scope = 'cabin' then (p ->> 'cabin_id')::uuid end, v_method,
      coalesce(nullif(p ->> 'nature', ''), 'operating')::expense_nature, p ->> 'notes',
      nullif(p ->> 'recurring_id', '')::uuid, coalesce((p ->> 'is_demo')::boolean, false))
    returning * into v_row;
  else
    select * into v_old from expenses where id = v_id for update;
    if not found then
      raise exception 'El gasto no existe.' using errcode = 'MS007';
    end if;
    if v_old.version <> coalesce((p ->> 'version')::int, -1) then
      raise exception 'Otro usuario modificó este gasto. Actualizá antes de guardar.' using errcode = 'MS002';
    end if;
    update expenses set
      expense_date = (p ->> 'expense_date')::date,
      period_start = coalesce(nullif(p ->> 'period_start', '')::date, (p ->> 'expense_date')::date),
      period_end = coalesce(nullif(p ->> 'period_end', '')::date, nullif(p ->> 'period_start', '')::date, (p ->> 'expense_date')::date),
      due_date = nullif(p ->> 'due_date', '')::date,
      paid_date = nullif(p ->> 'paid_date', '')::date,
      category_id = (p ->> 'category_id')::uuid,
      description = p ->> 'description',
      amount = v_amount,
      currency = coalesce(nullif(p ->> 'currency', ''), 'ARS'),
      supplier = p ->> 'supplier',
      payment_method_id = nullif(p ->> 'payment_method_id', '')::uuid,
      status = coalesce(nullif(p ->> 'status', ''), 'pending')::expense_status,
      scope = v_scope,
      cabin_id = case when v_scope = 'cabin' then (p ->> 'cabin_id')::uuid end,
      allocation_method = v_method,
      nature = coalesce(nullif(p ->> 'nature', ''), 'operating')::expense_nature,
      notes = p ->> 'notes'
    where id = v_id returning * into v_row;
  end if;

  delete from expense_allocations where expense_id = v_row.id;
  if v_scope = 'general' then
    if v_method = 'manual' then
      if (select coalesce(sum((e ->> 'amount')::numeric), 0) from jsonb_array_elements(p -> 'allocations') e) <> v_amount then
        raise exception 'La asignación manual debe sumar exactamente el importe del gasto.' using errcode = 'MS006';
      end if;
      insert into expense_allocations (expense_id, cabin_id, amount)
      select v_row.id, (e ->> 'cabin_id')::uuid, (e ->> 'amount')::numeric
        from jsonb_array_elements(p -> 'allocations') e where (e ->> 'amount')::numeric > 0;
    else
      v_weights := public.compute_expense_weights(v_method, v_row.period_start, v_row.period_end, p -> 'allocations');
      v_alloc := public.allocate_amount(v_amount, v_weights);
      insert into expense_allocations (expense_id, cabin_id, percent, amount)
      select v_row.id, key::uuid,
             case when v_method = 'percent' then (v_weights ->> key)::numeric end,
             value::numeric
        from jsonb_each_text(v_alloc);
    end if;
  end if;
  return to_jsonb(v_row);
end $$;

-- Generación de gastos recurrentes como "a confirmar" (no se asumen pagados)
create or replace function public.generate_recurring_expenses(p_until date default (current_date + 31))
returns int language plpgsql set search_path = public as $$
declare
  r recurring_expenses;
  v_count int := 0;
  v_period_start date;
  v_exists boolean;
  v_alloc jsonb;
begin
  perform public.require_perm('expenses.edit');
  for r in select * from recurring_expenses
            where active and next_date <= p_until and (end_date is null or next_date <= end_date)
            for update loop
    while r.next_date <= p_until and (r.end_date is null or r.next_date <= r.end_date) loop
      v_period_start := date_trunc('month', r.next_date)::date;
      select exists(select 1 from expenses where recurring_id = r.id and period_start = v_period_start) into v_exists;
      if not v_exists then
        select coalesce(jsonb_agg(jsonb_build_object('cabin_id', key, 'percent', value::numeric)), '[]'::jsonb)
          into v_alloc from jsonb_each_text(coalesce(r.allocation_percents, '{}'::jsonb));
        perform public.save_expense(jsonb_build_object(
          'expense_date', r.next_date, 'period_start', v_period_start,
          'period_end', (v_period_start + make_interval(months => r.frequency_months) - interval '1 day')::date,
          'due_date', r.next_date, 'category_id', r.category_id, 'description', r.description,
          'amount', r.amount, 'currency', r.currency, 'supplier', r.supplier,
          'payment_method_id', r.payment_method_id, 'status', 'to_confirm', 'scope', r.scope,
          'cabin_id', r.cabin_id, 'allocation_method', r.allocation_method, 'allocations', v_alloc,
          'nature', r.nature, 'recurring_id', r.id, 'notes', 'Generado automáticamente (recurrente)'));
        v_count := v_count + 1;
      end if;
      r.next_date := (r.next_date + make_interval(months => r.frequency_months))::date;
    end loop;
    update recurring_expenses set next_date = r.next_date where id = r.id;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- Conjunto de datos financieros (sin datos personales). Los indicadores se
-- calculan en src/lib/finance.ts (funciones puras, con pruebas).
-- ---------------------------------------------------------------------------
create or replace function public.get_finance_dataset(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_perm('finance.view');
  return jsonb_build_object(
    'generated_at', now(),
    'cabins', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color,
                 'active', active, 'sort_order', sort_order, 'capacity', capacity) order by sort_order, name)
                 from cabins), '[]'::jsonb),
    'nights', coalesce((select jsonb_agg(jsonb_build_object(
                 'reservation_id', rn.reservation_id, 'cabin_id', r.cabin_id, 'night', rn.night,
                 'rate', rn.rate, 'amount', rn.recognized_amount, 'currency', r.currency,
                 'guests', r.guests, 'status', r.status))
                 from reservation_nights rn join reservations r on r.id = rn.reservation_id
                where rn.night between p_from and p_to
                  and r.status in ('confirmed', 'checked_in', 'checked_out')), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', r.id, 'number', r.number, 'cabin_id', r.cabin_id, 'check_in', r.check_in,
                 'check_out', r.check_out, 'nights', r.nights, 'guests', r.guests, 'status', r.status,
                 'currency', r.currency, 'total', r.total, 'deposit_required', r.deposit_required,
                 'paid', public.reservation_paid(r.id), 'created_at', r.created_at,
                 'cancelled_at', r.cancelled_at, 'client_id', r.client_id))
                 from reservations r
                where (r.check_in <= p_to and r.check_out > p_from)
                   or (r.cancelled_at::date between p_from and p_to)
                   or (r.status in ('pending', 'confirmed', 'checked_in') and r.check_out > current_date)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', pm.id, 'reservation_id', pm.reservation_id, 'kind', pm.kind, 'paid_at', pm.paid_at,
                 'amount', pm.amount, 'currency', pm.currency, 'amount_applied', pm.amount_applied,
                 'reservation_currency', r.currency, 'reservation_status', r.status,
                 'cabin_id', r.cabin_id, 'method', m.name))
                 from payments pm join reservations r on r.id = pm.reservation_id
                 left join payment_methods m on m.id = pm.method_id
                where pm.voided_at is null and pm.paid_at between p_from and p_to), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', e.id, 'expense_date', e.expense_date, 'period_start', e.period_start,
                 'period_end', e.period_end, 'due_date', e.due_date, 'paid_date', e.paid_date,
                 'category_id', e.category_id, 'category', c.name, 'nature', e.nature,
                 'amount', e.amount, 'currency', e.currency, 'status', e.status, 'scope', e.scope,
                 'cabin_id', e.cabin_id, 'description', e.description,
                 'allocations', coalesce((select jsonb_agg(jsonb_build_object('cabin_id', a.cabin_id, 'amount', a.amount))
                                           from expense_allocations a where a.expense_id = e.id), '[]'::jsonb)))
                 from expenses e join expense_categories c on c.id = e.category_id
                where e.status <> 'void'
                  and ((e.period_start <= p_to and e.period_end >= p_from)
                       or e.paid_date between p_from and p_to
                       or (e.status in ('pending', 'to_confirm')))), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('cabin_id', b.cabin_id, 'start', b.start_date,
                 'end', b.end_date, 'reason', b.reason))
                 from availability_blocks b
                where b.active and b.start_date <= p_to and b.end_date > p_from), '[]'::jsonb),
    'exchange_rates', coalesce((select jsonb_agg(jsonb_build_object('date', rate_date, 'from', from_currency,
                 'to', to_currency, 'rate', rate) order by rate_date) from exchange_rates), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Vistas (security_invoker: respetan la RLS de quien consulta)
-- ---------------------------------------------------------------------------
create view public.v_reservations with (security_invoker = true) as
select r.*,
       c.full_name        as client_name,
       c.phone            as client_phone,
       c.phone_normalized as client_phone_normalized,
       c.email            as client_email,
       c.city             as client_city,
       c.province         as client_province,
       c.country          as client_country,
       cb.name            as cabin_name,
       cb.color           as cabin_color,
       ch.name            as channel_name,
       pm.name            as payment_method_name,
       public.reservation_paid(r.id) as paid,
       r.total - public.reservation_paid(r.id) as balance
  from public.reservations r
  join public.cabins cb on cb.id = r.cabin_id
  left join public.clients c on c.id = r.client_id
  left join public.reservation_channels ch on ch.id = r.channel_id
  left join public.payment_methods pm on pm.id = r.payment_method_id;

create view public.v_payments with (security_invoker = true) as
select p.*, r.number as reservation_number, r.currency as reservation_currency,
       r.cabin_id, cb.name as cabin_name, m.name as method_name,
       pr.full_name as created_by_name
  from public.payments p
  join public.reservations r on r.id = p.reservation_id
  join public.cabins cb on cb.id = r.cabin_id
  left join public.payment_methods m on m.id = p.method_id
  left join public.profiles pr on pr.id = p.created_by;

create view public.v_expenses with (security_invoker = true) as
select e.*, c.name as category_name, cb.name as cabin_name, m.name as payment_method_name
  from public.expenses e
  join public.expense_categories c on c.id = e.category_id
  left join public.cabins cb on cb.id = e.cabin_id
  left join public.payment_methods m on m.id = e.payment_method_id;

-- Estadía = reserva alojada, finalizada o confirmada con egreso ya ocurrido.
create view public.v_client_stats with (security_invoker = true) as
select c.*,
       coalesce(s.reservations_count, 0) as reservations_count,
       coalesce(s.stays_count, 0)        as stays_count,
       coalesce(s.cancellations_count, 0) as cancellations_count,
       s.first_reservation_at, s.first_stay, s.last_stay,
       coalesce(s.nights_total, 0)       as nights_total,
       s.avg_guests, s.usual_cabin_id, s.stay_months,
       coalesce(s.paid_ars, 0)           as paid_ars,
       coalesce(s.paid_usd, 0)           as paid_usd
  from public.clients c
  left join lateral (
    select count(*) as reservations_count,
           count(*) filter (where st) as stays_count,
           count(*) filter (where r.status in ('cancelled', 'no_show')) as cancellations_count,
           min(r.created_at) as first_reservation_at,
           min(r.check_in) filter (where st) as first_stay,
           max(r.check_in) filter (where st) as last_stay,
           sum(r.nights) filter (where st) as nights_total,
           round(avg(r.guests) filter (where st), 1) as avg_guests,
           mode() within group (order by r.cabin_id) filter (where st) as usual_cabin_id,
           array_agg(extract(month from r.check_in)::int) filter (where st) as stay_months,
           sum(public.reservation_paid(r.id)) filter (where r.currency = 'ARS') as paid_ars,
           sum(public.reservation_paid(r.id)) filter (where r.currency = 'USD') as paid_usd
      from (select r0.*, (r0.status in ('checked_in', 'checked_out')
                          or (r0.status = 'confirmed' and r0.check_out <= current_date)) as st
              from public.reservations r0 where r0.client_id = c.id) r
  ) s on true;

-- ---------------------------------------------------------------------------
-- Clientes: duplicados, fusión, anonimización
-- ---------------------------------------------------------------------------
create or replace function public.find_duplicate_clients()
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select a.id as a_id, a.full_name as a_name, b.id as b_id, b.full_name as b_name,
           case when a.phone_normalized = b.phone_normalized then 'Mismo teléfono'
                when a.email = b.email then 'Mismo correo'
                else 'Mismo nombre' end as reason
      from clients a join clients b on a.id < b.id
     where a.anonymized_at is null and b.anonymized_at is null
       and ((a.phone_normalized is not null and a.phone_normalized = b.phone_normalized)
            or (a.email is not null and a.email = b.email)
            or lower(a.full_name) = lower(b.full_name))
     limit 200) x;
$$;

create or replace function public.merge_clients(p_keep uuid, p_remove uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k clients; m clients;
begin
  perform public.require_perm('clients.edit');
  if p_keep = p_remove then
    raise exception 'Seleccioná dos clientes distintos.' using errcode = 'MS007';
  end if;
  select * into k from clients where id = p_keep for update;
  select * into m from clients where id = p_remove for update;
  if k.id is null or m.id is null then
    raise exception 'Cliente inexistente.' using errcode = 'MS007';
  end if;
  update reservations set client_id = p_keep where client_id = p_remove;
  update clients set
    phone = coalesce(k.phone, m.phone), whatsapp = coalesce(k.whatsapp, m.whatsapp),
    email = coalesce(k.email, m.email), city = coalesce(k.city, m.city),
    province = coalesce(k.province, m.province), country = coalesce(k.country, m.country),
    notes = nullif(concat_ws(E'\\n', k.notes, m.notes), ''),
    marketing_consent = k.marketing_consent or m.marketing_consent
  where id = p_keep;
  delete from clients where id = p_remove;
  perform public.log_event('MERGE', 'clients', p_keep::text, jsonb_build_object('merged', to_jsonb(m)));
  return jsonb_build_object('kept', p_keep);
end $$;

-- Derecho de supresión (Ley 25.326): anonimiza datos personales conservando
-- la información contable/estadística no identificatoria.
create or replace function public.anonymize_client(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('clients.anonymize');
  update clients set
    full_name = 'Cliente anonimizado ' || left(id::text, 8),
    phone = null, whatsapp = null, email = null, city = null, notes = null,
    marketing_consent = false, anonymized_at = now()
  where id = p_id;
  update reservation_guests set full_name = 'Anonimizado', notes = null
   where reservation_id in (select id from reservations where client_id = p_id);
  update reservations set notes = null where client_id = p_id;
end $$;

-- ---------------------------------------------------------------------------
-- Usuarios
-- ---------------------------------------------------------------------------
create or replace function public.update_user_access(p_user uuid, p_role text, p_active boolean, p_full_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_admins int;
begin
  perform public.require_perm('users.manage');
  if p_user = auth.uid() and (p_role <> 'admin' or not p_active) then
    raise exception 'No podés quitarte el rol de administrador ni desactivarte a vos mismo.' using errcode = 'MS004';
  end if;
  select count(*) into v_admins from profiles where role_key = 'admin' and active and id <> p_user;
  if v_admins = 0 and (p_role <> 'admin' or not p_active) then
    raise exception 'Debe existir al menos un administrador activo.' using errcode = 'MS004';
  end if;
  update profiles set role_key = p_role, active = p_active,
         full_name = coalesce(nullif(trim(p_full_name), ''), full_name)
   where id = p_user;
end $$;

create or replace function public.touch_last_seen()
returns void language sql security definer set search_path = public as $$
  update profiles set last_seen_at = now() where id = auth.uid();
$$;

-- Historial de una reserva (para usuarios con acceso a reservas, sin requerir auditoría global)
create or replace function public.get_reservation_history(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_perm('reservations.view');
  return coalesce((
    select jsonb_agg(jsonb_build_object('at', a.at, 'user_email', a.user_email, 'action', a.action,
             'table_name', a.table_name, 'changed_fields', a.changed_fields,
             'old_data', a.old_data, 'new_data', a.new_data, 'context', a.context) order by a.at desc)
      from audit_log a
     where (a.table_name = 'reservations' and a.record_id = p_id::text)
        or (a.table_name = 'payments' and (a.new_data ->> 'reservation_id' = p_id::text
                                           or a.old_data ->> 'reservation_id' = p_id::text))), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Feriados: carga/actualización con registro de fuente y fecha
-- p_rows: [{date, name, kind, scope?, verified?}]
-- ---------------------------------------------------------------------------
create or replace function public.upsert_holidays(p_year int, p_source text, p_source_url text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  perform public.require_perm('demand.edit');
  insert into holidays (date, name, kind, scope, source, source_url, verified, fetched_at)
  select (e ->> 'date')::date, e ->> 'name', e ->> 'kind', coalesce(e ->> 'scope', 'nacional'),
         p_source, p_source_url, coalesce((e ->> 'verified')::boolean, false), now()
    from jsonb_array_elements(p_rows) e
  on conflict (date, name) do update
    set kind = excluded.kind, source = excluded.source, source_url = excluded.source_url,
        verified = excluded.verified, fetched_at = excluded.fetched_at;
  get diagnostics v_count = row_count;
  insert into holiday_sync_log (year, source, source_url, records, synced_by)
  values (p_year, p_source, p_source_url, v_count, auth.uid());
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- Copia de seguridad lógica completa (JSON). No incluye archivos de Storage.
-- ---------------------------------------------------------------------------
create or replace function public.export_all_data()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb := '{}'::jsonb;
  t text;
  d jsonb;
begin
  perform public.require_perm('backup.export');
  foreach t in array array[
    'app_settings', 'currencies', 'payment_methods', 'reservation_channels', 'cabins', 'clients',
    'reservations', 'reservation_nights', 'reservation_guests', 'availability_blocks', 'payments',
    'exchange_rates', 'expense_categories', 'recurring_expenses', 'expenses', 'expense_allocations',
    'seasons', 'rate_rules', 'stay_discounts', 'extra_charge_types', 'holidays', 'demand_events',
    'demand_overrides', 'message_templates', 'attachments', 'roles', 'permissions',
    'role_permissions', 'profiles', 'user_permission_overrides', 'import_batches', 'audit_log'
  ] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into d;
    v := v || jsonb_build_object(t, d);
  end loop;
  return jsonb_build_object('exported_at', now(), 'format', 'mis-sierras-backup-v1', 'data', v);
end $$;

-- ---------------------------------------------------------------------------
-- Importación histórica: todo o nada (cualquier error revierte el lote completo)
-- ---------------------------------------------------------------------------
create or replace function public.import_batch(p_kind text, p_file_name text, p_rows jsonb, p_rejected int default 0)
returns jsonb language plpgsql set search_path = public as $$
declare
  e jsonb;
  v_n int := 0;
  v_cabin uuid; v_client uuid; v_res uuid; v_cat uuid; v_method uuid;
  v_nights jsonb; v_ci date; v_co date; v_total numeric; v_count int; i int;
  v_rate numeric; v_acc numeric;
  v_out jsonb;
begin
  perform public.require_perm('import.run');
  perform set_config('mis_sierras.audit_context', 'Importación: ' || coalesce(p_file_name, p_kind), true);
  for e in select * from jsonb_array_elements(p_rows) loop
    v_n := v_n + 1;
    begin
      if p_kind = 'clients' then
        insert into clients (full_name, phone, whatsapp, email, city, province, country, notes, marketing_consent)
        values (e ->> 'full_name', e ->> 'phone', e ->> 'whatsapp', e ->> 'email', e ->> 'city',
                e ->> 'province', coalesce(nullif(e ->> 'country', ''), 'Argentina'), e ->> 'notes',
                coalesce(nullif(e ->> 'marketing_consent', '')::boolean, false));

      elsif p_kind = 'reservations' then
        select id into v_cabin from cabins where lower(name) = lower(trim(e ->> 'cabin'));
        if v_cabin is null then raise exception 'Cabaña "%" inexistente', e ->> 'cabin'; end if;
        select id into v_client from clients
         where (nullif(e ->> 'phone', '') is not null and phone_normalized = public.normalize_phone(e ->> 'phone'))
            or (nullif(e ->> 'email', '') is not null and email = lower(trim(e ->> 'email')))
         order by created_at limit 1;
        v_ci := (e ->> 'check_in')::date; v_co := (e ->> 'check_out')::date;
        v_total := coalesce(nullif(e ->> 'total', '')::numeric, 0);
        v_count := v_co - v_ci;
        if v_count <= 0 then raise exception 'Fechas inválidas'; end if;
        -- Tarifa por noche uniforme con residuo en la última noche
        v_rate := floor(v_total * 100 / v_count) / 100;
        v_nights := '[]'::jsonb; v_acc := 0;
        for i in 0 .. v_count - 1 loop
          v_nights := v_nights || jsonb_build_object('night', v_ci + i,
            'rate', case when i = v_count - 1 then v_total - v_acc else v_rate end, 'source', 'importación');
          v_acc := v_acc + v_rate;
        end loop;
        v_out := public.save_reservation(jsonb_build_object(
          'cabin_id', v_cabin, 'client_id', v_client,
          'client', jsonb_build_object('full_name', e ->> 'full_name', 'phone', e ->> 'phone',
                     'email', e ->> 'email', 'city', e ->> 'city', 'province', e ->> 'province',
                     'country', e ->> 'country'),
          'check_in', v_ci, 'check_out', v_co,
          'adults', coalesce(nullif(e ->> 'adults', '')::int, 1),
          'minors', coalesce(nullif(e ->> 'minors', '')::int, 0),
          'currency', coalesce(nullif(e ->> 'currency', ''), 'ARS'),
          'nights', v_nights, 'status', 'confirmed', 'hold_enabled', false,
          'notes', e ->> 'notes', 'deposit_required', 0));
        v_res := (v_out ->> 'id')::uuid;
        if coalesce(e ->> 'status', 'checked_out') = 'checked_out' and v_co <= current_date then
          update reservations set status = 'checked_out' where id = v_res;
        elsif e ->> 'status' = 'cancelled' then
          update reservations set status = 'cancelled', cancel_reason = 'Importado como cancelada' where id = v_res;
        end if;
        if coalesce(nullif(e ->> 'paid', '')::numeric, 0) > 0 then
          insert into payments (reservation_id, kind, paid_at, amount, currency, reference, notes)
          values (v_res, 'payment', coalesce(nullif(e ->> 'paid_at', '')::date, v_ci), (e ->> 'paid')::numeric,
                  coalesce(nullif(e ->> 'currency', ''), 'ARS'), 'Importación', 'Cobro histórico importado');
        end if;

      elsif p_kind = 'payments' then
        select id into v_res from reservations where number = (e ->> 'reservation_number')::bigint;
        if v_res is null then raise exception 'Reserva N° % inexistente', e ->> 'reservation_number'; end if;
        select id into v_method from payment_methods where lower(name) = lower(trim(coalesce(e ->> 'method', '')));
        insert into payments (reservation_id, kind, paid_at, amount, currency, exchange_rate, method_id, reference, notes)
        values (v_res, coalesce(nullif(e ->> 'kind', ''), 'payment')::payment_kind, (e ->> 'paid_at')::date,
                (e ->> 'amount')::numeric, coalesce(nullif(e ->> 'currency', ''), 'ARS'),
                nullif(e ->> 'exchange_rate', '')::numeric, v_method, e ->> 'reference', e ->> 'notes');

      elsif p_kind = 'expenses' then
        select id into v_cat from expense_categories where lower(name) = lower(trim(e ->> 'category'));
        if v_cat is null then raise exception 'Categoría "%" inexistente', e ->> 'category'; end if;
        v_cabin := null;
        if nullif(e ->> 'cabin', '') is not null then
          select id into v_cabin from cabins where lower(name) = lower(trim(e ->> 'cabin'));
          if v_cabin is null then raise exception 'Cabaña "%" inexistente', e ->> 'cabin'; end if;
        end if;
        perform public.save_expense(jsonb_build_object(
          'expense_date', e ->> 'expense_date', 'period_start', e ->> 'period_start',
          'period_end', e ->> 'period_end', 'paid_date', e ->> 'paid_date',
          'category_id', v_cat, 'description', e ->> 'description', 'amount', e ->> 'amount',
          'currency', coalesce(nullif(e ->> 'currency', ''), 'ARS'), 'supplier', e ->> 'supplier',
          'status', case when nullif(e ->> 'paid_date', '') is not null then 'paid' else 'pending' end,
          'scope', case when v_cabin is null then 'general' else 'cabin' end,
          'cabin_id', v_cabin, 'allocation_method', case when v_cabin is null then 'equal' end,
          'nature', coalesce(nullif(e ->> 'nature', ''), 'operating'), 'notes', e ->> 'notes'));
      else
        raise exception 'Tipo de importación desconocido: %', p_kind;
      end if;
    exception when others then
      raise exception 'Fila %: %', v_n, sqlerrm using errcode = 'MS007';
    end;
  end loop;
  insert into import_batches (kind, file_name, rows_total, rows_imported, rows_rejected, created_by, summary)
  values (p_kind, p_file_name, v_n + p_rejected, v_n, p_rejected, auth.uid(),
          jsonb_build_object('imported', v_n, 'rejected_in_preview', p_rejected));
  return jsonb_build_object('imported', v_n);
end $$;

-- Funciones expuestas sólo a usuarios autenticados
revoke execute on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated;

-- Vistas: lectura para usuarios autenticados (la RLS de las tablas base se aplica igual)
grant select on public.v_reservations, public.v_payments, public.v_expenses, public.v_client_stats to authenticated;
revoke all on public.v_reservations, public.v_payments, public.v_expenses, public.v_client_stats from anon;
`,d=`-- =============================================================================
-- Mis Sierras · Migración 0005 · Datos de referencia (NO son datos de demostración)
-- =============================================================================

insert into public.currencies (code, name, symbol, sort_order) values
  ('ARS', 'Peso argentino', '$', 1),
  ('USD', 'Dólar estadounidense', 'US$', 2);

insert into public.app_settings (id, booking_policy, cancellation_policy) values
  (1,
   'La reserva se confirma con el pago de la seña indicada. El saldo se abona al ingresar.',
   'Completar con la política de cancelación del complejo.');

insert into public.payment_methods (name, sort_order) values
  ('Efectivo', 1), ('Transferencia bancaria', 2), ('Tarjeta de débito', 3),
  ('Tarjeta de crédito', 4), ('Mercado Pago', 5), ('Otro', 9);

insert into public.reservation_channels (name, sort_order) values
  ('WhatsApp', 1), ('Teléfono', 2), ('Instagram', 3), ('Facebook', 4), ('Booking', 5),
  ('Airbnb', 6), ('Recomendación', 7), ('Cliente recurrente', 8), ('Sitio web', 9), ('Otro', 10);

-- Cabañas iniciales: sin capacidades ni características inventadas.
insert into public.cabins (name, short_name, color, sort_order) values
  ('Cabaña 1', 'C1', '#5f7a63', 1),
  ('Cabaña 2', 'C2', '#8a6f4e', 2),
  ('Cabaña 3', 'C3', '#4f6d7a', 3);

insert into public.expense_categories (name, default_nature, sort_order) values
  ('Mantenimiento de pileta', 'operating', 1), ('Jardinería', 'operating', 2),
  ('Electricidad', 'operating', 3), ('Agua', 'operating', 4), ('Gas', 'operating', 5),
  ('Internet', 'operating', 6), ('Limpieza', 'operating', 7), ('Lavandería', 'operating', 8),
  ('Productos de limpieza', 'operating', 9), ('Reparaciones', 'operating', 10),
  ('Mantenimiento general', 'operating', 11), ('Equipamiento', 'capital', 12),
  ('Mobiliario', 'capital', 13), ('Impuestos', 'operating', 14), ('Seguros', 'operating', 15),
  ('Publicidad', 'operating', 16), ('Comisiones', 'operating', 17), ('Honorarios', 'operating', 18),
  ('Ampliaciones y obras', 'capital', 19), ('Otros gastos', 'operating', 20);

insert into public.extra_charge_types (name, default_amount, per) values
  ('Limpieza adicional', 0, 'stay'), ('Ropa de cama extra', 0, 'stay'), ('Mascota', 0, 'night');

-- ---------------------------------------------------------------------------
-- Roles y permisos
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, is_system) values
  ('admin', 'Administrador', 'Acceso completo: finanzas, tarifas, configuración, usuarios y auditoría.', true),
  ('operator', 'Operador', 'Disponibilidad, reservas, calendario, cobros, clientes y mensajes.', true),
  ('accountant', 'Contable', 'Cobros, costos, finanzas, reportes y exportaciones.', true),
  ('maintenance', 'Mantenimiento', 'Ocupación, ingresos/egresos de huéspedes, limpieza y mantenimiento. Sin datos financieros ni personales.', true);

insert into public.permissions (key, name, module, sort_order) values
  ('dashboard.view',              'Ver inicio',                               'Inicio', 1),
  ('dashboard.finance',           'Ver indicadores financieros en el inicio', 'Inicio', 2),
  ('availability.view',           'Consultar disponibilidad',                 'Disponibilidad', 10),
  ('reservations.view',           'Ver reservas',                             'Reservas', 20),
  ('reservations.edit',           'Crear y modificar reservas',               'Reservas', 21),
  ('reservations.cancel',         'Cancelar reservas / no presentados',       'Reservas', 22),
  ('reservations.override_price', 'Modificar manualmente tarifas sugeridas',  'Reservas', 23),
  ('operations.view',             'Ver cronograma operativo (sin datos personales)', 'Calendario', 30),
  ('calendar.blocks',             'Bloquear fechas (mantenimiento, uso personal)', 'Calendario', 31),
  ('payments.view',               'Ver cobros',                               'Cobros', 40),
  ('payments.create',             'Registrar cobros',                         'Cobros', 41),
  ('payments.refund',             'Registrar devoluciones y ajustes',         'Cobros', 42),
  ('payments.void',               'Anular movimientos',                       'Cobros', 43),
  ('expenses.view',               'Ver gastos',                               'Costos', 50),
  ('expenses.edit',               'Registrar y modificar gastos',             'Costos', 51),
  ('finance.view',                'Ver finanzas y rentabilidad',              'Finanzas', 60),
  ('reports.export',              'Exportar reportes',                        'Finanzas', 61),
  ('clients.view',                'Ver cartera de clientes',                  'Clientes', 70),
  ('clients.edit',                'Editar y fusionar clientes',               'Clientes', 71),
  ('clients.export',              'Exportar cartera de clientes',             'Clientes', 72),
  ('clients.anonymize',           'Anonimizar clientes (derecho de supresión)', 'Clientes', 73),
  ('rates.view',                  'Ver tarifas',                              'Tarifas', 80),
  ('rates.edit',                  'Modificar tarifas',                        'Tarifas', 81),
  ('demand.edit',                 'Editar feriados, eventos y mapa de calor', 'Tarifas', 82),
  ('templates.edit',              'Editar plantillas de mensajes',            'Configuración', 90),
  ('settings.edit',               'Modificar configuración y cabañas',        'Configuración', 91),
  ('import.run',                  'Importar información histórica',          'Configuración', 92),
  ('backup.export',               'Exportar copia completa de datos',         'Configuración', 93),
  ('users.manage',                'Administrar usuarios y permisos',          'Usuarios', 100),
  ('audit.view',                  'Consultar auditoría',                      'Usuarios', 101);

insert into public.role_permissions (role_key, perm_key)
select 'admin', key from public.permissions;

insert into public.role_permissions (role_key, perm_key)
select 'operator', unnest(array[
  'dashboard.view', 'availability.view', 'reservations.view', 'reservations.edit', 'reservations.cancel',
  'operations.view', 'calendar.blocks', 'payments.view', 'payments.create', 'clients.view',
  'clients.edit', 'rates.view']);

insert into public.role_permissions (role_key, perm_key)
select 'accountant', unnest(array[
  'dashboard.view', 'dashboard.finance', 'reservations.view', 'operations.view', 'payments.view',
  'payments.create', 'payments.refund', 'payments.void', 'expenses.view', 'expenses.edit',
  'finance.view', 'reports.export', 'rates.view']);

insert into public.role_permissions (role_key, perm_key)
select 'maintenance', unnest(array['dashboard.view', 'operations.view', 'calendar.blocks']);

-- ---------------------------------------------------------------------------
-- Plantillas de mensajes (editables desde Configuración)
-- Variables: {cliente} {cabana} {ingreso} {egreso} {noches} {huespedes}
--   {precio_noche} {total} {sena} {saldo} {datos_bancarios} {horario_ingreso}
--   {horario_egreso} {negocio} {periodo_disponible} {condiciones} {detalle}
-- ---------------------------------------------------------------------------
insert into public.message_templates (key, name, sort_order, body) values
('availability_ask_guests', 'Disponibilidad (sin cantidad de personas)', 1,
 '¡Sí! Tenemos disponibilidad para esas fechas. Por favor, ¿me podrías indicar cuántas personas serían?'),
('availability_yes', 'Disponibilidad confirmada', 2,
 '¡Sí! Tenemos disponibilidad para las fechas solicitadas y para esa cantidad de personas. ¿Te gustaría que te comparta las tarifas y condiciones de reserva?'),
('availability_no', 'Sin disponibilidad', 3,
 '¡Muchas gracias por tu consulta! Lamentablemente, no tenemos disponibilidad para esas fechas. ¿Tenés posibilidad de viajar en otras fechas?'),
('availability_partial', 'Disponibilidad parcial', 4,
 'Para el período que nos consultás tenemos disponibilidad del {periodo_disponible}. ¿Te servirían esas fechas?'),
('availability_capacity', 'Capacidad insuficiente', 5,
 '¡Muchas gracias por tu consulta! Tenemos disponibilidad para esas fechas, pero nuestras cabañas disponibles no cuentan con capacidad suficiente para esa cantidad de personas.'),
('ask_guests', 'Consulta de cantidad de huéspedes', 6,
 '¡Hola! Gracias por escribirnos. ¿Cuántas personas serían en total (adultos y menores)?'),
('quote', 'Cotización', 7,
 '¡Hola{cliente}! Te paso la cotización para tu estadía en {negocio}:' || E'\\n\\n' ||
 '🏡 {cabana}' || E'\\n' || '📅 Ingreso: {ingreso} – Egreso: {egreso} ({noches} noches)' || E'\\n' ||
 '👥 {huespedes} huéspedes' || E'\\n' || '💲 Precio por noche: {precio_noche}' || E'\\n' ||
 '💰 Total de la estadía: {total}' || E'\\n' || '✅ Seña para reservar: {sena}' || E'\\n\\n' || '{condiciones}'),
('deposit_request', 'Solicitud de seña', 8,
 'Para confirmar tu reserva en {cabana} del {ingreso} al {egreso} te pedimos una seña de {sena}.' || E'\\n\\n' ||
 '{datos_bancarios}' || E'\\n\\n' || 'Cuando realices el pago, enviános el comprobante por este medio. ¡Gracias!'),
('bank_details', 'Datos bancarios', 9, '{datos_bancarios}'),
('booking_confirmation', 'Confirmación de reserva', 10,
 '¡Reserva confirmada! 🎉' || E'\\n\\n' || 'Titular: {cliente}' || E'\\n' || 'Cabaña: {cabana}' || E'\\n' ||
 'Ingreso: {ingreso} desde las {horario_ingreso}' || E'\\n' || 'Egreso: {egreso} hasta las {horario_egreso}' || E'\\n' ||
 'Huéspedes: {huespedes}' || E'\\n' || 'Total: {total}' || E'\\n' || 'Saldo pendiente: {saldo}' || E'\\n\\n' ||
 '¡Te esperamos en {negocio}!'),
('balance_reminder', 'Recordatorio de saldo pendiente', 11,
 '¡Hola {cliente}! Te recordamos que el saldo pendiente de tu reserva en {cabana} ({ingreso} al {egreso}) es de {saldo}. ¡Muchas gracias!'),
('checkin_instructions', 'Instrucciones de ingreso', 12,
 '¡Hola {cliente}! Te esperamos el {ingreso} a partir de las {horario_ingreso} en {cabana}. Ante cualquier consulta escribinos por este medio.'),
('welcome', 'Bienvenida', 13,
 '¡Bienvenidos a {negocio}, {cliente}! Esperamos que disfruten mucho su estadía en {cabana}. Cualquier cosa que necesiten, estamos a disposición.'),
('thanks', 'Agradecimiento por la estadía', 14,
 '¡Gracias por elegirnos, {cliente}! Fue un gusto recibirlos en {negocio}. Los esperamos pronto nuevamente.'),
('review_request', 'Solicitud de reseña', 15,
 '¡Hola {cliente}! Si disfrutaron su estadía en {negocio}, nos ayudaría muchísimo que nos dejen una reseña. ¡Muchas gracias!');

-- ---------------------------------------------------------------------------
-- Feriados nacionales 2026 y 2027
-- Fuentes:
--   * Ley 27.399 (régimen de feriados): fechas inamovibles y regla de traslado (art. 6).
--     https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto
--   * Resolución JGM 164/2025 (Boletín Oficial 26/12/2025): días con fines turísticos 2026.
--     https://www.boletinoficial.gob.ar/detalleAviso/primera/336753/20251226
--   * Carnaval y Semana Santa: calculados a partir de la fecha de Pascua (Ley 27.399).
--   * Trasladables: calculados con el art. 6 de la Ley 27.399 → verified = false
--     (pueden ser modificados por decreto; confirmar en argentina.gob.ar).
-- ---------------------------------------------------------------------------
insert into public.holidays (date, name, kind, source, source_url, verified) values
  ('2026-01-01', 'Año Nuevo', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-02-16', 'Carnaval', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-02-17', 'Carnaval', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-03-23', 'Feriado con fines turísticos', 'puente', 'Resolución JGM 164/2025', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/336753/20251226', true),
  ('2026-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-04-02', 'Jueves Santo', 'no_laborable', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-04-03', 'Viernes Santo', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-05-01', 'Día del Trabajador', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-05-25', 'Día de la Revolución de Mayo', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-06-15', 'Paso a la Inmortalidad del Gral. Martín Miguel de Güemes (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2026-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-07-09', 'Día de la Independencia', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-07-10', 'Feriado con fines turísticos', 'puente', 'Resolución JGM 164/2025', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/336753/20251226', true),
  ('2026-08-17', 'Paso a la Inmortalidad del Gral. José de San Martín (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2026-10-12', 'Día del Respeto a la Diversidad Cultural (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2026-11-23', 'Día de la Soberanía Nacional (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2026-12-07', 'Feriado con fines turísticos', 'puente', 'Resolución JGM 164/2025', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/336753/20251226', true),
  ('2026-12-08', 'Día de la Inmaculada Concepción de María', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2026-12-25', 'Navidad', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-01-01', 'Año Nuevo', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-02-08', 'Carnaval', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-02-09', 'Carnaval', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-03-24', 'Día Nacional de la Memoria por la Verdad y la Justicia', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-03-25', 'Jueves Santo', 'no_laborable', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-03-26', 'Viernes Santo', 'inamovible', 'Ley 27.399 (calculado según Pascua)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-04-02', 'Día del Veterano y de los Caídos en la Guerra de Malvinas', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-05-01', 'Día del Trabajador', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-05-25', 'Día de la Revolución de Mayo', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-06-20', 'Paso a la Inmortalidad del Gral. Manuel Belgrano', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-06-21', 'Paso a la Inmortalidad del Gral. Martín Miguel de Güemes (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2027-07-09', 'Día de la Independencia', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-08-16', 'Paso a la Inmortalidad del Gral. José de San Martín (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2027-10-11', 'Día del Respeto a la Diversidad Cultural (calculado – confirmar)', 'trasladable', 'Ley 27.399 art. 6 (cálculo)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', false),
  ('2027-11-20', 'Día de la Soberanía Nacional (cae sábado: traslado pendiente de definición oficial)', 'trasladable', 'Ley 27.399 / Decreto 614/2025', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/330457/20250828', false),
  ('2027-12-08', 'Día de la Inmaculada Concepción de María', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true),
  ('2027-12-25', 'Navidad', 'inamovible', 'Ley 27.399', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', true);

insert into public.holiday_sync_log (year, source, source_url, records) values
  (2026, 'Carga inicial: Ley 27.399 + Resolución JGM 164/2025', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', 20),
  (2027, 'Carga inicial: Ley 27.399 (días con fines turísticos 2027 pendientes de carga)', 'https://www.argentina.gob.ar/normativa/nacional/norma-281835/texto', 17);

-- Temporada estimada (no es un feriado): editable y marcada como no verificada.
insert into public.demand_events (name, kind, start_date, end_date, intensity, days_before, days_after, source, verified, notes) values
  ('Temporada alta de verano (estimación inicial)', 'summer_vacation', '2026-12-26', '2027-02-28', 2, 0, 0,
   'Estimación configurable', false,
   'Período estimado de alta demanda turística en Traslasierra. Ajustar según la experiencia del complejo.');
`,f=`-- =============================================================================
-- Mis Sierras · Migración 0006 · Integración con la plataforma Supabase
-- (Realtime, pg_cron, Storage). Cada bloque se ejecuta sólo si el componente
-- existe, para que las mismas migraciones funcionen en el entorno de pruebas.
-- =============================================================================

-- Realtime: sincronización entre dispositivos
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['reservations', 'payments', 'availability_blocks', 'expenses',
                             'clients', 'cabins', 'rate_rules', 'demand_events', 'app_settings'] loop
      execute format('alter publication supabase_realtime add table public.%I', t);
    end loop;
  end if;
end $$;

-- Vencimiento periódico de bloqueos provisorios (cada 5 minutos)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('mis-sierras-release-holds', '*/5 * * * *', 'select public.release_expired_holds()');
  end if;
end $$;

-- Storage: bucket privado de comprobantes y fotos, acceso sólo con URL firmada
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('comprobantes', 'comprobantes', false, 10485760,
            array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
    on conflict (id) do nothing;

    execute $p$
      create policy "mis_sierras_storage_read" on storage.objects for select to authenticated
      using (bucket_id = 'comprobantes' and (
        ((storage.foldername(name))[1] = 'payment' and public.has_perm('payments.view')) or
        ((storage.foldername(name))[1] = 'expense' and public.has_perm('expenses.view')) or
        ((storage.foldername(name))[1] = 'reservation' and public.has_perm('reservations.view')) or
        ((storage.foldername(name))[1] = 'cabin' and public.is_active_user()) or
        ((storage.foldername(name))[1] = 'branding' and public.is_active_user())))
    $p$;
    execute $p$
      create policy "mis_sierras_storage_insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'comprobantes' and (
        ((storage.foldername(name))[1] = 'payment' and public.has_perm('payments.create')) or
        ((storage.foldername(name))[1] = 'expense' and public.has_perm('expenses.edit')) or
        ((storage.foldername(name))[1] = 'reservation' and public.has_perm('reservations.edit')) or
        ((storage.foldername(name))[1] = 'cabin' and public.has_perm('settings.edit')) or
        ((storage.foldername(name))[1] = 'branding' and public.has_perm('settings.edit'))))
    $p$;
  end if;
end $$;
`,p=`-- =============================================================================
-- Mis Sierras · Migración 0007 · Índices de precios (opcional: moneda constante)
-- Carga manual del IPC (INDEC) por mes para comparar resultados en moneda
-- constante. Fuente sugerida: https://www.indec.gob.ar/indec/web/Nivel4-Tema-3-5-31
-- =============================================================================
create table public.price_indices (
  period     date primary key check (extract(day from period) = 1),  -- primer día del mes
  value      numeric(14,4) not null check (value > 0),
  source     text not null default 'INDEC – IPC Nacional (nivel general)',
  created_at timestamptz not null default now(),
  created_by uuid
);

alter table public.price_indices enable row level security;
grant select, insert, update, delete on public.price_indices to authenticated;
create policy indices_read on public.price_indices for select to authenticated using (public.has_perm('finance.view'));
create policy indices_write on public.price_indices for all to authenticated
  using (public.has_perm('settings.edit')) with check (public.has_perm('settings.edit'));

create trigger price_indices_audit after insert or update or delete on public.price_indices
  for each row execute function public.tg_audit();
`,m=`-- =============================================================================
-- Mis Sierras · Condiciones de pago configurables (versión 1.1)
-- Permite clasificar saldos como "Pendiente", "Próximo a vencer" o "Vencido" sin
-- inventar fechas: el vencimiento sale únicamente de esta configuración o del
-- vencimiento de la reserva provisoria.
--   deposit_due_days     : días desde la creación de la reserva para pagar la seña (null = sin plazo)
--   balance_due          : 'check_in' | 'days_before_check_in' | 'check_out' | 'none'
--   balance_days_before  : días antes del ingreso (sólo si balance_due = 'days_before_check_in')
--   due_soon_days        : anticipación para marcar "Próximo a vencer"
-- =============================================================================

alter table public.app_settings
  add column if not exists payment_terms jsonb not null
  default '{"deposit_due_days": null, "balance_due": "check_in", "balance_days_before": 0, "due_soon_days": 7}'::jsonb;

alter table public.app_settings
  drop constraint if exists app_settings_payment_terms_chk;
alter table public.app_settings
  add constraint app_settings_payment_terms_chk check (
    jsonb_typeof(payment_terms) = 'object'
    and coalesce(payment_terms ->> 'balance_due', 'check_in') in ('check_in', 'days_before_check_in', 'check_out', 'none')
  );

comment on column public.app_settings.payment_terms is
  'Condiciones de pago para clasificar saldos vencidos. Editable en Configuración → Condiciones de pago.';
`,h=`-- =============================================================================
-- Mis Sierras · Simplificación integral (versión 1.2)
--
-- 1. Preferencia de modalidad por usuario (simplificado / avanzado).
--    Tabla propia (no se toca \`profiles\`: evita conflictos de versión y ruido
--    en la auditoría). Cada usuario sólo ve y modifica su propia preferencia.
--    La modalidad NO otorga permisos: es sólo navegación y presentación.
--
-- 2. Retiro del sistema de tarifas automáticas.
--    El precio de cada estadía lo define el administrador al negociar.
--    NO se borra información: las tablas \`seasons\`, \`rate_rules\` y
--    \`stay_discounts\` se conservan como historial (sólo legibles mediante la
--    copia de seguridad / acceso administrativo a la base). Se retiran
--    únicamente los PERMISOS que habilitaban su uso desde la aplicación.
--    Los precios pactados de cada reserva (\`reservation_nights.rate\`) no se
--    modifican.
--
--    Reversión (si alguna vez se necesitara):
--      insert into public.permissions (key, name, module, sort_order) values
--        ('reservations.override_price', 'Modificar manualmente tarifas sugeridas', 'Reservas', 23),
--        ('rates.view', 'Ver tarifas', 'Tarifas', 80),
--        ('rates.edit', 'Modificar tarifas', 'Tarifas', 81);
--      insert into public.role_permissions (role_key, perm_key) values
--        ('admin','rates.view'), ('admin','rates.edit'), ('admin','reservations.override_price'),
--        ('operator','rates.view'), ('accountant','rates.view');
--      update public.permissions set module = 'Tarifas' where key = 'demand.edit';
--
-- 3. Plantilla de WhatsApp para fechas alternativas.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Preferencias de usuario
-- ---------------------------------------------------------------------------
create table if not exists public.user_preferences (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  ui_mode    text not null default 'simple' check (ui_mode in ('simple', 'advanced')),
  updated_at timestamptz not null default now()
);
comment on table public.user_preferences is
  'Preferencias de presentación de cada usuario (modo simplificado/avanzado). No otorga permisos.';

alter table public.user_preferences enable row level security;
revoke all on public.user_preferences from anon;
grant select on public.user_preferences to authenticated;

drop policy if exists prefs_own_read on public.user_preferences;
create policy prefs_own_read on public.user_preferences for select to authenticated
  using (user_id = auth.uid());

-- Lectura: modalidad del usuario actual (por defecto, simplificado)
create or replace function public.my_ui_mode()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select ui_mode from user_preferences where user_id = auth.uid()), 'simple');
$$;

-- Escritura: sólo la propia preferencia y sólo valores válidos
create or replace function public.set_my_ui_mode(p_mode text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Sesión no válida.' using errcode = '42501';
  end if;
  if p_mode not in ('simple', 'advanced') then
    raise exception 'Modalidad no válida.' using errcode = 'MS007';
  end if;
  if not exists (select 1 from profiles where id = auth.uid() and active) then
    raise exception 'Usuario no habilitado.' using errcode = '42501';
  end if;
  insert into user_preferences (user_id, ui_mode, updated_at)
  values (auth.uid(), p_mode, now())
  on conflict (user_id) do update set ui_mode = excluded.ui_mode, updated_at = now();
  return p_mode;
end $$;

revoke all on function public.my_ui_mode() from public, anon;
revoke all on function public.set_my_ui_mode(text) from public, anon;
grant execute on function public.my_ui_mode() to authenticated;
grant execute on function public.set_my_ui_mode(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Retiro de tarifas automáticas (sin borrar datos históricos)
-- ---------------------------------------------------------------------------
delete from public.user_permission_overrides
 where perm_key in ('rates.view', 'rates.edit', 'reservations.override_price');
delete from public.role_permissions
 where perm_key in ('rates.view', 'rates.edit', 'reservations.override_price');
delete from public.permissions
 where key in ('rates.view', 'rates.edit', 'reservations.override_price');

-- El mapa de calor se conserva como referencia de demanda (sin relación con precios)
update public.permissions
   set module = 'Calendario', name = 'Editar feriados, eventos y mapa de calor (referencia de demanda)'
 where key = 'demand.edit';

-- Ajuste automático de precios por demanda: desactivado definitivamente
update public.app_settings set demand_adjust_enabled = false where demand_adjust_enabled;

comment on table public.rate_rules is
  'RETIRADA en v1.2: la aplicación ya no sugiere ni calcula precios. Se conserva sólo como historial.';
comment on table public.seasons is
  'RETIRADA en v1.2: se conserva sólo como historial (no se usa para precios ni para la demanda).';
comment on table public.stay_discounts is
  'RETIRADA en v1.2: se conserva sólo como historial. Los descuentos se cargan manualmente en cada reserva.';
comment on column public.app_settings.deposit_percent is
  'Sin uso desde v1.2: la seña la define el administrador en cada reserva.';
comment on column public.app_settings.demand_adjust_enabled is
  'Sin uso desde v1.2: el mapa de calor no modifica ni sugiere precios.';

-- ---------------------------------------------------------------------------
-- 3. Plantilla de fechas alternativas
-- ---------------------------------------------------------------------------
insert into public.message_templates (key, name, sort_order, body) values
('availability_alternatives', 'Fechas alternativas', 6,
 '¡Muchas gracias por tu consulta! Para esas fechas no tenemos disponibilidad, pero podemos ofrecerte:' || E'\\n' ||
 '{fechas_alternativas}' || E'\\n\\n' || '¿Te serviría alguna de estas opciones?')
on conflict (key) do nothing;
`,g=`-- =============================================================================
-- Mis Sierras · Perfil único y registro de señas (versión 1.3)
--
-- 1. PERFIL ÚNICO. Todas las cuentas autorizadas tienen acceso completo
--    (perfil interno «admin»). Se conservan las cuentas individuales, la
--    activación/desactivación, el doble factor, la RLS y la auditoría: cada
--    operación sigue identificando a su usuario. Ninguna cuenta nueva queda
--    activa sin la invitación (Edge Function \`invite-user\`).
--    - Los perfiles anteriores y las excepciones individuales se guardan en
--      tablas de respaldo para poder revertir.
--    - Se impide desde la aplicación volver a crear perfiles o excepciones
--      (se revocan los permisos de escritura sobre roles / permisos).
--
-- 2. SEÑAS. Un cobro puede marcarse como seña (\`payments.is_deposit\`). La seña
--    ACORDADA (\`reservations.deposit_required\`) es sólo un dato: nunca genera
--    ingresos. Sólo los cobros efectivos (con importe y fecha) cuentan.
--    \`set_deposit_required\` permite modificar la seña acordada sin tocar los
--    cobros históricos.
--
-- Reversión:
--   update public.profiles p set role_key = b.role_key
--     from public.profile_roles_backup_v13 b where b.user_id = p.id;
--   insert into public.user_permission_overrides select user_id, perm_key, granted
--     from public.permission_overrides_backup_v13 on conflict do nothing;
--   drop trigger profiles_single_role on public.profiles;
--   alter table public.profiles alter column role_key set default 'operator';
--   grant insert, update, delete on public.roles, public.role_permissions,
--     public.user_permission_overrides to authenticated;
--   (la columna is_deposit puede quedar: no altera importes)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Perfil único
-- ---------------------------------------------------------------------------
create table if not exists public.profile_roles_backup_v13 (
  user_id  uuid primary key,
  role_key text not null,
  saved_at timestamptz not null default now()
);
insert into public.profile_roles_backup_v13 (user_id, role_key)
select id, role_key from public.profiles on conflict (user_id) do nothing;

create table if not exists public.permission_overrides_backup_v13 (
  user_id  uuid not null,
  perm_key text not null,
  granted  boolean not null,
  saved_at timestamptz not null default now(),
  primary key (user_id, perm_key)
);
insert into public.permission_overrides_backup_v13 (user_id, perm_key, granted)
select user_id, perm_key, granted from public.user_permission_overrides on conflict do nothing;

alter table public.profile_roles_backup_v13 enable row level security;
alter table public.permission_overrides_backup_v13 enable row level security;
revoke all on public.profile_roles_backup_v13, public.permission_overrides_backup_v13 from anon, authenticated;

delete from public.user_permission_overrides;
update public.profiles set role_key = 'admin' where role_key <> 'admin';
alter table public.profiles alter column role_key set default 'admin';

-- Toda cuenta es «admin» (también las creadas por funciones o integraciones antiguas).
create or replace function public.tg_profiles_single_role()
returns trigger language plpgsql as $$
begin
  new.role_key := 'admin';
  return new;
end $$;
drop trigger if exists profiles_single_role on public.profiles;
create trigger profiles_single_role before insert or update of role_key on public.profiles
  for each row execute function public.tg_profiles_single_role();

-- Alta automática del perfil: siempre administrador; sólo la PRIMERA cuenta
-- queda activa. Las demás quedan inactivas hasta la invitación.
create or replace function public.tg_handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_first boolean;
begin
  v_first := not exists (select 1 from profiles);
  insert into profiles (id, email, full_name, role_key, active)
  values (new.id, coalesce(new.email, ''), split_part(coalesce(new.email, ''), '@', 1), 'admin', v_first)
  on conflict (id) do nothing;
  return new;
end $$;

-- Activar/desactivar cuentas. El perfil ya no se elige (se ignora p_role).
create or replace function public.update_user_access(p_user uuid, p_role text, p_active boolean, p_full_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_others int;
begin
  perform public.require_perm('users.manage');
  if p_user = auth.uid() and not p_active then
    raise exception 'No podés desactivar tu propia cuenta.' using errcode = 'MS004';
  end if;
  select count(*) into v_others from profiles where active and id <> p_user;
  if v_others = 0 and not p_active then
    raise exception 'Debe quedar al menos una cuenta activa.' using errcode = 'MS004';
  end if;
  update profiles set active = p_active,
         full_name = coalesce(nullif(trim(p_full_name), ''), full_name)
   where id = p_user;
end $$;

-- Sin matrices ni excepciones desde la aplicación: la estructura queda fija.
revoke insert, update, delete on public.roles, public.role_permissions, public.user_permission_overrides from authenticated;

comment on table public.user_permission_overrides is
  'Sin uso desde la v1.3 (perfil único). Respaldo en permission_overrides_backup_v13.';
comment on column public.profiles.role_key is
  'Desde la v1.3 siempre ''admin'' (perfil único con acceso completo). Respaldo en profile_roles_backup_v13.';

-- ---------------------------------------------------------------------------
-- 2. Señas
-- ---------------------------------------------------------------------------
alter table public.payments add column if not exists is_deposit boolean not null default false;
alter table public.payments drop constraint if exists payments_deposit_kind;
alter table public.payments add constraint payments_deposit_kind check (not is_deposit or kind = 'payment');
comment on column public.payments.is_deposit is
  'El cobro se registró como seña (botón «Registrar seña»). Es un cobro efectivo como cualquier otro.';

-- La vista se recrea para incluir la nueva columna (mismas columnas + is_deposit).
drop view if exists public.v_payments;
create view public.v_payments with (security_invoker = true) as
select p.*, r.number as reservation_number, r.currency as reservation_currency,
       r.cabin_id, cb.name as cabin_name, m.name as method_name,
       pr.full_name as created_by_name
  from public.payments p
  join public.reservations r on r.id = p.reservation_id
  join public.cabins cb on cb.id = r.cabin_id
  left join public.payment_methods m on m.id = p.method_id
  left join public.profiles pr on pr.id = p.created_by;
grant select on public.v_payments to authenticated;
revoke all on public.v_payments from anon;

-- Modificar la seña ACORDADA. No crea ni modifica cobros.
create or replace function public.set_deposit_required(p_id uuid, p_amount numeric, p_version int)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_version int;
begin
  perform public.require_perm('reservations.edit');
  if p_amount is null or p_amount < 0 then
    raise exception 'Ingresá un importe de seña válido (puede ser 0 si no se pide seña).' using errcode = '22023';
  end if;
  update reservations set deposit_required = round(p_amount, 2)
   where id = p_id and version = p_version
  returning version into v_version;
  if v_version is null then
    raise exception 'Otro usuario modificó esta reserva. Actualizá la ficha antes de continuar.' using errcode = 'MS002';
  end if;
  return v_version;
end $$;
revoke execute on function public.set_deposit_required(uuid, numeric, int) from public, anon;
grant execute on function public.set_deposit_required(uuid, numeric, int) to authenticated;

-- El porcentaje de seña de Configuración ya no se usa para calcular importes.
comment on column public.app_settings.deposit_percent is
  'Sin uso desde la v1.2: la seña la define manualmente el administrador en cada reserva.';
`,_=`-- =============================================================================
-- Mis Sierras · Corrección y eliminación de registros con papelera (versión 2.0)
--
-- Objetivo: que un error de carga nunca quede como registro permanente.
--
-- 1. PAPELERA (eliminación reversible). Reservas, clientes y gastos se
--    «eliminan» marcándolos con deleted_at: desaparecen de toda la aplicación
--    (las políticas RLS ya no los devuelven y las funciones de finanzas y
--    operación los excluyen), pero se conservan y se pueden RESTAURAR.
--    Los bloqueos de fechas ya tenían eliminación reversible (active = false).
--    - Eliminar una reserva libera sus fechas en el calendario.
--    - Si tiene cobros, la eliminación exige confirmación expresa
--      (p_void_payments) y los cobros quedan ANULADOS con motivo (nunca se
--      borran). Al restaurar la reserva se vuelven a registrar.
--    - Un cliente sólo se elimina si no tiene reservas vigentes; si las tiene,
--      se ofrece unificarlo con el cliente correcto (merge_clients).
-- 2. CORRECCIÓN DE COBROS. correct_payment anula el cobro original y registra
--    el corregido en una sola transacción (sin duplicados), enlazados por
--    corrects_payment_id. Saldos y finanzas se recalculan solos.
--
-- No modifica importes existentes ni elimina datos.
--
-- Reversión:
--   update public.reservations set deleted_at = null;  (y clientes / gastos)
--   restablecer las políticas *_read originales (20261203000300_rls.sql),
--   get_finance_dataset y get_operational_schedule (20261203000400_api.sql).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Columnas
-- ---------------------------------------------------------------------------
alter table public.reservations
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists delete_reason text,
  add column if not exists deleted_payment_ids uuid[];
alter table public.clients
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists delete_reason text;
alter table public.expenses
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists delete_reason text;
alter table public.payments
  add column if not exists corrects_payment_id uuid references public.payments(id);

create index if not exists reservations_deleted_idx on public.reservations (deleted_at) where deleted_at is not null;
create index if not exists clients_deleted_idx on public.clients (deleted_at) where deleted_at is not null;
create index if not exists expenses_deleted_idx on public.expenses (deleted_at) where deleted_at is not null;

-- ---------------------------------------------------------------------------
-- RLS: los registros en la papelera no se ven ni se modifican desde la app.
-- ---------------------------------------------------------------------------
drop policy if exists clients_read on public.clients;
create policy clients_read on public.clients for select to authenticated
  using (public.has_perm('clients.view') and deleted_at is null);
drop policy if exists reservations_read on public.reservations;
create policy reservations_read on public.reservations for select to authenticated
  using (public.has_perm('reservations.view') and deleted_at is null);
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select to authenticated
  using (public.has_perm('expenses.view') and deleted_at is null);

-- ---------------------------------------------------------------------------
-- Ocupación: una reserva en la papelera no ocupa fechas.
-- ---------------------------------------------------------------------------
create or replace function public.tg_reservations_occupancy()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.occupies and new.deleted_at is null then
    insert into cabin_occupancy (cabin_id, period, reservation_id)
    values (new.cabin_id, daterange(new.check_in, new.check_out, '[)'), new.id)
    on conflict (reservation_id) do update
      set cabin_id = excluded.cabin_id, period = excluded.period;
  else
    delete from cabin_occupancy where reservation_id = new.id;
  end if;
  return null;
end $$;

-- Una reserva vigente nunca queda vinculada a un cliente en la papelera.
create or replace function public.tg_reservations_restore_client()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is null then
    update clients set deleted_at = null, deleted_by = null, delete_reason = null
     where id = new.client_id and deleted_at is not null;
  end if;
  return null;
end $$;
drop trigger if exists reservations_restore_client on public.reservations;
create trigger reservations_restore_client after insert or update of client_id, deleted_at on public.reservations
  for each row execute function public.tg_reservations_restore_client();

-- Los gastos recurrentes eliminados no se vuelven a generar (la verificación
-- de existencia debe ver también los de la papelera).
alter function public.generate_recurring_expenses(date) security definer;

-- ---------------------------------------------------------------------------
-- Funciones de lectura que no dependen de la RLS: excluyen la papelera.
-- ---------------------------------------------------------------------------
create or replace function public.get_operational_schedule(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_perm('operations.view');
  return jsonb_build_object(
    'reservations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'number', r.number, 'cabin_id', r.cabin_id, 'check_in', r.check_in,
        'check_out', r.check_out, 'adults', r.adults, 'minors', r.minors, 'guests', r.guests,
        'status', r.status, 'arrival_time', r.arrival_time, 'nights', r.nights,
        'hold_expires_at', r.hold_expires_at, 'occupies', r.occupies) order by r.check_in)
        from reservations r
       where r.check_in < p_to and r.check_out > p_from
         and r.deleted_at is null
         and r.status not in ('cancelled', 'no_show')), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.start_date)
        from availability_blocks b
       where b.active and b.start_date < p_to and b.end_date > p_from), '[]'::jsonb));
end $$;

create or replace function public.get_finance_dataset(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_perm('finance.view');
  return jsonb_build_object(
    'generated_at', now(),
    'cabins', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color,
                 'active', active, 'sort_order', sort_order, 'capacity', capacity) order by sort_order, name)
                 from cabins), '[]'::jsonb),
    'nights', coalesce((select jsonb_agg(jsonb_build_object(
                 'reservation_id', rn.reservation_id, 'cabin_id', r.cabin_id, 'night', rn.night,
                 'rate', rn.rate, 'amount', rn.recognized_amount, 'currency', r.currency,
                 'guests', r.guests, 'status', r.status))
                 from reservation_nights rn join reservations r on r.id = rn.reservation_id
                where rn.night between p_from and p_to
                  and r.deleted_at is null
                  and r.status in ('confirmed', 'checked_in', 'checked_out')), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', r.id, 'number', r.number, 'cabin_id', r.cabin_id, 'check_in', r.check_in,
                 'check_out', r.check_out, 'nights', r.nights, 'guests', r.guests, 'status', r.status,
                 'currency', r.currency, 'total', r.total, 'deposit_required', r.deposit_required,
                 'paid', public.reservation_paid(r.id), 'created_at', r.created_at,
                 'cancelled_at', r.cancelled_at, 'client_id', r.client_id))
                 from reservations r
                where r.deleted_at is null
                  and ((r.check_in <= p_to and r.check_out > p_from)
                   or (r.cancelled_at::date between p_from and p_to)
                   or (r.status in ('pending', 'confirmed', 'checked_in') and r.check_out > current_date))), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', pm.id, 'reservation_id', pm.reservation_id, 'kind', pm.kind, 'paid_at', pm.paid_at,
                 'amount', pm.amount, 'currency', pm.currency, 'amount_applied', pm.amount_applied,
                 'reservation_currency', r.currency, 'reservation_status', r.status,
                 'cabin_id', r.cabin_id, 'method', m.name))
                 from payments pm join reservations r on r.id = pm.reservation_id
                 left join payment_methods m on m.id = pm.method_id
                where pm.voided_at is null and r.deleted_at is null
                  and pm.paid_at between p_from and p_to), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', e.id, 'expense_date', e.expense_date, 'period_start', e.period_start,
                 'period_end', e.period_end, 'due_date', e.due_date, 'paid_date', e.paid_date,
                 'category_id', e.category_id, 'category', c.name, 'nature', e.nature,
                 'amount', e.amount, 'currency', e.currency, 'status', e.status, 'scope', e.scope,
                 'cabin_id', e.cabin_id, 'description', e.description,
                 'allocations', coalesce((select jsonb_agg(jsonb_build_object('cabin_id', a.cabin_id, 'amount', a.amount))
                                           from expense_allocations a where a.expense_id = e.id), '[]'::jsonb)))
                 from expenses e join expense_categories c on c.id = e.category_id
                where e.status <> 'void' and e.deleted_at is null
                  and ((e.period_start <= p_to and e.period_end >= p_from)
                       or e.paid_date between p_from and p_to
                       or (e.status in ('pending', 'to_confirm')))), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(jsonb_build_object('cabin_id', b.cabin_id, 'start', b.start_date,
                 'end', b.end_date, 'reason', b.reason))
                 from availability_blocks b
                where b.active and b.start_date <= p_to and b.end_date > p_from), '[]'::jsonb),
    'exchange_rates', coalesce((select jsonb_agg(jsonb_build_object('date', rate_date, 'from', from_currency,
                 'to', to_currency, 'rate', rate) order by rate_date) from exchange_rates), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Eliminar una reserva cargada por error (va a la papelera)
-- ---------------------------------------------------------------------------
create or replace function public.delete_reservation(
  p_id uuid, p_version int, p_reason text default null, p_void_payments boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old reservations;
  v_count int;
  v_sum numeric;
  v_ids uuid[];
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Cargada por error');
begin
  perform public.require_perm('reservations.edit');
  select * into v_old from reservations where id = p_id for update;
  if v_old.id is null or v_old.deleted_at is not null then
    raise exception 'La reserva no existe o ya está en la papelera.' using errcode = 'MS004';
  end if;
  if v_old.version <> p_version then
    raise exception 'Otro usuario modificó esta reserva. Actualizá la ficha antes de continuar.' using errcode = 'MS002';
  end if;
  select count(*), coalesce(sum(case when kind = 'refund' then -amount_applied else amount_applied end), 0)
    into v_count, v_sum
    from payments where reservation_id = p_id and voided_at is null;
  if v_count > 0 then
    if not p_void_payments then
      raise exception 'La reserva tiene % cobro(s) registrado(s) por % %. Confirmá que querés anularlos para eliminarla.',
        v_count, v_sum, v_old.currency using errcode = 'MS010';
    end if;
    perform public.require_perm('payments.void');
    with v as (
      update payments set voided_at = now(), voided_by = auth.uid(),
             void_reason = 'Reserva eliminada: ' || v_reason
       where reservation_id = p_id and voided_at is null
      returning id)
    select array_agg(id) into v_ids from v;
  end if;
  update reservations set deleted_at = now(), deleted_by = auth.uid(), delete_reason = v_reason,
         deleted_payment_ids = v_ids
   where id = p_id;
  perform public.log_event('TRASH', 'reservations', p_id::text,
    jsonb_build_object('number', v_old.number, 'reason', v_reason, 'voided_payments', coalesce(to_jsonb(v_ids), '[]'::jsonb)));
  return jsonb_build_object('id', p_id, 'voided_payments', coalesce(array_length(v_ids, 1), 0));
end $$;

-- ---------------------------------------------------------------------------
-- Eliminar un cliente cargado por error
-- ---------------------------------------------------------------------------
create or replace function public.delete_client(p_id uuid, p_version int, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old clients;
  v_res int;
begin
  perform public.require_perm('clients.edit');
  select * into v_old from clients where id = p_id for update;
  if v_old.id is null or v_old.deleted_at is not null then
    raise exception 'El cliente no existe o ya está en la papelera.' using errcode = 'MS004';
  end if;
  if v_old.version <> p_version then
    raise exception 'Otro usuario modificó este cliente. Actualizá la ficha antes de continuar.' using errcode = 'MS002';
  end if;
  select count(*) into v_res from reservations where client_id = p_id and deleted_at is null;
  if v_res > 0 then
    raise exception 'Este cliente tiene % reserva(s). Para conservar el historial, unificalo con el cliente correcto o eliminá antes las reservas cargadas por error.',
      v_res using errcode = 'MS011';
  end if;
  update clients set deleted_at = now(), deleted_by = auth.uid(),
         delete_reason = coalesce(nullif(trim(p_reason), ''), 'Cargado por error')
   where id = p_id;
  perform public.log_event('TRASH', 'clients', p_id::text, jsonb_build_object('name', v_old.full_name));
  return jsonb_build_object('id', p_id);
end $$;

-- ---------------------------------------------------------------------------
-- Eliminar un gasto cargado por error
-- ---------------------------------------------------------------------------
create or replace function public.delete_expense(p_id uuid, p_version int, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old expenses;
begin
  perform public.require_perm('expenses.edit');
  select * into v_old from expenses where id = p_id for update;
  if v_old.id is null or v_old.deleted_at is not null then
    raise exception 'El gasto no existe o ya está en la papelera.' using errcode = 'MS004';
  end if;
  if v_old.version <> p_version then
    raise exception 'Otro usuario modificó este gasto. Actualizá antes de continuar.' using errcode = 'MS002';
  end if;
  update expenses set deleted_at = now(), deleted_by = auth.uid(),
         delete_reason = coalesce(nullif(trim(p_reason), ''), 'Cargado por error')
   where id = p_id;
  perform public.log_event('TRASH', 'expenses', p_id::text,
    jsonb_build_object('description', v_old.description, 'amount', v_old.amount, 'currency', v_old.currency));
  return jsonb_build_object('id', p_id);
end $$;

-- ---------------------------------------------------------------------------
-- Papelera: listado y restauración
-- ---------------------------------------------------------------------------
create or replace function public.list_trash()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_perm('reservations.view');
  return jsonb_build_object(
    'reservations', coalesce((select jsonb_agg(x order by x.deleted_at desc) from (
        select r.id, r.number, c.full_name as client_name, cb.name as cabin_name, r.check_in, r.check_out,
               r.total, r.currency, r.deleted_at, r.delete_reason, p.full_name as deleted_by_name,
               coalesce(array_length(r.deleted_payment_ids, 1), 0) as voided_payments
          from reservations r
          join cabins cb on cb.id = r.cabin_id
          left join clients c on c.id = r.client_id
          left join profiles p on p.id = r.deleted_by
         where r.deleted_at is not null
         order by r.deleted_at desc limit 300) x), '[]'::jsonb),
    'clients', coalesce((select jsonb_agg(x order by x.deleted_at desc) from (
        select c.id, c.full_name, c.phone, c.email, c.deleted_at, c.delete_reason, p.full_name as deleted_by_name
          from clients c left join profiles p on p.id = c.deleted_by
         where c.deleted_at is not null
         order by c.deleted_at desc limit 300) x), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(x order by x.deleted_at desc) from (
        select e.id, e.expense_date, e.description, e.amount, e.currency, cat.name as category_name,
               cb.name as cabin_name, e.deleted_at, e.delete_reason, p.full_name as deleted_by_name
          from expenses e
          join expense_categories cat on cat.id = e.category_id
          left join cabins cb on cb.id = e.cabin_id
          left join profiles p on p.id = e.deleted_by
         where e.deleted_at is not null
         order by e.deleted_at desc limit 300) x), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(x order by x.deleted_at desc) from (
        select b.id, cb.name as cabin_name, b.start_date, b.end_date, b.reason, b.notes,
               b.cancelled_at as deleted_at, p.full_name as deleted_by_name
          from availability_blocks b
          join cabins cb on cb.id = b.cabin_id
          left join profiles p on p.id = b.cancelled_by
         where not b.active and b.end_date >= current_date - 365
         order by b.cancelled_at desc nulls last limit 300) x), '[]'::jsonb));
end $$;

create or replace function public.restore_from_trash(p_kind text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_res reservations;
  v_restored int := 0;
begin
  if p_kind = 'reservation' then
    perform public.require_perm('reservations.edit');
    select * into v_res from reservations where id = p_id and deleted_at is not null for update;
    if v_res.id is null then
      raise exception 'La reserva no está en la papelera.' using errcode = 'MS004';
    end if;
    begin
      update reservations set deleted_at = null, deleted_by = null, delete_reason = null,
             deleted_payment_ids = null
       where id = p_id;
    exception when exclusion_violation then
      raise exception 'No se puede restaurar: esas fechas ya están ocupadas en la cabaña por otra reserva o un bloqueo. Cambiá la otra reserva o restaurala y editá las fechas después.'
        using errcode = 'MS012';
    end;
    -- Los cobros anulados al eliminar se vuelven a registrar (nunca se modifica el anulado)
    if v_res.deleted_payment_ids is not null then
      perform public.require_perm('payments.create');
      insert into payments (reservation_id, kind, paid_at, amount, currency, exchange_rate, amount_applied,
                            method_id, reference, notes, is_deposit, corrects_payment_id)
      select reservation_id, kind, paid_at, amount, currency, exchange_rate, amount_applied,
             method_id, reference, concat_ws(' · ', nullif(notes, ''), 'Restaurado de la papelera'),
             is_deposit, id
        from payments where id = any(v_res.deleted_payment_ids);
      get diagnostics v_restored = row_count;
    end if;
  elsif p_kind = 'client' then
    perform public.require_perm('clients.edit');
    update clients set deleted_at = null, deleted_by = null, delete_reason = null
     where id = p_id and deleted_at is not null;
    if not found then raise exception 'El cliente no está en la papelera.' using errcode = 'MS004'; end if;
  elsif p_kind = 'expense' then
    perform public.require_perm('expenses.edit');
    update expenses set deleted_at = null, deleted_by = null, delete_reason = null
     where id = p_id and deleted_at is not null;
    if not found then raise exception 'El gasto no está en la papelera.' using errcode = 'MS004'; end if;
  elsif p_kind = 'block' then
    perform public.require_perm('calendar.blocks');
    begin
      update availability_blocks set active = true, cancelled_at = null, cancelled_by = null
       where id = p_id and not active;
      if not found then raise exception 'El bloqueo no está en la papelera.' using errcode = 'MS004'; end if;
    exception when exclusion_violation then
      raise exception 'No se puede restaurar: esas fechas ya están ocupadas en la cabaña.' using errcode = 'MS012';
    end;
  else
    raise exception 'Tipo de registro desconocido.' using errcode = '22023';
  end if;
  perform public.log_event('RESTORE', p_kind, p_id::text, jsonb_build_object('payments_restored', v_restored));
  return jsonb_build_object('id', p_id, 'payments_restored', v_restored);
end $$;

-- ---------------------------------------------------------------------------
-- Corregir un cobro (importe, fecha, medio o referencia) sin duplicarlo
-- ---------------------------------------------------------------------------
create or replace function public.correct_payment(
  p_id uuid, p_amount numeric, p_paid_at date, p_method_id uuid, p_reference text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old payments;
  v_new payments;
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Error de carga');
begin
  perform public.require_perm('payments.void');
  perform public.require_perm('payments.create');
  select * into v_old from payments where id = p_id for update;
  if v_old.id is null or v_old.voided_at is not null then
    raise exception 'El cobro no existe o ya fue anulado.' using errcode = 'MS004';
  end if;
  if exists (select 1 from reservations where id = v_old.reservation_id and deleted_at is not null) then
    raise exception 'La reserva está en la papelera.' using errcode = 'MS004';
  end if;
  if p_amount is null or (v_old.kind <> 'adjustment' and p_amount <= 0) or p_amount = 0 then
    raise exception 'Ingresá un importe válido.' using errcode = '22023';
  end if;
  if p_paid_at is null or p_paid_at > current_date + 1 then
    raise exception 'Ingresá una fecha de pago válida (no futura).' using errcode = '22023';
  end if;
  update payments set voided_at = now(), voided_by = auth.uid(), void_reason = 'Corregido: ' || v_reason
   where id = p_id;
  insert into payments (reservation_id, kind, paid_at, amount, currency, exchange_rate, amount_applied,
                        method_id, reference, notes, is_deposit, corrects_payment_id)
  values (v_old.reservation_id, v_old.kind, p_paid_at, round(p_amount, 2), v_old.currency, v_old.exchange_rate, 0,
          p_method_id, nullif(trim(coalesce(p_reference, '')), ''), v_old.notes, v_old.is_deposit, v_old.id)
  returning * into v_new;
  perform public.log_event('CORRECT', 'payments', v_new.id::text,
    jsonb_build_object('replaces', v_old.id, 'reason', v_reason,
                       'before', jsonb_build_object('amount', v_old.amount, 'paid_at', v_old.paid_at, 'method_id', v_old.method_id),
                       'after', jsonb_build_object('amount', v_new.amount, 'paid_at', v_new.paid_at, 'method_id', v_new.method_id)));
  return to_jsonb(v_new);
end $$;

-- ---------------------------------------------------------------------------
-- La vista de cobros incluye el enlace de corrección
-- ---------------------------------------------------------------------------
drop view if exists public.v_payments;
create view public.v_payments with (security_invoker = true) as
select p.*, r.number as reservation_number, r.currency as reservation_currency,
       r.cabin_id, cb.name as cabin_name, m.name as method_name,
       pr.full_name as created_by_name
  from public.payments p
  join public.reservations r on r.id = p.reservation_id
  join public.cabins cb on cb.id = r.cabin_id
  left join public.payment_methods m on m.id = p.method_id
  left join public.profiles pr on pr.id = p.created_by;
grant select on public.v_payments to authenticated;
revoke all on public.v_payments from anon;

revoke execute on function public.delete_reservation(uuid, int, text, boolean) from public, anon;
revoke execute on function public.delete_client(uuid, int, text) from public, anon;
revoke execute on function public.delete_expense(uuid, int, text) from public, anon;
revoke execute on function public.list_trash() from public, anon;
revoke execute on function public.restore_from_trash(text, uuid) from public, anon;
revoke execute on function public.correct_payment(uuid, numeric, date, uuid, text, text) from public, anon;
revoke execute on function public.tg_reservations_restore_client() from public, anon, authenticated;
grant execute on function public.delete_reservation(uuid, int, text, boolean) to authenticated;
grant execute on function public.delete_client(uuid, int, text) to authenticated;
grant execute on function public.delete_expense(uuid, int, text) to authenticated;
grant execute on function public.list_trash() to authenticated;
grant execute on function public.restore_from_trash(text, uuid) to authenticated;
grant execute on function public.correct_payment(uuid, numeric, date, uuid, text, text) to authenticated;
`,v=`-- =============================================================================
-- SOLO PARA ENTORNOS LOCALES DE PRUEBA / DEMOSTRACIÓN (PGlite o PostgreSQL embebido).
-- Emula los elementos mínimos de Supabase (roles, esquema auth y auth.uid()).
-- NUNCA ejecutar este archivo en el proyecto Supabase real.
-- =============================================================================
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;

create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data  jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now()
);

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                         auth.jwt() ->> 'sub'), '')::uuid;
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
`,y=class{values=[];add(e){return this.values.push(b(e)),`$${this.values.length}`}};function b(e){return e===void 0?null:Array.isArray(e)?e.every(e=>e===null||[`string`,`number`,`boolean`].includes(typeof e))?`{${e.map(e=>e===null?`NULL`:`"${String(e).replace(/(["\\])/g,`\\$1`)}"`).join(`,`)}}`:JSON.stringify(e):e&&typeof e==`object`&&!(e instanceof Date)&&!(e instanceof Uint8Array)?JSON.stringify(e):e}var x=e=>{if(!/^[a-z_][a-z0-9_]*$/i.test(e))throw Error(`Identificador inválido: ${e}`);return`"${e}"`};function S(e){let t=e;return{message:t?.message??String(e),code:t?.code,details:t?.detail,hint:t?.hint}}var C=class{op=`select`;columns=`*`;wantCount=!1;headOnly=!1;returning=!1;payload=[];conflict=null;filters=[];orders=[];limitN=null;offsetN=null;singleMode=null;exec;table;constructor(e,t){this.exec=e,this.table=t}select(e=`*`,t){return this.op===`select`?this.columns=e:this.returning=!0,t?.count&&(this.wantCount=!0),t?.head&&(this.headOnly=!0),this}insert(e){return this.op=`insert`,this.payload=Array.isArray(e)?e:[e],this}upsert(e,t){return this.op=`upsert`,this.payload=Array.isArray(e)?e:[e],this.conflict=t?.onConflict??`id`,this}update(e){return this.op=`update`,this.payload=[e],this}delete(){return this.op=`delete`,this}cmp(e,t,n){return this.filters.push({sql:r=>`${x(e)} ${t} ${r.add(n)}`}),this}eq(e,t){return this.cmp(e,`=`,t)}neq(e,t){return this.cmp(e,`<>`,t)}gt(e,t){return this.cmp(e,`>`,t)}gte(e,t){return this.cmp(e,`>=`,t)}lt(e,t){return this.cmp(e,`<`,t)}lte(e,t){return this.cmp(e,`<=`,t)}ilike(e,t){return this.cmp(e,`ilike`,t)}in(e,t){return this.filters.push({sql:n=>t.length?`${x(e)} in (${t.map(e=>n.add(e)).join(`,`)})`:`false`}),this}is(e,t){return this.filters.push({sql:()=>`${x(e)} is ${t===null?`null`:t?`true`:`false`}`}),this}not(e,t,n){return t===`is`?this.filters.push({sql:()=>`${x(e)} is not ${n===null?`null`:n?`true`:`false`}`}):this.filters.push({sql:t=>`not (${x(e)} = ${t.add(n)})`}),this}order(e,t){return this.orders.push(`${x(e)} ${t?.ascending===!1?`desc`:`asc`}${t?.nullsFirst?` nulls first`:``}`),this}limit(e){return this.limitN=e,this}range(e,t){return this.offsetN=e,this.limitN=t-e+1,this}maybeSingle(){return this.singleMode=`maybe`,this}single(){return this.singleMode=`single`,this}where(e){return this.filters.length?` where ${this.filters.map(t=>t.sql(e)).join(` and `)}`:``}async run(){let e=new y,t=`public.${x(this.table)}`,n=``;try{if(this.op===`select`){let r=this.columns.trim()===`*`?`*`:this.columns.split(`,`).map(e=>x(e.trim())).join(`, `),i=this.where(e),a=null;if(this.wantCount){let e=new y;if(a=(await this.exec(`select count(*)::int as n from ${t}${this.where(e)}`,e.values))[0]?.n??0,this.headOnly)return{data:null,error:null,count:a}}n=`select ${r} from ${t}${i}`,this.orders.length&&(n+=` order by ${this.orders.join(`, `)}`),this.limitN!==null&&(n+=` limit ${this.limitN}`),this.offsetN!==null&&(n+=` offset ${this.offsetN}`);let o=await this.exec(n,e.values);return this.shape(o,a)}if(this.op===`insert`||this.op===`upsert`){let r=[...new Set(this.payload.flatMap(e=>Object.keys(e)))],i=this.payload.map(t=>`(${r.map(n=>n in t?e.add(t[n]):`default`).join(`, `)})`).join(`, `);if(n=`insert into ${t} (${r.map(x).join(`, `)}) values ${i}`,this.op===`upsert`){let e=this.conflict.split(`,`).map(e=>e.trim()),t=r.filter(t=>!e.includes(t));n+=` on conflict (${e.map(x).join(`, `)}) do ${t.length?`update set ${t.map(e=>`${x(e)} = excluded.${x(e)}`).join(`, `)}`:`nothing`}`}this.returning&&(n+=` returning *`);let a=await this.exec(n,e.values);return this.shape(this.returning?a:[],null)}if(this.op===`update`){let r=this.payload[0];n=`update ${t} set ${Object.keys(r).map(t=>`${x(t)} = ${e.add(r[t])}`).join(`, `)}${this.where(e)}${this.returning?` returning *`:``}`;let i=await this.exec(n,e.values);return this.shape(this.returning?i:[],null)}n=`delete from ${t}${this.where(e)}${this.returning?` returning *`:``}`;let r=await this.exec(n,e.values);return this.shape(this.returning?r:[],null)}catch(e){return{data:null,error:S(e)}}}shape(e,t){return this.singleMode?e.length===0?this.singleMode===`maybe`?{data:null,error:null,count:t}:{data:null,error:{message:`No se encontró el registro (o no tenés permiso para verlo).`,code:`PGRST116`},count:t}:{data:e[0],error:null,count:t}:{data:e,error:null,count:t}}then(e,t){return this.run().then(e,t)}},w=/^\s*select public\.("check_availability"|"get_occupancy"|"get_operational_schedule"|"get_finance_dataset"|"my_permissions"|"has_perm"|"get_reservation_history"|"find_duplicate_clients"|"export_all_data"|"touch_last_seen")\(/;function T(e,t,n=async()=>{}){let r=async(r,i)=>{let a=await t();try{let t=await e.query(r,i);return(!/^\s*select\s/i.test(r)||/^\s*select public\./i.test(r)&&!w.test(r))&&await n(),t.rows}finally{a()}};return{from(e){return new C(r,e)},async rpc(e,t={}){let n=new y,i=Object.entries(t).map(([e,t])=>`${x(e)} => ${n.add(t)}`).join(`, `);try{return{data:(await r(`select public.${x(e)}(${i}) as result`,n.values))[0]?.result??null,error:null}}catch(e){return{data:null,error:S(e)}}}}}function E(e){let t=e;return()=>(t=(t*1664525+0x3c6ef35f)%4294967296,t/4294967296)}var D=`Demo Lucía Fernández.Demo Martín Gómez.Demo Sofía Rodríguez.Demo Juan Pérez.Demo Valentina López.Demo Mateo Díaz.Demo Camila Martínez.Demo Santiago Sánchez.Demo Julieta Romero.Demo Tomás Álvarez.Demo Agustina Torres.Demo Facundo Ruiz.Demo Florencia Ramírez.Demo Nicolás Flores.Demo Micaela Benítez.Demo Joaquín Acosta.Demo Paula Medina.Demo Ignacio Herrera.Demo Carolina Aguirre.Demo Lautaro Pereyra.Demo Rocío Gutiérrez.Demo Bruno Giménez.Demo Milagros Molina.Demo Franco Silva.Demo Antonella Castro.Demo Gonzalo Rojas.Demo Victoria Ortiz.Demo Emiliano Núñez.Demo Abril Luna.Demo Ramiro Juárez`.split(`.`),O=[[`Córdoba`,`Córdoba`],[`Rosario`,`Santa Fe`],[`Buenos Aires`,`Buenos Aires`],[`La Plata`,`Buenos Aires`],[`Villa María`,`Córdoba`],[`Mendoza`,`Mendoza`],[`San Luis`,`San Luis`],[`Río Cuarto`,`Córdoba`],[`Santa Fe`,`Santa Fe`],[`Tucumán`,`Tucumán`],[`Mar del Plata`,`Buenos Aires`],[`Neuquén`,`Neuquén`]];async function k(e){let t=r(),n=E(20261203),s=e=>e[Math.floor(n()*e.length)],c={};for(let[t,n,r]of[[`admin`,`admin@demo.mis-sierras`,`Demo Administrador`],[`second`,`usuario2@demo.mis-sierras`,`Demo Segunda Cuenta`]]){let i=await e.query(`insert into auth.users (email) values ($1) returning id`,[n]);c[t]=i.rows[0].id,await e.query(`update public.profiles set active = true, full_name = $1 where id = $2`,[r,i.rows[0].id])}await e.exec(`
    update public.app_settings set
      contact_phone = '+54 9 3544 000000 (DEMO)', whatsapp = '+54 9 3544 000000',
      contact_email = 'contacto@demo.mis-sierras', address = 'Dirección de demostración s/n',
      bank_info = 'DATOS DE DEMOSTRACIÓN' || E'\\n' || 'Alias: MIS.SIERRAS.DEMO' || E'\\n' || 'CBU: 0000000000000000000000' || E'\\n' || 'Titular: Mis Sierras (demo)',
      cancellation_policy = 'DEMO: cancelaciones con más de 15 días de anticipación: se devuelve el 50 % de la seña.';
    update public.cabins set capacity = 4, bedrooms = 2, features = 'DEMO: 2 dormitorios, parrilla, galería', notes = 'Datos de demostración' where sort_order = 1;
    update public.cabins set capacity = 6, bedrooms = 3, features = 'DEMO: 3 dormitorios, vista a las sierras', notes = 'Datos de demostración' where sort_order = 2;
    update public.cabins set capacity = 3, bedrooms = 1, features = 'DEMO: monoambiente amplio', notes = 'Datos de demostración' where sort_order = 3;
    insert into public.exchange_rates (rate_date, from_currency, to_currency, rate, source)
      values (current_date - 400, 'USD', 'ARS', 1000, 'DEMO'), (current_date - 30, 'USD', 'ARS', 1150, 'DEMO');
  `);let l=(await e.query(`select id, capacity from public.cabins order by sort_order`)).rows,u=[];for(let t=0;t<D.length;t++){let[r,i]=s(O),a=`0351 15 ${String(4e6+Math.floor(n()*999999)).slice(0,3)}-${String(1e3+t).padStart(4,`0`)}`,o=await e.query(`insert into public.clients (full_name, phone, email, city, province, marketing_consent, is_demo, created_at)
       values ($1, $2, $3, $4, $5, $6, true, now() - interval '400 days') returning id`,[D[t],a,`demo${t+1}@ejemplo.com`,r,i,n()>.5]);u.push(o.rows[0].id)}await e.query(`select set_config('request.jwt.claims', $1, false)`,[JSON.stringify({sub:c.admin,role:`authenticated`,aal:`aal2`})]),await e.exec(`set role authenticated`);let d=(await e.query(`select id, name from public.payment_methods`)).rows,f=(await e.query(`select id from public.reservation_channels`)).rows,p=e=>{let t=Number(e.slice(5,7)),n=t===1||t===2||t===12&&Number(e.slice(8,10))>=15,r=n?12e4:t===7?1e5:85e3;return a(e)>=5&&a(e)<=6&&!n?r+1e4:r},m=[];for(let[r,a]of l.entries()){let c=o(t,-420+r*3);for(;c<o(t,130);){let r=Number(c.slice(5,7)),l=r===1||r===2||r===12,h=Math.floor(n()*(l?3:12)),g=o(c,h),_=2+Math.floor(n()*(l?6:4)),v=o(g,_);c=v;let y=g>t;if(y&&n()<.35)continue;let b=Math.max(1,Math.min(a.capacity,1+Math.floor(n()*a.capacity))),x=Math.max(0,Math.min(a.capacity-b,Math.floor(n()*2))),S=y&&n()<.2?`pending`:`confirmed`,C=n()<.04,w=i(g,v).map(e=>({night:e,rate:C?90:p(e),source:`Demo`})),T=w.reduce((e,t)=>e+t.rate,0),E=n()<.3?u[Math.floor(n()*6)]:s(u),D={cabin_id:a.id,client_id:E,check_in:g,check_out:v,adults:b,minors:x,currency:C?`USD`:`ARS`,nights:w,deposit_required:Math.round(T*.3),status:S,hold_enabled:S===`pending`,hold_expires_at:S===`pending`?new Date(Date.now()+(6+Math.floor(n()*40))*36e5).toISOString():null,channel_id:s(f).id,payment_method_id:s(d).id,arrival_time:s([`13:00`,`15:30`,`18:00`,`20:00`]),notes:n()<.2?`Reserva de demostración`:null,is_demo:!0};try{let t=await e.query(`select public.save_reservation($1::jsonb) as r`,[JSON.stringify(D)]);m.push({id:t.rows[0].r.id,check_in:g,check_out:v,total:T,status:S})}catch{}}}let h=d.find(e=>e.name.startsWith(`Transferencia`)).id,g=d.find(e=>e.name===`Efectivo`).id;for(let r of m){if(r.status===`pending`)continue;let i=Math.round(r.total*.3),a=o(r.check_in,-15-Math.floor(n()*30)),s=(await e.query(`select currency from public.reservations where id = $1`,[r.id])).rows[0].currency;a<=t&&await e.query(`insert into public.payments (reservation_id, paid_at, amount, currency, method_id, reference) values ($1, $2, $3, $4, $5, 'Seña')`,[r.id,a,i,s,h]),r.check_in<=t&&n()>.12&&await e.query(`insert into public.payments (reservation_id, paid_at, amount, currency, method_id, reference) values ($1, $2, $3, $4, $5, 'Saldo')`,[r.id,r.check_in,r.total-i,s,n()>.5?g:h])}await e.query(`insert into public.availability_blocks (cabin_id, start_date, end_date, reason, notes) values ($1, $2, $3, 'maintenance', 'DEMO: pintura de galería') on conflict do nothing`,[l[2].id,o(t,40),o(t,43)]).catch(()=>{}),await e.query(`insert into public.availability_blocks (cabin_id, start_date, end_date, reason, notes) values ($1, $2, $3, 'personal', 'DEMO: uso familiar')`,[l[0].id,o(t,70),o(t,73)]).catch(()=>{});let _=Object.fromEntries((await e.query(`select id, name from public.expense_categories`)).rows.map(e=>[e.name,e.id]));for(let r=12;r>=0;r--){let i=new Date(Date.UTC(Number(t.slice(0,4)),Number(t.slice(5,7))-1-r,1)),a=i.toISOString().slice(0,10),s=new Date(Date.UTC(i.getUTCFullYear(),i.getUTCMonth()+1,0)).toISOString().slice(0,10),c=r===0,u=[[`Electricidad`,`Factura de luz (DEMO)`,9e4+Math.round(n()*4e4),`occupied_nights`,null],[`Agua`,`Servicio de agua (DEMO)`,25e3+Math.round(n()*8e3),`equal`,null],[`Internet`,`Internet satelital (DEMO)`,32e3,`equal`,null],[`Jardinería`,`Mantenimiento de parque (DEMO)`,6e4,`equal`,null],[`Limpieza`,`Limpieza entre estadías (DEMO)`,45e3+Math.round(n()*2e4),`occupied_nights`,null]],d=i.getUTCMonth()+1;(d>=11||d<=3)&&u.push([`Mantenimiento de pileta`,`Pileta: productos y servicio (DEMO)`,7e4,`equal`,null]),r===5&&u.push([`Reparaciones`,`Arreglo de calefón (DEMO)`,12e4,`equal`,l[1].id]),r===3&&u.push([`Equipamiento`,`Compra de aires acondicionados (DEMO)`,15e5,`equal`,null]);for(let[n,r,i,l,d]of u)await e.query(`select public.save_expense($1::jsonb)`,[JSON.stringify({expense_date:s>t?t:s,period_start:a,period_end:s,category_id:_[n],description:r,amount:i,supplier:`Proveedor demo`,status:c?`pending`:`paid`,paid_date:c?null:o(s,5)>t?t:o(s,5),due_date:o(s,10),scope:d?`cabin`:`general`,cabin_id:d,allocation_method:d?null:l,nature:n===`Equipamiento`?`capital`:`operating`,is_demo:!0})])}await e.query(`insert into public.recurring_expenses (description, category_id, amount, scope, allocation_method, next_date) values
      ('Internet satelital (DEMO)', $1, 32000, 'general', 'equal', $3), ('Mantenimiento de parque (DEMO)', $2, 60000, 'general', 'equal', $3)`,[_.Internet,_.Jardinería,o(t,20)]),await e.exec(`reset role`),await e.query(`update public.reservations set status = 'checked_out' where is_demo and status = 'confirmed' and check_out <= $1`,[t]),await e.query(`update public.reservations set status = 'checked_in' where is_demo and status = 'confirmed' and check_in <= $1 and check_out > $1`,[t]),await e.query(`update public.reservations set status = 'cancelled', cancel_reason = 'DEMO: el cliente canceló el viaje'
      where id in (select id from public.reservations where is_demo and status = 'checked_out' order by number desc offset 3 limit 4)`),await e.query(`update public.reservations set created_at = (check_in - 25)::timestamptz where is_demo`),await e.exec(`update public.reservations set cancelled_at = (check_in - 5)::timestamptz where status = 'cancelled' and is_demo`),await e.query(`insert into public.demand_events (name, kind, start_date, end_date, intensity, days_before, days_after, source, verified, notes)
     values ('Evento de ejemplo (DEMO – no es real)', 'local_event', $1, $2, 2, 1, 1, 'Demostración', false, 'Ejemplo ficticio para probar el mapa de calor')`,[o(t,25),o(t,27)])}var A=Object.assign({"../../../../supabase/migrations/20261203000100_schema.sql":s,"../../../../supabase/migrations/20261203000200_functions_triggers.sql":c,"../../../../supabase/migrations/20261203000300_rls.sql":l,"../../../../supabase/migrations/20261203000400_api.sql":u,"../../../../supabase/migrations/20261203000500_reference_data.sql":d,"../../../../supabase/migrations/20261203000600_platform.sql":f,"../../../../supabase/migrations/20261203000700_price_indices.sql":p,"../../../../supabase/migrations/20261204000100_payment_terms.sql":m,"../../../../supabase/migrations/20261205000100_simplificacion.sql":h,"../../../../supabase/migrations/20261206000100_perfil_unico_y_senas.sql":g,"../../../../supabase/migrations/20261207000100_correcciones_y_papelera.sql":_}),j=Object.assign({"../../../../supabase/dev/00_supabase_stub.sql":v}),M=`mis-sierras-demo`;function N(e){let t=0x811c9dc5;for(let n=0;n<e.length;n++)t^=e.charCodeAt(n),t=Math.imul(t,16777619);return(t>>>0).toString(16)}var P=N(Object.keys(A).sort().map(e=>e+A[e]).join(`|`)),F=`mis-sierras-demo-user`;function I(e){try{return localStorage.getItem(e)}catch{return null}}function L(e,t){try{t===null?localStorage.removeItem(e):localStorage.setItem(e,t)}catch{}}var R=`mis-sierras-demo-schema`,z=`mis-sierras-demo-snapshot`;function B(){return new Promise((e,t)=>{let n=indexedDB.open(z,1);n.onupgradeneeded=()=>n.result.createObjectStore(`kv`),n.onsuccess=()=>e(n.result),n.onerror=()=>t(n.error)})}async function V(e){let t=await B();return new Promise(n=>{let r=t.transaction(`kv`).objectStore(`kv`).get(e);r.onsuccess=()=>n(r.result??null),r.onerror=()=>n(null)})}async function H(e,t){let n=await B();return new Promise((r,i)=>{let a=n.transaction(`kv`,`readwrite`);a.objectStore(`kv`).put(t,e),a.oncomplete=()=>r(),a.onerror=()=>i(a.error)})}function U(){return new Promise(e=>{let t=indexedDB.deleteDatabase(z);t.onsuccess=t.onerror=t.onblocked=()=>e(),indexedDB.deleteDatabase(`/pglite/${M}`)})}function W(e){let t=e.replace(` `,`T`);return/[+-]\d\d$/.test(t)?`${t}:00`:t}var G={[t.DATE]:e=>e,[t.TIMESTAMPTZ]:e=>W(e),[t.TIMESTAMP]:e=>e.replace(` `,`T`),[t.NUMERIC]:e=>Number(e),[t.INT8]:e=>Number(e)},K={extensions:{btree_gist:n},parsers:G};async function q(){if(I(R)===P)try{let t=await V(`snapshot`);if(t){let n=await e.create({...K,loadDataDir:t});if((await n.query(`select v from public.demo_meta where k = 'schema'`)).rows[0]?.v===P)return n;await n.close()}}catch{}L(R,null),await U();let t=await e.create(K);await t.exec(Object.values(j)[0]);for(let e of Object.keys(A).sort())await t.exec(A[e]);return await t.exec(`
    create table public.demo_meta (k text primary key, v text);
    create table public.demo_files (path text primary key, mime text, data text, created_at timestamptz default now());
    grant select, insert on public.demo_files to authenticated;
  `),await k(t),await t.query(`insert into public.demo_meta values ('schema', $1)`,[P]),await H(`snapshot`,await t.dumpDataDir(`gzip`)),L(R,P),t}async function J(){let e=await q(),t=Promise.resolve(),n=()=>{let e,n=new Promise(t=>e=t),r=t;return t=t.then(()=>n),r.then(()=>e)},r=new Set,i=I(F);async function a(){await e.exec(`reset role`),i?(await e.query(`select set_config('request.jwt.claims', $1, false)`,[JSON.stringify({sub:i,role:`authenticated`,aal:`aal2`})]),await e.exec(`set role authenticated`)):(await e.query(`select set_config('request.jwt.claims', '', false)`),await e.exec(`set role anon`))}async function o(){let e=await n();try{await a()}finally{e()}}await o();let s=T(e,n,async()=>{try{await H(`snapshot`,await e.dumpDataDir(`gzip`))}catch(e){console.warn(`No se pudo guardar la base demo`,e)}});async function c(t){let r=await n();try{return await e.exec(`reset role`),await t()}finally{await a(),r()}}return{mode:`demo`,db:s,auth:{async getSession(){if(!i)return null;let t=await c(()=>e.query(`select email from auth.users where id = $1`,[i]));return t.rows.length?{userId:i,email:t.rows[0].email,aal:`aal2`,hasMfa:!0}:(i=null,null)},onChange(e){return r.add(e),()=>r.delete(e)},async signIn(){throw Error(`En el modo demostración elegí un usuario de prueba.`)},async signOut(){i=null,L(F,null),await o(),r.forEach(e=>e())},async sendPasswordReset(){throw Error(`No disponible en el modo demostración.`)},async updatePassword(){throw Error(`No disponible en el modo demostración.`)},async mfaFactors(){return[{id:`demo`,friendly_name:`Demo`,status:`verified`}]},async mfaEnroll(){throw Error(`El doble factor se configura en el entorno real (Supabase).`)},async mfaVerify(){},async inviteUser(t,n,r){if(!(await s.rpc(`has_perm`,{p_perm:`users.manage`})).data)throw Error(`No tenés permiso para invitar usuarios.`);return await c(async()=>{let n=await e.query(`insert into auth.users (email) values ($1) returning id`,[t.toLowerCase()]);await e.query(`update public.profiles set active = true, full_name = $1 where id = $2`,[r,n.rows[0].id])}),{}},async passwordLink(){throw Error(`En la demostración no hay contraseñas reales.`)},async verifyLink(){throw Error(`No disponible en el modo demostración.`)}},storage:{async upload(e,t){if(t.size>2e6)throw Error(`En la demostración los archivos están limitados a 2 MB.`);let n=await new Promise((e,n)=>{let r=new FileReader;r.onload=()=>e(String(r.result)),r.onerror=()=>n(r.error),r.readAsDataURL(t)}),{error:r}=await s.from(`demo_files`).insert({path:e,mime:t.type,data:n});if(r)throw Error(r.message)},async signedUrl(e){let{data:t,error:n}=await s.from(`demo_files`).select(`data`).eq(`path`,e).maybeSingle();if(n||!t)throw Error(`Archivo no encontrado.`);return t.data}},realtime:{subscribe(){return()=>{}},status:()=>`local`},demo:{async users(){return(await c(()=>e.query(`select id, email, full_name, role_key from public.profiles where active order by created_at, email`))).rows},async signInAs(e){i=e,L(F,e),await o(),r.forEach(e=>e())},async reset(){await e.close(),await U(),L(F,null),L(R,null),window.location.reload()}}}}export{J as createDemoBackend};