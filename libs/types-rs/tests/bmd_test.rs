#![allow(clippy::unwrap_used)]

use std::collections::HashMap;

use bitstream_io::BitWrite;
use proptest::prelude::*;
use types_rs::ballot_card::BallotType;
use types_rs::bmd::PartialBallotHash;
use types_rs::bmd::cvr::{CastVoteRecord, PageNumber};
use types_rs::bmd::encoding::BallotAuditId;
use types_rs::bmd::votes::{CandidateVote, ContestVote};
use types_rs::bmd::write_in_name::WriteInName;
use types_rs::coding;
use types_rs::election::{
    Candidate, CandidateContest, Contest, ContestId, DistrictId, Election, NamedCandidate, OptionId,
};

use crate::common::{arbitrary_ballot_type, arbitrary_contests, simple_election};

mod common;

#[test]
fn test_round_trip_no_votes() {
    let election = simple_election();
    let all_contest_ids: Vec<_> = election.contests.iter().map(|c| c.id().clone()).collect();

    let record = CastVoteRecord {
        ballot_hash: [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(1),
        total_pages: PageNumber::new_unchecked(3),
        is_test_mode: false,
        ballot_type: BallotType::Precinct,
        ballot_audit_id: BallotAuditId::new("audit-1").unwrap(),
        contest_ids: all_contest_ids,
        votes: HashMap::new(),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_round_trip_empty_votes() {
    let election = simple_election();

    let record = CastVoteRecord {
        ballot_hash: [0xaa; 10],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(2),
        total_pages: PageNumber::new_unchecked(3),
        is_test_mode: true,
        ballot_type: BallotType::Absentee,
        ballot_audit_id: BallotAuditId::new("test-id-123").unwrap(),
        contest_ids: vec![],
        votes: HashMap::new(),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_round_trip_with_votes() {
    let election = simple_election();
    let candidate_contest = election
        .contests
        .iter()
        .find_map(|contest| match contest {
            Contest::Candidate(cc) => Some(cc),
            Contest::YesNo(_) | Contest::StraightParty(_) => None,
        })
        .unwrap();

    let record = CastVoteRecord {
        ballot_hash: [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x11, 0x22],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(1),
        total_pages: PageNumber::new_unchecked(2),
        is_test_mode: false,
        ballot_type: BallotType::Precinct,
        ballot_audit_id: BallotAuditId::new("abc").unwrap(),
        contest_ids: vec![candidate_contest.id.clone()],
        votes: HashMap::from([(
            candidate_contest.id.clone(),
            ContestVote::Candidate(vec![CandidateVote::NamedCandidate {
                candidate_id: candidate_contest.candidates.first().unwrap().id().clone(),
            }]),
        )]),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_round_trip_with_write_in() {
    let election = simple_election();
    let candidate_contest = election
        .contests
        .iter()
        .find_map(|contest| match contest {
            Contest::Candidate(cc) => Some(cc),
            Contest::YesNo(_) | Contest::StraightParty(_) => None,
        })
        .unwrap();

    let record = CastVoteRecord {
        ballot_hash: [0xff; 10],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(1),
        total_pages: PageNumber::new_unchecked(1),
        is_test_mode: true,
        ballot_type: BallotType::Provisional,
        ballot_audit_id: BallotAuditId::new("write-in-test").unwrap(),
        contest_ids: vec![candidate_contest.id.clone()],
        votes: HashMap::from([(
            candidate_contest.id.clone(),
            ContestVote::Candidate(vec![CandidateVote::WriteInCandidate {
                candidate_id: OptionId::from("write-in-BOB".to_owned()),
                name: WriteInName::new("BOB").unwrap(),
            }]),
        )]),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_round_trip_yesno_contest() {
    let election = simple_election();
    let yesno_contest = election
        .contests
        .iter()
        .find_map(|contest| match contest {
            Contest::YesNo(yn) => Some(yn),
            Contest::Candidate(_) | Contest::StraightParty(_) => None,
        })
        .unwrap();

    let record = CastVoteRecord {
        ballot_hash: [0x55; 10],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(2),
        total_pages: PageNumber::new_unchecked(2),
        is_test_mode: false,
        ballot_type: BallotType::Precinct,
        ballot_audit_id: BallotAuditId::new("yn-test").unwrap(),
        contest_ids: vec![yesno_contest.id.clone()],
        votes: HashMap::from([(
            yesno_contest.id.clone(),
            ContestVote::YesNo(vec![yesno_contest.options[0].id.clone()]),
        )]),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_partial_contests_on_page() {
    let election = simple_election();
    let candidate_contest_id = election
        .contests
        .iter()
        .find_map(|contest| match contest {
            Contest::Candidate(cc) => Some(cc.id.clone()),
            Contest::YesNo(_) | Contest::StraightParty(_) => None,
        })
        .unwrap();

    // Only one of two contests is on this page
    let record = CastVoteRecord {
        ballot_hash: [0x42; 10],
        ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
        precinct_id: election.precincts.first().unwrap().id.clone(),
        page_number: PageNumber::new_unchecked(1),
        total_pages: PageNumber::new_unchecked(2),
        is_test_mode: false,
        ballot_type: BallotType::Precinct,
        ballot_audit_id: BallotAuditId::new("partial").unwrap(),
        contest_ids: vec![candidate_contest_id],
        votes: HashMap::new(),
    };

    let encoded = coding::encode_with(&record, &election).unwrap();
    let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
    assert_eq!(decoded, record);
}

#[test]
fn test_invalid_prelude() {
    let election = simple_election();
    // Data starting with the legacy single-page BMD prelude (VX\x02) is no
    // longer a recognized BMD format.
    let encoded = vec![b'V', b'X', 0x02, 0x00, 0x00, 0x00];

    let result = coding::decode_with::<CastVoteRecord>(&encoded, &election);
    assert!(result.is_err());
}

/// Build max votes for a contest (all named candidates up to seats, or yes).
fn max_votes_for(contest: &Contest) -> (ContestId, ContestVote) {
    match contest {
        Contest::Candidate(cc) => (
            cc.id.clone(),
            ContestVote::Candidate(
                cc.candidates
                    .iter()
                    .filter_map(|c| match c {
                        Candidate::Named(n) => Some(n),
                        Candidate::WriteIn(_) => None,
                    })
                    .map(|c| CandidateVote::NamedCandidate {
                        candidate_id: c.id.clone(),
                    })
                    .take(cc.seats as usize)
                    .collect(),
            ),
        ),
        Contest::YesNo(yn) => (
            yn.id.clone(),
            ContestVote::YesNo(vec![yn.options[0].id.clone()]),
        ),
        Contest::StraightParty(_) => {
            unimplemented!("STRAIGHT_PARTY_TODO: straight-party contests are not yet implemented")
        }
    }
}

fn arbitrary_page_number() -> impl Strategy<Value = PageNumber> {
    (PageNumber::MIN_VALUE..=PageNumber::MAX_VALUE).prop_map(PageNumber::new_unchecked)
}

proptest! {
    #[test]
    fn test_round_trip_arbitrary(
        ballot_hash: PartialBallotHash,
        is_test_mode: bool,
        ballot_type in arbitrary_ballot_type(),
        total_pages in arbitrary_page_number(),
        contests in arbitrary_contests(DistrictId::from("d-1".to_owned())),
    ) {
        let election = Election { contests, ..simple_election() };
        let all_contests = election.contests.clone();

        // Distribute contests across pages round-robin style
        let mut pages: Vec<Vec<&Contest>> = (0..total_pages.get()).map(|_| Vec::new()).collect();
        for (i, contest) in all_contests.iter().enumerate() {
            pages[i % total_pages.get() as usize].push(contest);
        }

        // Round-trip each page
        for (page_idx, page_contests) in pages.iter().enumerate() {
            #[allow(clippy::cast_possible_truncation)]
            let page_number = PageNumber::new_unchecked((page_idx as u8) + 1);

            let votes: HashMap<_, _> = if page_number.get() % 2 == 1 {
                page_contests.iter().map(|c| max_votes_for(c)).collect()
            } else {
                HashMap::new()
            };

            let record = CastVoteRecord {
                ballot_hash,
                ballot_style_id: election.ballot_styles.first().unwrap().id.clone(),
                precinct_id: election.precincts.first().unwrap().id.clone(),
                page_number,
                total_pages,
                is_test_mode,
                ballot_type,
                ballot_audit_id: BallotAuditId::new("test").unwrap(),
                contest_ids: page_contests.iter().map(|c| c.id().clone()).collect(),
                votes,
            };

            let encoded = coding::encode_with(&record, &election).unwrap();
            let decoded: CastVoteRecord = coding::decode_with(&encoded, &election).unwrap();
            assert_eq!(decoded, record);
        }
    }
}

fn maximum_write_ins(selections: &[bool], seats: u32) -> u32 {
    selections
        .iter()
        .filter(|&&selected| selected)
        .fold(seats, |remaining, _| remaining.saturating_sub(1))
}

/// Encodes a candidate contest's vote without checking that it is valid.
fn encode_unchecked_candidate_vote(
    selections: &[bool],
    seats: u32,
    write_in_count: u32,
    write_ins: &[Vec<u8>],
) -> Vec<u8> {
    coding::collect_writes::<std::io::Error>(|w| {
        for &selected in selections {
            w.write_bit(selected)?;
        }
        let maximum_write_ins = maximum_write_ins(selections, seats);
        if maximum_write_ins > 0 {
            let count_bits = maximum_write_ins.bit_width();
            let write_in_count = write_in_count % (1 << count_bits);
            w.write_unsigned_var(count_bits, write_in_count)?;
            for name in write_ins.iter().take(write_in_count as usize) {
                w.write_unsigned_var(WriteInName::LENGTH_BITS, u32::try_from(name.len()).unwrap())?;
                for &char_index in name {
                    w.write_unsigned_var(WriteInName::CHAR_BITS, char_index)?;
                }
            }
        }
        Ok(())
    })
    .unwrap()
}

fn candidate_contest(candidate_count: usize, seats: u32) -> Contest {
    Contest::Candidate(CandidateContest {
        id: ContestId::from("cc-1".to_owned()),
        district_id: DistrictId::from("d-1".to_owned()),
        title: "Contest".to_owned(),
        seats,
        candidates: (0..candidate_count)
            .map(|i| {
                Candidate::Named(NamedCandidate {
                    id: OptionId::from(format!("c-{i}")),
                    name: format!("Candidate {i}"),
                    party_ids: None,
                })
            })
            .collect(),
        allow_write_ins: true,
        party_id: None,
        term_description: None,
    })
}

#[test]
fn test_decode_rejects_more_write_ins_than_seats() {
    let write_ins = vec![vec![0], vec![1], vec![2]];
    let encoded = encode_unchecked_candidate_vote(&[false], 2, 3, &write_ins);
    let error = coding::decode_with::<ContestVote>(&encoded, &candidate_contest(1, 2)).unwrap_err();
    assert_eq!(
        error.to_string(),
        "Invalid votes: Contest 'cc-1' has 3 write-ins but room for only 2"
    );
}

#[test]
fn test_decode_rejects_write_in_name_over_maximum_length() {
    let encoded = encode_unchecked_candidate_vote(&[false], 1, 1, &[vec![0; 41]]);
    let error = coding::decode_with::<ContestVote>(&encoded, &candidate_contest(1, 1)).unwrap_err();
    assert_eq!(
        error.to_string(),
        "Coding error: Invalid value: write-in name length 41 exceeds the maximum of 40"
    );
}

proptest! {
    #[test]
    fn test_decoded_candidate_votes_are_always_valid(
        selections in prop::collection::vec(any::<bool>(), 1..5),
        seats in 1u32..8,
        write_in_count in 0u32..8,
        write_ins in prop::collection::vec(prop::collection::vec(0u8..32, 0..64), 8),
    ) {
        let maximum_write_ins = maximum_write_ins(&selections, seats);
        let encoded =
            encode_unchecked_candidate_vote(&selections, seats, write_in_count, &write_ins);
        let contest = candidate_contest(selections.len(), seats);

        if let Ok(vote) = coding::decode_with::<ContestVote>(&encoded, &contest) {
            let ContestVote::Candidate(votes) = &vote else {
                panic!("expected a candidate vote");
            };
            let names: Vec<_> = votes
                .iter()
                .filter_map(|vote| match vote {
                    CandidateVote::WriteInCandidate { name, .. } => Some(name.to_string()),
                    CandidateVote::NamedCandidate { .. } => None,
                })
                .collect();
            prop_assert!(names.len() <= maximum_write_ins as usize);
            for name in names {
                prop_assert!(WriteInName::new(name).is_some());
            }
            prop_assert_eq!(coding::encode_with(&vote, &contest).unwrap(), encoded);
        }
    }
}
