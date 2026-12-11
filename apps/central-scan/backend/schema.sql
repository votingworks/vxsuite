-- The election itself lives in the election package DB (see
-- `ElectionPackageStore`); this row is the session state for it, and its
-- presence is what makes the machine configured.
create table election (
  -- enforce singleton table
  id integer primary key check (id = 1),
  is_test_mode integer not null default true,
  is_imprinting_enabled integer not null default true,
  is_double_feed_ejection_enabled integer not null default true,
  polling_place_id text,
  cvr_revision integer not null default 0,
  scanner_backed_up_cvr_revision integer,
  created_at text not null default current_timestamp
) strict;


create table batches (
  id text primary key,
  batch_number integer not null unique,
  label text,
  polling_place_id text not null,
  started_at text default current_timestamp not null,
  ended_at text,
  deleted_at text,
  deleted_cvr_revision integer,
  -- When this batch's cast vote records were successfully sent to a VxAdmin
  -- host over the network. Null until sent.
  sent_to_admin_at text,
  -- Set when sending this batch to a VxAdmin host failed in a way that needs
  -- operator attention. The batch is skipped (other batches keep sending)
  -- until the operator retries it.
  send_to_admin_error text,
  -- When the VxAdmin host this batch was sent to reported no longer holding
  -- its cast vote records (e.g. they were removed on the host). Null until
  -- then; cleared when the operator sends the batch again.
  removed_from_admin_at text,
  -- Double-fed sheets the scanner sent to its rear output tray uncounted.
  ejected_double_feed_count integer not null default 0
) strict;

create index idx_batches_unsent_to_admin on batches (started_at)
  where sent_to_admin_at is null and deleted_at is null;

create table sheets (
  id text primary key,
  batch_id text,
  ballot_audit_id text, -- <batch_id>_<4-digit-sequence>

  -- Paths for the sheet images.
  front_image_path text unique,
  back_image_path text unique,

  -- Original interpretation of the sheet. These values should never be updated.
  -- @type {PageInterpretation}
  front_interpretation_json text not null,
  back_interpretation_json text not null,

  created_at text default current_timestamp not null,
  created_cvr_revision integer not null,
  deleted_at text,
  deleted_cvr_revision integer,

  foreign key (batch_id)
  references batches (id)
    on update cascade
    on delete cascade
) strict;

create index idx_sheets_batch_id on sheets (batch_id, deleted_at);
create index idx_sheets_created_cvr_revision on sheets (created_cvr_revision);
create index idx_sheets_deleted_cvr_revision on sheets (deleted_cvr_revision);

create table cvr_hashes (
  cvr_id_level_1_prefix text not null check (
    length(cvr_id_level_1_prefix) = 1 or
    length(cvr_id_level_1_prefix) = 0
  ),
  cvr_id_level_2_prefix text not null check (
    length(cvr_id_level_2_prefix) = 2 or
    length(cvr_id_level_2_prefix) = 0
  ),
  cvr_id text not null check (
    length(cvr_id) = 36 or
    length(cvr_id) = 0
  ),
  cvr_hash text not null check (
    length(cvr_hash) = 64
  )
) strict;

create unique index idx_cvr_hashes on cvr_hashes (
  cvr_id_level_1_prefix,
  cvr_id_level_2_prefix,
  cvr_id
);

create table diagnostics (
  id integer primary key,
  type text not null,
  outcome text not null check (outcome = 'pass' or outcome = 'fail'),
  message text,
  timestamp integer not null
) strict;
