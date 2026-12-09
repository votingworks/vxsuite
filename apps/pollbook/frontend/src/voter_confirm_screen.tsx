import {
  Button,
  ButtonBar,
  Callout,
  Caption,
  Card,
  CheckboxButton,
  H1,
  H2,
  LabelledText,
  MainContent,
  MainHeader,
  Modal,
  SearchSelect,
} from '@votingworks/ui';
import React, { useState } from 'react';
import type {
  CheckInBallotParty,
  PartyAbbreviation,
  VoterIdentificationMethod,
  Election,
} from '@votingworks/types';
import { assert, throwIllegalValue } from '@votingworks/basics';
import { Column, Row } from './layout.tsx';
import { NoNavScreen } from './nav_screen.tsx';
import { usJurisdictions } from './us_states.ts';
import {
  AbsenteeModeCallout,
  AddressChange,
  PartyName,
  PrecinctName,
  VoterAddress,
  VoterName,
  VoterMailingAddress,
  hasMailingAddress,
  MailingAddressChange,
  VoterStatusLabel,
} from './shared_components.tsx';
import { useAutomaticFlowReset } from './use_automatic_flow_reset.ts';
import { UpdateAddressFlow } from './update_address_flow.tsx';
import { UpdateMailingAddressFlow } from './update_mailing_address_flow.tsx';
import { getVoter } from './api.ts';
import { getVoterPrecinct } from './types.ts';

// oxlint-disable-next-line @typescript-eslint/no-unused-vars
const { NH, ...usJurisdictionsWithoutNewHampshire } = usJurisdictions;

function isIdentificationMethodComplete(
  identificationMethod: Partial<VoterIdentificationMethod>
): identificationMethod is VoterIdentificationMethod {
  // @coverage-defer
  switch (identificationMethod.type) {
    case 'default':
      return true;
    case 'outOfStateLicense':
      return Boolean(identificationMethod.state);
    case undefined:
      return false;
    default:
      throwIllegalValue(identificationMethod);
  }
}

function partyAbbreviationToCheckInBallotParty(
  election: Election,
  abbreviation: PartyAbbreviation
): CheckInBallotParty {
  if (election.type === 'general') {
    return 'NOT_APPLICABLE';
  }

  // @coverage-defer
  switch (abbreviation) {
    case 'DEM':
      return 'DEM';
    case 'REP':
      return 'REP';
    case 'UND':
      throw new Error(
        'REP or DEM ballot party must be specified for undeclared voters in a primary'
      );
    default:
      throwIllegalValue(abbreviation);
  }
}

