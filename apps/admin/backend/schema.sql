create table elections (
  id text primary key,
  -- normalized VXF `Election` JSON, not the package's original bytes
  election_data text not null,
  ballot_hash text not null,
  system_settings_data text not null,
  election_package_hash text not null,
  is_official_results integer not null default false,
  max_sheets_per_ballot integer not null,
  created_at text not null default current_timestamp
) strict;

create table precincts(
  election_id text not null,
  id text not null,
  name text not null,
  primary key (election_id, id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table precinct_registered_voter_counts (
  election_id text not null,
  precinct_id text not null,
  count integer not null,
  has_party_breakdown integer not null default 0,
  primary key (election_id, precinct_id),
  foreign key (election_id, precinct_id) references precincts(election_id, id)
    on delete cascade
) strict;

create table precinct_split_registered_voter_counts (
  election_id text not null,
  precinct_id text not null,
  split_id text not null,
  count integer not null,
  has_party_breakdown integer not null default 0,
  primary key (election_id, precinct_id, split_id),
  foreign key (election_id, precinct_id) references precincts(election_id, id)
    on delete cascade
) strict;

create table precinct_party_registered_voter_counts (
  election_id text not null,
  precinct_id text not null,
  party_id text,
  count integer not null,
  foreign key (election_id, precinct_id) references precincts(election_id, id)
    on delete cascade
) strict;

create unique index precinct_party_registered_voter_counts_unique_index
  on precinct_party_registered_voter_counts (
    election_id,
    precinct_id,
    ifnull(party_id, '')
  );

create table precinct_split_party_registered_voter_counts (
  election_id text not null,
  precinct_id text not null,
  split_id text not null,
  party_id text,
  count integer not null,
  foreign key (election_id, precinct_id) references precincts(election_id, id)
    on delete cascade
) strict;

create unique index precinct_split_party_registered_voter_counts_unique_index
  on precinct_split_party_registered_voter_counts (
    election_id,
    precinct_id,
    split_id,
    ifnull(party_id, '')
  );

create table ballot_styles (
  election_id text not null,
  group_id text not null,
  party_id text,
  primary key (election_id, group_id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table candidate_orderings (
  election_id text not null,
  ballot_style_group_id text not null,
  orderings text not null, -- JSON string of CandidateOrderings
  primary key (election_id, ballot_style_group_id),
  foreign key (election_id) references elections(id) on delete cascade
) strict;

create table ballot_styles_to_precincts(
  election_id text not null,
  ballot_style_group_id text not null,
  precinct_id text not null,
  primary key (election_id, ballot_style_group_id, precinct_id),
  foreign key (election_id, ballot_style_group_id) references ballot_styles(election_id, group_id)
    on delete cascade,
  foreign key (election_id, precinct_id) references precincts(election_id, id)
    on delete cascade
) strict;

create index idx_ballot_styles_to_precincts_precinct_id on
  ballot_styles_to_precincts(election_id, precinct_id);

create table ballot_styles_to_districts(
  election_id text not null,
  ballot_style_group_id text not null,
  district_id text not null,
  primary key (election_id, ballot_style_group_id, district_id),
  foreign key (election_id, ballot_style_group_id) references ballot_styles(election_id, group_id)
    on delete cascade
) strict;

create index idx_ballot_styles_to_districts_district_id on
  ballot_styles_to_districts(election_id, district_id);

create table contests(
  election_id text not null,
  id text not null,
  district_id text not null,
  party_id text,
  sort_index integer not null,
  primary key (election_id, id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table voting_methods(
  election_id text not null,
  voting_method text not null
    check (voting_method = 'absentee' or voting_method = 'precinct' or voting_method = 'provisional' or voting_method = 'early_voting'),
  primary key (election_id, voting_method),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table write_in_candidates (
  id text primary key,
  election_id text not null,
  contest_id text not null,
  name text not null,
  created_at text not null default current_timestamp,
  foreign key (election_id) references elections(id)
    on delete cascade,
  unique (election_id, contest_id, name)
) strict;

create table write_ins (
  sequence_id integer primary key autoincrement,
  id text not null unique,
  cvr_id text not null,
  election_id text not null,
  contest_id text not null,
  option_id text not null,
  is_unmarked integer not null default false,
  official_candidate_id text,
  write_in_candidate_id text,
  is_invalid integer not null default false,
  is_undetected integer not null default false,
  created_at text not null default current_timestamp,
  machine_marked_text text,
  foreign key (election_id) references elections(id),
  foreign key (cvr_id) references cvrs(id)
    on delete cascade,
  foreign key (write_in_candidate_id) references write_in_candidates(id)
    on delete set null,
  unique (cvr_id, contest_id, option_id),
  check (
    (
      (case when official_candidate_id is null then 0 else 1 end) +
      (case when write_in_candidate_id is null then 0 else 1 end) +
      is_invalid
    ) < 2
  )
) strict;

create index idx_write_ins_election_id_contest_id on write_ins(election_id, contest_id);
create index idx_write_ins_write_in_candidate_id on write_ins(write_in_candidate_id);

create table cvrs (
  id text primary key,
  election_id text not null,
  ballot_id text not null,
  ballot_style_group_id text not null,
  ballot_type text not null
    check (ballot_type = 'absentee' or ballot_type = 'precinct' or ballot_type = 'provisional'),
  batch_id text not null,
  precinct_id text not null,
  card_type text not null default 'bmd' check (card_type = 'bmd' or card_type = 'hmpb'),
  sheet_number integer check (sheet_number is null or sheet_number > 0),
  votes text not null,
  adjudicated_votes text,
  mark_scores text,
  is_blank integer not null,
  has_overvote integer not null,
  has_undervote integer not null,
  has_write_in integer not null,
  has_marginal_mark integer not null default false,
  has_crossover_vote integer not null,
  is_adjudicated integer not null default false,
  is_escalated integer not null default false,
  created_at text not null default current_timestamp,
  foreign key (election_id) references elections(id)
    on delete cascade,
  foreign key (election_id, batch_id) references scanner_batches(election_id, id)
) strict;

create index idx_cvrs_election_id on cvrs(election_id);
create index idx_cvrs_ballot_id on cvrs(ballot_id);
create index idx_cvrs_batch_id on cvrs(election_id, batch_id);
-- covering index for the adjudication queue: queue membership counts,
-- ordering, and next-ballot polling run entirely within the index instead of
-- reading CVR rows, whose large vote payloads precede these columns
create index idx_cvrs_adjudication_queue on cvrs(
  election_id,
  has_write_in,
  has_crossover_vote,
  has_overvote,
  has_undervote,
  has_marginal_mark,
  is_blank,
  is_adjudicated,
  is_escalated,
  card_type,
  ballot_style_group_id,
  sheet_number,
  id
);

create table scanner_batches (
  id text not null,
  label text not null,
  scanner_id text not null,
  election_id text not null,
  scanner_machine_type text check (scanner_machine_type is null or scanner_machine_type = 'central' or scanner_machine_type = 'precinct'),
  polling_place_id text not null,
  ballot_casting_mode text check (ballot_casting_mode is null or ballot_casting_mode = 'early_voting' or ballot_casting_mode = 'election_day'),
  started_at text not null,
  primary key (election_id, id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table cvr_files (
  id text primary key,
  election_id text not null,
  is_test_mode integer not null,
  filename text not null,
  export_timestamp text not null,
  precinct_ids text not null,
  scanner_ids text not null,
  polling_place_ids text not null,
  batch_ids text not null,
  -- Null for imports received over the network, which have no export
  -- signature to hash.
  sha256_hash text,
  source text not null default 'usb'
    check (source = 'usb' or source = 'network'),
  network_scanner_id text,
  network_batch_id text,
  created_at text not null default current_timestamp,
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create unique index idx_cvr_files_network_transfer
  on cvr_files(election_id, network_scanner_id, network_batch_id)
  where source = 'network';

-- Cast vote records that have been validated but not yet imported: held
-- here — invisible to every other consumer — until finalized, when they
-- move into the real tables in one atomic transaction. Used by network
-- transfers today; intended to back a chunked USB import as well.
create table cvrs_staging (
  election_id text not null,
  scanner_id text not null,
  batch_id text not null,
  ballot_id text not null,
  -- The validated, ready-to-insert record (votes, adjudication flags,
  -- write-ins, image metadata) as JSON.
  cvr_data text not null,
  primary key (election_id, scanner_id, batch_id, ballot_id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table cvr_file_entries (
  cvr_file_id text not null,
  cvr_id text not null,
  primary key (cvr_file_id, cvr_id),
  foreign key (cvr_file_id) references cvr_files(id)
    on delete cascade,
  foreign key (cvr_id) references cvrs(id)
    on delete cascade
) strict;
-- the primary key leads with cvr_file_id, so lookups by cvr_id alone — the
-- shared-CVR check when deleting an import, and the foreign key cascade from
-- cvrs — need their own index to avoid scanning the table per CVR
create index idx_cvr_file_entries_cvr_id on cvr_file_entries(cvr_id);

create table ballot_images (
  -- image files stored on disk based on cvr_id
  cvr_id text not null,
  side text not null check (side = 'front' or side = 'back'),
  layout text, -- Machine-marked ballots do not have a layout
  primary key (cvr_id, side),
  foreign key (cvr_id) references cvrs(id)
    on delete cascade
) strict;

create table manual_results (
  id integer primary key,
  election_id text not null,
  precinct_id text not null,
  ballot_style_group_id text not null,
  voting_method text not null
    check (voting_method = 'absentee' or voting_method = 'precinct' or voting_method = 'early_voting'),
  ballot_count integer not null,
  contest_results text not null,
  created_at text not null default current_timestamp,
  unique (election_id, precinct_id, ballot_style_group_id, voting_method),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create table manual_result_write_in_candidate_references (
  manual_result_id integer not null,
  write_in_candidate_id text not null,
  primary key (manual_result_id, write_in_candidate_id),
  foreign key (manual_result_id) references manual_results(id)
    on delete cascade,
  foreign key (write_in_candidate_id) references write_in_candidates(id)
    on delete cascade
) strict;

create table settings (
  -- enforce singleton table
  id integer primary key check (id = 1),
  current_election_id text,
  is_client_adjudication_enabled integer not null default 0,
  machine_state text,
  foreign key (current_election_id) references elections(id)
) strict;

insert into settings default values;

create table diagnostics (
  id integer primary key,
  type text not null,
  outcome text not null check (outcome = 'pass' or outcome = 'fail'),
  message text,
  timestamp integer not null
) strict;

create table machines (
  machine_id text primary key,
  machine_role text not null
    check (
      machine_role = 'admin-host' or
      machine_role = 'admin-client' or
      machine_role = 'scanner'
    ),
  status text not null
    check (status in ('offline', 'online_locked', 'active', 'adjudicating')),
  auth_type text,
  polling_place_id text,
  registration_error text,
  last_seen_at integer not null
) strict;

create table machine_ballot_adjudication_assignments (
  cvr_id text not null references cvrs(id) on delete cascade,
  election_id text not null references elections(id) on delete cascade,
  machine_id text not null,
  claimed_at integer not null,
  completed_at integer,
  status text not null default 'claimed'
    check (status in ('claimed', 'completed')),
  primary key (cvr_id, election_id)
) strict;

-- to track data changes in order to invalidate cached data
create table data_versions (
  election_id text,
  cvrs_data_version integer,
  primary key (election_id),
  foreign key (election_id) references elections(id)
    on delete cascade
) strict;

create trigger cvr_file_added after insert on cvr_files
begin
  insert into data_versions (election_id, cvrs_data_version)
    values (new.election_id, 1)
  on conflict (election_id) do update set
    cvrs_data_version = data_versions.cvrs_data_version + 1;
end;

create trigger cvr_file_removed after delete on cvr_files
begin
  update data_versions
    set cvrs_data_version = data_versions.cvrs_data_version + 1
    where election_id = old.election_id;
end;

create trigger cvr_adjudication_updated after update of adjudicated_votes, is_adjudicated on cvrs
begin
  update data_versions
    set cvrs_data_version = data_versions.cvrs_data_version + 1
    where election_id = new.election_id;
end;

create table design_elections (
  id text primary key,
  status text not null default 'in_progress'
    check (status in ('in_progress', 'finalized')),
  type text not null check (type in ('general', 'primary')),
  is_mi_combined_ballot_primary integer not null default 0,
  ballot_template_id text not null,
  title text not null,
  date text not null,
  state text not null,
  jurisdiction_name text not null,
  seal text not null,
  signature_image text,
  signature_caption text,
  language_codes text not null,
  ballot_paper_size text not null default 'letter',
  ballot_compact integer not null default 0,
  system_settings text not null,
  created_at text not null default current_timestamp,
  updated_at text not null default current_timestamp
) strict;

create unique index design_elections_singleton on design_elections ((1));

create table design_districts (
  id text primary key,
  election_id text not null,
  name text not null,
  foreign key (election_id) references design_elections(id)
    on delete cascade
) strict;

create unique index design_districts_election_id_name_unique_index
  on design_districts (election_id, name);

create table design_parties (
  id text primary key,
  election_id text not null,
  name text not null,
  full_name text not null,
  abbrev text not null,
  foreign key (election_id) references design_elections(id)
    on delete cascade
) strict;

create unique index design_parties_election_id_abbrev_unique_index
  on design_parties (election_id, abbrev);

create unique index design_parties_election_id_full_name_unique_index
  on design_parties (election_id, full_name);

create unique index design_parties_election_id_name_unique_index
  on design_parties (election_id, name);

create table design_contests (
  id text primary key,
  election_id text not null,
  title text not null,
  type text not null check (type in ('candidate', 'yesno', 'straight-party')),
  district_id text not null,
  seats integer,
  allow_write_ins integer,
  party_id text,
  term_description text,
  description text,
  yes_option_id text,
  yes_option_label text,
  no_option_id text,
  no_option_label text,
  additional_options text,
  option_ids text,
  ballot_order integer not null,
  foreign key (election_id) references design_elections(id)
    on delete cascade,
  foreign key (district_id) references design_districts(id)
    on delete cascade,
  foreign key (party_id) references design_parties(id)
    on delete set null
) strict;

create unique index design_contests_unique_index
  on design_contests (
    district_id,
    title,
    ifnull(seats, 0),
    ifnull(term_description, ''),
    ifnull(party_id, '')
  );

create table design_candidates (
  id text primary key,
  contest_id text not null,
  first_name text,
  middle_name text,
  last_name text,
  designation text,
  ballot_order integer not null,
  foreign key (contest_id) references design_contests(id)
    on delete cascade
) strict;

create unique index design_candidates_unique_index
  on design_candidates (
    contest_id,
    ifnull(first_name, ''),
    ifnull(middle_name, ''),
    ifnull(last_name, '')
  );

create table design_candidates_parties (
  candidate_id text not null,
  party_id text not null,
  primary key (candidate_id, party_id),
  foreign key (candidate_id) references design_candidates(id)
    on delete cascade,
  foreign key (party_id) references design_parties(id)
    on delete cascade
) strict;

create table design_precincts (
  id text primary key,
  election_id text not null,
  name text not null,
  foreign key (election_id) references design_elections(id)
    on delete cascade
) strict;

create unique index design_precincts_election_id_name_unique_index
  on design_precincts (election_id, name);

create table design_precinct_splits (
  id text primary key,
  precinct_id text not null,
  name text not null,
  nh_options text not null,
  foreign key (precinct_id) references design_precincts(id)
    on delete cascade
) strict;

create unique index design_precinct_splits_precinct_id_name_unique_index
  on design_precinct_splits (precinct_id, name);

create table design_districts_precincts (
  district_id text not null,
  precinct_id text not null,
  primary key (district_id, precinct_id),
  foreign key (district_id) references design_districts(id)
    on delete cascade,
  foreign key (precinct_id) references design_precincts(id)
    on delete cascade
) strict;

create table design_districts_precinct_splits (
  district_id text not null,
  precinct_split_id text not null,
  primary key (district_id, precinct_split_id),
  foreign key (district_id) references design_districts(id)
    on delete cascade,
  foreign key (precinct_split_id) references design_precinct_splits(id)
    on delete cascade
) strict;

create table design_precinct_registered_voter_counts (
  precinct_id text primary key,
  count integer not null,
  has_party_breakdown integer not null default 0,
  foreign key (precinct_id) references design_precincts(id)
    on delete cascade
) strict;

create table design_precinct_split_registered_voter_counts (
  split_id text primary key,
  count integer not null,
  has_party_breakdown integer not null default 0,
  foreign key (split_id) references design_precinct_splits(id)
    on delete cascade
) strict;

create table design_precinct_party_registered_voter_counts (
  precinct_id text not null,
  party_id text,
  count integer not null,
  foreign key (precinct_id) references design_precincts(id)
    on delete cascade,
  foreign key (party_id) references design_parties(id)
    on delete cascade
) strict;

create unique index design_precinct_party_registered_voter_counts_unique_index
  on design_precinct_party_registered_voter_counts (
    precinct_id,
    ifnull(party_id, '')
  );

create table design_precinct_split_party_registered_voter_counts (
  split_id text not null,
  party_id text,
  count integer not null,
  foreign key (split_id) references design_precinct_splits(id)
    on delete cascade,
  foreign key (party_id) references design_parties(id)
    on delete cascade
) strict;

create unique index design_precinct_split_party_registered_voter_counts_unique_index
  on design_precinct_split_party_registered_voter_counts (
    split_id,
    ifnull(party_id, '')
  );

create table design_polling_places (
  id text primary key,
  election_id text not null,
  name text not null,
  type text not null check (
    type = 'absentee' or type = 'early_voting' or type = 'election_day'
  ),
  foreign key (election_id) references design_elections(id)
    on delete cascade
) strict;

create unique index design_polling_places_election_id_name_type_unique_index
  on design_polling_places (election_id, name, type);

create table design_polling_places_precincts (
  polling_place_id text not null,
  precinct_id text not null,
  primary key (polling_place_id, precinct_id),
  foreign key (polling_place_id) references design_polling_places(id)
    on delete cascade,
  foreign key (precinct_id) references design_precincts(id)
    on delete cascade
) strict;

create table design_translations (
  election_id text not null references design_elections(id) on delete cascade,
  language_code text not null,
  key text not null,
  english_text text not null,
  translated_text text,
  primary key (election_id, language_code, key)
) strict;

create table design_audio_clips (
  election_id text not null references design_elections(id) on delete cascade,
  language_code text not null,
  key text not null,
  text text not null,
  audio_data blob not null,
  primary key (election_id, language_code, key)
) strict;

create table design_election_packages (
  election_id text primary key,
  status text not null default 'building'
    check (status in ('building', 'succeeded', 'failed', 'loaded')),
  progress_label text,
  progress integer,
  progress_total integer,
  error text,
  ballot_hash text,
  official_ballots_path text,
  sample_ballots_path text,
  test_ballots_path text,
  started_at text not null default current_timestamp,
  completed_at text,
  foreign key (election_id) references design_elections(id)
    on delete cascade
) strict;