export function VoterConfirmScreen({
  voterId,
  isAbsenteeMode,
  onCancel,
  onConfirmVoterIdentity,
  onConfirmCheckIn,
  election,
  configuredPrecinctId,
  initialIdentificationMethod = { type: 'default' },
}: {
  voterId: string;
  isAbsenteeMode: boolean;
  onCancel: () => void;
  onConfirmVoterIdentity: (
    voterId: string,
    identificationMethod: VoterIdentificationMethod
  ) => void;
  onConfirmCheckIn: (
    voterId: string,
    identificationMethod: VoterIdentificationMethod,
    ballotParty: CheckInBallotParty
  ) => void;
  election: Election;
  configuredPrecinctId: string;
  initialIdentificationMethod?: VoterIdentificationMethod;
}): JSX.Element | null {
  const getVoterQuery = getVoter.useQuery(voterId);
  const [showUpdateAddressFlow, setShowUpdateAddressFlow] = useState(false);
  const [showUpdateMailingAddressFlow, setShowUpdateMailingAddressFlow] =
    useState(false);
  const [hasCompletedUpdateFlow, setHasCompletedUpdateFlow] = useState(false);
  // @coverage-defer
  function closeUpdateFlows() {
    setShowUpdateAddressFlow(false);
    setShowUpdateMailingAddressFlow(false);
    setHasCompletedUpdateFlow(false);
  }
  useAutomaticFlowReset(hasCompletedUpdateFlow, closeUpdateFlows);
  const [showInactiveVoterModal, setShowInactiveVoterModal] = useState(false);
  const [identificationMethod, setIdentificationMethod] = useState<
    Partial<VoterIdentificationMethod>
  >(initialIdentificationMethod);

  if (!getVoterQuery.isSuccess) {
    return null;
  }

  const voter = getVoterQuery.data;
  const isVoterInWrongPrecinct =
    configuredPrecinctId !== getVoterPrecinct(voter);

  function closeInactiveVoterModal() {
    setShowInactiveVoterModal(false);
  }

  if (showUpdateAddressFlow) {
    return (
      <UpdateAddressFlow
        voter={voter}
        returnToPreviousScreen={closeUpdateFlows}
        // @coverage-defer
        onSuccess={() => setHasCompletedUpdateFlow(true)}
        returnToPreviousScreenLabelText="Return to Check-In"
        election={election}
      />
    );
  }

  if (showUpdateMailingAddressFlow) {
    return (
      <UpdateMailingAddressFlow
        voter={voter}
        returnToPreviousScreen={closeUpdateFlows}
        // @coverage-defer
        onSuccess={() => setHasCompletedUpdateFlow(true)}
        returnToPreviousScreenLabelText="Return to Check-In"
      />
    );
  }

  const partySelectionRequired =
    election.type === 'primary' && voter.party === 'UND';

  return (
    <NoNavScreen>
      <MainHeader>
        <Row style={{ justifyContent: 'space-between' }}>
          <H1>Confirm Voter Identity</H1>
          {isAbsenteeMode && <AbsenteeModeCallout />}
        </Row>
      </MainHeader>
      <MainContent style={{ display: 'flex', flexDirection: 'row' }}>
        <Column style={{ gap: '0.5rem', flex: 1 }}>
          {voter.isInactive && (
            <Callout icon="Flag" color="danger">
              <strong>
                This voter was marked inactive. Notify an election manager if
                anyone attempts to check in with this identity.
              </strong>
            </Callout>
          )}
          {isVoterInWrongPrecinct && (
            <Callout icon="Flag" color="danger">
              <strong>
                The voter cannot be checked in because their address is in
                another precinct.
              </strong>
            </Callout>
          )}
          <Card color="neutral">
            {voter.nameChange && (
              <div>
                <Caption>
                  <s>Name</s>
                </Caption>
                <H2 style={{ marginTop: 0 }}>
                  <s>
                    <VoterName voter={{ ...voter, nameChange: undefined }} />
                  </s>
                </H2>
              </div>
            )}
            <VoterStatusLabel voter={voter} />
            <H2 style={{ marginTop: 0 }}>
              <VoterName voter={voter} />
            </H2>
            <Row style={{ justifyContent: 'space-between' }}>
              <Column style={{ width: '600px', gap: '1rem' }}>
                <Row style={{ gap: '1.5rem' }}>
                  <LabelledText label="Party">
                    <PartyName party={voter.party} />
                  </LabelledText>
                  {election.precincts.length > 1 && (
                    <LabelledText label="Precinct">
                      <PrecinctName
                        precinctId={getVoterPrecinct(voter)}
                        election={election}
                      />
                    </LabelledText>
                  )}
                </Row>
                <Row style={{ gap: '1.5rem' }}>
                  <LabelledText
                    style={{ width: '100%' }}
                    label={
                      voter.addressChange ? (
                        <s>Domicile Address</s>
                      ) : (
                        'Domicile Address'
                      )
                    }
                  >
                    <VoterAddress
                      voter={voter}
                      style={
                        voter.addressChange && {
                          textDecoration: 'line-through',
                        }
                      }
                    />
                  </LabelledText>
                  {voter.addressChange && (
                    <LabelledText
                      label="Updated Domicile Address"
                      style={{ width: '100%' }}
                    >
                      <AddressChange address={voter.addressChange} />
                    </LabelledText>
                  )}
                </Row>
                {(hasMailingAddress(voter) || voter.mailingAddressChange) && (
                  <Row style={{ gap: '1.5rem' }}>
                    {hasMailingAddress(voter) && (
                      <LabelledText
                        style={{ width: '100%' }}
                        label={
                          voter.mailingAddressChange ? (
                            <s>Mailing Address</s>
                          ) : (
                            'Mailing Address'
                          )
                        }
                      >
                        <VoterMailingAddress
                          voter={voter}
                          style={
                            voter.mailingAddressChange && {
                              textDecoration: 'line-through',
                            }
                          }
                        />
                      </LabelledText>
                    )}
                    {voter.mailingAddressChange && (
                      <LabelledText
                        label="Updated Mailing Address"
                        style={{ width: '100%' }}
                      >
                        <MailingAddressChange
                          address={voter.mailingAddressChange}
                        />
                      </LabelledText>
                    )}
                  </Row>
                )}
                <LabelledText label="Voter ID">{voter.voterId}</LabelledText>
              </Column>
            </Row>
          </Card>
          <Row style={{ justifyContent: 'space-between' }}>
            {isAbsenteeMode ? (
              <div />
            ) : (
              <Row style={{ gap: '0.5rem' }}>
                <CheckboxButton
                  label="Out-of-State ID"
                  disabled={isVoterInWrongPrecinct}
                  onChange={(checked) => {
                    setIdentificationMethod(
                      checked
                        ? { type: 'outOfStateLicense' }
                        : { type: 'default' }
                    );
                  }}
                  isChecked={identificationMethod.type === 'outOfStateLicense'}
                />

                {identificationMethod.type === 'outOfStateLicense' && (
                  <SearchSelect
                    id="state"
                    options={Object.entries(
                      usJurisdictionsWithoutNewHampshire
                    ).map(([value, label]) => ({
                      value,
                      label: `${value} - ${label}`,
                    }))}
                    menuPortalTarget={document.body}
                    value={
                      // @coverage-defer
                      identificationMethod.type === 'outOfStateLicense'
                        ? identificationMethod.state
                        : undefined
                    }
                    onChange={(state) =>
                      setIdentificationMethod({
                        type: 'outOfStateLicense',
                        state,
                      })
                    }
                    style={{ width: '14rem' }}
                    placeholder="Select state..."
                    aria-label="Select state"
                  />
                )}
              </Row>
            )}
            <Row style={{ gap: '0.5rem' }}>
              <Button
                icon="Edit"
                disabled={isVoterInWrongPrecinct}
                onPress={() => setShowUpdateAddressFlow(true)}
              >
                Update Domicile Address
              </Button>
              <Button
                icon="Edit"
                disabled={isVoterInWrongPrecinct}
                onPress={() => setShowUpdateMailingAddressFlow(true)}
              >
                Update Mailing Address
              </Button>
            </Row>
          </Row>
        </Column>
      </MainContent>
      <ButtonBar>
        <Button
          rightIcon="Next"
          variant={voter.isInactive ? 'danger' : 'primary'}
          disabled={
            isVoterInWrongPrecinct ||
            !isIdentificationMethodComplete(identificationMethod)
          }
          onPress={() => {
            assert(isIdentificationMethodComplete(identificationMethod));
            if (voter.isInactive) {
              setShowInactiveVoterModal(true);
            } else if (partySelectionRequired) {
              onConfirmVoterIdentity(voterId, identificationMethod);
            } else {
              onConfirmCheckIn(
                voterId,
                identificationMethod,
                partyAbbreviationToCheckInBallotParty(election, voter.party)
              );
            }
          }}
          style={{ flex: 1 }}
        >
          Confirm {partySelectionRequired ? 'Identity' : 'Check-In'}
        </Button>
        <Button onPress={onCancel} style={{ flex: 1 }}>
          Cancel
        </Button>
      </ButtonBar>
      {showInactiveVoterModal && (
        <Modal
          title="Confirm Check-In"
          content="This voter was marked inactive. Continue only if you have confirmed with an election manager that the voter was marked inactive in error."
          actions={
            <React.Fragment>
              {/* @coverage-defer */}
              <Button
                rightIcon="Next"
                variant="danger"
                onPress={() => {
                  assert(isIdentificationMethodComplete(identificationMethod));
                  // @coverage-defer
                  if (partySelectionRequired) {
                    onConfirmVoterIdentity(voterId, identificationMethod);
                  } else {
                    onConfirmCheckIn(
                      voterId,
                      identificationMethod,
                      partyAbbreviationToCheckInBallotParty(
                        election,
                        voter.party
                      )
                    );
                  }
                }}
              >
                Confirm {partySelectionRequired ? 'Identity' : 'Check-In'}
              </Button>
              <Button onPress={closeInactiveVoterModal}>Cancel</Button>
            </React.Fragment>
          }
          onOverlayClick={closeInactiveVoterModal}
        />
      )}
    </NoNavScreen>
  );
}
